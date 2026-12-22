import { randomBytes } from 'crypto'

export interface ProxiedStreamEntry {
  url: string
  headers: Record<string, string>
  mimeType: string
  buffer?: Buffer
  liveFactory?: (signal: AbortSignal) => ReadableStream<Uint8Array>
  cacheKey?: string
  createdAt: number
  lastAccessedAt: number
}

export interface ByteRange {
  start: number
  end: number
}

export const STREAM_TOKEN_TTL_MS = 30 * 60 * 1000
export const STREAM_TOKEN_RECENT_MS = 60 * 1000
const PROBE_MAX_BYTES = 64
const MAX_ENTRIES = 120
const MAX_BUFFER_ENTRIES = 3

/**
 * Strict single-range parser shared by all protocol handlers.
 * Supports `bytes=start-end`, `bytes=start-` and suffix `bytes=-length`.
 * Returns null when no Range header was supplied, 'invalid' for malformed /
 * unsatisfiable / multi-range headers, or the clamped inclusive byte range.
 */
export function parseRangeHeader(
  rangeHeader: string | null | undefined,
  totalSize: number
): ByteRange | 'invalid' | null {
  if (rangeHeader === null || rangeHeader === undefined) return null
  if (!Number.isSafeInteger(totalSize) || totalSize <= 0) return 'invalid'

  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader)
  if (!match) return 'invalid'
  const [, startRaw, endRaw] = match
  if (startRaw === '' && endRaw === '') return 'invalid'

  if (startRaw === '') {
    // Suffix range: bytes=-500 means the last 500 bytes.
    const suffixLength = Number(endRaw)
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return 'invalid'
    const start = Math.max(0, totalSize - suffixLength)
    return { start, end: totalSize - 1 }
  }

  const start = Number(startRaw)
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) return 'invalid'

  if (endRaw === '') {
    return { start, end: totalSize - 1 }
  }

  const requestedEnd = Number(endRaw)
  if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) return 'invalid'
  return { start, end: Math.min(requestedEnd, totalSize - 1) }
}

export function sniffAudioMime(bytes: Uint8Array, fallbackMime = 'audio/mpeg'): string {
  if (bytes.length >= 4) {
    // fLaC
    if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
      return 'audio/flac'
    }
    // ID3 or MP3 frame sync (0xFF 0xFB / 0xF3 / 0xF2 / 0xE0+)
    if (
      (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
      (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
    ) {
      return 'audio/mpeg'
    }
    // OggS
    if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
      return 'audio/ogg'
    }
    // RIFF....WAVE
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
      return 'audio/wav'
    }
  }
  // ISO BMFF / MP4 / M4A: ....ftyp
  if (
    bytes.length >= 8 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return 'audio/mp4'
  }
  return fallbackMime
}

export function looksLikeTextOrHtml(bytes: Uint8Array, contentType: string): boolean {
  const ct = contentType.toLowerCase()
  if (
    ct.includes('text/html') ||
    ct.includes('application/json') ||
    ct.includes('application/xml') ||
    ct.includes('text/plain')
  ) {
    return true
  }
  if (bytes.length >= 5) {
    const head = Buffer.from(bytes.slice(0, 16)).toString('utf-8').trimStart().toLowerCase()
    if (head.startsWith('<!doctype') || head.startsWith('<html') || head.startsWith('{"')) {
      return true
    }
  }
  return false
}

export function extToAudioMime(ext?: string): string {
  switch ((ext ?? '').replace(/^\./, '').toLowerCase()) {
    case 'flac':
      return 'audio/flac'
    case 'm4a':
    case 'mp4':
      return 'audio/mp4'
    case 'aac':
      return 'audio/aac'
    case 'ogg':
    case 'opus':
      return 'audio/ogg'
    case 'wav':
      return 'audio/wav'
    default:
      return 'audio/mpeg'
  }
}

async function readLimitedPrefix(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  limit: number
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let total = 0
  while (total < limit) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value || value.byteLength === 0) continue
    const remaining = limit - total
    if (value.byteLength <= remaining) {
      chunks.push(value)
      total += value.byteLength
    } else {
      chunks.push(value.subarray(0, remaining))
      total += remaining
      break
    }
  }
  if (chunks.length === 1) return chunks[0]
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

class StreamProxyRegistry {
  private entries = new Map<string, ProxiedStreamEntry>()

  private cleanupExpired(now = Date.now()): void {
    for (const [token, entry] of this.entries) {
      if (now - entry.lastAccessedAt > STREAM_TOKEN_TTL_MS) {
        this.entries.delete(token)
      }
    }
  }

