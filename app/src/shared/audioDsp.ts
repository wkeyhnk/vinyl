import type { AudioDspSettings, EqPresetId } from './types'

export const EQ_BAND_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const

export const EQ_BAND_LABELS = ['32', '64', '125', '250', '500', '1K', '2K', '4K', '8K', '16K'] as const

export interface BuiltinEqPreset {
  id: Exclude<EqPresetId, 'custom'>
  name: string
  description: string
  gains: number[]
}

export const BUILTIN_EQ_PRESETS: BuiltinEqPreset[] = [
  {
    id: 'flat',
    name: 'Flat',
    description: 'Uncolored flat frequency response',
    gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  },
  {
    id: 'vinyl_warm',
    name: 'Vinyl Warmth',
    description: 'Warm lows and gentle analog high-frequency roll-off',
    gains: [3.5, 3, 2, 1, 0, -0.5, -1, -1.5, -2.5, -3]
  },
  {
    id: 'tube',
    name: 'Tube',
    description: 'Full low-mids and smooth vocal overtones',
    gains: [2.5, 2, 1.5, 1.5, 0.5, 0.5, 1, 0, -1, -1.5]
  },
  {
    id: 'late_night',
    name: 'Late Night Bass',
    description: 'Deep bass extension and clear detail at low volume',
    gains: [4.5, 4, 2.5, 0.5, -1, -1, -0.5, 0.5, 1.5, 1]
  },
  {
    id: 'vocal',
    name: 'Vocal Bright',
    description: 'Forward midrange vocals with airy presence',
    gains: [-1.5, -1, 0, 1.5, 3, 3.5, 3, 2, 1, 0.5]
  },
  {
    id: 'live',
    name: 'Live Hall',
    description: 'Wide soundstage and live drum impact',
    gains: [2.5, 2, 0.5, -0.5, 0, 1, 2.5, 3.5, 3, 2]
  }
]

export function clampEqGain(db: number): number {
  if (!Number.isFinite(db)) return 0
  return Math.max(-12, Math.min(12, Math.round(db * 2) / 2))
}

export function normalizeEqBands(gains?: number[]): number[] {
  const out = new Array<number>(EQ_BAND_FREQUENCIES.length).fill(0)
  if (!Array.isArray(gains)) return out
  for (let i = 0; i < out.length; i++) {
    out[i] = clampEqGain(gains[i] ?? 0)
  }
  return out
}

export function getBuiltinPresetGains(presetId: string): number[] | null {
  const found = BUILTIN_EQ_PRESETS.find((p) => p.id === presetId)
  return found ? [...found.gains] : null
}

/**
 * Determines effective crossfade duration (seconds) for a track transition.
 * Preserves native gapless/continuous album flow during sequential album playback unless user overrides crossfadeAlbums.
 */
export function resolveCrossfadeDurationSec(params: {
  dsp: AudioDspSettings
  isSequentialAlbum: boolean
  isManualSkip: boolean
}): number {
  const { dsp, isSequentialAlbum, isManualSkip } = params
  if (!dsp.crossfadeEnabled) return 0
  const base = Math.max(0, Math.min(8, Number(dsp.crossfadeDurationSec) || 0))
  if (base <= 0.1) return 0
  if (isManualSkip) {
    return Math.min(1.2, Math.max(0.45, base * 0.35))
  }
  if (isSequentialAlbum && !dsp.crossfadeAlbums) {
    return 0
  }
  return base
}
