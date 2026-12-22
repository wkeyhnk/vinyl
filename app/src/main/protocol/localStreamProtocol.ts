import { createReadStream, existsSync, readFileSync, statSync } from 'fs'
import { extname, join, resolve, sep } from 'path'
import { protocol } from 'electron'
import type { VinylDatabase } from '../storage/database'
import type { DiskCache } from '../storage/diskCache'
import { streamProxy } from './streamProxy'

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

function serveCachedAudioFile(
  filePath: string,
  mime: string,
  request: Request
): Response {
  if (!existsSync(filePath)) return new Response('Audio cache file not found', { status: 404 })
  const stat = statSync(filePath)
  const totalSize = stat.size
  const rangeHeader = request.headers.get('range')
  if (rangeHeader) {
    const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader)
    const start = match?.[1] ? parseInt(match[1], 10) : 0
    const end = match?.[2] ? Math.min(parseInt(match[2], 10), totalSize - 1) : totalSize - 1
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${totalSize}` }
      })
    }
    return new Response(
      request.method === 'HEAD' ? null : nodeFileToWebStream(filePath, { start, end }),
      {
        status: 206,
        headers: {
          'Content-Type': mime,
          'Content-Length': String(end - start + 1),
          'Content-Range': `bytes ${start}-${end}/${totalSize}`,
          'Accept-Ranges': 'bytes',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store'
        }
      }
    )
  }
  return new Response(request.method === 'HEAD' ? null : nodeFileToWebStream(filePath), {
    status: 200,
    headers: {
      'Content-Type': mime,
      'Content-Length': String(totalSize),
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store'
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

        // Support Range streaming (206 Partial Content) for cached media
        if (ext === '.mp4') {
          const stat = statSync(coverPath)
          const totalSize = stat.size
          const rangeHeader = request.headers.get('range')
          if (rangeHeader) {
            const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader)
            const start = match?.[1] ? parseInt(match[1], 10) : 0
            const end = match?.[2] ? Math.min(parseInt(match[2], 10), totalSize - 1) : totalSize - 1
            if (start >= totalSize || end < start) {
              return new Response(null, {
                status: 416,
                headers: { 'Content-Range': `bytes */${totalSize}` }
              })
            }
            return new Response(nodeFileToWebStream(coverPath, { start, end }), {
              status: 206,
              headers: {
                'Content-Type': mime,
                'Content-Range': `bytes ${start}-${end}/${totalSize}`,
                'Content-Length': String(end - start + 1),
                'Accept-Ranges': 'bytes',
                'Cache-Control': 'public, max-age=31536000, immutable',
                'Access-Control-Allow-Origin': '*'
              }
            })
          }
          return new Response(nodeFileToWebStream(coverPath), {
            status: 200,
            headers: {
              'Content-Type': mime,
              'Content-Length': String(totalSize),
              'Accept-Ranges': 'bytes',
              'Cache-Control': 'public, max-age=31536000, immutable',
              'Access-Control-Allow-Origin': '*'
            }
          })
        }

        const stat = statSync(coverPath)
        return new Response(nodeFileToWebStream(coverPath), {
          status: 200,
          headers: {
            'Content-Type': mime,
            'Content-Length': String(stat.size),
            'Cache-Control': 'public, max-age=31536000, immutable',
            'Access-Control-Allow-Origin': '*'
          }
        })
      }

      if (host === 'stream') {
        const entry = streamProxy.get(key)
        if (!entry) {
          return new Response('Stream expired', { status: 404 })
        }

        if (entry.buffer) {
          const totalSize = entry.buffer.length
          const rangeHeader = request.headers.get('range')
          if (rangeHeader) {
            const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader)
            const start = match?.[1] ? parseInt(match[1], 10) : 0
            const end = match?.[2] ? Math.min(parseInt(match[2], 10), totalSize - 1) : totalSize - 1
            if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
              return new Response(null, {
                status: 416,
                headers: { 'Content-Range': `bytes */${totalSize}` }
              })
            }
            const slice = entry.buffer.subarray(start, end + 1)
            return new Response(request.method === 'HEAD' ? null : new Uint8Array(slice), {
              status: 206,
              headers: {
                'Content-Type': entry.mimeType,
                'Content-Range': `bytes ${start}-${end}/${totalSize}`,
                'Content-Length': String(slice.length),
                'Accept-Ranges': 'bytes',
                'Access-Control-Allow-Origin': '*'
              }
            })
          }
          return new Response(request.method === 'HEAD' ? null : new Uint8Array(entry.buffer), {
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
        const range = request.headers.get('range')
        if (range) upstreamHeaders['Range'] = range

        const upstream = await fetch(entry.url, {
          method: request.method === 'HEAD' ? 'HEAD' : 'GET',
          headers: upstreamHeaders
        })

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

        let responseBody: ReadableStream<Uint8Array> | null = upstream.body as ReadableStream<Uint8Array> | null
        if (entry.cacheKey && request.method !== 'HEAD' && upstream.body) {
          const contentRange = upstream.headers.get('content-range') || ''
          const contentLength = Number(upstream.headers.get('content-length') ?? 0)
          const MAX_CACHE_BYTES = 80 * 1024 * 1024
          let cacheable = upstream.status === 200
          if (upstream.status === 206) {
            const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange)
            if (m && Number(m[1]) === 0 && Number(m[2]) === Number(m[3]) - 1) cacheable = true
          }
          if (contentLength > MAX_CACHE_BYTES) cacheable = false
          if (cacheable) {
            const [playback, capture] = upstream.body.tee()
            const playbackReader = playback.getReader()
            responseBody = new ReadableStream<Uint8Array>({
              async pull(controller) {
                try {
                  const { done, value } = await playbackReader.read()
                  if (done) controller.close()
                  else if (value) controller.enqueue(value)
                } catch (err) {
                  controller.error(err)
                }
              },
              cancel(reason) {
                try {
                  void playbackReader.cancel(reason)
                } catch {
                  // ignore
                }
                try {
                  void capture.cancel(reason)
                } catch {
                  // ignore
                }
              }
            })
            const cacheKey = entry.cacheKey
            const mime = outHeaders.get('Content-Type') || entry.mimeType
            void (async () => {
              const reader = capture.getReader()
              const chunks: Uint8Array[] = []
              let total = 0
              let complete = false
              try {
                for (;;) {
                  const { done, value } = await reader.read()
                  if (done) {
                    complete = true
                    break
                  }
                  if (!value) continue
                  total += value.byteLength
                  if (total > MAX_CACHE_BYTES) break
                  chunks.push(value)
                }
              } catch {
                complete = false
              }
              if (!complete || total <= 4096) return
              const ext =
                mime.includes('mp4') || mime.includes('m4a')
                  ? 'm4a'
                  : mime.includes('webm')
                    ? 'webm'
                    : mime.includes('flac')
                      ? 'flac'
                      : mime.includes('ogg')
                        ? 'ogg'
                        : 'mp3'
              try {
                cache.putAudioBuffer(cacheKey, Buffer.concat(chunks.map((c) => Buffer.from(c))), ext)
              } catch {
                // ignore cache write errors
              }
            })()
          }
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
        const stat = statSync(filePath)
        const totalSize = stat.size
        const mime = AUDIO_MIME_MAP[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
        const rangeHeader = request.headers.get('range')

        if (rangeHeader) {
          const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader)
          const start = match && match[1] ? Number(match[1]) : 0
          const end = match && match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1

          if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
            return new Response('Requested Range Not Satisfiable', {
              status: 416,
              headers: { 'Content-Range': `bytes */${totalSize}` }
            })
          }

          const chunkSize = end - start + 1
          return new Response(nodeFileToWebStream(filePath, { start, end }), {
            status: 206,
            headers: {
              'Content-Type': mime,
              'Content-Length': String(chunkSize),
              'Content-Range': `bytes ${start}-${end}/${totalSize}`,
              'Accept-Ranges': 'bytes',
              'Access-Control-Allow-Origin': '*'
            }
          })
        }

        return new Response(nodeFileToWebStream(filePath), {
          status: 200,
          headers: {
            'Content-Type': mime,
            'Content-Length': String(totalSize),
            'Accept-Ranges': 'bytes',
            'Access-Control-Allow-Origin': '*'
          }
        })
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
        const stat = statSync(filePath)
        const totalSize = stat.size
        const ext = extname(filePath).toLowerCase()
        const mime = entry.mime || IMAGE_MIME_MAP[ext] || 'video/mp4'
        const rangeHeader = request.headers.get('range')
        if (rangeHeader) {
          const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader)
          const start = match?.[1] ? parseInt(match[1], 10) : 0
          const end = match?.[2] ? Math.min(parseInt(match[2], 10), totalSize - 1) : totalSize - 1
          if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
            return new Response(null, {
              status: 416,
              headers: { 'Content-Range': `bytes */${totalSize}` }
            })
          }
          return new Response(nodeFileToWebStream(filePath, { start, end }), {
            status: 206,
            headers: {
              'Content-Type': mime,
              'Content-Range': `bytes ${start}-${end}/${totalSize}`,
              'Content-Length': String(end - start + 1),
              'Accept-Ranges': 'bytes',
              'Cache-Control': 'no-cache',
              'Access-Control-Allow-Origin': '*'
            }
          })
        }
        return new Response(nodeFileToWebStream(filePath), {
          status: 200,
          headers: {
            'Content-Type': mime,
            'Content-Length': String(totalSize),
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-cache',
            'Access-Control-Allow-Origin': '*'
          }
        })
      }

      return new Response('Unknown resource', { status: 404 })
    } catch (err) {
      console.error('[vinyl-local protocol]', err)
      return new Response('Internal protocol error', { status: 500 })
    }
  })
}
