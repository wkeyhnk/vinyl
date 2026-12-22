import { parseLrc } from '../../shared/lrcParser'
import type { LyricLine, LyricResult, Track } from '../../shared/types'

const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
const SYNCED_TAG_RE = /\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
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

function primaryArtist(artist: string): string {
  return normalizeText(
    String(artist ?? '')
      .split(/\s*(?:,|&|\/|、|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b)\s*/i)[0] || ''
  )
}

function splitArtistList(value: string): string[] {
  return String(value ?? '')
    .split(/\s*(?:,|&|\/|、|\bx\b|\band\b|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b)\s*/i)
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
    .replace(/[\(\[]\s*(?:feat|ft|with|prod|produced by|written by)[^\)\]]*[\)\]]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

interface QueryPlan {
  title: string
  artist: string
  titles: string[]
  artists: string[]
  normTitles: string[]
  normArtists: string[]
}

function buildQueryPlan(track: Track): QueryPlan {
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
  addTitle(lastSegment)
  if (segments.length > 1) addTitle(rawTitle)

  const artistsRaw: string[] = []
  const addArtist = (value: string) => {
    const clean = value.trim()
    if (!clean || clean.length < 2) return
    if (!artistsRaw.some((a) => a.toLowerCase() === clean.toLowerCase())) artistsRaw.push(clean)
  }
  for (const segment of segments.slice(0, -1)) {
    for (const name of splitArtistList(segment)) addArtist(name)
  }
  const featPattern = /[\(\[]\s*(?:feat|ft|with)\.?\s+([^\)\]]+)[\)\]]/gi
  let featMatch: RegExpExecArray | null
  while ((featMatch = featPattern.exec(rawTitle)) !== null) {
    for (const name of splitArtistList(featMatch[1])) addArtist(name)
  }
  for (const name of splitArtistList(track.artist || '')) addArtist(name)
  addArtist(track.artist || '')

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

