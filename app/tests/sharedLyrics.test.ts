import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MIN_MATCH_SCORE,
  buildQueryPlan,
  evaluateMatch,
  fetchSyncedPublicLyrics,
  queryPairs,
  sanitizeSyncedLines,
  scoreMatch
} from '../src/main/providers/sharedLyrics'
import type { Track } from '../src/shared/types'

const track: Track = {
  id: '1',
  source: 'yandex',
  title: 'I Am A God',
  artist: 'Kanye West',
  albumId: 'a',
  albumTitle: 'Yeezus',
  duration: 236
}

function res(json: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => json,
    text: async (): Promise<string> => JSON.stringify(json)
  }
}

describe('synced lyrics resolver', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('accepts synced LRC and rejects plain lyrics without timestamps', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('lrclib.net/api/get')) {
        return res({ syncedLyrics: null, plainLyrics: 'plain text without timestamps', duration: 236 })
      }
      if (url.includes('lrclib.net/api/search')) return res([])
      if (url.includes('music.163.com')) return res({ result: { songs: [] } })
      return res({})
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await fetchSyncedPublicLyrics(track, 500)
    expect(result.lines).toHaveLength(0)

    const fetchSynced = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('lrclib.net/api/get')) {
        return res({
          trackName: 'I Am A God',
          artistName: 'Kanye West',
          duration: 236,
          syncedLyrics: '[00:10.00]I am a god\n[00:14.50]Hurry up with my damn massage\n'
        })
      }
      return res({}, false, 404)
    })
    vi.stubGlobal('fetch', fetchSynced)
    const synced = await fetchSyncedPublicLyrics(track, 500)
    expect(synced.lines.length).toBe(2)
    expect(synced.lines[0].time).toBeCloseTo(10, 1)
    expect(synced.lines[0].text).toBe('I am a god')
  })

  it('falls back to NetEase synced LRC when LRCLIB has no match', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('lrclib.net')) return res({}, false, 404)
      if (url.includes('cloudsearch/pc')) {
        return res({
          result: {
            songs: [
              {
                id: 26524148,
                name: 'I Am A God',
                ar: [{ name: 'Kanye West' }],
                dt: 236000,
                al: { name: 'Yeezus' }
              }
            ]
          }
        })
      }
      if (url.includes('/api/song/lyric')) {
        return res({ lrc: { lyric: '[00:10.00]I am a god\n[00:14.50]Hurry up\n' } })
      }
      return res({}, false, 404)
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await fetchSyncedPublicLyrics(track, 500)
    expect(result.lines.map((l) => l.text)).toEqual(['I am a god', 'Hurry up'])
  })
})

describe('credit line cleanup', () => {
  it('removes NetEase producer/writer credit blocks and same-timestamp continuations', () => {
    const cleaned = sanitizeSyncedLines([
      { time: 0.3, text: "Producers：Kanye West/Boogz/Angel López" },
      { time: 0.3, text: 'Writers：No Malice/Sean Leon' },
      { time: 0.3, text: 'Bourne/Federico Vindver/Angel López/Kenny G' },
      { time: 0.3, text: 'Sample：Costume Party(2010)—Two Door Cinema Club' },
      { time: 0.5, text: 'Producers;Brian "All Day" Miller/Timbaland' },
      { time: 0.5, text: 'Travis Scott/Donda West：' },
      { time: 6.28, text: 'Oh, oh, oh, oh' },
      { time: 31.54, text: 'Use this gospel for protection' }
    ])
    expect(cleaned.map((l) => l.text)).toEqual(['Oh, oh, oh, oh', 'Use this gospel for protection'])
  })

  it('normalizes SoundCloud collab titles and featured artists when querying synced lyrics', async () => {
    const seenQueries: string[] = []
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('lrclib.net')) return res({}, false, 404)
      if (url.includes('cloudsearch/pc')) {
        const s = new URL(url).searchParams.get('s') || ''
        seenQueries.push(s)
        if (/true love/i.test(s) && /(xxxtentacion|kanye west)/i.test(s)) {
          return res({
            result: {
              songs: [
                {
                  id: 1222791640,
                  name: 'True Love',
                  ar: [{ name: 'Kanye West' }, { name: 'XXXTENTACION' }],
                  dt: 148816,
                  al: { name: 'True Love' }
                }
              ]
            }
          })
        }
        return res({ result: { songs: [] } })
      }
      if (url.includes('/api/song/lyric')) {
        return res({ lrc: { lyric: '[00:05.00]True love\n[00:10.00]Shouldn\'t be this complicated\n' } })
      }
      return res({}, false, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await fetchSyncedPublicLyrics(
      {
        id: '1276358503',
        source: 'soundcloud',
        title: 'Kanye West & XXXTENTACION - True Love',
        artist: 'XXXTENTACION',
        albumId: 'sc',
        albumTitle: 'SoundCloud',
        duration: 148.6
      },
      800
    )
    expect(seenQueries.some((q) => /^True Love (Kanye West|XXXTENTACION)$/i.test(q))).toBe(true)
    expect(result.lines.map((l) => l.text)).toEqual([
      'True love',
      "Shouldn't be this complicated"
    ])
  })
})

