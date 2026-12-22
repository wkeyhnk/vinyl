import { createReadStream, existsSync, readFileSync, statSync } from 'fs'
import { extname, join, resolve, sep } from 'path'
import { app, protocol } from 'electron'
import type { VinylDatabase } from '../storage/database'
import type { DiskCache } from '../storage/diskCache'
import { parseRangeHeader, streamProxy } from './streamProxy'

const AUDIO_MIME_MAP: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.webm': 'audio/webm'
}

const IMAGE_MIME_MAP: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
}

const MAX_CACHE_BYTES = 80 * 1024 * 1024
const UPSTREAM_HEADERS_TIMEOUT_MS = 15_000
const UPSTREAM_STALL_TIMEOUT_MS = 30_000

function nodeFileToWebStream(filePath: string, range?: { start: number; end: number }): ReadableStream {
  const rs = range
    ? createReadStream(filePath, { start: range.start, end: range.end })
    : createReadStream(filePath)
  return new ReadableStream({
    start(controller) {
      rs.on('data', (chunk) => {
        try {
          const bytes =
            typeof chunk === 'string'
              ? Buffer.from(chunk)
              : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
          controller.enqueue(bytes)
        } catch {
          rs.destroy()
        }
      })
      rs.on('end', () => {
        try {
          controller.close()
        } catch {
          // already closed
        }
      })
      rs.on('error', (err) => {
        try {
          controller.error(err)
        } catch {
          // already errored
        }
      })
    },
    cancel() {
      rs.destroy()
    }
  })
}

function serveLocalFile(
  filePath: string,
  mime: string,
  request: Request,
  cacheControl?: string
): Response {
  const stat = statSync(filePath)
  const totalSize = stat.size
  const range = parseRangeHeader(request.headers.get('range'), totalSize)
  const baseHeaders: Record<string, string> = {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*'
  }
  if (cacheControl) baseHeaders['Cache-Control'] = cacheControl

  if (range === 'invalid') {
    const headers: Record<string, string> = {
      'Content-Range': `bytes */${totalSize}`,
      'Access-Control-Allow-Origin': '*'
    }
    if (cacheControl) headers['Cache-Control'] = cacheControl
    return new Response(null, { status: 416, headers })
  }

  const isHead = request.method === 'HEAD'
  if (range) {
    const length = range.end - range.start + 1
    return new Response(isHead ? null : nodeFileToWebStream(filePath, range), {
      status: 206,
      headers: {
        ...baseHeaders,
        'Content-Length': String(length),
        'Content-Range': `bytes ${range.start}-${range.end}/${totalSize}`
      }
    })
  }
  return new Response(isHead ? null : nodeFileToWebStream(filePath), {
    status: 200,
    headers: {
      ...baseHeaders,
      'Content-Length': String(totalSize)
    }
  })
}

function serveCachedAudioFile(
  filePath: string,
  mime: string,
  request: Request
): Response {
  if (!existsSync(filePath)) return new Response('Audio cache file not found', { status: 404 })
  return serveLocalFile(filePath, mime, request, 'no-store')
}

function parseContentLength(value: string | null): number | null | 'invalid' {
  if (value === null) return null
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return 'invalid'
  const parsed = Number(trimmed)
  if (!Number.isSafeInteger(parsed)) return 'invalid'
  return parsed
}

function audioExtFromMime(mime: string): string {
  return mime.includes('mp4') || mime.includes('m4a')
    ? 'm4a'
    : mime.includes('webm')
      ? 'webm'
      : mime.includes('flac')
        ? 'flac'
        : mime.includes('ogg')
          ? 'ogg'
          : 'mp3'
}

