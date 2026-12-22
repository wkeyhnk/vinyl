import type { LyricLine, LyricWord } from './types'

const TIME_TAG_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
const ENHANCED_WORD_TAG_RE = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g
const OFFSET_TAG_RE = /^\[offset:\s*([+-]?\d+)\s*\]$/i
const YRC_LINE_RE = /^\[(\d+),(\d+)\](.*)$/
const YRC_WORD_RE = /\((\d+),(\d+),\d+\)([^(]*)/g
const QRC_XML_CONTENT_RE = /LyricContent="([\s\S]*?)"\s*\/>/
const QRC_WORD_RE = /([\s\S]*?)\((\d+),(\d+)\)/g
const CJK_CHAR_RE = /[\u4e00-\u9fff]/g
const LETTER_OR_KANA_RE = /[A-Za-z\u3040-\u30ff\uac00-\ud7af]/g

const CREDIT_LINE_RE =
  /^(?:(?:\u4f5c\u8bcd|\u4f5c\u66f2|\u7f16\u66f2|\u5236\u4f5c\u4eba|\u6df7\u97f3|\u6bcd\u5e26|\u5409\u4ed6|\u8d1d\u65af|\u9f13|\u548c\u58f0|\u51fa\u54c1|\u76d1\u5236|\u5f55\u97f3|\u914d\u5531|producers?|writers?|composers?|lyricists?|lyrics?|samples?|mixed|mastered|produced by|written by|arranged by|arranger|vocals?|engineer(?:ed)?)\s*[:：;]|(?:produced|written|arranged|mixed|mastered|recorded|engineered|composed|directed)\s+by\s+\S)/i

export function isCreditLyricLine(text: string): boolean {
  return CREDIT_LINE_RE.test(String(text ?? '').trim())
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;|&#160;|&#32;/g, ' ')
}

/** Normalizes lyric text for equality checks (case, spacing, zero-width, punctuation). */
export function normalizeLyricText(text?: string): string {
  return String(text ?? '')
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    .toLowerCase()
    .replace(/[.,!?;:…"'«»“”‘’`~()[\]{}<>—–-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function lyricsTextEqual(a?: string, b?: string): boolean {
  const na = normalizeLyricText(a)
  const nb = normalizeLyricText(b)
  return Boolean(na && nb && na === nb)
}

/** Translation that is actually different from the original line (never a duplicate). */
export function getVisibleTranslation(
  line: Pick<LyricLine, 'text' | 'translation'>
): string | undefined {
  const translation = line.translation?.trim()
  if (!translation) return undefined
  if (lyricsTextEqual(line.text, translation)) return undefined
  return translation
}

/**
 * Cleans parsed lyric rows: removes empty lines, duplicate rows with the same
 * normalized text on/near the same timestamp, translations that duplicate the
 * original, and title/artist header rows at 00:00 when track metadata is known.
 */
export function sanitizeLyricLines(
  lines: LyricLine[],
  track?: { title?: string; artist?: string }
): LyricLine[] {
  if (!Array.isArray(lines) || lines.length === 0) return []
  const title = normalizeLyricText(track?.title)
  const artist = normalizeLyricText(track?.artist)
  const headerKeys = new Set<string>()
  if (title) headerKeys.add(title)
  if (artist) headerKeys.add(artist)
  if (title && artist) {
    headerKeys.add(normalizeLyricText(`${track?.title} ${track?.artist}`))
    headerKeys.add(normalizeLyricText(`${track?.artist} ${track?.title}`))
  }
  const out: LyricLine[] = []
  for (const input of lines) {
    if (!input || typeof input.text !== 'string') continue
    const text = input.text.trim()
    if (!text) continue
    const key = normalizeLyricText(text)
    if (!key) continue
    if (input.time <= 0.05 && headerKeys.has(key)) continue
    const next: LyricLine = { ...input, text }
    if (next.translation) {
      if (lyricsTextEqual(next.text, next.translation)) delete next.translation
      else next.translation = next.translation.trim()
    }
    const prev = out[out.length - 1]
    if (
      prev &&
      lyricsTextEqual(prev.text, next.text) &&
      Math.abs(next.time - prev.time) <= 0.35
    ) {
      if (!prev.words?.length && next.words?.length) prev.words = next.words
      if (!prev.translation && next.translation) prev.translation = next.translation
      if (next.endTime && (typeof prev.endTime !== 'number' || next.endTime > prev.endTime)) {
        prev.endTime = next.endTime
      }
      continue
    }
    out.push(next)
  }
  return out
}

function parseTimestamp(minStr: string, secStr: string, fracStr?: string): number {
  const mins = Number(minStr)
  const secs = Number(secStr)
  let frac = 0
  if (fracStr) {
    if (fracStr.length === 1) frac = Number(fracStr) / 10
    else if (fracStr.length === 2) frac = Number(fracStr) / 100
    else frac = Number(fracStr.slice(0, 3)) / 1000
  }
  return mins * 60 + secs + frac
}

function extractOffsetSec(raw: string): number {
  for (const line of raw.split(/\r?\n/)) {
    const m = OFFSET_TAG_RE.exec(line.trim())
    if (m) {
      const ms = Number(m[1])
      // LRC [offset:+ms] delays lyrics: parsed timestamps move forward by offset.
      if (Number.isFinite(ms)) return ms / 1000
    }
  }
  return 0
}

function parseEnhancedWords(content: string, offsetSec: number): { text: string; words?: LyricWord[] } {
  ENHANCED_WORD_TAG_RE.lastIndex = 0
  if (!ENHANCED_WORD_TAG_RE.test(content)) {
    return { text: content }
  }
  ENHANCED_WORD_TAG_RE.lastIndex = 0
  const matches: Array<{ time: number; index: number; endIndex: number }> = []
  let m: RegExpExecArray | null
  while ((m = ENHANCED_WORD_TAG_RE.exec(content)) !== null) {
    matches.push({
      time: Math.max(0, parseTimestamp(m[1], m[2], m[3]) + offsetSec),
      index: m.index,
      endIndex: m.index + m[0].length
    })
  }
  if (matches.length === 0) return { text: content }

  const words: LyricWord[] = []
  let plain = ''
  for (let i = 0; i < matches.length; i++) {
    const segStart = matches[i].endIndex
    const segEnd = i + 1 < matches.length ? matches[i + 1].index : content.length
    const segText = decodeHtmlEntities(content.slice(segStart, segEnd))
    if (!segText) continue
    plain += segText
    const nextT = i + 1 < matches.length ? matches[i + 1].time : matches[i].time + 0.45
    words.push({
      time: matches[i].time,
      duration: Math.max(0.06, nextT - matches[i].time),
      text: segText
    })
  }

  return {
    text: plain.trim() || content.replace(ENHANCED_WORD_TAG_RE, '').trim(),
    words: words.length > 0 ? words : undefined
  }
}

export function isForeignLyrics(lines: LyricLine[]): boolean {
  if (lines.length === 0) return false
  let cjkCount = 0
  let foreignCount = 0
  for (const line of lines) {
    const clean = line.text.trim()
    // Ignore metadata credit lines (lyrics/composer/etc.)
    if (/^(?:\u4f5c\u8bcd|\u4f5c\u66f2|\u8bcd|\u66f2|\u7f16\u66f2|\u5236\u4f5c\u4eba|\u6df7\u97f3|\u5409\u4ed6|\u548c\u58f0)\s*[:：]/.test(clean)) continue
    cjkCount += (clean.match(CJK_CHAR_RE) ?? []).length
    foreignCount += (clean.match(LETTER_OR_KANA_RE) ?? []).length
  }
  const total = cjkCount + foreignCount
  if (total < 12) return false
  return foreignCount > cjkCount * 2.5
}

function attachTranslations(lines: LyricLine[], translationRaw?: string): void {
  if (!translationRaw || !translationRaw.trim() || lines.length === 0) return
  const transOffset = extractOffsetSec(translationRaw)
  const transEntries: Array<{ time: number; text: string }> = []

  for (const rawLine of translationRaw.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('{')) continue
    TIME_TAG_RE.lastIndex = 0
    const times: number[] = []
    let match: RegExpExecArray | null
    while ((match = TIME_TAG_RE.exec(trimmed)) !== null) {
      times.push(Math.max(0, parseTimestamp(match[1], match[2], match[3]) + transOffset))
    }
    if (times.length === 0) continue
    const content = decodeHtmlEntities(trimmed.replace(TIME_TAG_RE, '').trim())
    if (!content || /^\/+$/.test(content) || isCreditLyricLine(content)) continue
    for (const time of times) {
      transEntries.push({ time, text: content })
    }
  }
  if (transEntries.length === 0) return

  // Match one-to-one within a tight window and never overwrite an inline
  // bilingual translation or attach a translation to a credit line.
  const used = new Set<number>()
  for (const line of lines) {
    if (line.translation?.trim() || isCreditLyricLine(line.text)) continue
    let best = -1
    let bestDiff = 0.65
    for (let i = 0; i < transEntries.length; i++) {
      if (used.has(i)) continue
      const diff = Math.abs(transEntries[i].time - line.time)
      if (diff <= bestDiff) {
        // Prefer the earlier entry on an exact tie, otherwise the nearest one.
        if (best === -1 || diff < bestDiff) {
          bestDiff = diff
          best = i
        }
      }
    }
    if (best >= 0) {
      const text = transEntries[best].text
      if (text && !lyricsTextEqual(line.text, text)) {
        line.translation = text
        used.add(best)
      }
    }
  }
}

/**
 * Parses verbatim word-by-word YRC format:
 * `[lineStartMs,lineDurMs](wordStartMs,wordDurMs,0)text...`
 */
export function parseYrc(raw: string, translationRaw?: string): LyricLine[] {
  if (!raw || !raw.trim()) return []
  const offsetSec = extractOffsetSec(raw)
  const lines: LyricLine[] = []

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('{')) continue
    const lineMatch = YRC_LINE_RE.exec(trimmed)
    if (!lineMatch) continue

    const lineStartMs = Number(lineMatch[1])
    const lineDurMs = Number(lineMatch[2])
    const body = lineMatch[3] ?? ''
    if (!Number.isFinite(lineStartMs) || !Number.isFinite(lineDurMs)) continue

    YRC_WORD_RE.lastIndex = 0
    const words: LyricWord[] = []
    let fullText = ''
    let wm: RegExpExecArray | null
    while ((wm = YRC_WORD_RE.exec(body)) !== null) {
      const wStart = Math.max(0, Number(wm[1]) / 1000 + offsetSec)
      const wDur = Math.max(0.03, Number(wm[2]) / 1000)
      const wText = decodeHtmlEntities(wm[3] ?? '')
      if (!wText) continue
      fullText += wText
      words.push({ time: wStart, duration: wDur, text: wText })
    }

    const cleanText = fullText.trim()
    if (!cleanText) continue

    const time = Math.max(0, lineStartMs / 1000 + offsetSec)
    const endTime = lineDurMs > 0 ? time + lineDurMs / 1000 : undefined
    lines.push({
      time,
      endTime,
      text: cleanText,
      words: words.length > 0 ? words : undefined
    })
  }

  lines.sort((a, b) => a.time - b.time)
  attachTranslations(lines, translationRaw)
  return sanitizeLyricLines(lines)
}

