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
import { streamProxy } from '../protocol/streamProxy'
import { applyCurrentProxyToSession } from '../networkProxy'
import { buildExploreFeed, makeAlbum, shelfFromTracks } from './helpers'
import { fetchLrclibLyrics } from './sharedLyrics'
import type { OnlineMusicProvider, ProviderContext } from './types'

const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
const VK_MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36'
const VK_LOGIN_PARTITION = 'persist:vk-login'
const VK_URLS = ['https://vk.ru/al_audio.php', 'https://vk.com/al_audio.php']
const IMAGE_RE = /\.(?:jpe?g|png|webp|gif)(?:\?|$)/i
const VK_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN0PQRSTUVWXYZO123456789+/='

interface VkCredentialData {
  userId: string
  cookieHeader: string
}

interface VkTuple {
  audioId: number
  ownerId: number
  title: string
  artist: string
  duration: number
  urlHash: string
  covers: string
}

function extractJsonObject(body: string): any | null {
  const marker = body.indexOf('<!json>')
  let text = marker >= 0 ? body.slice(marker + 7) : body
  text = text.trim()
  const start = text.indexOf('{')
  if (start < 0) return null
  let depth = 0
  let inString = false
  let escape = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escape) escape = false
      else if (ch === '\\') escape = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) {
        const candidate = text.slice(start, i + 1)
        try {
          return JSON.parse(candidate)
        } catch {
          return null
        }
      }
    }
  }
  return null
}

function parseRecentSection(body: string): { errorCode: number; tuples: VkTuple[] } {
  const root = extractJsonObject(body)
  const tuples: VkTuple[] = []
  if (!root || !Array.isArray(root.payload) || root.payload.length < 2) {
    return { errorCode: 0, tuples }
  }
  const status = root.payload[0]
  const errorCode = typeof status === 'number' ? status : Number(status) || 0
  if (errorCode !== 0) return { errorCode, tuples }
  const data = root.payload[1]
  if (!Array.isArray(data)) return { errorCode, tuples }
  for (const section of data) {
    if (!section || !Array.isArray(section.list)) continue
    for (const tuple of section.list) {
      if (!Array.isArray(tuple) || tuple.length < 6) continue
      const audioId = Number(tuple[0]) || 0
      const ownerId = Number(tuple[1]) || 0
      const title = typeof tuple[3] === 'string' ? tuple[3] : ''
      const artist = typeof tuple[4] === 'string' ? tuple[4] : ''
      const duration = Number(tuple[5]) || 0
      const urlHash = tuple.length > 13 && typeof tuple[13] === 'string' ? tuple[13] : ''
      const covers = tuple.length > 14 && typeof tuple[14] === 'string' ? tuple[14] : ''
      if (!audioId || !title) continue
      tuples.push({ audioId, ownerId, title, artist, duration, urlHash, covers })
    }
  }
  return { errorCode, tuples }
}

