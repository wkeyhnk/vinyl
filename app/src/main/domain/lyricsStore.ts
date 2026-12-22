import type { LyricResult, Track } from '../../shared/types'
import type { VinylDatabase } from '../storage/database'

const LYRICS_DB_PREFIX = 'lyrics-sync-v1::'
export const LYRICS_MISS_TTL_MS = 6 * 60 * 60 * 1000

interface StoredLyrics {
  status: 'ok' | 'none'
  lines?: LyricResult['lines']
  raw?: string
  source?: LyricResult['source']
}

export function lyricsDbKey(track: Pick<Track, 'source' | 'id'>): string {
  return `${LYRICS_DB_PREFIX}${track.source}::${track.id}`
}

export function readStoredLyrics(
  db: VinylDatabase,
  track: Pick<Track, 'source' | 'id'>
): { result: LyricResult | null; missFresh: boolean; status: 'ok' | 'none' | null } {
  const hit = db.getJsonCache<StoredLyrics>(lyricsDbKey(track))
  if (!hit?.value) return { result: null, missFresh: false, status: null }
  if (hit.value.status === 'none') {
    return {
      result: { lines: [], source: 'none' },
      missFresh: Date.now() - hit.updatedAt < LYRICS_MISS_TTL_MS,
      status: 'none'
    }
  }
  const lines = Array.isArray(hit.value.lines) ? hit.value.lines : []
  if (lines.length === 0) return { result: null, missFresh: false, status: null }
  return {
    result: { lines, raw: hit.value.raw, source: hit.value.source ?? 'online' },
    missFresh: false,
    status: 'ok'
  }
}

export function writeStoredLyrics(
  db: VinylDatabase,
  track: Pick<Track, 'source' | 'id'>,
  result: LyricResult
): void {
  if (result.lines.length === 0) {
    db.setJsonCache(lyricsDbKey(track), { status: 'none' } satisfies StoredLyrics)
    return
  }
  db.setJsonCache(lyricsDbKey(track), {
    status: 'ok',
    lines: result.lines,
    raw: result.raw,
    source: result.source
  } satisfies StoredLyrics)
}
