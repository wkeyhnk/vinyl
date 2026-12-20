import { EN_TRANSLATIONS } from '../shared/i18nEn'
import { RU_TRANSLATIONS } from '../shared/i18nRu'

export type MainLanguage = 'ru' | 'en'

let mainLanguage: MainLanguage = 'ru'

export function setMainLanguage(lang?: string | null): void {
  mainLanguage = lang === 'en' ? 'en' : 'ru'
}

export function getMainLanguage(): MainLanguage {
  return mainLanguage
}

export function tm(key: string): string {
  return (mainLanguage === 'en' ? EN_TRANSLATIONS : RU_TRANSLATIONS)[key] ?? key
}