function mapTuple(t: VkTuple): Track {
  const cover = String(t.covers || '')
    .split(',')
    .map((x) => x.trim())
    .find((x) => /^https?:\/\//i.test(x))
  return {
    id: `${t.ownerId}_${t.audioId}`,
    source: 'vk',
    title: t.title || 'Неизвестный трек',
    artist: t.artist || 'VK Music',
    albumId: `vk-user-${t.ownerId}`,
    albumTitle: 'VK Music',
    duration: Math.max(0, Math.round(t.duration)),
    coverUrl: cover,
    extra: { ownerId: String(t.ownerId), audioId: String(t.audioId), urlHash: t.urlHash }
  }
}

function collectReloadTracks(root: any): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (node: any): void => {
    if (Array.isArray(node)) {
      if (
        node.length >= 8 &&
        typeof node[0] === 'number' &&
        Number.isInteger(node[0]) &&
        node[0] > 0 &&
        typeof node[1] === 'number' &&
        Number.isInteger(node[1]) &&
        node[1] !== 0
      ) {
        const id = `${node[1]}_${node[0]}`
        const urls = node.filter((x: any) => typeof x === 'string' && /^https?:\/\//i.test(x))
        const stream = urls.find((u: string) => !IMAGE_RE.test(u))
        if (stream) out.set(id, stream)
      }
      for (const item of node) walk(item)
    } else if (node && typeof node === 'object') {
      for (const k of Object.keys(node)) walk(node[k])
    }
  }
  walk(root)
  return out
}

function vkBase64Decode(input: string): string {
  let x = 0
  let p = 0
  let out = ''
  for (const ch of input) {
    const idx = VK_ALPHABET.indexOf(ch)
    if (idx < 0) continue
    if (p % 4 !== 0) x = 64 * x + idx
    else x = idx
    if (p % 4 !== 0) out += String.fromCharCode(255 & (x >> ((-2 * (p + 1)) & 6)))
    p++
  }
  return out
}

function toBigInt(value: string): bigint {
  try {
    return BigInt(value)
  } catch {
    return 0n
  }
}

function shuffleVk(text: string, seed: bigint): string {
  const chars = text.split('')
  const len = chars.length
  if (len === 0 || seed === 0n) return text
  let i = seed < 0n ? -seed : seed
  for (let o = len - 1; o >= 0; o--) {
    i = (BigInt(len * (o + 1)) ^ (i + BigInt(o))) % BigInt(len)
    if (i < 0n) i = -i
    const idx = Number(i)
    const tmp = chars[idx]
    chars[idx] = chars[o]
    chars[o] = tmp
  }
  return chars.join('')
}

function decodeVkUrl(value: string, vkUserId: string): string {
  try {
    const marker = '?extra='
    const i = value.indexOf(marker)
    if (i < 0) return value
    const tag = value.slice(i + marker.length).split('#')
    let current = vkBase64Decode(tag[0])
    const funcs = tag.length > 1 && tag[1] ? vkBase64Decode(tag[1]) : ''
    if (!funcs) return current
    const specs = funcs.split('\t')
    for (let f = specs.length - 1; f >= 0; f--) {
      const parts = specs[f].split('\v')
      const fname = parts[0]
      if (fname === 'v') current = current.split('').reverse().join('')
      else if (fname === 'r' && parts.length > 1) {
        const x = Number(parts[1]) || 0
        const doubled = VK_ALPHABET + VK_ALPHABET
        const chars = current.split('')
        for (let j = chars.length - 1; j >= 0; j--) {
          const idx = doubled.indexOf(chars[j])
          if (idx < 0) continue
          let pos = idx - x
          if (pos < 0) pos += doubled.length
          chars[j] = pos < doubled.length ? doubled[pos] : doubled[pos % doubled.length]
        }
        current = chars.join('')
      } else if (fname === 's' && parts.length > 1) {
        current = shuffleVk(current, toBigInt(parts[1]))
      } else if (fname === 'i' && parts.length > 1) {
        current = shuffleVk(current, toBigInt(vkUserId) ^ toBigInt(parts[1]))
      } else if (fname === 'x' && parts.length > 1) {
        const k = parts[1].charCodeAt(0) || 0
        current = current
          .split('')
          .map((ch) => String.fromCharCode(ch.charCodeAt(0) ^ k))
          .join('')
      }
    }
    return current.startsWith('http') ? current : value
  } catch {
    return value
  }
}

export class VkMusicProvider implements OnlineMusicProvider {
  readonly source = 'vk' as const
  private readonly ctx: ProviderContext
  private loginInFlight: Promise<AuthStatus> | null = null
  private shelfCache: { at: number; tracks: Track[] } | null = null

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
  }

  private credential(): VkCredentialData | null {
    const cred = this.ctx.vault.get('vk')
    if (!cred?.cookie) return null
    let userId = cred.profile?.userId
    if (cred.token?.startsWith('{')) {
      try {
        const parsed = JSON.parse(cred.token) as { userId?: string }
        if (parsed.userId) userId = parsed.userId
      } catch {
        // ignore
      }
    }
    if (!userId) return null
    return { userId: String(userId), cookieHeader: cred.cookie }
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cred = this.credential()
    if (cred) {
      const stored = this.ctx.vault.get('vk')
      return {
        source: 'vk',
        loggedIn: true,
        profile: {
          userId: cred.userId,
          nickname: stored?.profile?.nickname || 'VK Music',
          ...(stored?.profile?.avatarUrl ? { avatarUrl: stored.profile.avatarUrl } : {})
        },
        loginMethod: 'web-fallback',
        updatedAt: stored?.updatedAt ?? Date.now()
      }
    }
    return {
      source: 'vk',
      loggedIn: false,
      profile: { userId: 'vk', nickname: 'VK Music' },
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
    const ses = session.fromPartition(VK_LOGIN_PARTITION)
    await applyCurrentProxyToSession(ses).catch(() => {})
    await ses.clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers'] }).catch(() => {})
    // VK blocks its embedded/mobile login flow with "Вход не завершён". Use the normal
    // desktop login page and a desktop Chromium UA for every window in this partition.
    try {
      ses.setUserAgent(UA, 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7')
    } catch {
      // ignore
    }
    const parent = this.ctx.getMainWindow()
    const win = new BrowserWindow({
      width: 560,
      height: 760,
      minWidth: 460,
      minHeight: 620,
      parent: parent ?? undefined,
      modal: Boolean(parent),
      show: false,
      autoHideMenuBar: true,
      title: 'VK Music — Vinyl',
      backgroundColor: '#111317',
      webPreferences: {
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    })
    try {
      win.webContents.setUserAgent(UA)
    } catch {
      // ignore
    }
    win.once('ready-to-show', () => win.show())
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (!/^https?:\/\//i.test(url)) return { action: 'deny' }
      // VK ID / OAuth often opens a child window. Let it open as a real child in the
      // same session so the login flow keeps its opener and completes normally.
      if (/vk\.(com|ru)|id\.vk\.com|vk\.id/i.test(url)) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 520,
            height: 700,
            parent: win,
            autoHideMenuBar: true,
            backgroundColor: '#111317',
            webPreferences: {
              session: ses,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: false
            }
          }
        }
      }
      void win.loadURL(url).catch(() => {})
      return { action: 'deny' }
    })
    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
      // -3 (ERR_ABORTED) is a normal redirect from vk.com to vk.ru.
      if (errorCode !== -3) {
        console.warn('[vk-login] load failed', errorCode, errorDescription, validatedURL)
      }
    })
    await win.loadURL('https://vk.com/login').catch(() => {})

    return new Promise<AuthStatus>((resolve) => {
      let settled = false
      let busy = false
      let timer: ReturnType<typeof setInterval> | null = null
      let timeout: ReturnType<typeof setTimeout> | null = null

      const finish = async (data?: VkCredentialData, cookies?: Electron.Cookie[]): Promise<void> => {
        if (settled) return
        settled = true
        if (timer) clearInterval(timer)
        if (timeout) clearTimeout(timeout)
        try {
          if (!win.isDestroyed()) win.close()
        } catch {
          // ignore
        }
        if (!data) {
          resolve(await this.getAuthStatus())
          return
        }
        const profile = { userId: data.userId, nickname: 'VK Music' }
        this.ctx.vault.set({
          source: 'vk',
          cookie: data.cookieHeader,
          token: JSON.stringify({ userId: data.userId }),
          profile,
          loginMethod: 'web-fallback',
          updatedAt: Date.now()
        })
        this.shelfCache = null
        this.ctx.emitLibraryChanged('vk')
        resolve(await this.getAuthStatus())
      }

      const check = async (): Promise<void> => {
        if (settled || busy) return
        const cookies = await ses.cookies.get({}).catch(() => [])
        const vkCookies = cookies.filter(
          (c) => ((c.domain || '').includes('vk.com') || (c.domain || '').includes('vk.ru')) && c.name && c.value
        )
        const hasSession = vkCookies.some((c) =>
          ['remixsid', 'remixnsid', 'remixuser', 'vk_ref', 'remixsid_new', 'remixsid6'].includes(c.name)
        )
        if (!hasSession) return
        busy = true
        try {
          const cookieHeader = vkCookies.map((c) => `${c.name}=${c.value}`).join('; ')
          const htmlUrls = [
            'https://vk.com/audio',
            'https://vk.ru/audio',
            'https://m.vk.com/audio'
          ]
          for (const u of htmlUrls) {
            const res = await fetch(u, {
              headers: {
                'User-Agent': UA,
                Cookie: cookieHeader,
                'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7'
              }
            }).catch(() => null)
            if (!res || !res.ok) continue
            const html = await res.text().catch(() => '')
            const patterns = [
              /"user_id"\s*:\s*(\d+)/,
              /"uid"\s*:\s*(\d+)/,
              /href="\/id(\d+)/,
              /data-user-id="(\d+)"/
            ]
            let userId = ''
            for (const pattern of patterns) {
              const m = html.match(pattern)
              if (m?.[1] && m[1] !== '0') {
                userId = m[1]
                break
              }
            }
            if (userId) {
              await finish({ userId, cookieHeader }, vkCookies)
              return
            }
          }
        } finally {
          busy = false
        }
      }

      timer = setInterval(() => {
        void check()
      }, 1000)
      timeout = setTimeout(() => {
        void finish()
      }, 5 * 60 * 1000)
      win.on('closed', () => {
        void finish()
      })
      void check()
    })
  }

  async logout(): Promise<void> {
    this.shelfCache = null
    this.ctx.vault.delete('vk')
    await session
      .fromPartition(VK_LOGIN_PARTITION)
      .clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers'] })
      .catch(() => {})
    this.ctx.emitLibraryChanged('vk')
  }

  private async postAlAudio(
    cookieHeader: string,
    params: Record<string, string>
  ): Promise<string> {
    const body = new URLSearchParams(params)
    for (const url of VK_URLS) {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'User-Agent': VK_MOBILE_UA,
          Cookie: cookieHeader,
          'X-Requested-With': 'com.vkontakte.android',
          Referer: 'https://vk.com/audio',
          'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: body.toString()
      }).catch(() => null)
      if (!res || !res.ok) continue
      const text = await res.text().catch(() => '')
      if (text.includes('<!json>')) return text
    }
    return ''
  }

  private async loadOwnTracks(force = false): Promise<Track[]> {
    const cred = this.credential()
    if (!cred) return []
    if (!force && this.shelfCache && Date.now() - this.shelfCache.at < 5 * 60 * 1000) {
      return this.shelfCache.tracks
    }
    const tracks: Track[] = []
    const seen = new Set<string>()
    for (let offset = 0; offset < 150; offset += 50) {
      const body = await this.postAlAudio(cred.cookieHeader, {
        act: 'load_section',
        al: '1',
        claim: '0',
        offset: String(offset),
        owner_id: cred.userId,
        type: 'recent',
        utf8: '1'
      })
      if (!body) break
      const parsed = parseRecentSection(body)
      if (parsed.errorCode !== 0) break
      if (parsed.tuples.length === 0) break
      for (const tuple of parsed.tuples) {
        const track = mapTuple(tuple)
        if (!seen.has(track.id)) {
          seen.add(track.id)
          tracks.push(track)
        }
      }
      if (parsed.tuples.length < 50) break
    }
    this.shelfCache = { at: Date.now(), tracks }
    return tracks
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    const tracks = await this.loadOwnTracks(false)
    return shelfFromTracks('vk', tracks)
  }

  async getPlaylists(): Promise<Playlist[]> {
    return []
  }

  async getAlbumDetail(albumId: string): Promise<Album | null> {
    if (!albumId.startsWith('vk-user-')) return null
    const tracks = await this.loadOwnTracks()
    if (tracks.length === 0) return null
    return {
      ...makeAlbum('vk', {
        id: albumId,
        title: 'Моя музыка VK',
        artist: 'VK Music',
        coverUrl: tracks[0]?.coverUrl,
        trackCount: tracks.length
      }),
      tracks
    }
  }

  async getPlaylistTracks(): Promise<Track[]> {
    return []
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim().toLowerCase()
    if (!q) return { source: 'vk', keyword: '', tracks: [], albums: [], artists: [], playlists: [] }
    const own = await this.loadOwnTracks()
    const tracks = own
      .filter((t) => `${t.title} ${t.artist}`.toLowerCase().includes(q))
      .slice(0, 50)
    return { source: 'vk', keyword: keyword.trim(), tracks, albums: [], artists: [], playlists: [] }
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    const cred = this.credential()
    if (!cred) {
      return {
        url: '',
        actualQuality: requestedQuality,
        requestedQuality,
        notice: 'Войдите в аккаунт VK Music, чтобы слушать музыку'
      }
    }
    const body = await this.postAlAudio(cred.cookieHeader, {
      act: 'reload_audio',
      al: '1',
      ids: track.id
    })
    if (!body) {
      return {
        url: '',
        actualQuality: requestedQuality,
        requestedQuality,
        notice: 'VK Music не вернул ссылку на аудиопоток'
      }
    }
    const root = extractJsonObject(body)
    const found = root ? collectReloadTracks(root).get(track.id) : undefined
    let direct = found || ''
    if (!direct) {
      const m = body.match(/https?:\/\/[^"'\\\s]+(?:mp3|m3u8)[^"'\\\s]*/i)
      if (m) direct = m[0].replace(/\\\//g, '/')
    }
    if (!direct) {
      return {
        url: '',
        actualQuality: requestedQuality,
        requestedQuality,
        notice: 'VK Music не отдал доступный аудиопоток для этого трека'
      }
    }
    const ownerId = String(track.extra?.ownerId || track.id.split('_')[0] || cred.userId)
    if (direct.includes('audio_api_unavailable')) direct = decodeVkUrl(direct, ownerId)
    if (!/^https?:\/\//i.test(direct)) {
      return {
        url: '',
        actualQuality: requestedQuality,
        requestedQuality,
        notice: 'Не удалось декодировать ссылку VK Music'
      }
    }
    const proxyUrl = streamProxy.register(direct, { 'User-Agent': VK_MOBILE_UA, Referer: 'https://vk.com/' }, 'audio/mpeg', `audio-v2::vk::${track.id}`)
    return {
      url: proxyUrl,
      actualQuality: 'high',
      requestedQuality,
      format: 'mp3'
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    return fetchLrclibLyrics(track)
  }

  async getArtistDetail(artistName: string): Promise<ArtistDetail | null> {
    const own = await this.loadOwnTracks()
    const hotTracks = own.filter((t) => t.artist.toLowerCase().includes(artistName.toLowerCase())).slice(0, 20)
    if (hotTracks.length === 0) return null
    return {
      id: artistName,
      source: 'vk',
      name: artistName,
      bio: '',
      hotTracks,
      albums: []
    }
  }

  async getExploreFeed(): Promise<ExploreFeed> {
    const tracks = await this.loadOwnTracks()
    return buildExploreFeed('vk', tracks)
  }
}
