import type { ExploreTasteProfile, Track } from '../../shared/types'

export function getTodayDateLabel(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function hashString(str: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h >>> 0
}

export function seededShuffle<T>(items: T[], seedStr: string): T[] {
  const arr = [...items]
  let state = hashString(seedStr) || 1
  const nextRand = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0xffffffff
  }
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1))
    const tmp = arr[i]
    arr[i] = arr[j]
    arr[j] = tmp
  }
  return arr
}

export function trackDedupKey(t: Track): string {
  const normTitle = (t.title || '')
    .toLowerCase()
    .replace(/[\s\-_'"`()（）[\]【】·.,!！?？]/g, '')
  const primaryArtist = (t.artist || '')
    .split(/\s*(?:\/|&|,|、|\bfeat\.?(?=\s|$)|\bft\.?(?=\s|$)|\bfeaturing\b)\s*/i)[0]
    .toLowerCase()
    .replace(/[\s\-_'"`()（）[\]【】·.,!！?？]/g, '')
  return `${normTitle}::${primaryArtist}`
}

export function dedupeTracks(tracks: Track[], excludeKeys?: Set<string>): Track[] {
  const seenIds = new Set<string>()
  const seenKeys = new Set<string>(excludeKeys ?? [])
  const out: Track[] = []
  for (const t of tracks) {
    if (!t || !t.id || !t.title) continue
    if (seenIds.has(t.id)) continue
    const k = trackDedupKey(t)
    if (seenKeys.has(k)) continue
    seenIds.add(t.id)
    seenKeys.add(k)
    out.push(t)
  }
  return out
}

const KNOWN_RNB_SOUL_ARTISTS = [
  'Fang Datong',
  'Tao Zhe',
  'Jay Chou',
  'Wang Leehom',
  'JJ Lin',
  'Yuan Yawei',
  'Shan Yichun',
  'khalil',
  'david tao',
  'the weeknd',
  'frank ocean',
  'sza',
  'bruno mars',
  'daniel caesar',
  'h.e.r',
  'givēon',
  'giveon',
  'alicia keys',
  'john mayer',
  'anderson .paak',
  'kehlani',
  'summer walker',
  'dean',
  'crush',
  'zion.t',
  'gareth.t',
  'Tang Lingshan',
  'j.sheon',
  '9m88',
  'Øzi',
  'ozi'
]

const KNOWN_HIPHOP_ARTISTS = [
  'kendrick',
  'drake',
  'travis scott',
  'kanye',
  'ye',
  'eminem',
  'j. cole',
  'tyler',
  'post malone',
  'a$ap',
  'playboi',
  'future',
  '21 savage',
  'metro boomin',
  'higher brothers',
  'Ma Siwei',
  'Pharaoh',
  'Sheng Yu',
  'Hot dog',
  'Thin man',
  'Naughty boy',
  'Egg Castle',
  'soft lipa',
  'capper',
  'AIRE',
  'Wang Yitai',
  'Naiwan'
]

const KNOWN_KPOP_ARTISTS = [
  'blackpink',
  'newjeans',
  'aespa',
  'ive',
  'le sserafim',
  '(g)i-dle',
  'i-dle',
  'babymonster',
  'twice',
  'bts',
  'exo',
  'red velvet',
  'seventeen',
  'stray kids',
  'itzy',
  'nmixx',
  'illit',
  'kiss of life',
  'iu',
  'taeyeon',
  'g-dragon',
  'bigbang',
  'jennie',
  'rosé',
  'rose',
  'lisa',
  'jisoo',
  'txt',
  'enhypen',
  'riize'
]

const KNOWN_ROCK_INDIE_ARTISTS = [
  'Caodong',
  'Universal Youth Hostel',
  'Sunset coaster',
  'sunset rollercoaster',
  'Sue five people',
  'Mayday',
  'Soda green',
  'Fish dice',
  'Chen Qizhen',
  'An Pu',
  'Zhang Xuan',
  'Xu Wei',
  'Hackberry',
  'New pants',
  'Admiration',
  'radiohead',
  'coldplay',
  'oasis',
  'arctic monkeys',
  'the 1975',
  'tame impala',
  'cigarettes after sex',
  'pink floyd',
  'queen',
  'linkin park',
  'nirvana',
  'muse'
]

const KNOWN_JPOP_ARTISTS = [
  'Kenshi Yonezu',
  'yoasobi',
  'Fujii Kaze',
  'fujii kaze',
  'Utada Hikaru',
  'utada',
  'Ryuichi Sakamoto',
  'Hisaishi Joe',
  'aimyon',
  'Aimu',
  'king gnu',
  'Official mustache male dism',
  'yorushika',
  'radwimps',
  'vaundy',
  'kenshi yonezu',
  'ado',
  'imase',
  'Tatsuro Yamashita',
  'Maria Takeuchi'
]

const GENRE_SIMILAR_ARTISTS: Record<string, string[]> = {
  'R&B / Soul': ['Fang Datong', 'Tao Zhe', 'J.Sheon', 'Gareth.T', 'Daniel Caesar', 'SZA', 'Crush', 'Yuan Yawei'],
  'Chinese pop': ['JJ Lin', 'Jay Chou', 'Eason Chan', 'Stefanie Sun', 'Liang Jingru', 'Tao Zhe', 'Deng Ziqi', 'Li Ronghao'],
  'K-Pop': ['NewJeans', 'aespa', 'LE SSERAFIM', 'IVE', 'i-dle', 'BABYMONSTER', 'KISS OF LIFE', 'Red Velvet'],
  'Западная поп-музыка': ['Ariana Grande', 'Taylor Swift', 'The Weeknd', 'Dua Lipa', 'Billie Eilish', 'Bruno Mars', 'Sabrina Carpenter'],
  'Rap / Hip-Hop': ['Kendrick Lamar', 'Travis Scott', 'Drake', 'Egg Castle', 'Ma Siwei', 'J. Cole', 'Tyler, The Creator'],
  'Indie/rock': ['Sunset coaster', 'Sue five people', 'There is no party in Caodong', 'The 1975', 'Arctic Monkeys', 'Tame Impala', 'Coldplay'],
  'Japanese / City Pop': ['Fujii Kaze', 'YOASOBI', 'Utada Hikaru', 'Vaundy', 'Kenshi Yonezu', 'King Gnu', 'Maria Takeuchi'],
  'Jazz / Soft groove': ['Chet Baker', 'Norah Jones', 'Laufey', 'Robert Glasper', '9m88', 'Tom Misch']
}

export function splitPrimaryArtists(artistStr: string): string[] {
  return (artistStr || '')
    .split(/\s*(?:\/|&|,|、|\bfeat\.?(?=\s|$)|\bft\.?(?=\s|$)|\bfeaturing\b)\s*/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 1 && s.toLowerCase() !== 'Unknown artist' && s.toLowerCase() !== 'various artists')
}

/**
 * Analyzes the user's real listening history & liked tracks to construct a rich taste profile:
 * top artists, dominant genres/styles, and smart fallback similar artists.
 */
export function analyzeTasteProfile(
  tracks: Track[],
  playCountMap?: Map<string, number>,
  discoveredSimilarArtists: string[] = []
): ExploreTasteProfile {
  const artistScores = new Map<string, number>()
  const genreScores = new Map<string, number>()

  const bumpGenre = (g: string, w: number) => {
    genreScores.set(g, (genreScores.get(g) ?? 0) + w)
  }

  for (const t of tracks) {
    const plays = Math.max(1, (t.playCount ?? 0) + (playCountMap?.get(t.id) ?? 0))
    const weight = (t.liked ? 2.2 : 1) + Math.min(8, Math.log2(plays + 1) * 1.6)
    const artists = splitPrimaryArtists(t.artist)
    for (const a of artists) {
      artistScores.set(a, (artistScores.get(a) ?? 0) + weight)
    }

    const lowerArtist = (t.artist || '').toLowerCase()
    const lowerTitle = `${t.title || ''} ${t.albumTitle || ''} ${t.genre || ''}`.toLowerCase()

    // Explicit tag hints first
    if (t.genre) {
      const g = t.genre.toLowerCase()
      if (/r&b|rnb|soul|neo-soul|funk/.test(g)) bumpGenre('R&B / Soul', weight * 2.2)
      else if (/hip[\s-]?hop|rap|trap/.test(g)) bumpGenre('Хип-хоп', weight * 2.2)
      else if (/k-?pop/.test(g)) bumpGenre('K-Pop', weight * 2.2)
      else if (/j-?pop|city\s*pop|anime/.test(g)) bumpGenre('Японский поп / City Pop', weight * 2.2)
      else if (/rock|indie|alt|metal|punk/.test(g)) bumpGenre('Инди / Рок', weight * 2.2)
      else if (/jazz|blues|bossa|lounge/.test(g)) bumpGenre('Джаз / Лаунж', weight * 2.2)
      else if (/mandopop|cantopop|c-?pop|\u534e\u8bed/.test(g)) bumpGenre('Поп', weight * 1.8)
      else if (/pop/.test(g)) bumpGenre('Западный поп', weight * 1.4)
    }

    // Artist & script style classification
    if (KNOWN_RNB_SOUL_ARTISTS.some((k) => lowerArtist.includes(k))) {
      bumpGenre('R&B / Soul', weight * 1.9)
    }
    if (KNOWN_KPOP_ARTISTS.some((k) => lowerArtist.includes(k)) || /[\uac00-\ud7af]/.test(`${t.artist} ${t.title}`)) {
      bumpGenre('K-Pop', weight * 1.85)
    }
    if (KNOWN_HIPHOP_ARTISTS.some((k) => lowerArtist.includes(k)) || /\brap\b|cypher|freestyle/.test(lowerTitle)) {
      bumpGenre('Хип-хоп', weight * 1.8)
    }
    if (KNOWN_ROCK_INDIE_ARTISTS.some((k) => lowerArtist.includes(k))) {
      bumpGenre('Инди / Рок', weight * 1.8)
    }
    if (KNOWN_JPOP_ARTISTS.some((k) => lowerArtist.includes(k)) || /[\u3040-\u30ff]/.test(`${t.artist} ${t.title}`)) {
      bumpGenre('Японский поп / City Pop', weight * 1.85)
    }
    if (/[\u4e00-\u9fff]/.test(`${t.artist} ${t.title}`)) {
      bumpGenre('Поп', weight * 0.95)
    } else if (/^[a-z0-9\s\-&.'(),!?]+$/i.test((t.artist || '').trim())) {
      bumpGenre('Западная поп-музыка', weight * 0.85)
    }
  }

  const topArtists = Array.from(artistScores.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name]) => name)

  const topGenres = Array.from(genreScores.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([g]) => g)

  if (topGenres.length === 0) {
    topGenres.push('Поп', 'R&B / Soul')
  }

  // Merge API-discovered similar artists with curated genre-peer artists (excluding user's already-top artists)
  const topArtistSet = new Set(topArtists.map((a) => a.toLowerCase()))
  const similarPool: string[] = []
  const seenSim = new Set<string>()
  const pushSim = (name: string) => {
    const clean = name.trim()
    const low = clean.toLowerCase()
    if (!clean || topArtistSet.has(low) || seenSim.has(low)) return
    seenSim.add(low)
    similarPool.push(clean)
  }

  for (const a of discoveredSimilarArtists) pushSim(a)
  for (const g of topGenres) {
    for (const a of GENRE_SIMILAR_ARTISTS[g] ?? []) pushSim(a)
  }

  const artistSnippet = topArtists.slice(0, 3).join(' · ')
  const genreSnippet = topGenres.slice(0, 2).join(' / ')
  const summary = artistSnippet
    ? `Подобрано по вашим любимым исполнителям (${artistSnippet}) и жанрам (${genreSnippet})`
    : `Подобрано по вашим музыкальным предпочтениям (${genreSnippet})`

  return {
    topArtists,
    topGenres,
    similarArtists: similarPool.slice(0, 8),
    summary
  }
}