function proxyUpstreamBody(
  upstreamBody: ReadableStream<Uint8Array>,
  options: {
    fetchController: AbortController
    onChunk?: (chunk: Uint8Array) => void
    onComplete?: (clean: boolean) => void | Promise<void>
    onFinalize?: () => void
  }
): ReadableStream<Uint8Array> {
  const reader = upstreamBody.getReader()
  let finalized = false
  let failed = false
  let cancelRequested = false
  let stallTimer: ReturnType<typeof setTimeout> | undefined

  const clearStall = () => {
    if (stallTimer) {
      clearTimeout(stallTimer)
      stallTimer = undefined
    }
  }

  const abortUpstream = (): Promise<void> | void => {
    try {
      options.fetchController.abort()
    } catch {
      // ignore
    }
    try {
      return reader.cancel().catch(() => undefined)
    } catch {
      return undefined
    }
  }

  const finalize = (clean: boolean): void | Promise<void> => {
    if (finalized) return
    finalized = true
    failed = !clean || cancelRequested
    clearStall()
    try {
      options.onFinalize?.()
    } catch {
      // ignore
    }
    try {
      return options.onComplete?.(clean && !failed)
    } catch {
      return
    }
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (failed) {
        try {
          controller.close()
        } catch {
          // already closed
        }
        return
      }
      try {
        if (stallTimer) clearTimeout(stallTimer)
        stallTimer = setTimeout(() => {
          cancelRequested = true
          finalize(false)
          void abortUpstream()
        }, UPSTREAM_STALL_TIMEOUT_MS)
        const { done, value } = await reader.read()
        clearStall()
        if (failed) {
          try {
            controller.close()
          } catch {
            // already closed
          }
          return
        }
        if (done) {
          const completion = finalize(true)
          if (completion) await completion
          try {
            controller.close()
          } catch {
            // already closed
          }
          return
        }
        if (!value || value.byteLength === 0) return
        try {
          options.onChunk?.(value)
        } catch {
          // ignore capture errors; playback continues
        }
        try {
          controller.enqueue(value)
        } catch {
          // already closed
        }
      } catch (err) {
        finalize(false)
        try {
          controller.error(err)
        } catch {
          // already errored
        }
      }
    },
    cancel() {
      cancelRequested = true
      finalize(false)
      return abortUpstream()
    }
  })
}

export function registerPrivilegedSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'vinyl-local',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true
      }
    }
  ])
}

