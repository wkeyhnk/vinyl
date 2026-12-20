import { EN_TRANSLATIONS } from '../../shared/i18nEn'
import { RU_TRANSLATIONS } from '../../shared/i18nRu'

export type UiLanguage = 'ru' | 'en'

const DICTIONARIES: Record<UiLanguage, Record<string, string>> = {
  ru: RU_TRANSLATIONS,
  en: EN_TRANSLATIONS
}

export function normalizeLanguage(lang?: string | null): UiLanguage {
  return lang === 'en' ? 'en' : 'ru'
}

function readInitialLanguage(): UiLanguage {
  try {
    const fromMain = (window as unknown as { vinylAPI?: { getInitialLanguage?: () => string } }).vinylAPI?.getInitialLanguage?.()
    if (fromMain === 'en' || fromMain === 'ru') return fromMain
  } catch {
    // ignore and fall through to storage
  }
  try {
    const saved = window.localStorage?.getItem('vinyl_ui_language')
    if (saved === 'en' || saved === 'ru') return saved
  } catch {
    // ignore
  }
  return 'ru'
}

let currentLanguage: UiLanguage = readInitialLanguage()
if (typeof document !== 'undefined') {
  document.documentElement.lang = currentLanguage
}

export function getLanguage(): UiLanguage {
  return currentLanguage
}

export function setLanguage(lang: string): UiLanguage {
  currentLanguage = normalizeLanguage(lang)
  if (typeof document !== 'undefined') {
    document.documentElement.lang = currentLanguage
  }
  try {
    window.localStorage?.setItem('vinyl_ui_language', currentLanguage)
  } catch {
    // ignore
  }
  return currentLanguage
}

export function t(key: string): string {
  return DICTIONARIES[currentLanguage][key] ?? key
}

export function tTpl(key: string, values: unknown[]): string {
  let out = t(key)
  for (let i = 0; i < values.length; i++) {
    out = out.split(`{${i}}`).join(values[i] == null ? '' : String(values[i]))
  }
  return out
}

interface RuntimePattern {
  regex: RegExp
  template: string
}

const patternCache = new Map<UiLanguage, RuntimePattern[]>()

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function getRuntimePatterns(lang: UiLanguage): RuntimePattern[] {
  const cached = patternCache.get(lang)
  if (cached) return cached
  const dict = DICTIONARIES[lang]
  const patterns: RuntimePattern[] = []
  for (const key of Object.keys(dict)) {
    if (!/\{\d+\}/.test(key)) continue
    const parts = key.split(/(\{\d+\})/g)
    let source = '^'
    for (const part of parts) {
      if (/^\{\d+\}$/.test(part)) source += '(.+?)'
      else source += escapeRegExp(part)
    }
    source += '$'
    try {
      patterns.push({ regex: new RegExp(source), template: dict[key] })
    } catch {
      // skip invalid pattern
    }
  }
  patternCache.set(lang, patterns)
  return patterns
}

/** Translate dynamic strings that originate from the main process (provider errors, device labels). */
export function translateRuntimeText(text?: string | null): string {
  if (!text) return text ?? ''
  const dict = DICTIONARIES[currentLanguage]
  if (dict[text]) return dict[text]
  if (!/[\u4e00-\u9fff]/.test(text)) return text
  for (const pattern of getRuntimePatterns(currentLanguage)) {
    const match = pattern.regex.exec(text)
    if (!match) continue
    let out = pattern.template
    for (let i = 1; i < match.length; i++) {
      out = out.split(`{${i - 1}}`).join(match[i])
    }
    return out
  }
  return text
}

export const translateRuntime = translateRuntimeText