function queryPairs(plan: QueryPlan): Array<{ title: string; artist: string }> {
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

const CREDIT_LINE_RE =
  /^(?:\u4f5c\u8bcd|\u4f5c\u66f2|\u7f16\u66f2|\u5236\u4f5c\u4eba|\u6df7\u97f3|\u6bcd\u5e26|\u5409\u4ed6|\u8d1d\u65af|\u9f13|\u548c\u58f0|\u51fa\u54c1|\u76d1\u5236|\u5f55\u97f3|\u914d\u5531|producers?|writers?|composers?|lyricists?|lyrics?|samples?|mixed|mastered|produced by|written by|arranged by|arranger|vocals?|engineer(?:ed)?)\s*[:：;]/i

export function isCreditLyricLine(text: string): boolean {
  return CREDIT_LINE_RE.test(String(text ?? '').trim())
}

/** Removes credit blocks including continuation lines sharing the credit timestamp. */
export function sanitizeSyncedLines(lines: LyricLine[]): LyricLine[] {
  if (!Array.isArray(lines) || lines.length === 0) return []
  const creditTimes = new Set<number>()
  for (const line of lines) {
    if (isCreditLyricLine(line.text)) {
      creditTimes.add(Math.round(line.time * 100) / 100)
    }
  }
  return lines.filter((line) => {
    const text = line.text.trim()
    if (isCreditLyricLine(text)) return false
    const t = Math.round(line.time * 100) / 100
    if (creditTimes.size > 0 && creditTimes.has(t)) return false
    // Some NetEase credit continuations end with a trailing colon / semicolon.
    if (line.time <= 3 && /[:：;]\s*$/.test(text)) return false
    return text.length > 0
  })
}

function parseSynced(raw: string): LyricLine[] {
  const text = String(raw ?? '').trim()
  if (!text || !SYNCED_TAG_RE.test(text)) return []
  const parsed = parseLrc(text).filter(
    (line) => Number.isFinite(line.time) && line.time >= 0 && line.text.trim().length > 0
  )
  return sanitizeSyncedLines(parsed)
}

function scoreMatch(
  plan: QueryPlan,
  track: Track,
  candTitle: string,
  candArtists: string,
  candDurationSec: number,
  candAlbum?: string
): number {
  const title = normalizeText(candTitle)
  if (!title || plan.normTitles.length === 0) return -999
  let titleScore = 0
  for (const target of plan.normTitles) {
    if (title === target) {
      titleScore = Math.max(titleScore, 80)
    } else if (title.includes(target) || target.includes(title)) {
      const ratio = Math.min(target.length, title.length) / Math.max(target.length, title.length)
      if (ratio >= 0.55) titleScore = Math.max(titleScore, Math.round(50 * ratio))
    } else {
      const tw = new Set(target.split(' ').filter(Boolean))
      const cw = title.split(' ').filter(Boolean)
      const hit = cw.filter((w) => tw.has(w)).length
      const ratio = hit / Math.max(1, Math.max(tw.size, cw.length))
      if (ratio >= 0.65) titleScore = Math.max(titleScore, Math.round(45 * ratio))
    }
  }
  if (titleScore <= 0) return -999
  let score = titleScore

  const candNorm = normalizeText(candArtists)
  const candParts = splitArtistList(candArtists).map(normalizeText).filter(Boolean)
  const artistMatch = plan.normArtists.some((artist) => {
    if (!artist) return false
    if (candNorm && (candNorm.includes(artist) || artist.includes(candNorm))) return true
    return candParts.some((part) => part && (part.includes(artist) || artist.includes(part)))
  })
  if (artistMatch) score += 40
  else score -= 18

  if (track.duration > 12 && candDurationSec > 12) {
    const diff = Math.abs(track.duration - candDurationSec)
    if (diff <= 3) score += 25
    else if (diff <= 8) score += 10
    else if (diff <= 16) score -= 5
    else score -= Math.min(35, 10 + diff)
  }
  if (candAlbum && track.albumTitle) {
    const a = normalizeText(track.albumTitle)
    const b = normalizeText(candAlbum)
    if (a && b && a !== 'soundcloud' && (a.includes(b) || b.includes(a))) score += 6
  }
  return score
}

interface SyncedCandidate {
  lines: LyricLine[]
  raw: string
  score: number
  provider: string
}

async function fetchLrclibCandidate(track: Track, timeoutMs: number): Promise<SyncedCandidate | null> {
  const plan = buildQueryPlan(track)
  if (!plan.title) return null
  const pairs = queryPairs(plan)
  const headers = { 'User-Agent': 'VinylDesktopPlayer/1.4 (https://vinyl.local)' }

  // 1) exact /get for up to two normalized title/artist combinations, in parallel
  const exactTries = await Promise.all(
    pairs.slice(0, 2).map(async (pair) => {
      try {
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
          timeoutMs
        )
        if (!res.ok) return null
        const json = (await res.json().catch(() => null)) as any
        const raw = String(json?.syncedLyrics ?? '')
        const lines = parseSynced(raw)
        if (lines.length === 0) return null
        const score = scoreMatch(
          plan,
          track,
          String(json?.trackName ?? pair.title),
          String(json?.artistName ?? pair.artist),
          Number(json?.duration ?? 0),
          String(json?.albumName ?? '')
        )
        if (score < 55) return null
        return { lines, raw, score, provider: 'lrclib' } as SyncedCandidate
      } catch {
        return null
      }
    })
  )
  const bestExact = exactTries.filter(Boolean).sort((a, b) => b!.score - a!.score)[0]
  if (bestExact) return bestExact

  // 2) normalized search fallback (single query, bounded)
  try {
    const pair = pairs[0]
    const qs = new URLSearchParams({
      track_name: pair.title,
      artist_name: pair.artist || plan.artist
    })
    const res = await fetchWithTimeout(
      `https://lrclib.net/api/search?${qs.toString()}`,
      { headers },
      timeoutMs
    )
    if (!res.ok) return null
    const list = (await res.json().catch(() => null)) as any
    if (!Array.isArray(list)) return null
    let best: SyncedCandidate | null = null
    for (const item of list.slice(0, 12)) {
      const raw = String(item?.syncedLyrics ?? '')
      const lines = parseSynced(raw)
      if (lines.length === 0) continue
      const score = scoreMatch(
        plan,
        track,
        String(item?.trackName ?? ''),
        String(item?.artistName ?? ''),
        Number(item?.duration ?? 0),
        String(item?.albumName ?? '')
      )
      if (score >= 55 && (!best || score > best.score)) {
        best = { lines, raw, score, provider: 'lrclib' }
      }
    }
    return best
  } catch {
    return null
  }
}