describe('synced lyrics matching quality', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('rejects an exact-title candidate by a different artist', async () => {
    const plan = buildQueryPlan(track)
    const evaluation = evaluateMatch(plan, track, 'I Am A God', 'Drake', 236, 'Yeezus')
    expect(evaluation.accepted).toBe(false)
    expect(evaluation.rejectReason).toBe('artist')
    expect(scoreMatch(plan, track, 'I Am A God', 'Drake', 236, 'Yeezus')).toBeLessThan(MIN_MATCH_SCORE)

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('lrclib.net/api/get')) {
        return res({
          trackName: 'I Am A God',
          artistName: 'Drake',
          duration: 236,
          albumName: 'Yeezus',
          syncedLyrics: '[00:10.00]Wrong artist line\n'
        })
      }
      return res({}, false, 404)
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await fetchSyncedPublicLyrics(track, 500)
    expect(result.lines).toHaveLength(0)
  })

  it('waits for both providers and prefers slow exact LRCLIB over a fast weak NetEase hit', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('lrclib.net/api/get')) {
        await new Promise((resolve) => setTimeout(resolve, 80))
        return res({
          trackName: 'I Am A God',
          artistName: 'Kanye West',
          duration: 236,
          albumName: 'Yeezus',
          syncedLyrics: '[00:10.00]Exact LRCLIB line\n'
        })
      }
      if (url.includes('cloudsearch/pc')) {
        return res({
          result: {
            songs: [
              {
                id: 991,
                name: 'I Am A God Live',
                ar: [{ name: 'Kanye West' }],
                dt: 236000,
                al: { name: 'Yeezus' }
              }
            ]
          }
        })
      }
      if (url.includes('/api/song/lyric')) {
        return res({ lrc: { lyric: '[00:10.00]Weak NetEase line\n' } })
      }
      return res({}, false, 404)
    })
    vi.stubGlobal('fetch', fetchMock)
    const start = Date.now()
    const result = await fetchSyncedPublicLyrics(track, 600)
    expect(Date.now() - start).toBeGreaterThanOrEqual(70)
    expect(result.lines.map((l) => l.text)).toEqual(['Exact LRCLIB line'])
    expect(result.source).toBe('online')
  })

  it('handles symbol-only artists like ¥$ with aliases and without auto-passing unrelated artists', async () => {
    const vulturesTrack: Track = {
      id: 'carnival',
      source: 'youtube',
      title: 'Carnival',
      artist: '¥$',
      albumId: 'v1',
      albumTitle: 'VULTURES 1',
      duration: 259
    }
    const plan = buildQueryPlan(vulturesTrack)
    expect(evaluateMatch(plan, vulturesTrack, 'Carnival', '¥$', 259, 'VULTURES 1').accepted).toBe(true)
    expect(evaluateMatch(plan, vulturesTrack, 'Carnival', 'Ye & Ty Dolla $ign', 259, 'VULTURES 1').accepted).toBe(true)
    expect(evaluateMatch(plan, vulturesTrack, 'Carnival', 'Kanye West', 259, 'VULTURES 1').accepted).toBe(true)
    expect(evaluateMatch(plan, vulturesTrack, 'Carnival', 'Metro Boomin', 259, 'VULTURES 1').accepted).toBe(false)
    expect(evaluateMatch(plan, vulturesTrack, 'Carnival', 'Unknown Artist', 259, 'VULTURES 1').accepted).toBe(false)

    // LRCLIB only knows the song under the alias Kanye West.
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname === '/api/get') {
        const artistName = url.searchParams.get('artist_name') || ''
        if (artistName === 'Kanye West') {
          return res({
            trackName: 'Carnival',
            artistName: 'Kanye West',
            duration: 259,
            albumName: 'VULTURES 1',
            syncedLyrics: '[00:10.00]Alias match line\n'
          })
        }
      }
      return res({}, false, 404)
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await fetchSyncedPublicLyrics(vulturesTrack, 500)
    expect(result.lines.map((l) => l.text)).toEqual(['Alias match line'])
  })

  it('requires duration confidence when both durations are known', async () => {
    const plan = buildQueryPlan(track)
    const mismatch = evaluateMatch(plan, track, 'I Am A God', 'Kanye West', 210, 'Yeezus')
    expect(mismatch.accepted).toBe(false)
    expect(mismatch.rejectReason).toBe('duration')
    expect(scoreMatch(plan, track, 'I Am A God', 'Kanye West', 210, 'Yeezus')).toBeLessThan(MIN_MATCH_SCORE)
    // Unknown candidate duration still allows an otherwise exact match.
    expect(evaluateMatch(plan, track, 'I Am A God', 'Kanye West', 0, 'Yeezus').accepted).toBe(true)

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('lrclib.net/api/get')) {
        return res({
          trackName: 'I Am A God',
          artistName: 'Kanye West',
          duration: 210,
          albumName: 'Yeezus',
          syncedLyrics: '[00:10.00]Duration mismatch line\n'
        })
      }
      return res({}, false, 404)
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await fetchSyncedPublicLyrics(track, 500)
    expect(result.lines).toHaveLength(0)
  })

  it('normalizes (ft. ...) titles and SoundCloud artist-title queries', () => {
    const ftTrack: Track = {
      id: 'ft',
      source: 'soundcloud',
      title: 'Song (ft. Guest)',
      artist: 'Main Artist',
      albumId: 'sc',
      albumTitle: 'SoundCloud',
      duration: 200
    }
    const ftPlan = buildQueryPlan(ftTrack)
    expect(ftPlan.title).toBe('Song')
    expect(ftPlan.titles).toEqual(['Song'])
    expect(ftPlan.artists).toEqual(expect.arrayContaining(['Main Artist', 'Guest']))

    const scTrack: Track = {
      id: 'sc',
      source: 'soundcloud',
      title: 'Artist A & Artist B - Collab Song (feat. Guest)',
      artist: 'Artist B',
      albumId: 'sc',
      albumTitle: 'SoundCloud',
      duration: 180
    }
    const scPlan = buildQueryPlan(scTrack)
    expect(scPlan.title).toBe('Collab Song')
    expect(scPlan.artists).toEqual(expect.arrayContaining(['Artist A', 'Artist B', 'Guest']))
    const pairs = queryPairs(scPlan)
    expect(pairs.some((p) => p.title === 'Collab Song' && p.artist === 'Artist A')).toBe(true)
    expect(pairs.some((p) => p.title === 'Collab Song' && p.artist === 'Artist B')).toBe(true)
  })

  it('keeps a real lyric line that shares a timestamp with credits', () => {
    const cleaned = sanitizeSyncedLines([
      { time: 0, text: 'Song Title' },
      { time: 0, text: 'Producers: Someone' },
      { time: 0.3, text: 'A/B/C/D' },
      { time: 0.3, text: 'Producers: Someone' },
      { time: 5, text: 'Real line' }
    ])
    expect(cleaned.map((l) => l.text)).toEqual(['Song Title', 'Real line'])
  })

  it('cleans duplicate/near-duplicate rows, equal translations and 00:00 headers', () => {
    const cleaned = sanitizeSyncedLines(
      [
        { time: 0, text: 'Song Title' },
        { time: 0, text: 'Artist' },
        { time: 5, text: 'I still get lost at night', translation: 'i still get lost at night!' },
        { time: 5.2, text: 'I still get lost at night!' },
        { time: 12, text: 'Real line' },
        { time: 20, text: 'Real line' }
      ],
      { title: 'Song Title', artist: 'Artist' }
    )
    expect(cleaned.map((l) => `${l.time}:${l.text}`)).toEqual([
      '5:I still get lost at night',
      '12:Real line',
      '20:Real line'
    ])
    expect(cleaned[0].translation).toBeUndefined()
  })
})
