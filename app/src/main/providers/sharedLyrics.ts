import { isCreditLyricLine, parseLrc, sanitizeLyricLines } from '../../shared/lrcParser'
import type { LyricLine, LyricResult, Track } from '../../shared/types'

export { isCreditLyricLine }

const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
const SYNCED_TAG_RE = /\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/

export const MIN_MATCH_SCORE = 125
export const DURATION_TOLERANCE_SEC = 22
const DURATION_MIN_SEC = 12

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  if (!(timeoutMs > 0)) throw new Error('Request deadline exceeded')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

function remainingMs(deadline: number): number {
  return deadline - Date.now()
}

function normalizeText(value: string): string {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(feat|ft|featuring|prod|remastered|remaster|explicit|clean|version|official|video|audio|lyrics?|hd|hq)\b\.?/gi, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeArtistKey(value: string): string {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    // Keep Unicode symbols (!, ?, $, ¥, ★, † …) so symbol-only artist names stay
    // distinguishable; only separators/punctuation/whitespace collapse to spaces.
    .replace(/[\s,;/\\|&()[\]{}<>"'`._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function isSymbolOnlyArtist(value: string): boolean {
  const raw = String(value ?? '').trim()
  if (!raw) return false
  return !/[\p{L}\p{N}]/u.test(raw)
}

function splitArtistList(value: string): string[] {
  return String(value ?? '')
    .split(/\s*(?:,|&|\/|、|;)\s*|\b(?:feat(?:uring)?\.?|ft\.?|with)\s+|\s+(?:x|and)\s+/i)
    .map((s) => s.replace(/[()[\]]/g, '').trim())
    .filter((s) => s.length >= 2 && s.length <= 80)
}

function stripOfficialSuffixes(title: string): string {
  return String(title ?? '')
    .replace(/\((?:official\s+)?(?:music\s+)?video\)/gi, '')
    .replace(/\[(?:official\s+)?(?:music\s+)?video\]/gi, '')
    .replace(/\((?:official\s+)?(?:lyrics?|audio)(?:\s+video)?\)/gi, '')
    .replace(/\[(?:official\s+)?(?:lyrics?|audio)(?:\s+video)?\]/gi, '')
    .replace(/\s*[-–—|]\s*(?:official\s+)?(?:music\s+)?video\s*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripFeatBrackets(title: string): string {
  return String(title ?? '')
    .replace(
      /[\(\[]\s*(?:feat(?:uring)?|ft|with|prod(?:\.?\s*by)?|produced\s+by|written\s+by)[^\)\]]*[\)\]]/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Artist aliases used for query expansion and matching. Kept intentionally small
 * and precise: symbol-only names (like ¥$) and common punctuation/stage-name variants.
 */
const ARTIST_ALIAS_GROUPS: string[][] = [
  ['¥$', 'Ye', 'Kanye West', 'Ty Dolla $ign', 'Ty Dolla Sign'],
  ['P!nk', 'Pink'],
  ['A$AP Rocky', 'ASAP Rocky'],
  ['$uicideboy$', 'Suicideboys', 'Suicide Boy'],
  ['$NOT', 'Snot'],
  ['The Weeknd', 'Weeknd'],
  ['Jay-Z', 'Jay Z'],
  ['Tyler, The Creator', 'Tyler the Creator']
]

function stripTopicSuffix(value: string): string {
  return String(value ?? '').replace(/\s*[-–—]\s*topic\s*$/i, '').trim()
}

function artistKeys(value: string): string[] {
  const keys = new Set<string>()
  const cleanValue = stripTopicSuffix(value)
  const norm = normalizeText(cleanValue)
  if (norm) keys.add(norm)
  const raw = normalizeArtistKey(cleanValue)
  if (raw) {
    keys.add(raw)
    const compact = raw.replace(/\s+/g, '')
    if (compact.length >= 2) keys.add(compact)
  }
  return [...keys]
}

const { ARTIST_VARIANT_INDEX, ARTIST_ALIAS_NAMES } = (() => {
  const variantIndex = new Map<string, Set<string>>()
  const aliasNames = new Map<string, string[]>()
  for (const group of ARTIST_ALIAS_GROUPS) {
    const keys = new Set<string>()
    for (const member of group) {
      for (const key of artistKeys(member)) keys.add(key)
    }
    for (const member of group) {
      for (const key of artistKeys(member)) {
        let set = variantIndex.get(key)
        if (!set) {
          set = new Set()
          variantIndex.set(key, set)
        }
        for (const variant of keys) set.add(variant)
        const names = aliasNames.get(key) ?? []
        for (const name of group) {
          if (!names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name)
        }
        aliasNames.set(key, names)
      }
    }
  }
  return { ARTIST_VARIANT_INDEX: variantIndex, ARTIST_ALIAS_NAMES: aliasNames }
})()

function artistVariants(values: string[]): string[] {
  const variants = new Set<string>()
  const addKeys = (value: string) => {
    for (const key of artistKeys(value)) variants.add(key)
  }
  for (const value of values) {
    addKeys(value)
    for (const part of splitArtistList(value)) addKeys(part)
  }
  for (const key of [...variants]) {
    const aliases = ARTIST_VARIANT_INDEX.get(key)
    if (aliases) for (const alias of aliases) variants.add(alias)
  }
  return [...variants].filter(Boolean)
}

function aliasNamesForArtist(value: string): string[] {
  const names: string[] = []
  for (const key of artistKeys(value)) {
    for (const name of ARTIST_ALIAS_NAMES.get(key) ?? []) {
      if (name.toLowerCase() !== value.trim().toLowerCase() && !names.includes(name)) names.push(name)
    }
  }
  return names
}

/** 2 = strong artist match (exact / alias / multi-token), 1 = partial, 0 = mismatch. */
function artistMatchStrength(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 2
  const at = a.split(' ').filter(Boolean)
  const bt = b.split(' ').filter(Boolean)
  if (at.length === 0 || bt.length === 0) return 0
  const aSet = new Set(at)
  const bSet = new Set(bt)
  // Same tokens in a different order/punctuation ("Kanye West" vs "West, Kanye").
  if (at.length === bt.length && at.every((token) => bSet.has(token))) return 2
  // One short alias token of a multi-word name ("Kanye" for "Kanye West") is
  // only a partial match; extra tokens never upgrade an unrelated artist.
  if (at.length === 1 && bt.length > 1 && at[0].length >= 5 && at[0] === bt[0] && bSet.has(at[0])) {
    return 1
  }
  if (bt.length === 1 && at.length > 1 && bt[0].length >= 5 && bt[0] === at[0] && aSet.has(bt[0])) {
    return 1
  }
  return 0
}

export interface QueryPlan {
  title: string
  artist: string
  titles: string[]
  artists: string[]
  normTitles: string[]
  normArtists: string[]
}

export function buildQueryPlan(track: Track): QueryPlan {
  const rawTitle = stripOfficialSuffixes(track.title || '')
  const segments = rawTitle
    .split(/\s+[-–—]\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const lastSegment = segments.length > 1 ? segments[segments.length - 1] : rawTitle
  const titlesRaw: string[] = []
  const addTitle = (value: string) => {
    const clean = stripOfficialSuffixes(value)
    if (clean && !titlesRaw.some((t) => t.toLowerCase() === clean.toLowerCase())) titlesRaw.push(clean)
  }
  addTitle(stripFeatBrackets(lastSegment))
  addTitle(stripFeatBrackets(rawTitle))

  const artistsRaw: string[] = []
  const addArtist = (value: string) => {
    const clean = stripTopicSuffix(value)
    if (!clean || clean.length < 2) return
    if (!artistsRaw.some((a) => a.toLowerCase() === clean.toLowerCase())) artistsRaw.push(clean)
  }
  for (const segment of segments.slice(0, -1)) {
    for (const name of splitArtistList(segment)) addArtist(name)
  }
  const featPattern = /[\(\[]\s*(?:feat(?:uring)?|ft|with)\.?\s+([^\)\]]+)[\)\]]/gi
  let featMatch: RegExpExecArray | null
  while ((featMatch = featPattern.exec(rawTitle)) !== null) {
    for (const name of splitArtistList(featMatch[1])) addArtist(name)
  }
  for (const name of splitArtistList(track.artist || '')) addArtist(name)
  addArtist(track.artist || '')
  // Symbol-only artists such as ¥$ cannot be normalized to letters; expose their
  // known aliases as additional query artist candidates.
  for (const name of [...artistsRaw]) {
    if (!isSymbolOnlyArtist(name)) continue
    for (const alias of aliasNamesForArtist(name)) addArtist(alias)
  }

  const titles = titlesRaw.length > 0 ? titlesRaw : [rawTitle]
  const artists = artistsRaw.length > 0 ? artistsRaw : [String(track.artist ?? '').trim()]
  return {
    title: titles[0],
    artist: artists[0] ?? '',
    titles,
    artists,
    normTitles: titles.map(normalizeText).filter(Boolean),
    normArtists: artists.map(normalizeText).filter(Boolean)
  }
}

export function queryPairs(plan: QueryPlan): Array<{ title: string; artist: string }> {
  const pairs: Array<{ title: string; artist: string }> = []
  const push = (title: string, artist: string) => {
    if (!title) return
    const key = `${title.toLowerCase()}::${artist.toLowerCase()}`
    if (pairs.some((p) => `${p.title.toLowerCase()}::${p.artist.toLowerCase()}` === key)) return
    pairs.push({ title, artist })
  }
  for (const title of plan.titles.slice(0, 2)) {
    for (const artist of plan.artists.slice(0, 3)) push(title, artist)
  }
  return pairs.slice(0, 3)
}

function looksLikeCreditContinuation(text: string): boolean {
  const t = String(text ?? '').trim()
  if (/[:：;]\s*$/.test(t)) return true
  // Slash / ideographic-comma lists of names at a credit timestamp ("A/B/C/D").
  if ((t.match(/[\/、]/g)?.length ?? 0) >= 2) return true
  return false
}

/** Removes credit blocks including continuation lines sharing the credit timestamp. */
export function sanitizeSyncedLines(
  lines: LyricLine[],
  track?: { title?: string; artist?: string }
): LyricLine[] {
  if (!Array.isArray(lines) || lines.length === 0) return []
  const creditTimes = new Set<number>()
  for (const line of lines) {
    if (isCreditLyricLine(line.text)) {
      creditTimes.add(Math.round(line.time * 100) / 100)
    }
  }
  const filtered = lines.filter((line) => {
    const text = line.text.trim()
    if (isCreditLyricLine(text)) return false
    const t = Math.round(line.time * 100) / 100
    // Only drop continuation-like text at a credit timestamp; a real lyric that
    // happens to share the timestamp with credits must survive.
    if (creditTimes.has(t) && looksLikeCreditContinuation(text)) return false
    // Some NetEase credit continuations end with a trailing colon / semicolon.
    if (line.time <= 3 && /[:：;]\s*$/.test(text)) return false
    return Number.isFinite(line.time) && line.time >= 0 && text.length > 0
  })
  return sanitizeLyricLines(filtered, track)
}

function parseSynced(raw: string, track?: { title?: string; artist?: string }): LyricLine[] {
  const text = String(raw ?? '').trim()
  if (!text || !SYNCED_TAG_RE.test(text)) return []
  const parsed = parseLrc(text).filter(
    (line) => Number.isFinite(line.time) && line.time >= 0 && line.text.trim().length > 0
  )
  return sanitizeSyncedLines(parsed, track)
}

export interface MatchEvaluation {
  score: number
  accepted: boolean
  rejectReason?: 'no-title' | 'low-score' | 'duration' | 'artist'
  titleScore: number
  artistScore: number
  durationScore: number
  albumScore: number
  exactTitle: boolean
  artistMatched: boolean
  artistStrong: boolean
  durationConfident: boolean
}

function rejectedEvaluation(reason: MatchEvaluation['rejectReason']): MatchEvaluation {
  return {
    score: -999,
    accepted: false,
    rejectReason: reason,
    titleScore: 0,
    artistScore: 0,
    durationScore: 0,
    albumScore: 0,
    exactTitle: false,
    artistMatched: false,
    artistStrong: false,
    durationConfident: false
  }
}

export function evaluateMatch(
  plan: QueryPlan,
  track: Track,
  candTitle: string,
  candArtists: string,
  candDurationSec: number,
  candAlbum?: string
): MatchEvaluation {
  const title = normalizeText(candTitle)
  if (!title || plan.normTitles.length === 0) return rejectedEvaluation('no-title')

  let titleScore = 0
  let exactTitle = false
  const candTokens = title.split(' ').filter(Boolean)
  const candTokenSet = new Set(candTokens)
  for (const target of plan.normTitles) {
    if (title === target) {
      titleScore = 100
      exactTitle = true
      continue
    }
    const targetTokens = target.split(' ').filter(Boolean)
    const targetTokenSet = new Set(targetTokens)
    const hit = candTokens.filter((w) => targetTokenSet.has(w)).length
    const tokenRatio = hit / Math.max(1, Math.max(targetTokenSet.size, candTokens.length))
    if (tokenRatio === 1 && targetTokenSet.size === candTokenSet.size) {
      // Same title words, different order/punctuation.
      titleScore = Math.max(titleScore, 92)
    } else if (title.includes(target) || target.includes(title)) {
      const ratio = Math.min(target.length, title.length) / Math.max(target.length, title.length)
      if (ratio >= 0.55) titleScore = Math.max(titleScore, Math.round(76 * ratio))
    } else if (tokenRatio >= 0.65) {
      titleScore = Math.max(titleScore, Math.round(64 * tokenRatio))
    }
  }
  if (titleScore <= 0) return rejectedEvaluation('no-title')

  const targetVariants = artistVariants(plan.artists.length > 0 ? plan.artists : [track.artist ?? ''])
  const candVariants = artistVariants([String(candArtists ?? '')])
  let strength = 0
  outer: for (const target of targetVariants) {
    for (const cand of candVariants) {
      const s = artistMatchStrength(target, cand)
      if (s > strength) strength = s
      if (strength === 2) break outer
    }
  }

  let artistScore = strength >= 2 ? 45 : strength === 1 ? 20 : -120
  const targetSymbolOnly = plan.artists.some((a) => isSymbolOnlyArtist(a))
  let symbolFallback = false
  if (strength === 0 && targetSymbolOnly && !String(candArtists ?? '').trim()) {
    // Missing candidate artist metadata with a symbol-only target: only allow when
    // both title and duration are exact/confident.
    const trackDur = Number(track.duration)
    const candDur = Number(candDurationSec)
    const bothKnown =
      Number.isFinite(trackDur) &&
      Number.isFinite(candDur) &&
      trackDur > DURATION_MIN_SEC &&
      candDur > DURATION_MIN_SEC
    const diff = bothKnown ? Math.abs(trackDur - candDur) : Infinity
    if (!exactTitle || !bothKnown || diff > 2) return rejectedEvaluation('artist')
    artistScore = 0
    symbolFallback = true
  }
  if (strength === 0 && !symbolFallback) {
    // Artist mismatch is a hard rejection: an exact title by a different artist
    // must never pass.
    return rejectedEvaluation('artist')
  }

  const trackDur = Number(track.duration)
  const candDur = Number(candDurationSec)
  const bothDurationsKnown =
    Number.isFinite(trackDur) &&
    Number.isFinite(candDur) &&
    trackDur > DURATION_MIN_SEC &&
    candDur > DURATION_MIN_SEC
  let durationScore = 0
  let durationConfident = false
  if (bothDurationsKnown) {
    const diff = Math.abs(trackDur - candDur)
    if (diff > DURATION_TOLERANCE_SEC) {
      const result = rejectedEvaluation('duration')
      result.titleScore = titleScore
      result.artistScore = artistScore
      result.exactTitle = exactTitle
      result.artistMatched = strength > 0
      result.artistStrong = strength >= 2
      result.score = titleScore + artistScore - 50
      return result
    }
    durationConfident = true
    durationScore = diff <= 2 ? 25 : 12
  }

  let albumScore = 0
  if (candAlbum && track.albumTitle) {
    const a = normalizeText(track.albumTitle)
    const b = normalizeText(candAlbum)
    if (a && b && a !== 'soundcloud' && !/^(unknown album|youtube music)$/.test(a)) {
      if (a === b || a.includes(b) || b.includes(a)) albumScore = 4
    }
  }

  const score = titleScore + artistScore + durationScore + albumScore
  const accepted =
    score >= MIN_MATCH_SCORE &&
    (strength >= 2 ||
      symbolFallback ||
      (strength === 1 && exactTitle && score >= MIN_MATCH_SCORE + 15))
  return {
    score,
    accepted,
    rejectReason: accepted ? undefined : 'low-score',
    titleScore,
    artistScore,
    durationScore,
    albumScore,
    exactTitle,
    artistMatched: strength > 0,
    artistStrong: strength >= 2,
    durationConfident
  }
}

export function scoreMatch(
  plan: QueryPlan,
  track: Track,
  candTitle: string,
  candArtists: string,
  candDurationSec: number,
  candAlbum?: string
): number {
  return evaluateMatch(plan, track, candTitle, candArtists, candDurationSec, candAlbum).score
}

interface SyncedCandidate {
  lines: LyricLine[]
  raw: string
  score: number
  provider: string
  evaluation: MatchEvaluation
}

function reliabilityRank(evaluation: MatchEvaluation): number {
  return (
    (evaluation.exactTitle ? 4 : 0) +
    (evaluation.artistStrong ? 2 : evaluation.artistMatched ? 1 : 0) +
    (evaluation.durationConfident ? 1 : 0)
  )
}

function isReliableExact(evaluation: MatchEvaluation): boolean {
  return evaluation.exactTitle && evaluation.artistStrong
}

function compareEvaluations(a: MatchEvaluation, b: MatchEvaluation): number {
  // A confirmed exact title+artist match outranks a fuzzy match even if the
  // fuzzy candidate picked up extra album/duration points.
  const exactDiff = Number(isReliableExact(b)) - Number(isReliableExact(a))
  if (exactDiff !== 0) return exactDiff
  if (b.score !== a.score) return b.score - a.score
  const rankDiff = reliabilityRank(b) - reliabilityRank(a)
  if (rankDiff !== 0) return rankDiff
  return Number(b.exactTitle) - Number(a.exactTitle)
}

function compareCandidates(a: SyncedCandidate, b: SyncedCandidate): number {
  const evalDiff = compareEvaluations(a.evaluation, b.evaluation)
  if (evalDiff !== 0) return evalDiff
  if (a.provider !== b.provider) return a.provider === 'lrclib' ? -1 : 1
  return 0
}

async function fetchLrclibCandidate(track: Track, deadline: number): Promise<SyncedCandidate | null> {
  const plan = buildQueryPlan(track)
  if (!plan.title) return null
  const pairs = queryPairs(plan)
  if (pairs.length === 0) return null
  const headers = { 'User-Agent': 'VinylDesktopPlayer/1.4 (https://vinyl.local)' }

  // 1) exact /get for up to three normalized title/artist combinations, in parallel.
  // Symbol-only artists expand to aliases (¥$ -> Ye / Kanye West), so try all three.
  const exactPairs = plan.artists.some((a) => isSymbolOnlyArtist(a)) ? pairs.slice(0, 3) : pairs.slice(0, 2)
  const exactTries = await Promise.all(
    exactPairs.map(async (pair): Promise<SyncedCandidate | null> => {
      try {
        const timeout = remainingMs(deadline)
        if (timeout <= 0) return null
        const qs = new URLSearchParams({ track_name: pair.title, artist_name: pair.artist })
        if (
          track.albumTitle &&
          !/^(unknown album|неизвестный альбом|soundcloud|youtube music)$/i.test(track.albumTitle)
        ) {
          qs.set('album_name', track.albumTitle)
        }
        if (track.duration > 10) qs.set('duration', String(Math.round(track.duration)))
        const res = await fetchWithTimeout(
          `https://lrclib.net/api/get?${qs.toString()}`,
          { headers },
          timeout
        )
        if (!res.ok) return null
        const json = (await res.json().catch(() => null)) as any
        const raw = String(json?.syncedLyrics ?? '')
        const lines = parseSynced(raw, track)
        if (lines.length === 0) return null
        const evaluation = evaluateMatch(
          plan,
          track,
          String(json?.trackName ?? pair.title),
          String(json?.artistName ?? pair.artist),
          Number(json?.duration ?? 0),
          String(json?.albumName ?? '')
        )
        if (!evaluation.accepted) return null
        return { lines, raw, score: evaluation.score, provider: 'lrclib', evaluation }
      } catch {
        return null
      }
    })
  )
  const bestExact = exactTries
    .filter((c): c is SyncedCandidate => Boolean(c))
    .sort(compareCandidates)[0]
  if (bestExact) return bestExact

  // 2) normalized search fallback (single query, bounded)
  try {
    const timeout = remainingMs(deadline)
    if (timeout <= 0) return null
    const pair = pairs[0]
    const qs = new URLSearchParams({
      track_name: pair.title,
      artist_name: pair.artist || plan.artist
    })
    const res = await fetchWithTimeout(
      `https://lrclib.net/api/search?${qs.toString()}`,
      { headers },
      timeout
    )
    if (!res.ok) return null
    const list = (await res.json().catch(() => null)) as any
    if (!Array.isArray(list)) return null
    let best: SyncedCandidate | null = null
    for (const item of list.slice(0, 12)) {
      const raw = String(item?.syncedLyrics ?? '')
      const lines = parseSynced(raw, track)
      if (lines.length === 0) continue
      const evaluation = evaluateMatch(
        plan,
        track,
        String(item?.trackName ?? ''),
        String(item?.artistName ?? ''),
        Number(item?.duration ?? 0),
        String(item?.albumName ?? '')
      )
      if (!evaluation.accepted) continue
      const candidate: SyncedCandidate = {
        lines,
        raw,
        score: evaluation.score,
        provider: 'lrclib',
        evaluation
      }
      if (!best || compareCandidates(candidate, best) < 0) best = candidate
    }
    return best
  } catch {
    return null
  }
}

async function fetchNeteaseCandidate(track: Track, deadline: number): Promise<SyncedCandidate | null> {
  const plan = buildQueryPlan(track)
  if (!plan.title) return null
  const headers = {
    'User-Agent': UA,
    Referer: 'https://music.163.com/',
    Accept: 'application/json, text/plain, */*'
  }
  try {
    const pairs = queryPairs(plan)
    const searches = await Promise.all(
      pairs.map(async (pair): Promise<any[]> => {
        try {
          const timeout = remainingMs(deadline)
          if (timeout <= 0) return []
          const q = `${pair.title} ${pair.artist}`.trim()
          const searchUrl = `https://music.163.com/api/cloudsearch/pc?${new URLSearchParams({
            s: q,
            type: '1',
            offset: '0',
            limit: '5'
          }).toString()}`
          const searchRes = await fetchWithTimeout(searchUrl, { headers }, timeout)
          if (!searchRes.ok) return []
          const json = (await searchRes.json().catch(() => null)) as any
          return Array.isArray(json?.result?.songs) ? json.result.songs : []
        } catch {
          return []
        }
      })
    )
    const seen = new Set<string>()
    let picked: { song: any; evaluation: MatchEvaluation } | null = null
    for (const list of searches) {
      for (const song of list) {
        const sid = String(song?.id ?? '')
        if (!sid || seen.has(sid)) continue
        seen.add(sid)
        const artists = Array.isArray(song?.ar)
          ? song.ar.map((a: any) => String(a?.name ?? '')).join(', ')
          : String(song?.artists?.map?.((a: any) => a?.name ?? '').join(', ') ?? '')
        const evaluation = evaluateMatch(
          plan,
          track,
          String(song?.name ?? ''),
          artists,
          Number(song?.dt ?? song?.duration ?? 0) / 1000,
          String(song?.al?.name ?? song?.album?.name ?? '')
        )
        if (!evaluation.accepted) continue
        if (!picked || compareEvaluations(evaluation, picked.evaluation) < 0) {
          picked = { song, evaluation }
        }
      }
    }
    if (!picked?.song?.id) return null
    const timeout = remainingMs(deadline)
    if (timeout <= 0) return null
    const lyricUrl = `https://music.163.com/api/song/lyric?${new URLSearchParams({
      id: String(picked.song.id),
      lv: '1',
      kv: '1',
      tv: '-1'
    }).toString()}`
    const lyricRes = await fetchWithTimeout(lyricUrl, { headers }, timeout)
    if (!lyricRes.ok) return null
    const lyricJson = (await lyricRes.json().catch(() => null)) as any
    const raw = String(lyricJson?.lrc?.lyric ?? '')
    const lines = parseSynced(raw, track)
    if (lines.length === 0) return null
    return {
      lines,
      raw,
      score: picked.evaluation.score,
      provider: 'netease',
      evaluation: picked.evaluation
    }
  } catch {
    return null
  }
}

function withDeadline<T>(promise: Promise<T | null>, deadline: number): Promise<T | null> {
  const timeout = remainingMs(deadline)
  if (timeout <= 0) return Promise.resolve(null)
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve(null)
    }, timeout)
    promise.then(
      (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(null)
      }
    )
  })
}

