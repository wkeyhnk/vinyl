import type { CSSProperties } from 'react'
import type { PaletteTheme } from '../../../shared/types'

export interface LyricPreviewVisual {
  color: string
  textShadow: string
  style: CSSProperties
}

/**
 * Soft palette-tinted look for the upcoming lyric line shown before it becomes active.
 * Uses the album palette accent/glow and switches the base mix for light artwork.
 */
export function getLyricPreviewVisual(palette?: PaletteTheme | null): LyricPreviewVisual {
  const accent = palette?.accent || '#cfe0ff'
  const base = palette?.isDarkText ? '#0f141c' : '#ffffff'
  const glow = palette?.meshColors?.[1] || accent
  const shadowBase = palette?.isDarkText ? 'rgba(255,255,255,0.34)' : 'rgba(0,0,0,0.34)'
  const color = `color-mix(in srgb, ${accent} 55%, ${base} 45%)`
  const textShadow = `0 2px 18px color-mix(in srgb, ${glow} 55%, transparent), 0 1px 10px ${shadowBase}`
  return {
    color,
    textShadow,
    style: {
      color,
      textShadow,
      ['--lyric-preview-accent' as string]: accent,
      ['--lyric-preview-glow' as string]: glow
    }
  }
}
