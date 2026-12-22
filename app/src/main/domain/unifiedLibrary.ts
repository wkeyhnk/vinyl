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

function titleCandidates(track: Pick<Track, 'title'>): Set<string> {
  const raw = String(track.title ?? '').trim()
  const out = new Set<string>()
  const full = normalizeMatchText(raw)
  if (full) out.add(full)
  // "Artist - Title" on SoundCloud often has a fan uploader as track.artist.
  const prefixed = raw.match(/^(.{1,80}?)\s+[-–—]\s+(.+)$/)
  if (prefixed) {
    const left = normalizeMatchText(prefixed[1])
    const right = normalizeMatchText(prefixed[2])
    if (right) out.add(right)
    if (left) out.add(left)
  }
  return out
}

function artistCandidates(track: Pick<Track, 'title' | 'artist'>): Set<string> {
  const out = new Set<string>()
  const main = primaryArtistKey(track.artist)
  if (main) out.add(main)
  const prefixed = String(track.title ?? '').trim().match(/^(.{1,80}?)\s+[-–—]\s+(.+)$/)
  if (prefixed) {
    const left = normalizeMatchText(prefixed[1])
    if (left) out.add(left)
  }
  return out
}

function namesOverlap(a: Set<string>, b: Set<string>): boolean {
  for (const x of a) {
    for (const y of b) {
      if (!x || !y) continue
      if (x === y) return true
      if (x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x))) return true
    }
  }
  return false
}

export function tracksLookSame(a: Track, b: Track): boolean {
  if (a.source === b.source && a.id === b.id) return true
  // Empty/unknown durations must not block an otherwise exact match. For the same
  // title/artist allow small edit variations (e.g. SoundCloud re-uploads), while
  // clearly different lengths stay separate as live/extended versions.
  if (a.duration > 15 && b.duration > 15) {
    const tolerance = Math.max(6, Math.max(a.duration, b.duration) * 0.08)
    if (Math.abs(a.duration - b.duration) > tolerance) return false
  }
  if (canonicalTrackKey(a) === canonicalTrackKey(b)) return true
  const aTitles = titleCandidates(a)
  const bTitles = titleCandidates(b)
  let titleMatch = false
  for (const title of aTitles) {
    if (bTitles.has(title)) {
      titleMatch = true
      break
    }
  }
  if (!titleMatch) return false
  const artistsMatch = namesOverlap(artistCandidates(a), artistCandidates(b))
  if (artistsMatch) return true
  const generic = (v: string) =>
    !v || v === 'soundcloud' || v === 'youtube music' || v === 'unknown artist' || v === 'неизвестный исполнитель'
  return generic(primaryArtistKey(a.artist)) || generic(primaryArtistKey(b.artist))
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
  // Interleave per-source rank lists so one service's frontier doesn't push every
  // other source below the fold; duplicate recordings still merge with availability.
  const interleavedTrackGroups: Array<{ source: MusicSource; tracks: Track[] }> = []
  const maxTracks = Math.max(0, ...ok.map((r) => r.result?.tracks?.length ?? 0))
  for (let i = 0; i < maxTracks; i++) {
    for (const r of ok) {
      const t = r.result?.tracks?.[i]
      if (t) interleavedTrackGroups.push({ source: r.source, tracks: [t] })
    }
  }
  const tracks = mergeTracks(interleavedTrackGroups)
  const interleavedAlbumGroups: Array<{ source: MusicSource; albums: Album[] }> = []
  const maxAlbums = Math.max(0, ...ok.map((r) => r.result?.albums?.length ?? 0))
  for (let i = 0; i < maxAlbums; i++) {
    for (const r of ok) {
      const a = r.result?.albums?.[i]
      if (a) interleavedAlbumGroups.push({ source: r.source, albums: [a] })
    }
  }
  const albums = mergeAlbums(interleavedAlbumGroups)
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
    artists: (() => {
      const seen = new Set<string>()
      const out: NonNullable<SearchResult['artists']> = []
      for (const r of ok) {
        for (const artist of r.result?.artists ?? []) {
          const key = normalizeMatchText(artist.name)
          if (!key || seen.has(key)) continue
          seen.add(key)
          out.push(artist)
        }
      }
      return out
    })(),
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
