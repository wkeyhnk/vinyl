import { net, session } from 'electron'
import type { AppSettings, NetworkProxyMode } from '../shared/types'

const nativeFetch = globalThis.fetch?.bind(globalThis)

export interface ProxyValidation {
  valid: boolean
  error?: string
  /** Normalized absolute URL (with scheme) when valid. */
  normalized?: string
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
    return { valid: true, normalized: `${protocol}//${hostWithPort}` }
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

/**
 * Applies the proxy mode to Chromium (renders/covers/session requests) and routes
 * Node-side provider fetch calls through Electron net.fetch so they use the same
 * proxy rules, including system proxy and SOCKS5.
 */
export async function applyNetworkProxy(settings: AppSettings): Promise<void> {
  try {
    const mode: NetworkProxyMode = settings.networkProxyMode ?? 'system'
    const ses = session.defaultSession
    if (mode === 'direct') {
      await ses.setProxy({ mode: 'direct' })
      if (nativeFetch) globalThis.fetch = nativeFetch
      return
    }
    if (mode === 'manual') {
      const check = validateProxyUrl(settings.networkProxyUrl ?? '')
      if (!check.valid) {
        await ses.setProxy({ mode: 'system' })
      } else {
        const rules = proxyRulesFor(check.normalized ?? settings.networkProxyUrl ?? '')
        await ses.setProxy({
          mode: 'fixed_servers',
          proxyRules: rules,
          proxyBypassRules: settings.networkProxyBypass?.trim() || 'localhost, 127.0.0.1, ::1'
        })
      }
    } else {
      await ses.setProxy({ mode: 'system' })
    }
    if (typeof net?.fetch === 'function') {
      const proxiedFetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
        net.fetch(input as never, init as never)) as typeof fetch
      globalThis.fetch = proxiedFetch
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
