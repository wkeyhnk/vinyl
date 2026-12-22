import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchSyncedPublicLyrics, sanitizeSyncedLines } from '../src/main/providers/sharedLyrics'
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
