import type {
  Album,
  AlbumShelfResult,
  LibrarySource,
  MusicSource,
  Playlist,
  SearchResult,
  Track,
  TrackAvailability
} from '../../shared/types'
import { buildRankedAlbumShelf } from './albumAggregator'

/** Normalize human text for cross-service deduplication (case, punctuation, whitespace). */
export function normalizeMatchText(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(feat|ft|featuring|prod|remastered|remaster|explicit|version)\b\.?/gi, ' ')
    .replace(/\b(official\s+(music\s+)?video|official\s+audio|lyrics?\s+video|visualizer)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function primaryArtistKey(artist: string): string {
  const first = String(artist ?? '')
    .split(/\s*(?:,|&|\/|、| feat\.?| ft\.?| featuring )\s*/i)[0]
  return normalizeMatchText(first || artist)
}

export function canonicalTrackKey(track: Pick<Track, 'title' | 'artist'>): string {
  const artist = primaryArtistKey(track.artist)
  let title = String(track.title ?? '').trim()
  // SoundCloud-style "Artist - Title" duplicates should match the same recording elsewhere.
  const prefixed = title.match(/^(.{1,80}?)\s+[-–—]\s+(.+)$/)
  if (prefixed && normalizeMatchText(prefixed[1]) === artist) {
    title = prefixed[2]
  }
  return `${artist}::${normalizeMatchText(title)}`
}

export function tracksLookSame(a: Track, b: Track): boolean {
  if (a.source === b.source && a.id === b.id) return true
  if (canonicalTrackKey(a) !== canonicalTrackKey(b)) return false
  // Empty/unknown durations must not block an otherwise exact match.
  if (a.duration > 15 && b.duration > 15 && Math.abs(a.duration - b.duration) > 3) return false
  return true
}

function withAvailability(track: Track, availability: TrackAvailability[]): Track {
  return availability.length > 1 ? { ...track, availability } : track
}

/**
 * Merge tracks across sources. One displayed row keeps every copy in `availability`;
 * remixes and live versions stay separate because their titles are part of the key.
 */
export function mergeTracks(sourceTracks: Array<{ source: MusicSource; tracks: Track[] }>): Track[] {
  const merged: Track[] = []
  const availabilities: TrackAvailability[][] = []

  for (const group of sourceTracks) {
    for (const track of group.tracks) {
      if (!track || !track.id) continue
      let idx = -1
      for (let i = 0; i < merged.length; i++) {
        if (!tracksLookSame(merged[i], track)) continue
        // Do not merge two distinct recordings from the same service by heuristic only.
        if (merged[i].source === track.source && merged[i].id !== track.id) continue
        idx = i
        break
      }
      if (idx < 0) {
        merged.push(track)
        availabilities.push([{ source: track.source, track }])
      } else {
        const list = availabilities[idx]
        if (!list.some((a) => a.source === track.source && a.track.id === track.id)) {
          list.push({ source: track.source, track })
          merged[idx] = withAvailability(merged[idx], list)
          // Prefer richer metadata (cover/year) from the duplicate copy.
          if (!merged[idx].coverUrl && track.coverUrl) merged[idx].coverUrl = track.coverUrl
          if (!merged[idx].year && track.year) merged[idx].year = track.year
        }
      }
    }
  }
  return merged.map((t, i) => withAvailability(t, availabilities[i]))
}

function albumKey(album: Album): string {
  return `${primaryArtistKey(album.artist)}::${normalizeMatchText(album.title)}`
}

function mergeAlbumTracklists(albums: Album[]): Track[] {
  return mergeTracks(
    albums
      .filter((a) => Array.isArray(a.tracks) && a.tracks.length > 0)
      .map((a) => ({ source: a.source, tracks: a.tracks as Track[] }))
  )
}

export function mergeAlbums(sourceAlbums: Array<{ source: MusicSource; albums: Album[] }>): Album[] {
  const buckets: Array<{ album: Album; contributors: Album[]; sources: MusicSource[] }> = []

  for (const group of sourceAlbums) {
    for (const album of group.albums) {
      if (!album) continue
      let bucket = buckets.find((b) => albumKey(b.album) === albumKey(album))
      if (!bucket) {
        bucket = { album: { ...album, sources: [album.source] }, contributors: [], sources: [] }
        buckets.push(bucket)
      }
      if (!bucket.sources.includes(album.source)) bucket.sources.push(album.source)
      bucket.contributors.push(album)
    }
  }

  return buckets.map(({ album, contributors, sources }) => {
    const tracks = mergeAlbumTracklists(contributors)
    const anyComplete = contributors.some((a) => a.tracklistComplete === true)
    const allComplete = contributors.every((a) => a.tracklistComplete !== false)
    const explicitSingle = contributors.some((a) => a.isSingle === true)
    const explicitAlbum = contributors.some((a) => a.isSingle === false && (a.tracklistComplete === true || a.trackCount > 1))
    const complete = anyComplete || (allComplete && tracks.length > 0)
    const uniqueCount = tracks.length
    const metaTrackCount = Math.max(0, ...contributors.map((a) => (a.tracklistComplete === false ? 0 : a.trackCount || 0)))
    const trackCount = complete ? Math.max(uniqueCount, metaTrackCount) : 0
    const isSingle =
      complete && uniqueCount > 0
        ? uniqueCount === 1 && !explicitAlbum
        : explicitSingle && !explicitAlbum
    const coverUrl = contributors.find((a) => a.coverUrl)?.coverUrl
    const year = contributors.find((a) => a.year)?.year
    const merged: Album = {
      ...album,
      coverUrl,
      year,
      sources,
      tracks,
      tracklistComplete: complete,
      trackCount,
      isSingle,
      isMerged: true
    }
    return merged
  })
}

export function buildUnifiedShelf(albums: Album[], source: LibrarySource = 'all'): AlbumShelfResult {
  return buildRankedAlbumShelf({
    source,
    collectedAlbums: albums,
    likedTracks: [],
    playCountMap: new Map()
  })
}

export function mergeSearchResults(
  results: Array<{ source: MusicSource; result: SearchResult | null }>,
  keyword: string
): SearchResult {
  const ok = results.filter((r) => r.result)
  const failedSources = results.filter((r) => !r.result).map((r) => r.source)
  const tracks = mergeTracks(
    ok.map((r) => ({ source: r.source, tracks: r.result?.tracks ?? [] }))
  )
  const albums = mergeAlbums(ok.map((r) => ({ source: r.source, albums: r.result?.albums ?? [] })))
  const playlists: Playlist[] = []
  const seenPlaylist = new Set<string>()
  for (const r of ok) {
    for (const p of r.result?.playlists ?? []) {
      const key = `${p.source}:${p.id}`
      if (seenPlaylist.has(key)) continue
      seenPlaylist.add(key)
      playlists.push({ ...p, origin: 'provider' })
    }
  }
  return {
    source: 'all',
    keyword,
    tracks,
    albums,
    playlists,
    artists: ok.flatMap((r) => r.result?.artists ?? []),
    failedSources,
    unified: true
  }
}

/** Merge lists of playlists without dropping service-specific items. */
export function mergePlaylists(lists: Playlist[][]): Playlist[] {
  const out: Playlist[] = []
  const seen = new Set<string>()
  for (const list of lists) {
    for (const p of list) {
      const key = p.isVinylPlaylist ? `vinyl:${p.id}` : `${p.source}:${p.id}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ ...p, origin: p.isVinylPlaylist ? 'vinyl' : 'provider' })
    }
  }
  return out
}