async function fetchNeteaseCandidate(track: Track, timeoutMs: number): Promise<SyncedCandidate | null> {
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
      pairs.map(async (pair) => {
        try {
          const q = `${pair.title} ${pair.artist}`.trim()
          const searchUrl = `https://music.163.com/api/cloudsearch/pc?${new URLSearchParams({
            s: q,
            type: '1',
            offset: '0',
            limit: '5'
          }).toString()}`
          const searchRes = await fetchWithTimeout(searchUrl, { headers }, timeoutMs)
          if (!searchRes.ok) return [] as any[]
          const json = (await searchRes.json().catch(() => null)) as any
          return Array.isArray(json?.result?.songs) ? json.result.songs : []
        } catch {
          return [] as any[]
        }
      })
    )
    const seen = new Set<string>()
    let picked: { song: any; score: number } | null = null
    for (const list of searches) {
      for (const song of list) {
        const sid = String(song?.id ?? '')
        if (!sid || seen.has(sid)) continue
        seen.add(sid)
        const artists = Array.isArray(song?.ar)
          ? song.ar.map((a: any) => String(a?.name ?? '')).join(', ')
          : String(song?.artists?.map?.((a: any) => a?.name ?? '').join(', ') ?? '')
        const score = scoreMatch(
          plan,
          track,
          String(song?.name ?? ''),
          artists,
          Number(song?.dt ?? song?.duration ?? 0) / 1000,
          String(song?.al?.name ?? song?.album?.name ?? '')
        )
        if (score >= 55 && (!picked || score > picked.score)) picked = { song, score }
      }
    }
    if (!picked?.song?.id) return null
    const lyricUrl = `https://music.163.com/api/song/lyric?${new URLSearchParams({
      id: String(picked.song.id),
      lv: '1',
      kv: '1',
      tv: '-1'
    }).toString()}`
    const lyricRes = await fetchWithTimeout(lyricUrl, { headers }, timeoutMs)
    if (!lyricRes.ok) return null
    const lyricJson = (await lyricRes.json().catch(() => null)) as any
    const raw = String(lyricJson?.lrc?.lyric ?? '')
    const lines = parseSynced(raw)
    if (lines.length === 0) return null
    return { lines, raw, score: picked.score, provider: 'netease' }
  } catch {
    return null
  }
}

function firstNonEmpty(tasks: Array<Promise<SyncedCandidate | null>>): Promise<SyncedCandidate | null> {
  return new Promise((resolve) => {
    let pending = tasks.length
    if (pending === 0) {
      resolve(null)
      return
    }
    let settled = false
    for (const task of tasks) {
      task
        .then((res) => {
          if (settled) return
          if (res) {
            settled = true
            resolve(res)
            return
          }
          pending -= 1
          if (pending === 0) resolve(null)
        })
        .catch(() => {
          if (settled) return
          pending -= 1
          if (pending === 0) resolve(null)
        })
    }
  })
}

/**
 * Resolves time-synchronized lyrics only (LRC with real timestamps). Plain lyrics
 * without timestamps are rejected. LRCLIB and NetEase are raced so a slow/absent
 * catalog never delays the other source; total wait is bounded by timeoutMs.
 */
export async function fetchSyncedPublicLyrics(track: Track, timeoutMs = 2800): Promise<LyricResult> {
  const candidate = await firstNonEmpty([
    fetchLrclibCandidate(track, timeoutMs),
    fetchNeteaseCandidate(track, timeoutMs)
  ])
  if (!candidate) return { lines: [], source: 'none' }
  return { lines: candidate.lines, raw: candidate.raw, source: 'online' }
}

/** Backward-compatible name used by provider modules. */
export async function fetchLrclibLyrics(track: Track): Promise<LyricResult> {
  return fetchSyncedPublicLyrics(track)
}