/**
 * Parses verbatim word-by-word QRC format (XML or raw body):
 * Enhanced LRC word timing tags
 */
export function parseQrc(rawXmlOrBody: string, translationRaw?: string): LyricLine[] {
  if (!rawXmlOrBody || !rawXmlOrBody.trim()) return []

  const xmlMatch = QRC_XML_CONTENT_RE.exec(rawXmlOrBody)
  const content = xmlMatch ? decodeHtmlEntities(xmlMatch[1]) : rawXmlOrBody
  const offsetSec = extractOffsetSec(content)
  const lines: LyricLine[] = []

  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    const lineMatch = YRC_LINE_RE.exec(trimmed)
    if (!lineMatch) continue

    const lineStartMs = Number(lineMatch[1])
    const lineDurMs = Number(lineMatch[2])
    const body = lineMatch[3] ?? ''
    if (!Number.isFinite(lineStartMs) || !Number.isFinite(lineDurMs)) continue

    QRC_WORD_RE.lastIndex = 0
    const words: LyricWord[] = []
    let fullText = ''
    let wm: RegExpExecArray | null
    while ((wm = QRC_WORD_RE.exec(body)) !== null) {
      const wText = decodeHtmlEntities(wm[1] ?? '')
      const wStart = Math.max(0, Number(wm[2]) / 1000 + offsetSec)
      const wDur = Math.max(0.03, Number(wm[3]) / 1000)
      if (!wText) continue
      fullText += wText
      words.push({ time: wStart, duration: wDur, text: wText })
    }

    const cleanText = fullText.trim()
    if (!cleanText) continue

    const time = Math.max(0, lineStartMs / 1000 + offsetSec)
    const endTime = lineDurMs > 0 ? time + lineDurMs / 1000 : undefined
    lines.push({
      time,
      endTime,
      text: cleanText,
      words: words.length > 0 ? words : undefined
    })
  }

  lines.sort((a, b) => a.time - b.time)
  attachTranslations(lines, translationRaw)
  return sanitizeLyricLines(lines)
}