  private evictOne(now = Date.now()): void {
    // Map order tracks LRU order (touched entries move to the end). Avoid
    // dropping tokens that were used within the recent-activity window when an
    // older idle token is available; if all tokens are recent, drop the LRU one
    // so the registry still stays bounded.
    let fallback: string | undefined
    for (const [token, entry] of this.entries) {
      if (fallback === undefined) fallback = token
      if (now - entry.lastAccessedAt > STREAM_TOKEN_RECENT_MS) {
        this.entries.delete(token)
        return
      }
    }
    if (fallback !== undefined) this.entries.delete(fallback)
  }

  private insert(entry: Omit<ProxiedStreamEntry, 'lastAccessedAt'>, now = Date.now()): string {
    this.cleanupExpired(now)
    while (this.entries.size >= MAX_ENTRIES) {
      const before = this.entries.size
      this.evictOne(now)
      if (this.entries.size === before) break
    }
    const token = randomBytes(12).toString('hex')
    this.entries.set(token, { ...entry, lastAccessedAt: now })
    return token
  }

  register(
    url: string,
    headers: Record<string, string>,
    mimeType: string,
    cacheKey?: string
  ): string {
    const token = this.insert({
      url,
      headers,
      mimeType,
      cacheKey,
      createdAt: Date.now()
    })
    return `vinyl-local://stream/${token}`
  }

  registerLive(
    factory: (signal: AbortSignal) => ReadableStream<Uint8Array>,
    mimeType: string
  ): string {
    const token = this.insert({
      url: '',
      headers: {},
      mimeType,
      liveFactory: factory,
      createdAt: Date.now()
    })
    return `vinyl-local://stream/${token}`
  }

  registerBuffer(buffer: Buffer, mimeType: string): string {
    // Keep at most MAX_BUFFER_ENTRIES decrypted buffers in RAM to keep memory footprint low
    const now = Date.now()
    this.cleanupExpired(now)
    const bufferEntries = [...this.entries.entries()]
      .filter(([, v]) => v.buffer !== undefined)
      .sort((a, b) => a[1].lastAccessedAt - b[1].lastAccessedAt)
    while (bufferEntries.length >= MAX_BUFFER_ENTRIES) {
      const oldest = bufferEntries.shift()
      if (oldest) this.entries.delete(oldest[0])
    }

    const token = this.insert({
      url: '',
      headers: {},
      mimeType,
      buffer,
      createdAt: now
    })
    return `vinyl-local://stream/${token}`
  }

  get(token: string): ProxiedStreamEntry | undefined {
    const entry = this.entries.get(token)
    if (!entry) return undefined
    const now = Date.now()
    if (now - entry.lastAccessedAt > STREAM_TOKEN_TTL_MS) {
      this.entries.delete(token)
      return undefined
    }
    entry.lastAccessedAt = now
    // Move to the most-recent end of the Map for LRU eviction.
    this.entries.delete(token)
    this.entries.set(token, entry)
    return entry
  }

  async probeAndRegister(
    candidateUrls: string[],
    options: {
      headers?: Record<string, string>
      fallbackMime?: string
      timeoutMs?: number
    } = {}
  ): Promise<{ proxyUrl: string; mimeType: string; matchedUrl: string } | null> {
    const baseHeaders = options.headers ?? {}
    const fallbackMime = options.fallbackMime ?? 'audio/mpeg'
    const timeoutMs = options.timeoutMs ?? 6000

    for (const rawUrl of candidateUrls) {
      if (!rawUrl) continue
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
      try {
        const res = await fetch(rawUrl, {
          method: 'GET',
          headers: {
            ...baseHeaders,
            Range: `bytes=0-${PROBE_MAX_BYTES - 1}`
          },
          signal: controller.signal
        })

        if (res.status !== 200 && res.status !== 206) {
          await res.body?.cancel().catch(() => undefined)
          continue
        }
        if (!res.body) continue

        const contentType = res.headers.get('content-type') ?? ''
        reader = res.body.getReader()
        const buf = await readLimitedPrefix(reader, PROBE_MAX_BYTES)
        await reader.cancel().catch(() => undefined)
        reader = null

        if (buf.length < 16) continue
        if (looksLikeTextOrHtml(buf, contentType)) continue

        const mimeType = contentType.startsWith('audio/')
          ? contentType.split(';')[0].trim()
          : sniffAudioMime(buf, fallbackMime)

        const proxyUrl = this.register(rawUrl, baseHeaders, mimeType)
        return { proxyUrl, mimeType, matchedUrl: rawUrl }
      } catch {
        // try the next candidate; the timer is cleared in finally
      } finally {
        clearTimeout(timer)
        if (reader) {
          try {
            await reader.cancel()
          } catch {
            // ignore cancel errors
          }
        }
      }
    }
    return null
  }
}

export const streamProxy = new StreamProxyRegistry()
