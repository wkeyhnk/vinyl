import { describe, expect, it } from 'vitest'
import {
  findActiveLyricIndex,
  getLineVocalEndTime,
  isForeignLyrics,
  parseLrc,
  parseQrc,
  parseYrc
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
    expect(lines[0].time).toBeCloseTo(4.5, 3)
    expect(lines[0].endTime).toBeCloseTo(7.5, 3)
    expect(getLineVocalEndTime(lines, 0, 120)).toBeCloseTo(7.5, 3)
    expect(lines[1].time).toBeCloseTo(24.5, 3)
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
})
