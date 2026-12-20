import { execFile } from 'child_process'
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
import { streamProxy } from '../protocol/streamProxy'
import { buildExploreFeed, fetchJson, shelfFromTracks } from './helpers'
import { fetchLrclibLyrics } from './sharedLyrics'
import type { OnlineMusicProvider, ProviderContext } from './types'

const YT_DLP = process.env.VINYL_YTDLP_PATH || 'yt-dlp'
const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'

function runYtDlp(args: string[], timeoutMs = 45000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      YT_DLP,
      args,
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, encoding: 'utf-8' },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(String(stderr || err.message || 'yt-dlp error').trim().slice(0, 300)))
          return
        }
        resolve(String(stdout || ''))
      }
    )
  })
}

function cleanTitle(title: string): string {
  return title
    .replace(/\((?:official\s+)?(?:music\s+)?video\)/gi, '')
    .replace(/\((?:official\s+)?(?:lyrics?|audio)(?:\s+video)?\)/gi, '')
    .replace(/\[(?:official\s+)?(?:music\s+)?video\]/gi, '')
    .replace(/\[(?:official\s+)?(?:lyrics?|audio)(?:\s+video)?\]/gi, '')
    .replace(/\s*[-–—|]\s*(?:official\s+)?(?:music\s+)?video\s*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function mapEntry(entry: any): Track {
  const id = String(entry?.id ?? '')
  const channel = String(entry?.channel ?? entry?.uploader ?? entry?.playlist_uploader ?? 'YouTube')
  const channelId = String(entry?.channel_id ?? entry?.uploader_id ?? channel)
  return {
    id,
    source: 'youtube',
    title: String(entry?.title ?? 'Неизвестный трек'),
    artist: channel,
    albumId: `yt-channel-${channelId}`,
    albumTitle: channel,
    duration: Math.round(Number(entry?.duration ?? 0)),
    coverUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    extra: {
      channelId,
      webUrl: String(entry?.url ?? `https://www.youtube.com/watch?v=${id}`)
    }
  }
}

export class YouTubeProvider implements OnlineMusicProvider {
  readonly source = 'youtube' as const
  private readonly ctx: ProviderContext
  private available: boolean | null = null

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
  }

  private async checkAvailable(): Promise<boolean> {
    if (this.available !== null) return this.available
    try {
      await runYtDlp(['--version'], 6000)
      this.available = true
    } catch {
      this.available = false
    }
    return this.available
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const ok = await this.checkAvailable()
    return {
      source: 'youtube',
      loggedIn: ok,
      profile: { userId: 'youtube', nickname: ok ? 'YouTube' : 'yt-dlp не найден' },
      loginMethod: 'anonymous',
      updatedAt: Date.now()
    }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    return this.getAuthStatus()
  }

  async logout(): Promise<void> {
    this.ctx.emitLibraryChanged('youtube')
  }

  private async searchRaw(query: string, limit: number): Promise<any[]> {
    if (!(await this.checkAvailable())) return []
    try {
      const out = await runYtDlp([
        '--flat-playlist',
        '-J',
        '--no-warnings',
        '--skip-download',
        `ytsearch${limit}:${query}`
      ])
      const parsed = JSON.parse(out) as { entries?: any[] }
      return Array.isArray(parsed?.entries) ? parsed.entries : []
    } catch {
      return []
    }
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    const entries = await this.searchRaw('popular music hits', 20)
    const tracks = entries.map(mapEntry).filter((t) => t.id)
    return shelfFromTracks('youtube', tracks)
  }

  async getPlaylists(): Promise<Playlist[]> {
    return []
  }

  async getAlbumDetail(albumId: string): Promise<Album | null> {
    if (!albumId.startsWith('yt-channel-')) return null
    const channelId = albumId.slice('yt-channel-'.length)
    if (!channelId) return null
    const entries = await this.searchRaw(channelId, 20)
    const tracks = entries.map(mapEntry).filter((t) => t.id)
    if (tracks.length === 0) return null
    return {
      id: albumId,
      source: 'youtube',
      title: tracks[0].albumTitle,
      artist: tracks[0].artist,
      coverUrl: tracks[0].coverUrl,
      trackCount: tracks.length,
      totalPlayCount: 0,
      collectedTrackCount: 0,
      tracks
    }
  }

  async getPlaylistTracks(): Promise<Track[]> {
    return []
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim()
    if (!q) return { source: 'youtube', keyword: '', tracks: [], albums: [], artists: [], playlists: [] }
    const entries = await this.searchRaw(q, 24)
    const tracks = entries.map(mapEntry).filter((t) => t.id)
    return { source: 'youtube', keyword: q, tracks, albums: [], artists: [], playlists: [] }
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    if (!(await this.checkAvailable())) {
      return {
        url: '',
        actualQuality: requestedQuality,
        requestedQuality,
        notice: 'Для YouTube нужен установленный yt-dlp (пакет yt-dlp)'
      }
    }
    try {
      const out = await runYtDlp(
        [
          '-g',
          '--no-playlist',
          '--no-warnings',
          '-f',
          'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio',
          `https://www.youtube.com/watch?v=${encodeURIComponent(track.id)}`
        ],
        60000
      )
      const direct = out
        .split(/\r?\n/)
        .map((x) => x.trim())
        .find((x) => x.startsWith('http'))
      if (!direct) {
        return { url: '', actualQuality: requestedQuality, requestedQuality, notice: 'YouTube не вернул аудиопоток' }
      }
      const mime = direct.includes('mime=audio%2Fwebm') || direct.includes('mime=audio/webm') ? 'audio/webm' : 'audio/mp4'
      const proxy = streamProxy.register(direct, { 'User-Agent': UA, Referer: 'https://www.youtube.com/' }, mime)
      return {
        url: proxy,
        actualQuality: 'high',
        requestedQuality,
        format: mime === 'audio/webm' ? 'webm' : 'm4a'
      }
    } catch (e) {
      return {
        url: '',
        actualQuality: requestedQuality,
        requestedQuality,
        notice: `YouTube: ${e instanceof Error ? e.message : 'ошибка получения потока'}`
      }
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    return fetchLrclibLyrics({ ...track, title: cleanTitle(track.title) })
  }

  async getArtistDetail(artistName: string, hintId?: string): Promise<ArtistDetail | null> {
    const query = hintId || artistName
    const entries = await this.searchRaw(query, 20)
    const tracks = entries.map(mapEntry).filter((t) => t.id)
    if (tracks.length === 0) return null
    return {
      id: hintId || artistName,
      source: 'youtube',
      name: artistName,
      bio: '',
      hotTracks: tracks,
      albums: []
    }
  }

  async getExploreFeed(): Promise<ExploreFeed> {
    const entries = await this.searchRaw('new music 2026', 24)
    const tracks = entries.map(mapEntry).filter((t) => t.id)
    return buildExploreFeed('youtube', tracks)
  }
}
