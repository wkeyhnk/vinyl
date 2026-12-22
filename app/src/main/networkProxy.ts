import { app, net, session, type Session } from 'electron'
import type { AppSettings, NetworkProxyMode } from '../shared/types'

const nativeFetch = globalThis.fetch?.bind(globalThis)

export interface ProxyValidation {
  valid: boolean
  error?: string
  /** Normalized absolute URL (with scheme) when valid. */
  normalized?: string
  /** Optional proxy credentials parsed from the URL (never put into Chromium proxy rules). */
  username?: string
  password?: string
}

export function validateProxyUrl(raw: string): ProxyValidation {
  const value = raw.trim()
  if (!value) {
    return { valid: false, error: 'Enter a proxy address' }
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`
  try {
    const parsed = new URL(withScheme)
    const protocol = parsed.protocol.toLowerCase()
    if (!['http:', 'https:', 'socks:', 'socks4:', 'socks5:'].includes(protocol)) {
      return { valid: false, error: 'Unsupported proxy protocol' }
    }
    if (!parsed.hostname) {
      return { valid: false, error: 'Proxy address must include a host' }
    }
    const port = Number(parsed.port || (protocol === 'https:' ? 443 : protocol.startsWith('socks') ? 1080 : 80))
    if (!parsed.port && protocol !== 'https:' && !protocol.startsWith('socks')) {
      return { valid: false, error: 'Proxy address must include a port' }
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return { valid: false, error: 'Invalid proxy port' }
    }
    const hostWithPort = parsed.port ? parsed.host : `${parsed.hostname}:${port}`
    return {
      valid: true,
      normalized: `${protocol}//${hostWithPort}`,
      username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
      password: parsed.password ? decodeURIComponent(parsed.password) : undefined
    }
  } catch {
    return { valid: false, error: 'Invalid proxy address' }
  }
}

export function proxyRulesFor(url: string): string {
  const clean = url.trim()
  if (!clean) return ''
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(clean) ? clean : `http://${clean}`
  try {
    const parsed = new URL(candidate)
    const host = parsed.host
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `http=${host};https=${host}`
    }
    if (parsed.protocol === 'socks5:' || parsed.protocol === 'socks:') {
      return `socks5=${host}`
    }
    if (parsed.protocol === 'socks4:') {
      return `socks4=${host}`
    }
  } catch {
    // Fall back to raw proxy rules for advanced Chromium syntax.
  }
  return clean
}

type ProxyConfig =
  | { mode: 'direct' }
  | { mode: 'system' }
  | { mode: 'fixed'; rules: string; bypass: string; auth?: { username: string; password: string } }

let currentProxy: ProxyConfig = { mode: 'system' }
let subprocessProxyUrl: string | undefined
const knownSessions = new Set<Session>()
let proxyEventsInstalled = false

function configForSettings(settings: AppSettings): ProxyConfig {
  const mode: NetworkProxyMode = settings.networkProxyMode ?? 'system'
  if (mode === 'direct') return { mode: 'direct' }
  if (mode === 'manual') {
    const check = validateProxyUrl(settings.networkProxyUrl ?? '')
    if (!check.valid || !check.normalized) return { mode: 'system' }
    return {
      mode: 'fixed',
      rules: proxyRulesFor(check.normalized),
      bypass: settings.networkProxyBypass?.trim() || 'localhost, 127.0.0.1, ::1',
      auth:
        check.username !== undefined
          ? { username: check.username, password: check.password ?? '' }
          : undefined
    }
  }
  return { mode: 'system' }
}

function installProxyEvents(): void {
  if (proxyEventsInstalled) return
  proxyEventsInstalled = true
  // Chromium sessions created later (login windows, mini player, lyrics widget, etc.)
  // must use the same proxy as the main session. Applying only to defaultSession left
  // provider sign-in windows and their media requests connecting directly.
  app.on('session-created', (ses) => {
    void applyProxyConfigToSession(ses, currentProxy).catch(() => {})
  })
  app.on('login', (event, _webContents, _details, authInfo, callback) => {
    if (authInfo?.isProxy && currentProxy.mode === 'fixed' && currentProxy.auth) {
      event.preventDefault()
      callback(currentProxy.auth.username, currentProxy.auth.password)
    }
  })
}

export async function applyProxyConfigToSession(ses: Session, config: ProxyConfig): Promise<void> {
  knownSessions.add(ses)
  if (config.mode === 'direct') {
    await ses.setProxy({ mode: 'direct' })
  } else if (config.mode === 'fixed') {
    await ses.setProxy({
      mode: 'fixed_servers',
      proxyRules: config.rules,
      proxyBypassRules: config.bypass
    })
  } else {
    await ses.setProxy({ mode: 'system' })
  }
}

/**
 * Applies the current proxy to a specific partition/session. Provider login windows
 * call this before loading a remote page because they use their own persist: sessions.
 */
export async function applyCurrentProxyToSession(ses: Session): Promise<void> {
  installProxyEvents()
  await applyProxyConfigToSession(ses, currentProxy)
}

/**
 * Applies the proxy mode to Chromium sessions (renderer, covers, login windows) and
 * routes Node-side provider fetch calls through Electron net.fetch so all requests
 * use the same proxy rules, including system proxy and SOCKS5.
 */
function subprocessUrlFor(settings: AppSettings): string | undefined {
  if ((settings.networkProxyMode ?? 'system') !== 'manual') return undefined
  const check = validateProxyUrl(settings.networkProxyUrl ?? '')
  if (!check.valid || !check.normalized) return undefined
  try {
    const url = new URL(check.normalized)
    if (check.username !== undefined) {
      url.username = encodeURIComponent(check.username)
      url.password = encodeURIComponent(check.password ?? '')
    }
    return url.toString()
  } catch {
    return undefined
  }
}

/** Proxy URL (with credentials) for child processes such as yt-dlp and ffmpeg. */
export function getSubprocessProxyUrl(): string | undefined {
  return subprocessProxyUrl
}

export async function applyNetworkProxy(settings: AppSettings): Promise<void> {
  currentProxy = configForSettings(settings)
  subprocessProxyUrl = subprocessUrlFor(settings)
  installProxyEvents()
  try {
    if (typeof net?.fetch === 'function') {
      const proxiedFetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
        net.fetch(input as never, init as never)) as typeof fetch
      if (currentProxy.mode === 'direct' && nativeFetch) globalThis.fetch = nativeFetch
      else globalThis.fetch = proxiedFetch
    }
    await applyProxyConfigToSession(session.defaultSession, currentProxy)
    for (const ses of Array.from(knownSessions)) {
      try {
        await applyProxyConfigToSession(ses, currentProxy)
      } catch {
        // keep updating the remaining sessions
      }
    }
  } catch {
    // Never prevent the app from starting because a proxy is unavailable.
  }
}

/**
 * Diagnostics: asks Chromium which proxy (if any) will be used for a provider request.
 */
export async function inspectNetworkProxy(
  settings: AppSettings
): Promise<{ mode: NetworkProxyMode; resolved: string; manualError?: string }> {
  const mode: NetworkProxyMode = settings.networkProxyMode ?? 'system'
  let manualError: string | undefined
  if (mode === 'manual') {
    const check = validateProxyUrl(settings.networkProxyUrl ?? '')
    if (!check.valid) manualError = check.error
  }
  try {
    const resolved = await session.defaultSession.resolveProxy('https://music.yandex.ru')
    return { mode, resolved, manualError }
  } catch (err) {
    return {
      mode,
      resolved: `ERROR: ${err instanceof Error ? err.message : String(err)}`,
      manualError
    }
  }
}
