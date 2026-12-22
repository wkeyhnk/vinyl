import { describe, expect, it } from 'vitest'
import {
  findActiveLyricIndex,
  findPreviewLyricIndex,
  getLineVocalEndTime,
  getVisibleTranslation,
  isForeignLyrics,
  lyricsTextEqual,
  normalizeLyricText,
  parseLrc,
  parseQrc,
  parseYrc,
  sanitizeLyricLines
} from '../src/shared/lrcParser'

describe('lrcParser', () => {
  it('parses timestamps, multi-timestamps, HTML entities, and bilingual translations while ignoring // placeholders', () => {
    const raw = `
[ti:Style]
[00:10.50][01:10.00]Midnight
[00:14.20]You come and pick me up, I&apos;m ready
`
    const trans = `
[00:10.50]\u5348\u591c\u65f6\u5206
[00:14.25]\u4f60\u5f00\u8f66\u6765\u63a5\u6211 \u6211\u51c6\u5907\u597d\u4e86
[01:10.00]//
`
    const lines = parseLrc(raw, trans)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toEqual({ time: 10.5, text: 'Midnight', translation: '\u5348\u591c\u65f6\u5206' })
    expect(lines[1].text).toBe("You come and pick me up, I'm ready")
    expect(lines[1].translation).toBe('\u4f60\u5f00\u8f66\u6765\u63a5\u6211 \u6211\u51c6\u5907\u597d\u4e86')
    expect(lines[2].time).toBe(70)
    expect(lines[2].translation).toBeUndefined()
    expect(isForeignLyrics(lines)).toBe(true)
  })

  it('applies [offset:+/-ms] tags and blank stop timestamps as line endTime', () => {
    const raw = `
[offset:+500]
[00:05.00]First line
[00:08.00]
[00:25.00]After instrumental
`
    const lines = parseLrc(raw)
    expect(lines).toHaveLength(2)
    // Positive offset delays lyrics: timestamps shift forward.
    expect(lines[0].time).toBeCloseTo(5.5, 3)
    expect(lines[0].endTime).toBeCloseTo(8.5, 3)
    expect(getLineVocalEndTime(lines, 0, 120)).toBeCloseTo(8.5, 3)
    expect(lines[1].time).toBeCloseTo(25.5, 3)
  })

  it('applies offsets consistently to enhanced word timings and translations', () => {
    const raw = `[offset:+500]
[00:05.00]<00:05.00>Hello <00:05.50>world
[00:09.00]Next
`
    const trans = `[offset:+500]
[00:05.00]\u4f60\u597d\u4e16\u754c
`
    const lines = parseLrc(raw, trans)
    expect(lines).toHaveLength(2)
    expect(lines[0].time).toBeCloseTo(5.5, 3)
    expect(lines[0].words?.[0].time).toBeCloseTo(5.5, 3)
    expect(lines[0].words?.[1].time).toBeCloseTo(6, 3)
    expect(lines[0].translation).toBe('\u4f60\u597d\u4e16\u754c')
    expect(lines[1].time).toBeCloseTo(9.5, 3)

    const negative = parseLrc('[offset:-500]\n[00:05.00]Earlier\n')
    expect(negative[0].time).toBeCloseTo(4.5, 3)
  })

  it('does not merge equal-timestamp credit lines into inline translations', () => {
    const raw = `[00:00.00]Song Title
[00:00.00]\u4f5c\u8bcd : Someone
[00:05.00]Hello
[00:05.00]\u4f60\u597d
[00:05.00]Producers: Someone
[00:10.00]World
[00:10.00]World
`
    const lines = parseLrc(raw)
    const title = lines.find((l) => l.text === 'Song Title')
    expect(title?.translation).toBeUndefined()
    const hello = lines.find((l) => l.text === 'Hello')
    expect(hello?.translation).toBe('\u4f60\u597d')
    expect(lines.find((l) => l.text === '\u4f5c\u8bcd : Someone')?.translation).toBeUndefined()
    expect(lines.find((l) => l.text === 'Producers: Someone')?.translation).toBeUndefined()
    expect(lines.filter((l) => l.text === 'World')).toHaveLength(1)
    expect(lines.some((l) => l.translation && /Producer|\u4f5c\u8bcd/.test(l.translation))).toBe(false)
  })

  it('attaches translations one-to-one and skips credit lines', () => {
    const lines = parseLrc(
      `[00:00.00]Producers: Someone
[00:05.00]One
[00:05.20]Two
[00:09.00]Three
`,
      `[00:00.00]Producers: Producer
[00:05.10]Translation A
[00:09.00]Translation C
`
    )
    const credit = lines.find((l) => l.text === 'Producers: Someone')
    expect(credit?.translation).toBeUndefined()
    expect(lines.find((l) => l.text === 'One')?.translation).toBe('Translation A')
    // A single translation cue must not be reused for a nearby line.
    expect(lines.find((l) => l.text === 'Two')?.translation).toBeUndefined()
    expect(lines.find((l) => l.text === 'Three')?.translation).toBe('Translation C')
  })

  it('reports no active line during an explicit instrumental gap', () => {
    const lines = [
      { time: 5, text: 'One', endTime: 8 },
      { time: 15, text: 'Two', endTime: 17 },
      { time: 25, text: 'Three' }
    ]
    expect(findActiveLyricIndex(lines, 6)).toBe(0)
    expect(findActiveLyricIndex(lines, 8.5)).toBe(-1)
    expect(findActiveLyricIndex(lines, 12)).toBe(-1)
    expect(findActiveLyricIndex(lines, 15.1)).toBe(1)
    expect(findActiveLyricIndex(lines, 22)).toBe(-1)
    expect(findActiveLyricIndex(lines, 26)).toBe(2)
    // A final line without an explicit end stays active (existing behavior).
    expect(findActiveLyricIndex(lines, 500)).toBe(2)

    // Blank-stop gaps from parseLrc expose the same behavior.
    const parsed = parseLrc('[00:05.00]First\n[00:08.00]\n[00:25.00]Second\n')
    expect(findActiveLyricIndex(parsed, 12)).toBe(-1)
    expect(findActiveLyricIndex(parsed, 26)).toBe(1)
  })

  it('clamps karaoke/vocal end to the next line, explicit end, and track end', () => {
    const nextLineClamp = [
      {
        time: 5,
        text: 'First',
        words: [
          { time: 5, duration: 2, text: 'First' },
          { time: 10, duration: 5, text: 'overrun' }
        ]
      },
      { time: 12, text: 'Second' }
    ]
    expect(getLineVocalEndTime(nextLineClamp, 0, 100)).toBeCloseTo(12, 3)

    const explicitEndClamp = [
      {
        time: 5,
        text: 'Line',
        endTime: 8,
        words: [{ time: 5, duration: 10, text: 'Line' }]
      }
    ]
    expect(getLineVocalEndTime(explicitEndClamp, 0, 100)).toBeCloseTo(8, 3)

    const trackEndClamp = [
      { time: 90, text: 'Last', words: [{ time: 90, duration: 20, text: 'Last' }] }
    ]
    expect(getLineVocalEndTime(trackEndClamp, 0, 100)).toBeCloseTo(100, 3)

    const plainLast = [{ time: 98, text: 'Final line without end' }]
    expect(getLineVocalEndTime(plainLast, 0, 100)).toBeLessThanOrEqual(100)
  })

  it('parses verbatim YRC word timestamps and synced translations', () => {
    const yrc = `
{"t":0,"c":[{"tx":"\u4f5c\u8bcd: Test"}]}
[1000,3200](1000,1000,0)Hello (2000,2200,0)world
[5000,2500](5000,1200,0)Good (6200,1300,0)night
`
    const ytlrc = `
[00:01.000]\u4f60\u597d\u4e16\u754c
[00:05.000]\u665a\u5b89
`
    const lines = parseYrc(yrc, ytlrc)
    expect(lines).toHaveLength(2)
    expect(lines[0].time).toBeCloseTo(1, 3)
    expect(lines[0].endTime).toBeCloseTo(4.2, 3)
    expect(lines[0].text).toBe('Hello world')
    expect(lines[0].translation).toBe('\u4f60\u597d\u4e16\u754c')
    expect(lines[0].words).toHaveLength(2)
    expect(lines[0].words?.[1]).toEqual({ time: 2, duration: 2.2, text: 'world' })
  })

  it('parses verbatim QRC XML including parenthesized text', () => {
    const qrcXml = `<?xml version="1.0" encoding="utf-8"?>
<QrcInfos><LyricInfo LyricCount="1"><Lyric_1 LyricType="1" LyricContent="[offset:0]
[29264,3446]\u6545(29264,390)\u4e8b(29654,392)\u7684(30046,448)((30494,100)\u82b1(30594,400))(30994,100)
" /></LyricInfo></QrcInfos>`
    const lines = parseQrc(qrcXml)
    expect(lines).toHaveLength(1)
    expect(lines[0].text).toBe('\u6545\u4e8b\u7684(\u82b1)')
    expect(lines[0].time).toBeCloseTo(29.264, 3)
    expect(lines[0].words).toHaveLength(6)
    expect(lines[0].words?.[1]).toEqual({ time: 29.654, duration: 0.392, text: '\u4e8b' })
  })

  it('preserves word spaces in English QRC lyrics and decodes &nbsp;', () => {
    const qrc = `[1000,2500]Look (1000,500)at&nbsp;(1500,500)me (2000,600)now(2600,700)`
    const lines = parseQrc(qrc)
    expect(lines).toHaveLength(1)
    expect(lines[0].text).toBe('Look at me now')
    expect(lines[0].words?.map((w) => w.text)).toEqual(['Look ', 'at ', 'me ', 'now'])
  })

  it('finds active lyric index via binary search', () => {
    const lines = [
      { time: 5, text: 'Line 1' },
      { time: 12, text: 'Line 2' },
      { time: 20, text: 'Line 3' }
    ]
    expect(findActiveLyricIndex(lines, 2)).toBe(-1)
    expect(findActiveLyricIndex(lines, 5.1)).toBe(0)
    expect(findActiveLyricIndex(lines, 15)).toBe(1)
    expect(findActiveLyricIndex(lines, 99)).toBe(2)
  })

  it('finds the upcoming preview line before the first cue and during gaps', () => {
    const lines = [
      { time: 30, text: 'First', endTime: 34 },
      { time: 60, text: 'Second', endTime: 64 },
      { time: 90, text: 'Third' }
    ]
    expect(findPreviewLyricIndex(lines, 5)).toBe(0)
    expect(findPreviewLyricIndex(lines, 29.8)).toBe(0)
    expect(findPreviewLyricIndex(lines, 31)).toBe(-1)
    expect(findPreviewLyricIndex(lines, 45)).toBe(1)
    expect(findPreviewLyricIndex(lines, 70)).toBe(2)
    expect(findPreviewLyricIndex(lines, 95)).toBe(-1)
  })

  it('collapses duplicate lyrics with normalized text including word-timed rows', () => {
    const raw = `[00:10.00]<00:10.00>I still <00:10.50>get lost
[00:10.01]I  still get lost!
[00:14.00]Next line
[00:14.20]Next line
[00:25.00]Next line
`
    const lines = parseLrc(raw)
    // Same-timestamp/near-duplicate rows collapse; the later real repeat stays.
    expect(lines.map((l) => l.text)).toEqual(['I still get lost', 'Next line', 'Next line'])
    expect(lines[0].words).toHaveLength(2)
    expect(lines[0].translation).toBeUndefined()
  })

  it('never duplicates a translation equal to the original after normalization', () => {
    const raw = `[00:10.00]I still get lost at night
[00:10.00]I STILL get lost at night!
[00:15.00]Hello
`
    const trans = `[00:10.00]i still get lost at night
[00:15.00]Hello!
`
    const lines = parseLrc(raw, trans)
    expect(lines).toHaveLength(2)
    expect(lines[0].translation).toBeUndefined()
    expect(lines[1].translation).toBeUndefined()
    expect(getVisibleTranslation({ text: 'Hello', translation: 'hello!' })).toBeUndefined()
    expect(getVisibleTranslation({ text: 'Hello', translation: 'Привет' })).toBe('Привет')
  })

  it('drops 00:00 title/artist header rows when track metadata is known and cleans duplicates', () => {
    const lines = sanitizeLyricLines(
      [
        { time: 0, text: 'I Am A God' },
        { time: 0, text: 'Kanye West' },
        { time: 0, text: 'I Am A God — Kanye West' },
        { time: 28.67, text: 'I still get lost at night', translation: 'i still get lost at night!' },
        { time: 28.75, text: 'I still get lost at night!' },
        { time: 31.0, text: 'I still get lost at night' }
      ],
      { title: 'I Am A God', artist: 'Kanye West' }
    )
    expect(lines.map((l) => `${l.time}:${l.text}`)).toEqual([
      '28.67:I still get lost at night',
      '31:I still get lost at night'
    ])
    expect(lines[0].translation).toBeUndefined()
    expect(normalizeLyricText('  I still get lost, at night! ')).toBe('i still get lost at night')
    expect(lyricsTextEqual('I still get lost at night', 'i still get lost at night!')).toBe(true)
  })
})
