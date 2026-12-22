import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  extToAudioMime,
  looksLikeTextOrHtml,
  parseRangeHeader,
  sniffAudioMime,
  streamProxy,
  STREAM_TOKEN_RECENT_MS,
  STREAM_TOKEN_TTL_MS
} from '../src/main/protocol/streamProxy'

function tokenOf(proxyUrl: string): string {
  return proxyUrl.replace('vinyl-local://stream/', '')
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('parseRangeHeader', () => {
  it('parses closed, open-ended and suffix ranges with clamping', () => {
    expect(parseRangeHeader(null, 100)).toBeNull()
    expect(parseRangeHeader('bytes=0-99', 100)).toEqual({ start: 0, end: 99 })
    expect(parseRangeHeader('bytes=10-20', 100)).toEqual({ start: 10, end: 20 })
    expect(parseRangeHeader('bytes=10-500', 100)).toEqual({ start: 10, end: 99 })
    expect(parseRangeHeader('bytes=10-', 100)).toEqual({ start: 10, end: 99 })
    expect(parseRangeHeader('bytes=-500', 100)).toEqual({ start: 0, end: 99 })
    expect(parseRangeHeader('bytes=-25', 100)).toEqual({ start: 75, end: 99 })
    expect(parseRangeHeader('bytes=0-0', 1)).toEqual({ start: 0, end: 0 })
  })

  it('rejects malformed, multiple, zero-suffix and unsatisfiable ranges', () => {
    const invalid = [
      'bytes=',
      'bytes=-',
      'bytes=-0',
      'bytes=5-2',
      'bytes=100-',
      'bytes=100-200',
      'bytes=0-1,3-4',
      'bytes=abc-def',
      'bytes=0-10 ',
      ' bytes=0-10',
      'items=0-10',
      'bytes=99999999999999999999999999-',
      'bytes=-99999999999999999999999999'
    ]
    for (const header of invalid) {
      expect(parseRangeHeader(header, 100)).toBe('invalid')
    }
    expect(parseRangeHeader('bytes=0-0', 0)).toBe('invalid')
    expect(parseRangeHeader('bytes=-1', 0)).toBe('invalid')
  })
})

describe('streamProxy utilities', () => {
  it('sniffs FLAC, MP3, OGG, WAV, and M4A magic bytes accurately', () => {
    expect(sniffAudioMime(new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0, 0]))).toBe('audio/flac')
    expect(sniffAudioMime(new Uint8Array([0x49, 0x44, 0x33, 0x03, 0, 0]))).toBe('audio/mpeg')
    expect(sniffAudioMime(new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 0]))).toBe('audio/ogg')
    expect(sniffAudioMime(new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]))).toBe('audio/mp4')
  })

  it('rejects HTML/JSON error pages disguised as stream responses', () => {
    const html = new Uint8Array(Buffer.from('<html><body>404</body></html>'))
    expect(looksLikeTextOrHtml(html, 'application/octet-stream')).toBe(true)
    expect(looksLikeTextOrHtml(new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0, 0]), 'audio/flac')).toBe(false)
    expect(extToAudioMime('.m4a')).toBe('audio/mp4')
  })

  it('registers and retrieves proxied stream entries', () => {
    const url = streamProxy.register('http://aqqmusic.tc.qq.com/test.flac', { Referer: 'https://y.qq.com/' }, 'audio/flac')
    expect(url.startsWith('vinyl-local://stream/')).toBe(true)
    const token = url.replace('vinyl-local://stream/', '')
    const entry = streamProxy.get(token)
    expect(entry?.url).toBe('http://aqqmusic.tc.qq.com/test.flac')
    expect(entry?.mimeType).toBe('audio/flac')
  })

  it('keeps recently used tokens with LRU eviction and expires idle tokens by TTL', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(0))

    const tokens: string[] = []
    for (let i = 0; i < 120; i++) {
      tokens.push(tokenOf(streamProxy.register(`http://example.test/${i}.mp3`, {}, 'audio/mpeg')))
    }
    expect(tokens).toHaveLength(120)

    vi.advanceTimersByTime(STREAM_TOKEN_RECENT_MS + 1000)
    expect(streamProxy.get(tokens[0])).toBeDefined()

    const newToken = tokenOf(streamProxy.register('http://example.test/new.mp3', {}, 'audio/mpeg'))
    expect(streamProxy.get(tokens[0])).toBeDefined()
    expect(streamProxy.get(tokens[1])).toBeUndefined()
    expect(streamProxy.get(newToken)).toBeDefined()

    vi.advanceTimersByTime(STREAM_TOKEN_TTL_MS + 1)
    expect(streamProxy.get(newToken)).toBeUndefined()
  })

  it('probeAndRegister reads only a bounded prefix and cancels the response body', async () => {
    let cancelled = false
    const payload = new Uint8Array(16 * 1024)
    payload.set([0x66, 0x4c, 0x61, 0x43]) // fLaC
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(payload)
      },
      cancel() {
        cancelled = true
      }
    })
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(body, {
        status: 206,
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(payload.length) }
      })
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await streamProxy.probeAndRegister(['http://example.test/probe'], {
      timeoutMs: 1000
    })
    expect(result?.mimeType).toBe('audio/flac')
    expect(cancelled).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const init = fetchMock.mock.calls[0][1] as RequestInit
    expect(init.headers).toMatchObject({ Range: 'bytes=0-63' })
  })

  it('probeAndRegister cancels failed response bodies and clears timers', async () => {
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      pull() {},
      cancel() {
        cancelled = true
      }
    })
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(body, { status: 500 }))
      .mockResolvedValueOnce(
        new Response(new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), {
          status: 200,
          headers: { 'Content-Type': 'audio/flac' }
        })
      )
    vi.stubGlobal('fetch', fetchMock)

    const result = await streamProxy.probeAndRegister([
      'http://example.test/fail',
      'http://example.test/ok'
    ])
    expect(cancelled).toBe(true)
    expect(result?.matchedUrl).toBe('http://example.test/ok')
    expect(result?.mimeType).toBe('audio/flac')
  })

  it('probeAndRegister aborts a hanging fetch on timeout', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'))
          })
        })
    )
    vi.stubGlobal('fetch', fetchMock)

    const pending = streamProxy.probeAndRegister(['http://example.test/hang'], { timeoutMs: 50 })
    await vi.advanceTimersByTimeAsync(60)
    expect(await pending).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })
})
