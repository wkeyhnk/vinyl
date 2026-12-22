import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { handleMock } = vi.hoisted(() => ({ handleMock: vi.fn() }))

vi.mock('electron', () => ({
  protocol: {
    handle: handleMock,
    registerSchemesAsPrivileged: vi.fn()
  }
}))

import { mountLocalStreamProtocol } from '../src/main/protocol/localStreamProtocol'
import { streamProxy } from '../src/main/protocol/streamProxy'
import { DiskCache } from '../src/main/storage/diskCache'

const dirs: string[] = []
let cache: DiskCache
let handler: (request: Request) => Promise<Response>

function makeCache(): DiskCache {
  const dir = mkdtempSync(join(tmpdir(), 'vinyl-protocol-test-'))
  dirs.push(dir)
  return new DiskCache(dir, 1024 * 1024, 1024 * 1024)
}

function tokenOf(proxyUrl: string): string {
  return proxyUrl.replace('vinyl-local://stream/', '')
}

beforeEach(() => {
  handleMock.mockClear()
  cache = makeCache()
  mountLocalStreamProtocol({ getLocalTrackById: vi.fn(), getLocalFolders: vi.fn(() => []) } as never, cache)
  handler = handleMock.mock.calls[0][1] as (request: Request) => Promise<Response>
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  while (dirs.length > 0) {
    rmSync(dirs.pop()!, { recursive: true, force: true })
  }
})

describe('localStreamProtocol', () => {
  it('caches audio only after a complete upstream 200 body with matching Content-Length', async () => {
    const audio = new Uint8Array(5000)
    audio.fill(7)
    const cacheKey = 'audio::cache::complete'
    const token = tokenOf(streamProxy.register('http://upstream.test/complete.mp3', {}, 'audio/mpeg', cacheKey))
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(audio, {
        status: 200,
        headers: {
          'Content-Type': 'audio/mpeg',
          'Content-Length': String(audio.length)
        }
      })
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await handler(new Request(`vinyl-local://stream/${token}`))
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*')
    const body = new Uint8Array(await res.arrayBuffer())
    expect(body.length).toBe(audio.length)

    const hit = cache.getAudioPath(cacheKey)
    expect(hit).not.toBeNull()
    expect(readFileSync(hit!.filePath)).toEqual(Buffer.from(audio))
  })

  it('does not cache a truncated 200 stream whose body is shorter than Content-Length', async () => {
    const cacheKey = 'audio::cache::truncated-200'
    const token = tokenOf(streamProxy.register('http://upstream.test/truncated.mp3', {}, 'audio/mpeg', cacheKey))
    const partial = new Uint8Array(5000)
    partial.fill(3)
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(partial)
        controller.close()
      }
    })
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(body, {
          status: 200,
          headers: {
            'Content-Type': 'audio/mpeg',
            'Content-Length': '6000'
          }
        })
      )
    )

    const res = await handler(new Request(`vinyl-local://stream/${token}`))
    await res.arrayBuffer()
    expect(cache.getAudioPath(cacheKey)).toBeNull()
  })

  it('caches a complete full-length 206 body but rejects partial 206 bodies', async () => {
    const fullKey = 'audio::cache::full-206'
    const fullToken = tokenOf(streamProxy.register('http://upstream.test/full.flac', {}, 'audio/flac', fullKey))
    const audio = new Uint8Array(5000)
    audio.fill(9)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(audio, {
          status: 206,
          headers: {
            'Content-Type': 'audio/flac',
            'Content-Length': String(audio.length),
            'Content-Range': `bytes 0-${audio.length - 1}/${audio.length}`
          }
        })
      )
    )

    let res = await handler(new Request(`vinyl-local://stream/${fullToken}`))
    await res.arrayBuffer()
    expect(cache.getAudioPath(fullKey)).not.toBeNull()

    const partialKey = 'audio::cache::partial-206'
    const partialToken = tokenOf(
      streamProxy.register('http://upstream.test/partial.flac', {}, 'audio/flac', partialKey)
    )
    const shortBody = new Uint8Array(5000)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(shortBody, {
          status: 206,
          headers: {
            'Content-Type': 'audio/flac',
            'Content-Length': String(shortBody.length),
            'Content-Range': `bytes 100-${100 + shortBody.length - 1}/9999`
          }
        })
      )
    )

    res = await handler(new Request(`vinyl-local://stream/${partialToken}`))
    await res.arrayBuffer()
    expect(cache.getAudioPath(partialKey)).toBeNull()
  })

  it('does not cache cancelled streams and cancels the upstream body', async () => {
    const cacheKey = 'audio::cache::cancelled'
    const token = tokenOf(streamProxy.register('http://upstream.test/cancel.mp3', {}, 'audio/mpeg', cacheKey))
    let upstreamCancelled = false
    const chunk = new Uint8Array(5000)
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk)
      },
      cancel() {
        upstreamCancelled = true
      }
    })
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(body, {
          status: 200,
          headers: {
            'Content-Type': 'audio/mpeg',
            'Content-Length': String(chunk.length)
          }
        })
      )
    )

    const res = await handler(new Request(`vinyl-local://stream/${token}`))
    const reader = res.body!.getReader()
    const first = await reader.read()
    expect(first.done).toBe(false)
    await reader.cancel('client stopped')
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(upstreamCancelled).toBe(true)
    expect(cache.getAudioPath(cacheKey)).toBeNull()
  })

  it('propagates request aborts to the upstream fetch signal', async () => {
    const token = tokenOf(streamProxy.register('http://upstream.test/abort.mp3', {}, 'audio/mpeg', 'audio::abort'))
    let capturedSignal: AbortSignal | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined
        return new Promise<Response>((_resolve, reject) => {
          capturedSignal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'))
          })
        })
      })
    )
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const controller = new AbortController()
    const pending = handler(new Request(`vinyl-local://stream/${token}`, { signal: controller.signal }))
    await Promise.resolve()
    controller.abort()
    const res = await pending
    expect(capturedSignal?.aborted).toBe(true)
    expect(res.status).toBe(500)
  })

  it('serves strict Range and HEAD responses consistently with CORS headers', async () => {
    const buffer = Buffer.from('0123456789')
    const token = tokenOf(streamProxy.registerBuffer(buffer, 'audio/mpeg'))
    const url = `vinyl-local://stream/${token}`

    const suffix = await handler(new Request(url, { headers: { Range: 'bytes=-3' } }))
    expect(suffix.status).toBe(206)
    expect(suffix.headers.get('Content-Range')).toBe('bytes 7-9/10')
    expect(suffix.headers.get('Content-Length')).toBe('3')
    expect(suffix.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(await suffix.text()).toBe('789')

    const head = await handler(new Request(url, { method: 'HEAD', headers: { Range: 'bytes=2-' } }))
    expect(head.status).toBe(206)
    expect(head.headers.get('Content-Range')).toBe('bytes 2-9/10')
    expect(head.headers.get('Content-Length')).toBe('8')
    expect(head.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(await head.text()).toBe('')

    const invalid = ['bytes=5-2', 'bytes=0-1,4-5', 'bytes=-0', 'bytes=10-12', 'bytes=']
    for (const range of invalid) {
      const res = await handler(new Request(url, { headers: { Range: range } }))
      expect(res.status).toBe(416)
      expect(res.headers.get('Content-Range')).toBe('bytes */10')
    }
  })
})