export function parseLrc(raw: string, translationRaw?: string): LyricLine[] {
  if (!raw || !raw.trim()) return []

  const mainOffsetSec = extractOffsetSec(raw)
  const mainEntries: Array<{ time: number; text: string; words?: LyricWord[] }> = []
  const blankStops: number[] = []

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('{')) continue
    TIME_TAG_RE.lastIndex = 0
    const times: number[] = []
    let match: RegExpExecArray | null
    while ((match = TIME_TAG_RE.exec(trimmed)) !== null) {
      // LRC [offset:+ms] delays lyrics: timestamps shift forward by offsetSec.
      times.push(Math.max(0, parseTimestamp(match[1], match[2], match[3]) + mainOffsetSec))
    }
    if (times.length === 0) continue

    const rawContent = trimmed.replace(TIME_TAG_RE, '').trim()
    if (!rawContent) {
      for (const t of times) blankStops.push(t)
      continue
    }

    const parsed = parseEnhancedWords(decodeHtmlEntities(rawContent), mainOffsetSec)
    if (!parsed.text) continue
    for (const time of times) {
      mainEntries.push({ time, text: parsed.text, words: parsed.words })
    }
  }

  if (mainEntries.length === 0) return []
  mainEntries.sort((a, b) => a.time - b.time)
  blankStops.sort((a, b) => a - b)

  const merged: LyricLine[] = []
  for (const entry of mainEntries) {
    const item: LyricLine = { time: entry.time, text: entry.text }
    if (entry.words) item.words = entry.words
    const prev = merged[merged.length - 1]
    if (prev && Math.abs(prev.time - item.time) < 0.05) {
      // Duplicate tags of the same normalized text collapse into one line,
      // including enhanced-Word rows carrying word timing.
      if (lyricsTextEqual(prev.text, item.text)) {
        if (!prev.words?.length && item.words?.length) prev.words = item.words
        continue
      }
      if (prev.translation && lyricsTextEqual(prev.translation, item.text)) continue
      // Inline bilingual lyrics share a timestamp, but credit/metadata lines
      // must stay separate so they are never promoted to a translation.
      if (
        !prev.translation &&
        !lyricsTextEqual(prev.text, item.text) &&
        !isCreditLyricLine(prev.text) &&
        !isCreditLyricLine(item.text)
      ) {
        prev.translation = item.text
        continue
      }
      // Any other equal-timestamp line (credits, extra voices) stays separate.
      merged.push(item)
      continue
    }
    merged.push(item)
  }

  // Apply explicit blank-line vocal stop markers as endTime (prevents sweeping across instrumental breaks)
  if (blankStops.length > 0) {
    let stopPtr = 0
    for (let i = 0; i < merged.length; i++) {
      const curTime = merged[i].time
      const nextTime = i + 1 < merged.length ? merged[i + 1].time : Infinity
      while (stopPtr < blankStops.length && blankStops[stopPtr] <= curTime + 0.15) {
        stopPtr++
      }
      if (stopPtr < blankStops.length && blankStops[stopPtr] < nextTime - 0.05) {
        merged[i].endTime = blankStops[stopPtr]
      }
    }
  }

  attachTranslations(merged, translationRaw)
  return sanitizeLyricLines(merged)
}

