import type {
  Album,
  AlbumShelfResult,
  ArtistDetail,
  AudioQuality,
  AuthStatus,
  ExploreFeed,
  LyricResult,
  Playlist,
  SearchResult,
  StreamResolution,
  Track
} from '../../shared/types'
import { BrowserWindow, session } from 'electron'
import { spawn, spawnSync } from 'child_process'
import { streamProxy } from '../protocol/streamProxy'
import { buildExploreFeed, fetchJson, makeAlbum, shelfFromTracks } from './helpers'
import { fetchLrclibLyrics } from './sharedLyrics'
import { applyCurrentProxyToSession, getSubprocessProxyUrl } from '../networkProxy'
import { resolveFfmpegPath } from '../utils/ffmpeg'
import type { OnlineMusicProvider, ProviderContext } from './types'

const API = 'https://api-v2.soundcloud.com'
const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
const SC_LOGIN_PARTITION = 'persist:soundcloud-login'
const SC_SIGNIN_URL = 'https://soundcloud.com/signin'
const ffmpegReadyCache = new Map<string, boolean>()

function isFfmpegReady(ffmpegPath: string): boolean {
  const cached = ffmpegReadyCache.get(ffmpegPath)
  if (cached !== undefined) return cached
  let ready = false
  try {
    const probe = spawnSync(ffmpegPath, ['-version'], {
      timeout: 5000,
      stdio: 'ignore',
      windowsHide: true
    })
    ready = probe.status === 0
  } catch {
    ready = false
  }
  ffmpegReadyCache.set(ffmpegPath, ready)
  return ready
}

function fetchWithTimeout(input: string, init: RequestInit = {}, ms = 12000): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  return fetch(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer))
}

