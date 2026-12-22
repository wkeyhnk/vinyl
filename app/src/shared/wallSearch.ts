/** Keyboard layout conversion and matching helpers for the experimental track wall search. */
const RU_LAYOUT: Record<string, string> = {
  й: 'q', ц: 'w', у: 'e', к: 'r', е: 't', н: 'y', г: 'u', ш: 'i', щ: 'o', з: 'p', х: '[', ъ: ']',
  ф: 'a', ы: 's', в: 'd', а: 'f', п: 'g', р: 'h', о: 'j', л: 'k', д: 'l', ж: ';', э: "'",
  я: 'z', ч: 'x', с: 'c', м: 'v', и: 'b', т: 'n', ь: 'm', б: ',', ю: '.', ё: '`'
}

export function layoutLatin(text: string): string {
  let out = ''
  for (const ch of String(text ?? '').toLowerCase()) out += RU_LAYOUT[ch] ?? ch
  return out
}

export function normalizeSearch(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function matchesQuery(candidate: string, rawQuery: string): { ok: boolean; score: number } {
  const variants = Array.from(
    new Set([normalizeSearch(rawQuery), normalizeSearch(layoutLatin(rawQuery))])
  )
  if (!variants.some(Boolean)) return { ok: false, score: 0 }
  let best = 0
  for (const variant of variants) {
    if (!variant) continue
    const tokens = variant.split(' ').filter(Boolean)
    if (tokens.length === 0) continue
    if (!tokens.every((tok) => candidate.includes(tok))) continue
    const titleStart = candidate.startsWith(variant)
    const titleHas = candidate.includes(variant)
    let score = 20
    if (titleStart) score = 100
    else if (titleHas) score = 70
    else if (tokens.every((tok) => candidate.split(' ')[0]?.startsWith(tok))) score = 80
    score -= Math.min(15, Math.floor(candidate.length / 40))
    if (score > best) best = score
  }
  return best > 0 ? { ok: true, score: best } : { ok: false, score: 0 }
}
