import { afterEach, describe, expect, it, vi } from 'vitest'
import { YandexMusicProvider } from '../src/main/providers/yandexProvider'
import type { ProviderContext } from '../src/main/providers/types'

function rawTrack(id: string, title: string, artist: string) {
  return {
    id,
    title,
    durationMs: 180000,
    coverUri: `avatars.yandex.net/get-music-content/1/${id}/%%`,
    artists: [{ id: `artist-${id}`, name: artist }],
    albums: [{ id: `album-${id}`, title: `Album ${id}`, coverUri: `avatars.yandex.net/get-music-content/1/${id}/%%` }]
  }
}

function jsonResponse(data: unknown) {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => data,
    text: async (): Promise<string> => JSON.stringify(data)
  }
}

describe('Yandex personalized Explore', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('builds taste-based recommendations without falling back to the chart', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-22T12:00:00Z'))
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('/account/status')) {
        return jsonResponse({ result: { account: { uid: '42', displayName: 'Listener' } } })
      }
      if (url.includes('/users/42/likes/tracks')) {
        return jsonResponse({
          result: {
            tracks: [
              { track: rawTrack('liked-1', 'Liked One', 'Artist A') },
              { track: rawTrack('liked-2', 'Liked Two', 'Artist B') }
            ]
          }
        })
      }
      if (url.includes('/tracks?track-ids=')) {
        return jsonResponse({ result: [rawTrack('hist-1', 'History One', 'Artist C')] })
      }
      if (url.includes('/rotor/station/')) {
        return jsonResponse({
          result: { sequence: [{ track: rawTrack('rotor-1', 'Rotor One', 'Artist D') }] }
        })
      }
      if (/\/tracks\/[^/?]+\/similar/.test(url)) {
        const seedId = decodeURIComponent(url.match(/\/tracks\/([^/?]+)\/similar/)![1])
        return jsonResponse({
          result: {
            similarTracks: Array.from({ length: 10 }, (_, i) => ({
              track: rawTrack(`sim-${seedId}-${i}`, `Similar ${seedId} ${i}`, `Artist S${i}`)
            }))
          }
        })
      }
      if (url.includes('/playlists/list')) return jsonResponse({ result: [] })
      if (url.includes('/landing3/chart')) {
        return jsonResponse({ result: { chart: { tracks: [{ track: rawTrack('chart-1', 'Chart One', 'Chart') }] } } })
      }
      if (url.includes('/search')) return jsonResponse({ result: { tracks: { results: [] }, albums: { results: [] }, artists: { results: [] }, playlists: { results: [] } } })
      return jsonResponse({ result: {} })
    })
    vi.stubGlobal('fetch', fetchMock)

    const ctx = {
      vault: {
        get: () => ({ source: 'yandex', token: 'token', cookie: '', profile: {} })
      },
      db: {
        getPlayCountMap: () => new Map([['hist-1', 7]]),
        getRecentPlayCounts: () => [{ trackId: 'hist-1', count: 7, lastPlayedAt: Date.now() }]
      },
      cache: {},
      getMainWindow: () => null,
      emitScanProgress: () => {},
      emitLibraryChanged: () => {}
    } as unknown as ProviderContext

    const provider = new YandexMusicProvider(ctx)
    const feed = await provider.getExploreFeed(0)
    const urls = fetchMock.mock.calls.map((c) => String(c[0]))

    expect(urls.some((u) => u.includes('/landing3/chart'))).toBe(false)
    expect(urls.some((u) => u.includes('/rotor/station/user:onyourwave/tracks'))).toBe(true)
    expect(urls.some((u) => u.includes('/similar'))).toBe(true)
    expect(feed.source).toBe('yandex')
    expect(feed.guessYouLike.some((t) => t.id === 'rotor-1')).toBe(true)
    expect(feed.guessYouLike.some((t) => t.id === 'chart-1')).toBe(false)
    expect(feed.daily30.length).toBeGreaterThan(0)
    expect(feed.daily30.some((t) => t.title === 'History One' || t.id === 'hist-1')).toBe(true)
    expect(feed.top30Days[0]?.id).toBe('hist-1')
    expect(feed.top30Days[0]?.playCount).toBe(7)
    expect(feed.tasteProfile.topArtists.length).toBeGreaterThan(0)

    const batch = await provider.getGuessYouLikeBatch(['rotor-1', 'liked-1'])
    expect(batch.length).toBeGreaterThan(0)
    expect(batch.some((t) => t.id === 'rotor-1')).toBe(false)
    expect(batch.some((t) => t.id === 'liked-1')).toBe(false)
  })

  it('uses the chart only when a fresh account has no taste signals at all', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('/account/status')) {
        return jsonResponse({ result: { account: { uid: '7', displayName: 'New' } } })
      }
      if (url.includes('/likes/tracks')) return jsonResponse({ result: { tracks: [] } })
      if (url.includes('/rotor/station/')) return jsonResponse({ result: { sequence: [] } })
      if (url.includes('/playlists/list')) return jsonResponse({ result: [] })
      if (url.includes('/landing3/chart')) {
        return jsonResponse({ result: { chart: { tracks: [{ track: rawTrack('chart-1', 'Chart One', 'Chart') }] } } })
      }
      return jsonResponse({ result: [] })
    })
    vi.stubGlobal('fetch', fetchMock)

    const ctx = {
      vault: {
        get: () => ({ source: 'yandex', token: 'token', cookie: '', profile: {} })
      },
      db: {
        getPlayCountMap: () => new Map(),
        getRecentPlayCounts: () => []
      },
      cache: {},
      getMainWindow: () => null,
      emitScanProgress: () => {},
      emitLibraryChanged: () => {}
    } as unknown as ProviderContext

    const provider = new YandexMusicProvider(ctx)
    const feed = await provider.getExploreFeed(0)
    expect(feed.guessYouLike.some((t) => t.id === 'chart-1')).toBe(true)
  })
})

describe('Yandex stream resolution headers', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps download-info on the classic OAuth headers without the Android client override', async () => {
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/tracks/123/download-info')) {
        return jsonResponse({
          result: [
            {
              codec: 'mp3',
              bitrateInKbps: 320,
              preview: false,
              downloadInfoUrl: 'https://example.test/download-info/123'
            }
          ]
        })
      }
      if (url === 'https://example.test/download-info/123') {
        return {
          ok: true,
          status: 200,
          text: async (): Promise<string> =>
            '<download-info><host>mds.storage.yandex.net</host><path>/rmusic/test</path><ts>abc</ts><s>sig</s></download-info>'
        }
      }
      return jsonResponse({ result: {} })
    })
    vi.stubGlobal('fetch', fetchMock)

    const ctx = {
      vault: {
        get: () => ({ source: 'yandex', token: 'token', cookie: '', profile: {} })
      },
      db: {},
      cache: {}
    } as unknown as ProviderContext
    const provider = new YandexMusicProvider(ctx)
    const res = await provider.resolveStreamUrl(
      {
        id: '123',
        source: 'yandex',
        title: 'Track',
        artist: 'Artist',
        albumId: 'a',
        albumTitle: 'Album',
        duration: 180
      },
      'high'
    )

    const infoCall = fetchMock.mock.calls.find((c) => String(c[0]).includes('/download-info'))!
    const headers = (infoCall[1]?.headers ?? {}) as Record<string, string>
    expect(headers.Authorization).toBe('OAuth token')
    expect(headers['User-Agent']).toBeTruthy()
    expect(headers['X-Yandex-Music-Client']).toBeUndefined()
    expect(res.url).toContain('vinyl-local://stream/')
    expect(res.isPreviewOnly).toBe(false)
  })
})