function scStatusPage(kind: 'loading' | 'error'): string {
  const isError = kind === 'error'
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
html,body{margin:0;height:100%;background:#0f1115;color:#f4f6fb;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.wrap{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:32px;box-sizing:border-box;text-align:center}
.spinner{width:38px;height:38px;border-radius:50%;border:3px solid rgba(255,255,255,.14);border-top-color:#ff7a2f;animation:spin 1s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
h1{font-size:18px;font-weight:650;margin:0}
p{font-size:13px;line-height:1.5;color:rgba(255,255,255,.62);margin:0;max-width:320px}
a{display:inline-flex;align-items:center;padding:10px 22px;border-radius:999px;text-decoration:none;font-weight:650;font-size:13px;color:#251607;background:linear-gradient(135deg,#ffe7ba,#d9b16d);border:1px solid rgba(255,255,255,.55);box-shadow:0 8px 22px rgba(0,0,0,.35)}
</style></head><body><div class="wrap">${
    isError
      ? `<h1>Не удалось загрузить вход SoundCloud</h1><p>Проверьте соединение или прокси и попробуйте ещё раз. Можно закрыть это окно и повторить вход позже.</p><a href="${SC_SIGNIN_URL}">Повторить</a>`
      : `<div class="spinner"></div><h1>Загрузка входа SoundCloud…</h1><p>Открываем официальную страницу входа. Это может занять несколько секунд.</p>`
  }</div></body></html>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

function artwork(raw: any, size = 't500x500', allowAvatar = true): string | undefined {
  const url = raw?.artwork_url || (allowAvatar ? raw?.avatar_url || raw?.user?.avatar_url : undefined)
  if (!url) return undefined
  return String(url).replace(/-(large|t300x300|badge|small|crop)\./, `-${size}.`)
}

function mapTrack(raw: any): Track {
  const user = raw?.user ?? {}
  return {
    id: String(raw?.id ?? ''),
    source: 'soundcloud',
    title: String(raw?.title ?? 'Неизвестный трек'),
    artist: String(user.username ?? user.full_name ?? 'SoundCloud'),
    albumId: raw?.user?.id ? `sc-user-${raw.user.id}` : 'sc-user-unknown',
    albumTitle: 'SoundCloud',
    duration: Math.round(
      Math.max(Number(raw?.full_duration ?? 0), Number(raw?.duration ?? 0)) / 1000
    ),
    year: raw?.created_at ? new Date(raw.created_at).getFullYear() || undefined : undefined,
    genre: raw?.genre ? String(raw.genre) : undefined,
    coverUrl: artwork(raw, 't500x500', false),
    extra: {
      permalinkUrl: String(raw?.permalink_url ?? ''),
      rawId: String(raw?.id ?? ''),
      userId: String(user.id ?? '')
    }
  }
}

function mapPlaylist(raw: any): Playlist {
  const user = raw?.user ?? {}
  return {
    id: String(raw?.id ?? ''),
    source: 'soundcloud',
    title: String(raw?.title ?? 'Плейлист SoundCloud'),
    creator: String(user.username ?? 'SoundCloud'),
    description: raw?.description ? String(raw.description) : undefined,
    coverUrl: artwork(raw),
    trackCount: Number(raw?.track_count ?? 0)
  }
}

export class SoundCloudProvider implements OnlineMusicProvider {
  readonly source = 'soundcloud' as const
  private readonly ctx: ProviderContext
  private clientIdCache = ''
  private clientIdFetchedAt = 0
  private loginInFlight: Promise<AuthStatus> | null = null
  private profileCache: {
    token: string
    profile: { userId: string; nickname: string; avatarUrl?: string }
    at: number
  } | null = null
  private fullAlternativeCache = new Map<string, { at: number; raw: any | null }>()

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
  }

  private async getClientId(force = false): Promise<string> {
    if (!force && this.clientIdCache && Date.now() - this.clientIdFetchedAt < 6 * 3600 * 1000) {
      return this.clientIdCache
    }
    const res = await fetchWithTimeout('https://m.soundcloud.com/', { headers: { 'User-Agent': UA } }).catch(() => null)
    if (!res || !res.ok) return this.clientIdCache
    const html = await res.text().catch(() => '')
    const m =
      html.match(/clientId"?\s*:\s*"([a-zA-Z0-9]{20,40})"/) ||
      html.match(/client_id=([a-zA-Z0-9]{20,40})/) ||
      html.match(/client_id"?\s*:\s*"([a-zA-Z0-9]{20,40})"/)
    if (m?.[1]) {
      this.clientIdCache = m[1]
      this.clientIdFetchedAt = Date.now()
    }
    return this.clientIdCache
  }

  private tokenData(): { accessToken?: string; refreshToken?: string } {
    const raw = this.ctx.vault.get('soundcloud')?.token
    if (!raw) return {}
    if (raw.startsWith('{')) {
      try {
        const parsed = JSON.parse(raw) as { accessToken?: string; refreshToken?: string }
        return parsed
      } catch {
        return { accessToken: raw }
      }
    }
    return { accessToken: raw }
  }

  private async readCookieTokens(): Promise<{ accessToken?: string; refreshToken?: string }> {
    try {
      const cookies = await session.fromPartition(SC_LOGIN_PARTITION).cookies.get({})
      const scCookies = cookies.filter((c) => (c.domain || '').includes('soundcloud.com'))
      const accessToken = scCookies.find((c) => c.name === 'oauth_token')?.value
      const refreshToken = scCookies.find((c) => c.name === 'oauth_refresh_token')?.value
      return { accessToken, refreshToken }
    } catch {
      return {}
    }
  }

  private async tokenCandidates(): Promise<string[]> {
    const live = await this.readCookieTokens()
    const stored = this.tokenData()
    return Array.from(
      new Set(
        [live.accessToken, stored.accessToken].filter((v): v is string => Boolean(v && v.trim()))
      )
    )
  }

  private async hasAccessToken(): Promise<boolean> {
    return (await this.tokenCandidates()).length > 0
  }

  private async persistSession(
    accessToken: string,
    refreshToken: string | undefined,
    profile: { userId: string; nickname: string; avatarUrl?: string }
  ): Promise<void> {
    this.ctx.vault.set({
      source: 'soundcloud',
      cookie: '',
      token: JSON.stringify({ accessToken, refreshToken: refreshToken || '' }),
      profile,
      loginMethod: 'web-fallback',
      updatedAt: Date.now()
    })
    this.profileCache = { token: accessToken, profile, at: Date.now() }
  }

  private async api(
    path: string,
    params: Record<string, string | number> = {},
    opts: { auth?: boolean; retry?: boolean; token?: string } = {}
  ): Promise<any> {
    const cid = await this.getClientId()
    if (!cid) return null
    const baseParams = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]))
    const tokens = opts.auth !== false ? await this.tokenCandidates() : []
    const tried = new Set<string>()

    const request = async (
      clientId: string,
      token?: string
    ): Promise<{ res: Response | null; json?: any }> => {
      const qs = new URLSearchParams({ client_id: clientId, ...baseParams })
      const headers: Record<string, string> = { 'User-Agent': UA }
      if (token) headers.Authorization = `OAuth ${token}`
      const res = await fetchWithTimeout(`${API}${path}?${qs.toString()}`, { headers }).catch(
        () => null
      )
      if (!res) return { res: null }
      if (!res.ok) return { res }
      return { res, json: await res.json().catch(() => null) }
    }

    const tokenOrder = opts.token
      ? [opts.token, ...tokens.filter((token) => token !== opts.token)]
      : tokens
    for (const token of tokenOrder) {
      if (tried.has(token)) continue
      tried.add(token)
      const result = await request(cid, token)
      if (result.res?.ok) return result.json ?? null
      if (!result.res || (result.res.status !== 401 && result.res.status !== 403)) return null
    }

    // All stored/live tokens were rejected, or this was an anonymous request whose
    // client id expired. Refresh BOTH client id and cookie tokens once, then fall back
    // to anonymous only after exhausting every token. A stale second token must never
    // short-circuit into returning null for public catalog calls.
    this.clientIdCache = ''
    this.clientIdFetchedAt = 0
    const freshCid = (await this.getClientId(true).catch(() => '')) || cid
    const freshTokens = (await this.tokenCandidates()).filter((token) => !tried.has(token))
    const fresh = await this.readCookieTokens()
    if (fresh.accessToken && !freshTokens.includes(fresh.accessToken) && !tried.has(fresh.accessToken)) {
      freshTokens.unshift(fresh.accessToken)
    }
    for (const token of freshTokens) {
      if (tried.has(token)) continue
      tried.add(token)
      const result = await request(freshCid, token)
      if (result.res?.ok) return result.json ?? null
      if (!result.res || (result.res.status !== 401 && result.res.status !== 403)) return null
    }
    const anonymous = await request(freshCid, undefined)
    if (anonymous.res?.ok) return anonymous.json ?? null
    return null
  }

  private async fetchMeResult(
    token: string,
    retriedClientId = false
  ): Promise<{
    profile: { userId: string; nickname: string; avatarUrl?: string } | null
    rejected: boolean
  }> {
    if (this.profileCache && this.profileCache.token === token && Date.now() - this.profileCache.at < 60_000) {
      return { profile: this.profileCache.profile, rejected: false }
    }
    const cid = await this.getClientId()
    if (!cid) return { profile: null, rejected: false }
    const res = await fetchWithTimeout(`${API}/me?client_id=${encodeURIComponent(cid)}`, {
      headers: { 'User-Agent': UA, Authorization: `OAuth ${token}` }
    }).catch(() => null)
    if (!res) return { profile: null, rejected: false }
    if (res.status === 401 || res.status === 403) {
      if (!retriedClientId) {
        this.clientIdCache = ''
        this.clientIdFetchedAt = 0
        await this.getClientId(true).catch(() => '')
        return this.fetchMeResult(token, true)
      }
      return { profile: null, rejected: true }
    }
    if (!res.ok) return { profile: null, rejected: false }
    const json = (await res.json().catch(() => null)) as any
    if (!json?.id) return { profile: null, rejected: false }
    const profile = {
      userId: String(json.id),
      nickname: String(json.username || json.full_name || 'SoundCloud'),
      avatarUrl: artwork({ avatar_url: json.avatar_url })
    }
    this.profileCache = { token, profile, at: Date.now() }
    return { profile, rejected: false }
  }

  private async fetchMe(token: string): Promise<{ userId: string; nickname: string; avatarUrl?: string } | null> {
    return (await this.fetchMeResult(token)).profile
  }

  private async authenticatedProfile(): Promise<{ userId: string; nickname: string; avatarUrl?: string } | null> {
    const tokens = await this.tokenCandidates()
    const live = await this.readCookieTokens()
    for (const token of tokens) {
      const result = await this.fetchMeResult(token)
      if (result.profile) {
        const stored = this.tokenData().accessToken
        if (stored !== token || (live.refreshToken && !this.tokenData().refreshToken)) {
          await this.persistSession(token, live.refreshToken, result.profile).catch(() => {})
        }
        return result.profile
      }
    }
    return null
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cid = await this.getClientId()
    const cred = this.ctx.vault.get('soundcloud')
    const live = await this.readCookieTokens()
    const tokens = await this.tokenCandidates()
    let sawRejected = false
    for (const token of tokens) {
      const result = await this.fetchMeResult(token)
      if (result.profile) {
        const storedTokens = this.tokenData()
        const storedRefresh = Boolean(storedTokens.refreshToken)
        if (storedTokens.accessToken !== token || (live.refreshToken && !storedRefresh)) {
          await this.persistSession(token, live.refreshToken, result.profile).catch(() => {})
        }
        return {
          source: 'soundcloud',
          loggedIn: true,
          profile: result.profile,
          loginMethod: 'web-fallback',
          updatedAt: Date.now()
        }
      }
      if (result.rejected) sawRejected = true
    }
    // Network failure with a stored, previously verified profile: stay signed in
    // instead of flashing the login button when the connection is temporarily down.
    if (!sawRejected && cred?.profile && tokens.length > 0) {
      return {
        source: 'soundcloud',
        loggedIn: true,
        profile: cred.profile as AuthStatus['profile'],
        loginMethod: 'web-fallback',
        updatedAt: cred.updatedAt
      }
    }
    return {
      source: 'soundcloud',
      loggedIn: false,
      loginMethod: 'anonymous',
      updatedAt: Date.now()
    }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    if (this.loginInFlight) return this.loginInFlight
    this.loginInFlight = this.runWebLogin().finally(() => {
      this.loginInFlight = null
    })
    return this.loginInFlight
  }

  private async runWebLogin(): Promise<AuthStatus> {
    const ses = session.fromPartition(SC_LOGIN_PARTITION)
    // Keep an existing SoundCloud web session: clearing it on every attempt could log
    // the user out and also discarded a valid login before the poll captured it.
    await applyCurrentProxyToSession(ses).catch(() => {})
    const parent = this.ctx.getMainWindow()
    const win = new BrowserWindow({
      width: 540,
      height: 780,
      minWidth: 380,
      minHeight: 560,
      parent: parent ?? undefined,
      modal: Boolean(parent),
      show: true,
      autoHideMenuBar: true,
      title: 'SoundCloud — Vinyl',
      backgroundColor: '#0f1115',
      webPreferences: {
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false
      }
    })
    try {
      win.webContents.setUserAgent(UA)
    } catch {
      // ignore
    }
    // OAuth providers (Google / Apple) open a popup. Allow it with the same session
    // and a real window.opener so their callback can complete; navigating the main
    // window to the provider broke state/opener checks and left login unfinished.
    win.webContents.setWindowOpenHandler(({ url }) => {
      // OAuth pages first open an about:blank window and then navigate it (or use
      // window.open for their popup capability probe). Rejecting about:blank made
      // SoundCloud show "Please enable popup windows and try again."
      if (!/^https?:\/\//i.test(url) && url !== 'about:blank' && url !== '') {
        return { action: 'deny' }
      }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 720,
          parent: win,
          autoHideMenuBar: true,
          backgroundColor: '#0f1115',
          webPreferences: {
            session: ses,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
          }
        }
      }
    })

    return new Promise<AuthStatus>((resolve) => {
      let settled = false
      let pageLoaded = false
      let showingError = false
      let pollTimer: ReturnType<typeof setInterval> | null = null
      let loadTimer: ReturnType<typeof setTimeout> | null = null
      let loginTimer: ReturnType<typeof setTimeout> | null = null

      const clearLoadTimer = () => {
        if (loadTimer) {
          clearTimeout(loadTimer)
          loadTimer = null
        }
      }
      const cleanup = () => {
        if (pollTimer) clearInterval(pollTimer)
        pollTimer = null
        clearLoadTimer()
        if (loginTimer) clearTimeout(loginTimer)
        loginTimer = null
      }
      const showErrorPage = () => {
        if (settled || showingError) return
        showingError = true
        clearLoadTimer()
        try {
          if (!win.isDestroyed()) void win.webContents.loadURL(scStatusPage('error')).catch(() => {})
        } catch {
          // ignore
        }
      }
      const armLoadTimer = () => {
        clearLoadTimer()
        loadTimer = setTimeout(() => {
          if (!settled && !pageLoaded) showErrorPage()
        }, 20000)
      }

      const finish = async (token?: string, refresh?: string): Promise<void> => {
        if (settled) return
        settled = true
        cleanup()
        if (!token) {
          try {
            if (!win.isDestroyed()) win.close()
          } catch {
            // ignore
          }
          resolve(await this.getAuthStatus())
          return
        }
        let profile = await this.fetchMe(token).catch(() => null)
        if (!profile) {
          // Client id may be stale; refresh it once and retry /me.
          this.clientIdCache = ''
          this.clientIdFetchedAt = 0
          await this.getClientId(true).catch(() => '')
          profile = await this.fetchMe(token).catch(() => null)
        }
        if (profile) {
          const cookies: { refreshToken?: string } = await this.readCookieTokens().catch(() => ({}))
          await this.persistSession(token, refresh || cookies.refreshToken, profile)
          this.ctx.emitLibraryChanged('soundcloud')
        }
        try {
          if (!win.isDestroyed()) win.close()
        } catch {
          // ignore
        }
        resolve(await this.getAuthStatus())
      }

      const check = async (): Promise<void> => {
        if (settled) return
        const cookies = await ses.cookies.get({}).catch(() => [])
        const token = cookies.find(
          (c) => c.name === 'oauth_token' && (c.domain || '').includes('soundcloud.com')
        )?.value
        if (!token) return
        const refresh = cookies.find(
          (c) => c.name === 'oauth_refresh_token' && (c.domain || '').includes('soundcloud.com')
        )?.value
        await finish(token, refresh)
      }

      win.webContents.on('did-start-navigation', (_event, url, isInPlace, isMainFrame) => {
        if (!isMainFrame || isInPlace) return
        if (/^https?:\/\//i.test(url)) {
          pageLoaded = false
          showingError = false
          armLoadTimer()
        }
      })
      const markPageReady = () => {
        try {
          const url = win.webContents.getURL()
          if (!/^https?:\/\//i.test(url)) return
          pageLoaded = true
          showingError = false
          clearLoadTimer()
        } catch {
          // ignore
        }
      }
      // SoundCloud keeps long-polling/telemetry requests open, so the full load event can
      // hang for a long time even when the sign-in form is already visible. DOM-ready is
      // the real signal that we can dismiss the loading screen.
      win.webContents.on('dom-ready', markPageReady)
      win.webContents.on('did-finish-load', markPageReady)
      win.webContents.on('did-fail-load', (_event, errorCode, _description, validatedURL, isMainFrame) => {
        if (!isMainFrame || errorCode === -3) return
        if (validatedURL && !/^https?:/i.test(validatedURL)) return
        showErrorPage()
      })
      win.webContents.on('render-process-gone', () => showErrorPage())
      win.webContents.on('unresponsive', () => showErrorPage())
      win.on('closed', () => {
        void finish()
      })

      pollTimer = setInterval(() => {
        void check()
      }, 800)
      loginTimer = setTimeout(() => {
        void finish()
      }, 5 * 60 * 1000)

      // Show a friendly loading page immediately, then start navigation without blocking
      // the cookie polling loop on a slow page load.
      void win
        .loadURL(scStatusPage('loading'))
        .then(() => {
          if (!settled && !win.isDestroyed()) {
            armLoadTimer()
            return win.loadURL(SC_SIGNIN_URL).catch(() => {})
          }
        })
        .catch(() => {})
      void check()
    })
  }

  async logout(): Promise<void> {
    this.clientIdCache = ''
    this.clientIdFetchedAt = 0
    this.profileCache = null
    this.ctx.vault.delete('soundcloud')
    await session
      .fromPartition(SC_LOGIN_PARTITION)
      .clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers'] })
      .catch(() => {})
    this.ctx.emitLibraryChanged('soundcloud')
  }

  private async ownLibraryTracks(uid: string): Promise<Track[]> {
    const likes = await this.api(`/users/${encodeURIComponent(uid)}/likes/tracks`, { limit: 50 }, { auth: true })
    let list: any[] = Array.isArray(likes?.collection) ? likes.collection : []
    if (list.length === 0) {
      const own = await this.api(`/users/${encodeURIComponent(uid)}/tracks`, { limit: 50 }, { auth: true })
      list = Array.isArray(own?.collection) ? own.collection : []
    }
    return list.filter((t) => t?.id).map(mapTrack)
  }

  async getChartTracks(limit = 30): Promise<Track[]> {
    const data = await this.api('/charts', {
      kind: 'top',
      genre: 'soundcloud:genres:all-music',
      limit
    })
    const items: any[] = Array.isArray(data?.collection) ? data.collection : []
    const out: Track[] = []
    for (const item of items) {
      const t = item?.track ?? item
      if (t?.id) out.push(mapTrack(t))
    }
    return out
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    const profile = await this.authenticatedProfile()
    if (profile) {
      const own = await this.ownLibraryTracks(profile.userId)
      if (own.length > 0) return shelfFromTracks('soundcloud', own)
    }
    const tracks = await this.getChartTracks(30)
    return shelfFromTracks('soundcloud', tracks)
  }

  async getPlaylists(): Promise<Playlist[]> {
    const profile = await this.authenticatedProfile()
    if (profile) {
      const res = await this.api(`/users/${encodeURIComponent(profile.userId)}/playlists`, { limit: 50 }, { auth: true })
      const list: any[] = Array.isArray(res?.collection) ? res.collection : []
      return list.filter((p) => p?.id).map(mapPlaylist)
    }
    const res = await this.api('/search/playlists', { q: 'hip hop', limit: 12 })
    const list: any[] = Array.isArray(res?.collection) ? res.collection : []
    return list.filter((p) => p?.id).map(mapPlaylist)
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    if (albumId.startsWith('sc-playlist-')) {
      const playlistId = albumId.slice('sc-playlist-'.length)
      const tracks = await this.getPlaylistTracks(playlistId)
      if (tracks.length === 0 && !hintAlbum) return null
      return {
        ...(hintAlbum ??
          makeAlbum('soundcloud', {
            id: albumId,
            title: 'SoundCloud playlist',
            artist: tracks[0]?.artist ?? 'SoundCloud',
            coverUrl: tracks[0]?.coverUrl,
            trackCount: tracks.length,
            tracklistComplete: true,
            extra: { soundcloudPlaylist: playlistId }
          })),
        id: albumId,
        source: 'soundcloud',
        trackCount: tracks.length || hintAlbum?.trackCount || 0,
        tracklistComplete: true,
        tracks
      }
    }
    if (albumId.startsWith('sc-user-')) {
      const uid = albumId.slice('sc-user-'.length)
      if (!uid || uid === 'unknown') return null
      const res = await this.api(`/users/${encodeURIComponent(uid)}/tracks`, { limit: 50 })
      const tracks: Track[] = (Array.isArray(res?.collection) ? res.collection : [])
        .filter((t: any) => t?.id)
        .map(mapTrack)
      if (tracks.length === 0) return null
      return {
        ...makeAlbum('soundcloud', {
          id: albumId,
          title: 'Треки SoundCloud',
          artist: tracks[0]?.artist ?? 'SoundCloud',
          coverUrl: tracks[0]?.coverUrl,
          trackCount: tracks.length
        }),
        tracks
      }
    }
    return null
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const data = await this.api(`/playlists/${encodeURIComponent(playlistId)}`, {}, { auth: true })
    const list: any[] = Array.isArray(data?.tracks) ? data.tracks : []
    const entries = list
      .map((t) => (typeof t === 'object' ? t : { id: t }))
      .filter((t) => t && t.id)
    if (entries.length === 0) return []
    const byId = new Map<string, Track>()
    const missingIds: string[] = []
    for (const entry of entries) {
      const id = String(entry.id)
      if (entry.title) {
        byId.set(id, mapTrack(entry))
      } else if (!byId.has(id) && !missingIds.includes(id)) {
        missingIds.push(id)
      }
    }
    for (let i = 0; i < missingIds.length; i += 50) {
      const chunk = missingIds.slice(i, i + 50)
      try {
        const tracksRes = await this.api('/tracks', { ids: chunk.join(',') }, { auth: true })
        const arr: any[] = Array.isArray(tracksRes)
          ? tracksRes
          : Array.isArray(tracksRes?.collection)
            ? tracksRes.collection
            : []
        for (const raw of arr) {
          if (!raw?.id) continue
          const mapped = mapTrack(raw)
          byId.set(String(raw.id), mapped)
          if (raw.real_id) byId.set(String(raw.real_id), mapped)
        }
      } catch {
        // keep any full tracks already resolved
      }
    }
    const out: Track[] = []
    const seen = new Set<string>()
    for (const entry of entries) {
      const id = String(entry.id)
      const mapped = byId.get(id)
      if (!mapped || seen.has(`${mapped.source}:${mapped.id}`)) continue
      seen.add(`${mapped.source}:${mapped.id}`)
      out.push(mapped)
    }
    return out
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim()
    if (!q) return { source: 'soundcloud', keyword: '', tracks: [], albums: [], artists: [], playlists: [] }
    const [tracksRes, playlistsRes, usersRes] = await Promise.all([
      this.api('/search/tracks', { q, limit: 30 }),
      this.api('/search/playlists', { q, limit: 12 }),
      this.api('/search/users', { q, limit: 6 })
    ])
    const tracks: Track[] = (Array.isArray(tracksRes?.collection) ? tracksRes.collection : [])
      .filter((t: any) => t?.id)
      .map(mapTrack)
    const playlists: Playlist[] = (Array.isArray(playlistsRes?.collection) ? playlistsRes.collection : [])
      .filter((p: any) => p?.id)
      .map(mapPlaylist)
    const artists = (Array.isArray(usersRes?.collection) ? usersRes.collection : [])
      .filter((u: any) => u?.id)
      .map((u: any) => ({
        id: String(u.id),
        source: 'soundcloud' as const,
        name: String(u.full_name || u.username || 'SoundCloud'),
        avatarUrl: u.avatar_url ? String(u.avatar_url) : undefined,
        trackCount: Number(u.track_count ?? 0) || undefined
      }))
    return { source: 'soundcloud', keyword: q, tracks, albums: [], artists, playlists }
  }

  private createHlsLiveStreamUrl(hlsUrl: string, cacheKey: string, ffmpegPath?: string): string {
    const diskCache = this.ctx.cache
    return streamProxy.registerLive((signal) => {
      const ffmpeg = ffmpegPath || resolveFfmpegPath()
      const proxyUrl = getSubprocessProxyUrl()
      const child = spawn(
        ffmpeg,
        [
          ...(proxyUrl ? ['-http_proxy', proxyUrl] : []),
          '-v',
          'error',
          '-probesize',
          '32768',
          '-analyzeduration',
          '0',
          '-user_agent',
          UA,
          '-i',
          hlsUrl,
          '-vn',
          '-f',
          'mp3',
          '-b:a',
          '160k',
          'pipe:1'
        ],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: proxyUrl
            ? { ...process.env, http_proxy: proxyUrl, https_proxy: proxyUrl, HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl }
            : process.env
        }
      )
      const chunks: Buffer[] = []
      let totalBytes = 0
      let cancelled = false
      const MAX_CACHE_BYTES = 60 * 1024 * 1024
      let stderr = ''
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 600) stderr += String(chunk)
      })
      const kill = () => {
        cancelled = true
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore
        }
      }
      if (signal.aborted) kill()
      else signal.addEventListener('abort', kill, { once: true })
      return new ReadableStream<Uint8Array>({
        start(controller) {
          let closed = false
          const closeOnce = () => {
            if (closed) return
            closed = true
            try {
              controller.close()
            } catch {
              // ignore
            }
          }
          const errorOnce = (err: Error) => {
            if (closed) return
            closed = true
            try {
              controller.error(err)
            } catch {
              // ignore
            }
          }
          child.stdout.on('data', (chunk: Buffer) => {
            if (closed) return
            if (!cancelled && totalBytes + chunk.byteLength <= MAX_CACHE_BYTES) {
              chunks.push(chunk)
              totalBytes += chunk.byteLength
            } else if (totalBytes + chunk.byteLength > MAX_CACHE_BYTES) {
              chunks.length = 0
              totalBytes = MAX_CACHE_BYTES + 1
            }
            try {
              controller.enqueue(new Uint8Array(chunk))
            } catch {
              // ignore
            }
          })
          child.stdout.on('end', closeOnce)
          child.on('error', (err) =>
            errorOnce(new Error(`FFmpeg unavailable (${ffmpeg}): ${err.message}`))
          )
          child.on('close', (code) => {
            if (!cancelled && code === 0 && totalBytes > 4096 && totalBytes <= MAX_CACHE_BYTES) {
              try {
                diskCache.putAudioBuffer(cacheKey, Buffer.concat(chunks), 'mp3')
              } catch {
                // ignore cache write failure
              }
            }
            chunks.length = 0
            if (code && code !== 0) {
              errorOnce(
                new Error(
                  stderr.trim().toLowerCase().includes('enoent')
                    ? `FFmpeg unavailable (${ffmpeg}): ${stderr.trim()}`
                    : stderr.trim() || `ffmpeg exited ${code}`
                )
              )
            } else {
              closeOnce()
            }
          })
        },
        cancel() {
          kill()
        }
      })
    }, 'audio/mpeg')
  }

  private normalizeScText(value: string): string {
    return String(value ?? '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\b(feat|ft|featuring|prod|remastered|remaster|explicit|official|video|audio|lyrics?)\b\.?/gi, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  }

  private isSnippedRaw(raw: any): boolean {
    if (!raw) return true
    if (String(raw.policy ?? '').toUpperCase() === 'SNIP') return true
    const transcodings = Array.isArray(raw?.media?.transcodings) ? raw.media.transcodings : []
    if (transcodings.length === 0) return true
    return transcodings.every(
      (tr: any) => String(tr?.url ?? '').includes('/preview/') || tr?.snipped === true
    )
  }

  private async findFullSoundCloudAlternative(track: Track, raw: any): Promise<any | null> {
    const cached = this.fullAlternativeCache.get(track.id)
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.raw
    const targetFullMs = Math.max(Number(raw?.full_duration ?? 0), Number(raw?.duration ?? 0))
    const targetSec = targetFullMs > 0 ? targetFullMs / 1000 : track.duration || 0
    const targetTitle = this.normalizeScText(track.title)
    const targetArtist = this.normalizeScText(track.artist)
    const queries = Array.from(
      new Set([`${track.title} ${track.artist}`.trim(), track.title.trim()].filter(Boolean))
    )
    const searchResults = await Promise.all(
      queries.map((q) => this.api('/search/tracks', { q, limit: 12 }).catch(() => null))
    )
    const seen = new Set<string>()
    const candidates: Array<{ raw: any; score: number }> = []
    for (const res of searchResults) {
      for (const cand of Array.isArray(res?.collection) ? res.collection : []) {
        const cid = String(cand?.id ?? '')
        if (!cid || cid === String(track.id) || seen.has(cid)) continue
        seen.add(cid)
        if (String(cand?.policy ?? '').toUpperCase() === 'SNIP') continue
        if (Array.isArray(cand?.media?.transcodings) && this.isSnippedRaw(cand)) continue
        const candTitle = this.normalizeScText(cand?.title ?? '')
        const candFullMs = Math.max(Number(cand?.full_duration ?? 0), Number(cand?.duration ?? 0))
        const candSec = candFullMs / 1000
        if (!candTitle || !targetTitle) continue
        const titleMatch =
          candTitle.includes(targetTitle) ||
          targetTitle.includes(candTitle) ||
          candTitle.endsWith(targetTitle)
        if (!titleMatch) continue
        if (targetSec > 15 && candSec > 15) {
          const tolerance = Math.max(14, targetSec * 0.12)
          if (Math.abs(candSec - targetSec) > tolerance) continue
        }
        const uploader = this.normalizeScText(
          `${cand?.user?.username ?? ''} ${cand?.user?.full_name ?? ''}`
        )
        let score = 0
        if (candTitle === targetTitle) score += 30
        if (targetArtist && uploader && (uploader.includes(targetArtist) || targetArtist.includes(uploader))) {
          score += 40
        }
        score -= Math.min(30, (Math.abs(candSec - targetSec) / Math.max(1, targetSec)) * 80)
        candidates.push({ raw: cand, score })
      }
    }
    candidates.sort((a, b) => b.score - a.score)
    let picked: any | null = null
    // Search results already include media.transcodings in most cases, so avoid
    // extra per-track round-trips; only fetch detail when media is absent.
    for (const candidate of candidates.slice(0, 4)) {
      if (Array.isArray(candidate.raw?.media?.transcodings) && candidate.raw.media.transcodings.length > 0) {
        picked = candidate.raw
        break
      }
      try {
        const detail = await this.api(`/tracks/${encodeURIComponent(String(candidate.raw.id))}`)
        if (!detail || this.isSnippedRaw(detail)) continue
        picked = detail
        break
      } catch {
        // try next candidate
      }
    }
    this.fullAlternativeCache.set(track.id, { at: Date.now(), raw: picked })
    return picked
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    const cid = await this.getClientId()
    if (!cid) {
      return { url: '', actualQuality: requestedQuality, requestedQuality, notice: 'SoundCloud недоступен: не удалось получить client_id' }
    }
    const cacheKey = `audio-v2::soundcloud::${track.id}`
    const cachedAudio = this.ctx.cache.getAudioPath(cacheKey)
    if (cachedAudio) {
      return {
        url: `vinyl-local://audio-cache/${encodeURIComponent(cachedAudio.fileName)}`,
        actualQuality: 'high',
        requestedQuality,
        format: 'mp3'
      }
    }
    let raw = await this.api(`/tracks/${encodeURIComponent(track.id)}`)
    if (!raw) {
      return { url: '', actualQuality: requestedQuality, requestedQuality, notice: 'SoundCloud не вернул данные трека' }
    }
    if (this.isSnippedRaw(raw)) {
      const alt = await this.findFullSoundCloudAlternative(track, raw).catch(() => null)
      if (alt) {
        raw = alt
      } else {
        const loggedIn = await this.hasAccessToken()
        return {
          url: '',
          actualQuality: requestedQuality,
          requestedQuality,
          isPreviewOnly: true,
          unplayablePreview: loggedIn ? 'limited' : 'login',
          notice: loggedIn
            ? 'SoundCloud отдаёт только 30-секундный фрагмент для этого трека'
            : 'Войдите в аккаунт SoundCloud, чтобы прослушать данный трек'
        }
      }
    }
    const transcodings: any[] = Array.isArray(raw?.media?.transcodings) ? raw.media.transcodings : []
    const progressive = transcodings.find((t) => {
      const proto = String(t?.format?.protocol ?? '').toLowerCase()
      const preset = String(t?.preset ?? '').toLowerCase()
      if (String(t?.url ?? '').includes('/preview/')) return false
      return proto === 'progressive' || (!proto.includes('hls') && preset.startsWith('mp3'))
    })
    const authToken = (await this.tokenCandidates())[0]
    const streamHeaders: Record<string, string> = { 'User-Agent': UA }
    if (authToken) streamHeaders.Authorization = `OAuth ${authToken}`
    if (progressive?.url) {
      const res = await fetchJson<any>(`${progressive.url}?client_id=${encodeURIComponent(cid)}`, {
        headers: streamHeaders
      })
      const direct = typeof res?.url === 'string' ? res.url : ''
      if (direct) {
        const proxyUrl = streamProxy.register(
          direct,
          { 'User-Agent': UA },
          'audio/mpeg',
          cacheKey
        )
        const preset = String(progressive.preset ?? '').toLowerCase()
        return {
          url: proxyUrl,
          actualQuality: preset.includes('sq') || preset.includes('160') || requestedQuality === 'high' ? 'high' : 'standard',
          requestedQuality,
          format: 'mp3'
        }
      }
    }

    // HLS-only track: stream MP3 through ffmpeg instead of waiting for the whole
    // track to transcode in memory, so playback starts immediately.
    const list = Array.isArray(raw?.media?.transcodings) ? raw.media.transcodings : []
    const hlsCand =
      list.find(
        (t: any) =>
          /aac_160k|abr_sq/.test(String(t?.preset ?? '')) &&
          !String(t?.url ?? '').includes('/preview/')
      ) ||
      list.find(
        (t: any) =>
          String(t?.format?.protocol ?? '').includes('hls') &&
          !String(t?.format?.protocol ?? '').includes('encrypted') &&
          !String(t?.url ?? '').includes('/preview/')
      )
    if (hlsCand?.url) {
      const resolved = await fetchJson<any>(`${hlsCand.url}?client_id=${cid}`, {
        headers: streamHeaders
      })
      const hlsUrl = typeof resolved?.url === 'string' ? resolved.url : ''
      if (hlsUrl) {
        const ffmpegPath = resolveFfmpegPath()
        if (!isFfmpegReady(ffmpegPath)) {
          return {
            url: '',
            actualQuality: requestedQuality,
            requestedQuality,
            notice: 'FFmpeg не найден на этом компьютере — переустановите Vinyl или установите FFmpeg'
          }
        }
        return {
          url: this.createHlsLiveStreamUrl(hlsUrl, cacheKey, ffmpegPath),
          actualQuality: 'high',
          requestedQuality,
          format: 'mp3'
        }
      }
    }
    return {
      url: '',
      actualQuality: requestedQuality,
      requestedQuality,
      notice: 'SoundCloud не отдал доступный аудиопоток для этого трека — попробуйте найти его в другом источнике'
    }
  }

  async getLyricsPrefetchTracks(): Promise<Track[]> {
    const profile = await this.authenticatedProfile()
    if (!profile) return []
    const tracks = await this.ownLibraryTracks(profile.userId).catch(() => [] as Track[])
    const playlists = await this.getPlaylists().catch(() => [] as Playlist[])
    const lists = await Promise.all(
      playlists.slice(0, 16).map((playlist) =>
        this.getPlaylistTracks(playlist.id).catch(() => [] as Track[])
      )
    )
    for (const list of lists) if (list.length > 0) tracks.push(...list)
    return tracks
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    return fetchLrclibLyrics(track)
  }

  async getArtistDetail(artistName: string, hintId?: string): Promise<ArtistDetail | null> {
    const clean = artistName.trim()
    if (!clean) return null
    const qLower = clean.toLowerCase()
    const qTokens = qLower.split(/\s+/).filter((w) => w.length > 2)

    const [usersRes, srTracks, srPlaylists] = await Promise.all([
      this.api('/search/users', { q: clean, limit: 5 }).catch(() => null),
      this.api('/search/tracks', { q: clean, limit: 50 }).catch(() => null),
      this.api('/search/playlists', { q: clean, limit: 30 }).catch(() => null)
    ])
    const users: any[] = Array.isArray(usersRes?.collection) ? usersRes.collection : []
    const exactUser = users.find(
      (u: any) =>
        String(u?.username ?? '').toLowerCase() === qLower ||
        String(u?.full_name ?? '').toLowerCase() === qLower
    )
    let user: any = exactUser ?? users[0] ?? null
    let uid = String(hintId || user?.id || '')
    if (uid && !user) {
      user = await this.api(`/users/${encodeURIComponent(uid)}`).catch(() => null)
    }
    let ownTracks: Track[] = []
    let userPlaylists: any[] = []
    if (uid) {
      try {
        const [uTracks, uPl] = await Promise.all([
          this.api(`/users/${encodeURIComponent(uid)}/tracks`, { limit: 50 }).catch(() => null),
          this.api(`/users/${encodeURIComponent(uid)}/playlists`, { limit: 50 }).catch(() => null)
        ])
        ownTracks = (Array.isArray(uTracks?.collection) ? uTracks.collection : [])
          .filter((t: any) => t?.id)
          .map(mapTrack)
        userPlaylists = Array.isArray(uPl?.collection) ? uPl.collection : []
      } catch {
        // ignore
      }
    }

    const matchesArtist = (value: string): boolean => {
      const s = String(value || '').toLowerCase()
      if (!s) return false
      if (s.includes(qLower)) return true
      return qTokens.length > 0 && qTokens.every((w) => s.includes(w))
    }
    // Keep community uploads and niche edits too: match either uploader or title/description.
    const searchTracks: Track[] = (Array.isArray(srTracks?.collection) ? srTracks.collection : [])
      .filter((t: any) => t?.id)
      .map(mapTrack)
      .filter((t: Track) => matchesArtist(t.artist) || matchesArtist(t.title))
    const seenTrackIds = new Set<string>()
    const hotTracks: Track[] = []
    for (const track of [...ownTracks, ...searchTracks]) {
      if (seenTrackIds.has(track.id)) continue
      seenTrackIds.add(track.id)
      hotTracks.push(track)
      if (hotTracks.length >= 80) break
    }

    const rawPlaylists: any[] = [...userPlaylists]
    const searchPlaylists = Array.isArray(srPlaylists?.collection) ? srPlaylists.collection : []
    for (const p of searchPlaylists) {
      if (!p?.id) continue
      const text = `${p?.title ?? ''} ${p?.user?.username ?? ''} ${p?.user?.full_name ?? ''} ${p?.description ?? ''}`
      if (matchesArtist(text)) rawPlaylists.push(p)
    }
    const seenPlaylistIds = new Set<string>()
    const albums: Album[] = []
    for (const raw of rawPlaylists) {
      if (!raw?.id) continue
      const pid = String(raw.id)
      if (seenPlaylistIds.has(pid)) continue
      seenPlaylistIds.add(pid)
      const p = mapPlaylist(raw)
      albums.push(
        makeAlbum('soundcloud', {
          id: `sc-playlist-${p.id}`,
          title: p.title,
          artist: p.creator ?? 'SoundCloud',
          coverUrl: p.coverUrl,
          trackCount: p.trackCount,
          tracklistComplete: true,
          extra: { soundcloudPlaylist: p.id }
        })
      )
      if (albums.length >= 30) break
    }

    if (!user && hotTracks.length === 0 && albums.length === 0) return null
    return {
      id: uid || `soundcloud-${clean}`,
      source: 'soundcloud',
      name: String(user?.full_name || user?.username || clean),
      avatarUrl: user?.avatar_url ? String(user.avatar_url) : hotTracks[0]?.coverUrl,
      bio: String(user?.description ?? ''),
      hotTracks,
      albums
    }
  }

  async getExploreFeed(): Promise<ExploreFeed> {
    const profile = await this.authenticatedProfile()
    if (profile) {
      const own = await this.ownLibraryTracks(profile.userId)
      if (own.length > 0) return buildExploreFeed('soundcloud', own, await this.getPlaylists())
    }
    const tracks = await this.getChartTracks(30)
    return buildExploreFeed('soundcloud', tracks, await this.getPlaylists())
  }
}