/** Returns the hard upper bound for a line's vocal sweep (next line, explicit end, or track end). */
function getLineEndCap(lines: LyricLine[], idx: number, trackDuration: number): number {
  const line = lines[idx]
  let cap = Infinity
  const next = lines[idx + 1]
  if (next && Number.isFinite(next.time) && next.time > line.time) {
    cap = Math.min(cap, next.time)
  }
  if (typeof line.endTime === 'number' && Number.isFinite(line.endTime) && line.endTime > line.time + 0.05) {
    cap = Math.min(cap, line.endTime)
  }
  if (Number.isFinite(trackDuration) && trackDuration > line.time) {
    cap = Math.min(cap, trackDuration)
  }
  return cap
}

/** Computes realistic vocal end timestamp for karaoke sweep when explicit endTime is absent */
export function getLineVocalEndTime(lines: LyricLine[], idx: number, trackDuration: number): number {
  const line = lines[idx]
  if (!line) return 0
  const cap = getLineEndCap(lines, idx, trackDuration)
  const clampEnd = (value: number): number =>
    Math.max(line.time, Math.min(value, Number.isFinite(cap) ? cap : value))

  if (line.words && line.words.length > 0) {
    let lastWordEnd = line.time
    for (const word of line.words) {
      const end = word.time + word.duration
      if (Number.isFinite(end) && end > lastWordEnd) lastWordEnd = end
    }
    return clampEnd(Math.max(line.time + 0.2, lastWordEnd))
  }
  if (typeof line.endTime === 'number' && line.endTime > line.time + 0.12) {
    return clampEnd(line.endTime)
  }
  const nextTime =
    idx + 1 < lines.length
      ? lines[idx + 1].time
      : Number.isFinite(trackDuration) && trackDuration > line.time
        ? trackDuration
        : line.time + 4.2
  const rawSpan = Math.max(0.45, nextTime - line.time)

  // Bound plain line-level LRC sweep to realistic vocal singing cadence so lines never lag behind during breaths/fills
  const nonSpaceLen = line.text.replace(/\s+/g, '').length
  const isLatin = (line.text.match(/[A-Za-z]/g)?.length ?? 0) > nonSpaceLen * 0.5
  const estVocal = isLatin
    ? Math.max(1.5, line.text.trim().split(/\s+/).length * 0.4 + 0.45)
    : Math.max(1.5, nonSpaceLen * 0.3 + 0.45)
  const cappedSpan = rawSpan > estVocal * 1.25 ? Math.min(rawSpan * 0.9, estVocal * 1.16) : rawSpan * 0.94
  return clampEnd(line.time + Math.max(0.45, cappedSpan))
}

