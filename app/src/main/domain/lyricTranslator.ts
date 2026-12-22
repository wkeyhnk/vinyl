import type { LyricLine, LyricResult, Track } from '../../shared/types'
import { lyricsTextEqual } from '../../shared/lrcParser'
import type { DiskCache } from '../storage/diskCache'

const CREDIT_LINE_RE =
  /^(?:\u4f5c\u8bcd|\u4f5c\u66f2|\u8bcd|\u66f2|\u7f16\u66f2|\u5236\u4f5c\u4eba|\u6df7\u97f3|\u6bcd\u5e26|\u548c\u58f0|\u5409\u4ed6|\u8d1d\u65af|\u9f13|lyrics?|composer|producer|mixed|mastered)\s*[:：]/i
const CYRILLIC_RE = /[А-Яа-яЁё]/

export function hasRussianTranslation(text?: string): boolean {
  return Boolean(text && CYRILLIC_RE.test(text))
}

function isMostlyRussian(text: string): boolean {
  const letters = text.match(/[A-Za-z\u00c0-\u024f\u0400-\u04ff]/g) || []
  if (letters.length === 0) return false
  const cyr = text.match(/[А-Яа-яЁё]/g) || []
  return cyr.length / letters.length > 0.6
}

async function translateBatchToRu(texts: string[]): Promise<string[] | null> {
  if (texts.length === 0) return []
  const joined = texts.join('\n')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 7000)

  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=ru&dt=t&q=${encodeURIComponent(joined)}`
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
      },
      signal: controller.signal
    })
    clearTimeout(timer)
    if (!res.ok) return null

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data = (await res.json()) as any
    if (!Array.isArray(data?.[0])) return null
    const fullTranslated = data[0].map((seg: [string]) => seg?.[0] ?? '').join('')
    const split = fullTranslated.split('\n').map((s: string) => s.trim())
    if (split.length === texts.length) {
      return split
    }
    return null
  } catch {
    clearTimeout(timer)
    return null
  }
}

/**
 * Enriches lyric tracks with Russian translations when no official Russian translation
 * was supplied, and caches the result locally. Non-Russian translations (for example
 * Chinese platform tracks) are discarded in favour of Russian.
 */
export async function ensureBilingualLyrics(
  track: Track,
  result: LyricResult,
  cache: DiskCache,
  cacheOnly = false
): Promise<LyricResult> {
  const lines = result.lines
  if (lines.length === 0) return result

  // Keep only existing Russian translations; old Chinese/other-language translations
  // from the platform are dropped and regenerated from the original line.
  const normalizedLines: LyricLine[] = lines.map((line) => ({
    ...line,
    translation:
      hasRussianTranslation(line.translation) && !lyricsTextEqual(line.text, line.translation)
        ? line.translation
        : undefined
  }))
  const baseResult: LyricResult = { ...result, lines: normalizedLines }

  const alreadyTranslated = normalizedLines.filter((l) => hasRussianTranslation(l.translation)).length
  if (alreadyTranslated >= Math.max(3, Math.floor(normalizedLines.length * 0.25))) {
    return baseResult
  }

  const transCacheKey = `trans-ru::${track.source}::${track.id}`
  const cachedJson = cache.getLyric(transCacheKey)
  if (cachedJson) {
    try {
      const cachedMap = JSON.parse(cachedJson) as Record<string, string>
      const validCachedMap: Record<string, string> = {}
      for (const [orig, ru] of Object.entries(cachedMap ?? {})) {
        const cleanOrig = String(orig ?? '').trim()
        const cleanRu = typeof ru === 'string' ? ru.trim() : ''
        if (!cleanOrig || !cleanRu) continue
        if (!hasRussianTranslation(cleanRu) || lyricsTextEqual(cleanOrig, cleanRu)) continue
        validCachedMap[cleanOrig] = cleanRu
      }
      if (JSON.stringify(validCachedMap) !== JSON.stringify(cachedMap)) {
        cache.putLyric(transCacheKey, JSON.stringify(validCachedMap))
      }
      const enriched: LyricLine[] = normalizedLines.map((line) => {
        const candidate = line.translation || validCachedMap[line.text.trim()]
        const translation =
          candidate && hasRussianTranslation(candidate) && !lyricsTextEqual(line.text, candidate)
            ? candidate
            : undefined
        return { ...line, translation }
      })
      return { ...baseResult, lines: enriched }
    } catch {
      // regenerate below
    }
  }

  if (cacheOnly) return baseResult

  const uniqueTexts: string[] = []
  const seen = new Set<string>()
  for (const line of normalizedLines) {
    const txt = line.text.trim()
    if (!txt || line.translation || CREDIT_LINE_RE.test(txt) || isMostlyRussian(txt)) continue
    if (!seen.has(txt)) {
      seen.add(txt)
      uniqueTexts.push(txt)
    }
  }

  if (uniqueTexts.length === 0) return baseResult

  const translatedMap: Record<string, string> = {}
  const CHUNK_SIZE = 28
  const chunks: string[][] = []
  for (let i = 0; i < uniqueTexts.length; i += CHUNK_SIZE) {
    chunks.push(uniqueTexts.slice(i, i + CHUNK_SIZE))
  }
  const chunkResults = await Promise.all(chunks.map((chunk) => translateBatchToRu(chunk)))
  for (let c = 0; c < chunks.length; c++) {
    const chunk = chunks[c]
    const translated = chunkResults[c]
    if (!translated) continue
    for (let j = 0; j < chunk.length; j++) {
      const orig = chunk[j]
      const ru = translated[j]
      if (
        ru &&
        hasRussianTranslation(ru) &&
        ru !== orig &&
        !lyricsTextEqual(orig, ru)
      ) {
        translatedMap[orig] = ru
      }
    }
  }

  if (Object.keys(translatedMap).length === 0) {
    return baseResult
  }

  cache.putLyric(transCacheKey, JSON.stringify(translatedMap))
  const enriched: LyricLine[] = normalizedLines.map((line) => {
    const candidate = line.translation || translatedMap[line.text.trim()]
    return {
      ...line,
      translation:
        candidate &&
        hasRussianTranslation(candidate) &&
        !lyricsTextEqual(line.text, candidate)
          ? candidate
          : undefined
    }
  })
  return { ...baseResult, lines: enriched }
}
