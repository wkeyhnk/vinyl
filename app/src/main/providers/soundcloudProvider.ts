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
import { execFile } from 'child_process'
import { streamProxy } from '../protocol/streamProxy'
import { buildExploreFeed, fetchJson, makeAlbum, shelfFromTracks } from './helpers'
import { fetchLrclibLyrics } from './sharedLyrics'
import type { OnlineMusicProvider, ProviderContext } from './types'

const API = 'https://api-v2.soundcloud.com'
const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'

function artwork(raw: any, size = 't500x500'): string | undefined {
  const url = raw?.artwork_url || raw?.avatar_url || raw?.user?.avatar_url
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
    duration: Math.round(Number(raw?.duration ?? raw?.full_duration ?? 0) / 1000),
    year: raw?.created_at ? new Date(raw.created_at).getFullYear() || undefined : undefined,
    genre: raw?.genre ? String(raw.genre) : undefined,
    coverUrl: artwork(raw),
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

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
  }

  private async getClientId(force = false): Promise<string> {
    if (!force && this.clientIdCache && Date.now() - this.clientIdFetchedAt < 6 * 3600 * 1000) {
      return this.clientIdCache
    }
    const res = await fetch('https://m.soundcloud.com/', { headers: { 'User-Agent': UA } }).catch(() => null)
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

  private async api(path: string, params: Record<string, string | number> = {}, retried = false): Promise<any> {
    const cid = await this.getClientId()
    if (!cid) return null
    const qs = new URLSearchParams({ client_id: cid, ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) })
    const res = await fetch(`${API}${path}?${qs.toString()}`, { headers: { 'User-Agent': UA } }).catch(() => null)
    if (!res) return null
    if ((res.status === 401 || res.status === 403) && !retried) {
      this.clientIdCache = ''
      await this.getClientId(true)
      return this.api(path, params, true)
    }
    if (!res.ok) return null
    return res.json().catch(() => null)
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cid = await this.getClientId()
    return {
      source: 'soundcloud',
      loggedIn: Boolean(cid),
      profile: { userId: 'soundcloud', nickname: 'SoundCloud' },
      loginMethod: 'anonymous',
      updatedAt: Date.now()
    }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    return this.getAuthStatus()
  }

  async logout(): Promise<void> {
    this.clientIdCache = ''
    this.clientIdFetchedAt = 0
    this.ctx.emitLibraryChanged('soundcloud')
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
    const tracks = await this.getChartTracks(30)
    return shelfFromTracks('soundcloud', tracks)
  }

  async getPlaylists(): Promise<Playlist[]> {
    const res = await this.api('/search/playlists', { q: 'hip hop', limit: 12 })
    const list: any[] = Array.isArray(res?.collection) ? res.collection : []
    return list.filter((p) => p?.id).map(mapPlaylist)
  }

  async getAlbumDetail(albumId: string): Promise<Album | null> {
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
    const data = await this.api(`/playlists/${encodeURIComponent(playlistId)}`)
    const list: any[] = Array.isArray(data?.tracks) ? data.tracks : []
    return list.filter((t) => t?.id).map(mapTrack)
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim()
    if (!q) return { source: 'soundcloud', keyword: '', tracks: [], albums: [], artists: [], playlists: [] }
    const [tracksRes, playlistsRes] = await Promise.all([
      this.api('/search/tracks', { q, limit: 30 }),
      this.api('/search/playlists', { q, limit: 10 })
    ])
    const tracks: Track[] = (Array.isArray(tracksRes?.collection) ? tracksRes.collection : [])
      .filter((t: any) => t?.id)
      .map(mapTrack)
    const playlists: Playlist[] = (Array.isArray(playlistsRes?.collection) ? playlistsRes.collection : [])
      .filter((p: any) => p?.id)
      .map(mapPlaylist)
    return { source: 'soundcloud', keyword: q, tracks, albums: [], artists: [], playlists }
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    const cid = await this.getClientId()
    if (!cid) {
      return { url: '', actualQuality: requestedQuality, requestedQuality, notice: 'SoundCloud недоступен: не удалось получить client_id' }
    }
    const raw = await this.api(`/tracks/${encodeURIComponent(track.id)}`)
    const transcodings: any[] = Array.isArray(raw?.media?.transcodings) ? raw.media.transcodings : []
    const progressive = transcodings.find((t) => {
      const proto = String(t?.format?.protocol ?? '').toLowerCase()
      const preset = String(t?.preset ?? '').toLowerCase()
      return proto === 'progressive' || (!proto.includes('hls') && preset.startsWith('mp3'))
    })
    if (progressive?.url) {
      const res = await fetchJson<any>(`${progressive.url}?client_id=${encodeURIComponent(cid)}`, {
        headers: { 'User-Agent': UA }
      })
      const direct = typeof res?.url === 'string' ? res.url : ''
      if (direct) {
        const proxyUrl = streamProxy.register(direct, { 'User-Agent': UA }, 'audio/mpeg')
        const preset = String(progressive.preset ?? '').toLowerCase()
        return {
          url: proxyUrl,
          actualQuality: preset.includes('sq') || preset.includes('160') || requestedQuality === 'high' ? 'high' : 'standard',
          requestedQuality,
          format: 'mp3'
        }
      }
    }

    // HLS-only track: transcode the SoundCloud HLS stream to MP3 in memory via ffmpeg.
    const hlsCand =
      transcodings.find((t) => /aac_160k|abr_sq/.test(String(t?.preset ?? ''))) ||
      transcodings.find((t) => String(t?.format?.protocol ?? '').includes('hls') && !String(t?.format?.protocol ?? '').includes('encrypted'))
    if (hlsCand?.url) {
      const resolved = await fetchJson<any>(`${hlsCand.url}?client_id=${encodeURIComponent(cid)}`, {
        headers: { 'User-Agent': UA }
      })
      const hlsUrl = typeof resolved?.url === 'string' ? resolved.url : ''
      if (hlsUrl) {
        try {
          const buf = await new Promise<Buffer>((resolve, reject) => {
            execFile(
              process.env.VINYL_FFMPEG_PATH || 'ffmpeg',
              ['-v', 'error', '-user_agent', UA, '-i', hlsUrl, '-vn', '-f', 'mp3', '-b:a', '192k', 'pipe:1'],
              { maxBuffer: 80 * 1024 * 1024, timeout: 180000, encoding: 'buffer' },
              (err, stdout) => {
                if (err) reject(err)
                else resolve(Buffer.from(stdout))
              }
            )
          })
          if (buf.length > 4096) {
            const proxyUrl = streamProxy.registerBuffer(buf, 'audio/mpeg')
            return {
              url: proxyUrl,
              actualQuality: 'high',
              requestedQuality,
              format: 'mp3'
            }
          }
        } catch {
          // fall through to notice below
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

  async getLyrics(track: Track): Promise<LyricResult> {
    return fetchLrclibLyrics(track)
  }

  async getArtistDetail(artistName: string, hintId?: string): Promise<ArtistDetail | null> {
    let uid = hintId || ''
    let name = artistName
    let avatarUrl: string | undefined
    if (!uid) {
      const res = await this.api('/search/users', { q: artistName, limit: 3 })
      const user = Array.isArray(res?.collection) ? res.collection[0] : null
      if (!user?.id) return null
      uid = String(user.id)
      name = String(user.username ?? artistName)
      avatarUrl = String(user.avatar_url ?? '') || undefined
    }
    const [user, tracksRes] = await Promise.all([
      this.api(`/users/${encodeURIComponent(uid)}`),
      this.api(`/users/${encodeURIComponent(uid)}/tracks`, { limit: 20 })
    ])
    if (user?.username) name = String(user.username)
    if (user?.avatar_url) avatarUrl = String(user.avatar_url)
    const hotTracks: Track[] = (Array.isArray(tracksRes?.collection) ? tracksRes.collection : [])
      .filter((t: any) => t?.id)
      .map(mapTrack)
    return {
      id: uid,
      source: 'soundcloud',
      name,
      avatarUrl,
      bio: String(user?.description ?? ''),
      hotTracks,
      albums: []
    }
  }

  async getExploreFeed(): Promise<ExploreFeed> {
    const tracks = await this.getChartTracks(30)
    return buildExploreFeed('soundcloud', tracks, await this.getPlaylists())
  }
}
