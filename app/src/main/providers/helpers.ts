import type {
  Album,
  AlbumShelfResult,
  ExploreFeed,
  MusicSource,
  Playlist,
  Track
} from '../../shared/types'
import { buildRankedAlbumShelf } from '../domain/albumAggregator'
import { getTodayDateLabel } from '../domain/exploreTaste'

export function safeDecodeHtml(text?: string): string {
  return String(text ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

export function makeAlbum(source: MusicSource, raw: {
  id: string
  title: string
  artist: string
  coverUrl?: string
  year?: number
  genre?: string
  trackCount?: number
  isExplicitlyCollected?: boolean
  isSingle?: boolean
  tracklistComplete?: boolean
  extra?: Record<string, string>
}): Album {
  return {
    id: raw.id,
    source,
    title: raw.title || 'Неизвестный альбом',
    artist: raw.artist || 'Неизвестный исполнитель',
    coverUrl: raw.coverUrl,
    year: raw.year,
    genre: raw.genre,
    trackCount: raw.trackCount ?? 0,
    totalPlayCount: 0,
    collectedTrackCount: 0,
    isExplicitlyCollected: raw.isExplicitlyCollected ?? false,
    isSingle: raw.isSingle,
    tracklistComplete: raw.tracklistComplete,
    extra: raw.extra
  }
}

export function shelfFromAlbums(source: MusicSource, albums: Album[]): AlbumShelfResult {
  return buildRankedAlbumShelf({
    source,
    collectedAlbums: albums,
    likedTracks: [],
    playCountMap: new Map()
  })
}

export function shelfFromTracks(source: MusicSource, tracks: Track[]): AlbumShelfResult {
  const grouped = new Map<string, { album: Album; tracks: Track[] }>()
  for (const track of tracks) {
    const key = `${track.albumId || 'single'}::${track.albumTitle || 'Single'}`
    let entry = grouped.get(key)
    if (!entry) {
      entry = {
        album: makeAlbum(source, {
          id: track.albumId || `album-${key}`,
          title: track.albumTitle || track.title,
          artist: track.artist,
          coverUrl: track.coverUrl,
          year: track.year,
          genre: track.genre,
          trackCount: 0,
          tracklistComplete: true
        }),
        tracks: []
      }
      grouped.set(key, entry)
    }
    entry.tracks.push(track)
    entry.album.trackCount = entry.tracks.length
    if (!entry.album.coverUrl && track.coverUrl) entry.album.coverUrl = track.coverUrl
  }
  const albums = [...grouped.values()].map((entry) => ({
    ...entry.album,
    isSingle: entry.tracks.length === 1,
    tracklistComplete: true,
    tracks: entry.tracks
  }))
  return buildRankedAlbumShelf({ source, collectedAlbums: albums, likedTracks: [], playCountMap: new Map() })
}

export function buildExploreFeed(
  source: MusicSource,
  tracks: Track[],
  playlists: Playlist[] = []
): ExploreFeed {
  return {
    source,
    generatedAt: Date.now(),
    dateLabel: getTodayDateLabel(),
    guessYouLike: tracks.slice(0, 12),
    daily30: tracks.slice(0, 30),
    top30Days: [],
    similarTracks: tracks.slice(0, 12),
    similarPlaylists: playlists,
    tasteProfile: {
      topArtists: [],
      topGenres: [],
      similarArtists: [],
      summary: ''
    }
  }
}

export async function fetchJson<T = any>(
  url: string,
  init?: RequestInit,
  timeoutMs = 20000
): Promise<T | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { ...init, signal: controller.signal })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