/**
 * Resolves time-synchronized lyrics only (LRC with real timestamps). Plain lyrics
 * without timestamps are rejected. LRCLIB and NetEase run in parallel under one
 * bounded timeout; both accepted candidates are compared by match quality so a
 * fast weak hit (e.g. same title by another artist) never beats a slow exact match.
 */
export async function fetchSyncedPublicLyrics(track: Track, timeoutMs = 6000): Promise<LyricResult> {
  const boundedTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 6000
  const deadline = Date.now() + boundedTimeout
  const tasks = [
    withDeadline(fetchLrclibCandidate(track, deadline), deadline),
    withDeadline(fetchNeteaseCandidate(track, deadline), deadline)
  ]
  const candidates = await new Promise<SyncedCandidate[]>((resolve) => {
    const found: SyncedCandidate[] = []
    let settled = 0
    let done = false
    let graceTimer: ReturnType<typeof setTimeout> | null = null
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(hardTimer)
      if (graceTimer) clearTimeout(graceTimer)
      resolve(found)
    }
    // Hard ceiling covers both providers; a strong exact candidate gets a short
    // grace period for a fast competing provider instead of waiting the full
    // timeout for a slow/hanging one (which made every lyric take ~6 seconds).
    const hardTimer = setTimeout(finish, boundedTimeout)
    const maybeFinishEarly = () => {
      const hasStrong = found.some(
        (c) => isReliableExact(c.evaluation) && c.evaluation.durationConfident
      )
      if (!hasStrong || graceTimer) return
      graceTimer = setTimeout(finish, 450)
    }
    for (const task of tasks) {
      task
        .then((candidate) => {
          if (candidate) found.push(candidate)
          settled += 1
          if (settled >= tasks.length) finish()
          else maybeFinishEarly()
        })
        .catch(() => {
          settled += 1
          if (settled >= tasks.length) finish()
        })
    }
  })
  if (candidates.length === 0) return { lines: [], source: 'none' }
  candidates.sort(compareCandidates)
  const candidate = candidates[0]
  return { lines: candidate.lines, raw: candidate.raw, source: 'online' }
}

/** Backward-compatible name used by provider modules. */
export async function fetchLrclibLyrics(track: Track): Promise<LyricResult> {
  return fetchSyncedPublicLyrics(track)
}
