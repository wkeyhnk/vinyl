import type { LyricResult, Track } from '../shared/types'
import { readStoredLyrics } from './domain/lyricsStore'
import type { VinylDatabase } from './storage/database'

interface LyricsPrefetcherDeps {
  db: VinylDatabase
  resolve: (track: Track) => Promise<LyricResult>
  concurrency?: number
}

/**
 * Low-priority background worker that fills the local synchronized-lyrics store
 * for the user's whole library and for tracks discovered in search/albums/artists.
 */
export class LyricsPrefetcher {
  private readonly db: VinylDatabase
  private readonly resolve: (track: Track) => Promise<LyricResult>
  private readonly concurrency: number
  private priorityQueue: Track[] = []
  private queue: Track[] = []
  private queuedKeys = new Set<string>()
  private active = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false

  constructor(deps: LyricsPrefetcherDeps) {
    this.db = deps.db
    this.resolve = deps.resolve
    this.concurrency = Math.max(1, deps.concurrency ?? 3)
  }

  private key(track: Track): string {
    return `${track.source}::${track.id}`
  }

  enqueueTracks(tracks: Track[], priority = false): void {
    if (this.stopped) return
    let added = 0
    for (const track of tracks) {
      if (!track?.id || !track.source || track.source === 'local' && !track.title) continue
      const key = this.key(track)
      if (this.queuedKeys.has(key)) {
        if (priority) {
          const idx = this.queue.findIndex((t) => this.key(t) === key)
          if (idx >= 0) {
            const [moved] = this.queue.splice(idx, 1)
            this.priorityQueue.push(moved)
          }
        }
        continue
      }
      const cached = readStoredLyrics(this.db, track)
      if (cached.status === 'ok' || cached.missFresh) continue
      this.queuedKeys.add(key)
      if (priority) this.priorityQueue.push(track)
      else this.queue.push(track)
      added += 1
    }
    if (added > 0) this.schedule(priority ? 0 : 120)
  }

  private schedule(delayMs: number): void {
    if (this.timer || this.stopped) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.pump()
    }, delayMs)
  }

  private pump(): void {
    if (this.stopped) return
    while (this.active < this.concurrency) {
      const next = this.priorityQueue.shift() ?? this.queue.shift()
      if (!next) return
      this.active += 1
      void this.resolve(next)
        .catch(() => {})
        .finally(() => {
          this.queuedKeys.delete(this.key(next))
          this.active -= 1
          if (!this.stopped) this.schedule(40)
        })
    }
  }

  stop(): void {
    this.stopped = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.priorityQueue = []
    this.queue = []
    this.queuedKeys.clear()
  }
}
