import { describe, expect, it } from 'vitest'
import { layoutLatin, matchesQuery, normalizeSearch } from '../src/shared/wallSearch'

describe('track wall type-to-find', () => {
  it('finds Violent Crimes by a partial Latin query', () => {
    const candidate = normalizeSearch('Violent Crimes Kanye West ye 2018')
    expect(matchesQuery(candidate, 'Violen').ok).toBe(true)
    expect(matchesQuery(candidate, 'crimes').ok).toBe(true)
    expect(matchesQuery(candidate, 'no such track').ok).toBe(false)
  })

  it('understands a query typed on the Russian keyboard layout', () => {
    // Physical keys for "Violen" while RU layout is active produce "мшщдут".
    expect(layoutLatin('мшщдут')).toBe('violen')
    const candidate = normalizeSearch('Violent Crimes Kanye West')
    expect(matchesQuery(candidate, 'мшщдут')).toMatchObject({ ok: true })
    expect(matchesQuery(candidate, 'МШЩДУТ').ok).toBe(true)
  })

  it('still matches Cyrillic titles directly and prefers title-start hits', () => {
    const candidate = normalizeSearch('Скорая помощь вышел покурить')
    expect(matchesQuery(candidate, 'скорая').ok).toBe(true)
    const titleMatch = matchesQuery(normalizeSearch('Violent Crimes'), 'viol')
    const deeperMatch = matchesQuery(normalizeSearch('Something about violent things'), 'viol')
    expect(titleMatch.ok).toBe(true)
    expect(deeperMatch.ok).toBe(true)
    expect(titleMatch.score).toBeGreaterThan(deeperMatch.score)
  })
})