export function mountLocalStreamProtocol(db: VinylDatabase, cache: DiskCache): void {
  protocol.handle('vinyl-local', async (request) => {
    try {
      const url = new URL(request.url)
      const host = url.hostname
      const key = decodeURIComponent(url.pathname.replace(/^\/+/, ''))

      if (host === 'cover') {
        const coverPath = cache.getCoverPath(key)
        if (!coverPath) {
          return new Response('Cover not found', { status: 404 })
        }
        const ext = extname(coverPath).toLowerCase()
        const mime = IMAGE_MIME_MAP[ext] ?? 'image/jpeg'
        return serveLocalFile(
          coverPath,
          mime,
          request,
          'public, max-age=31536000, immutable'
        )
      }

      if (host === 'playlist-cover') {
        const fileName = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
        if (!/^[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp)$/i.test(fileName)) {
          return new Response('Cover not found', { status: 404 })
        }
        const coversRoot = resolve(app.getPath('userData'), 'playlist-covers')
        const coverPath = resolve(coversRoot, fileName)
        if (!coverPath.startsWith(coversRoot + sep) || !existsSync(coverPath)) {
          return new Response('Cover not found', { status: 404 })
        }
        const ext = extname(coverPath).toLowerCase()
        const mime = IMAGE_MIME_MAP[ext] ?? 'image/jpeg'
        return serveLocalFile(coverPath, mime, request, 'no-cache')
      }

      if (host === 'stream') {
        const entry = streamProxy.get(key)
        if (!entry) {
          return new Response('Stream expired', { status: 404 })
        }

        if (entry.buffer) {
          const totalSize = entry.buffer.length
          const range = parseRangeHeader(request.headers.get('range'), totalSize)
          if (range === 'invalid') {
            return new Response(null, {
              status: 416,
              headers: {
                'Content-Range': `bytes */${totalSize}`,
                'Access-Control-Allow-Origin': '*'
              }
            })
          }
          const isHead = request.method === 'HEAD'
          if (range) {
            const slice = entry.buffer.subarray(range.start, range.end + 1)
            return new Response(isHead ? null : new Uint8Array(slice), {
              status: 206,
              headers: {
                'Content-Type': entry.mimeType,
                'Content-Range': `bytes ${range.start}-${range.end}/${totalSize}`,
                'Content-Length': String(slice.length),
                'Accept-Ranges': 'bytes',
                'Access-Control-Allow-Origin': '*'
              }
            })
          }
          return new Response(isHead ? null : new Uint8Array(entry.buffer), {
            status: 200,
            headers: {
              'Content-Type': entry.mimeType,
              'Content-Length': String(totalSize),
              'Accept-Ranges': 'bytes',
              'Access-Control-Allow-Origin': '*'
            }
          })
        }

        if (entry.liveFactory) {
          if (request.method === 'HEAD') {
            return new Response(null, {
              status: 200,
              headers: {
                'Content-Type': entry.mimeType,
                'Accept-Ranges': 'none',
                'Access-Control-Allow-Origin': '*',
                'Cache-Control': 'no-store'
              }
            })
          }
          return new Response(entry.liveFactory(request.signal), {
            status: 200,
            headers: {
              'Content-Type': entry.mimeType,
              'Accept-Ranges': 'none',
              'Access-Control-Allow-Origin': '*',
              'Cache-Control': 'no-store'
            }
          })
        }

        if (entry.cacheKey) {
          const cachedAudio = cache.getAudioPath(entry.cacheKey)
          if (cachedAudio) {
            return serveCachedAudioFile(cachedAudio.filePath, cachedAudio.mimeType, request)
          }
        }

        const upstreamHeaders: Record<string, string> = { ...entry.headers }
        const rangeHeader = request.headers.get('range')
        if (rangeHeader) {
          if (parseRangeHeader(rangeHeader, Number.MAX_SAFE_INTEGER) === 'invalid') {
            return new Response(null, {
              status: 416,
              headers: {
                'Content-Range': 'bytes */*',
                'Access-Control-Allow-Origin': '*'
              }
            })
          }
          upstreamHeaders['Range'] = rangeHeader
        }

        if (request.signal.aborted) {
          return new Response('Request aborted', { status: 499 })
        }

        const fetchController = new AbortController()
        const onRequestAbort = () => {
          try {
            fetchController.abort(new Error('Client aborted upstream request'))
          } catch {
            // ignore
          }
        }
        request.signal.addEventListener('abort', onRequestAbort, { once: true })
        const cleanupOuter = () => {
          request.signal.removeEventListener('abort', onRequestAbort)
        }
        const headerTimer = setTimeout(() => {
          try {
            fetchController.abort(new Error('Upstream request timed out'))
          } catch {
            // ignore
          }
        }, UPSTREAM_HEADERS_TIMEOUT_MS)

        let upstream: Response
        try {
          upstream = await fetch(entry.url, {
            method: request.method === 'HEAD' ? 'HEAD' : 'GET',
            headers: upstreamHeaders,
            signal: fetchController.signal
          })
        } catch (err) {
          clearTimeout(headerTimer)
          cleanupOuter()
          throw err
        }
        clearTimeout(headerTimer)

        const outHeaders = new Headers()
        const upstreamCt = upstream.headers.get('content-type')
        outHeaders.set(
          'Content-Type',
          upstreamCt && upstreamCt.startsWith('audio/') ? upstreamCt : entry.mimeType
        )
        const contentLength = upstream.headers.get('content-length')
        if (contentLength) outHeaders.set('Content-Length', contentLength)
        const contentRange = upstream.headers.get('content-range')
        if (contentRange) outHeaders.set('Content-Range', contentRange)
        outHeaders.set('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes')
        outHeaders.set('Access-Control-Allow-Origin', '*')

        const cacheKey = entry.cacheKey
        let cacheExpectedLength: number | null = null
        let canCache = false

        if (
          cacheKey &&
          request.method !== 'HEAD' &&
          upstream.body &&
          (upstream.status === 200 || upstream.status === 206)
        ) {
          if (upstream.status === 200) {
            const parsedLength = parseContentLength(upstream.headers.get('content-length'))
            if (parsedLength !== 'invalid') {
              if (parsedLength === null || parsedLength <= MAX_CACHE_BYTES) {
                canCache = true
                cacheExpectedLength = parsedLength
              }
            }
          } else {
            const cr = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange?.trim() ?? '')
            if (cr) {
              const start = Number(cr[1])
              const end = Number(cr[2])
              const total = Number(cr[3])
              const parsedLength = parseContentLength(contentLength)
              if (
                Number.isSafeInteger(start) &&
                Number.isSafeInteger(end) &&
                Number.isSafeInteger(total) &&
                start === 0 &&
                end === total - 1 &&
                total > 0 &&
                total <= MAX_CACHE_BYTES &&
                parsedLength !== 'invalid' &&
                (parsedLength === null || parsedLength === total)
              ) {
                canCache = true
                cacheExpectedLength = total
              }
            }
          }
        }

        let responseBody: ReadableStream<Uint8Array> | null = upstream.body
        if (request.method === 'HEAD' || !upstream.body) {
          if (upstream.body) {
            await upstream.body.cancel().catch(() => undefined)
          }
          cleanupOuter()
          responseBody = null
        } else {
          const captureMime = outHeaders.get('Content-Type') || entry.mimeType
          let chunks: Uint8Array[] = []
          let capturedBytes = 0
          let captureOverflow = false

          responseBody = proxyUpstreamBody(upstream.body, {
            fetchController,
            onFinalize: cleanupOuter,
            onChunk: (chunk) => {
              if (!canCache) return
              capturedBytes += chunk.byteLength
              if (capturedBytes > MAX_CACHE_BYTES) {
                captureOverflow = true
                chunks = []
                return
              }
              chunks.push(chunk)
            },
            onComplete: async (clean) => {
              const captured = chunks
              const total = capturedBytes
              const overflow = captureOverflow
              chunks = []
              capturedBytes = 0
              captureOverflow = false
              if (!clean || !canCache || overflow || !cacheKey) return
              if (total <= 4096) return
              if (cacheExpectedLength !== null && total !== cacheExpectedLength) return
              const ext = audioExtFromMime(captureMime)
              try {
                await cache.putAudioBufferAsync(
                  cacheKey,
                  Buffer.concat(captured.map((c) => Buffer.from(c))),
                  ext
                )
              } catch {
                // ignore cache write errors
              }
            }
          })
        }

        return new Response(responseBody, {
          status: upstream.status,
          headers: outHeaders
        })
      }

      if (host === 'audio-cache') {
        const fileName = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
        const hit = cache.getAudioFileByName(fileName)
        if (!hit) return new Response('Audio cache file not found', { status: 404 })
        return serveCachedAudioFile(hit.filePath, hit.mimeType, request)
      }

      if (host === 'audio') {
        const track = db.getLocalTrackById(key)
        if (!track?.filePath || !existsSync(track.filePath)) {
          return new Response('Audio file not found', { status: 404 })
        }
        const filePath = track.filePath
        const mime = AUDIO_MIME_MAP[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
        return serveLocalFile(filePath, mime, request)
      }

      if (host === 'clip') {
        // Full-screen synchronized movie clips stored in <local folder>/.clips/.
        // Resolve the clip index through the metadata file of registered local folders only.
        const idxRaw = decodeURIComponent(url.pathname.replace(/^\/+/, '')).split('/')[0]
        if (!/^\d{1,4}$/.test(idxRaw)) {
          return new Response('Clip not found', { status: 404 })
        }
        let root: string | null = null
        let entry: { file?: string; mime?: string } | null = null
        for (const folder of db.getLocalFolders()) {
          const metaPath = join(folder.path, '.clips', 'clips_meta.json')
          if (!existsSync(metaPath)) continue
          try {
            const meta = JSON.parse(readFileSync(metaPath, 'utf-8')) as {
              clips?: Record<string, { file?: string; mime?: string }>
            }
            const e = meta.clips?.[idxRaw]
            if (e?.file && existsSync(join(folder.path, '.clips', e.file))) {
              root = folder.path
              entry = e
              break
            }
          } catch {
            // ignore malformed metadata and try next folder
          }
        }
        if (!root || !entry?.file) {
          return new Response('Clip not found', { status: 404 })
        }
        const clipsRoot = resolve(root, '.clips')
        const filePath = resolve(clipsRoot, entry.file)
        if (!filePath.startsWith(clipsRoot + sep) || !existsSync(filePath)) {
          return new Response('Clip not found', { status: 404 })
        }
        const ext = extname(filePath).toLowerCase()
        const mime = entry.mime || IMAGE_MIME_MAP[ext] || 'video/mp4'
        return serveLocalFile(filePath, mime, request, 'no-cache')
      }

      return new Response('Unknown resource', { status: 404 })
    } catch (err) {
      console.error('[vinyl-local protocol]', err)
      return new Response('Internal protocol error', { status: 500 })
    }
  })
}