/** Last lyric cue at or before `currentTime` (used to keep scroll position during instrumental gaps). */
export function findPreviousLyricIndex(lines: LyricLine[], currentTime: number): number {
  if (lines.length === 0) return -1
  const leadTime = currentTime + 0.05
  let lo = 0
  let hi = lines.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].time <= leadTime) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return ans
}

/**
 * Upcoming line to show as an inactive preview while no line is active:
 * the first lyric before its timestamp, or the next lyric during an explicit gap.
 */
export function findPreviewLyricIndex(lines: LyricLine[], currentTime: number): number {
  if (lines.length === 0) return -1
  if (findActiveLyricIndex(lines, currentTime) >= 0) return -1
  const leadTime = currentTime + 0.05
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line && line.time > leadTime && line.text?.trim()) return i
  }
  return -1
}

export function findActiveLyricIndex(lines: LyricLine[], currentTime: number): number {
  if (lines.length === 0) return -1
  // Small paint-latency lead; global user offset in Settings handles device/source differences
  const leadTime = currentTime + 0.05
  if (leadTime < lines[0].time) return -1

  let lo = 0
  let hi = lines.length - 1
  let ans = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].time <= leadTime) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  // After an explicit line end (blank stop / verbatim line duration), report no
  // active line during an instrumental gap instead of freezing the previous line.
  const active = lines[ans]
  if (
    typeof active.endTime === 'number' &&
    Number.isFinite(active.endTime) &&
    active.endTime > active.time &&
    leadTime > active.endTime + 0.12
  ) {
    return -1
  }
  return ans
}
