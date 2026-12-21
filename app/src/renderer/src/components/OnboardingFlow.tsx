import { t as __t, tTpl as __tTpl } from '../i18n'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Disc3,
  FolderPlus,
  Loader2,
  Minus,
  Music2,
  Play,
  Plus,
  Square,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import {
  DEFAULT_PALETTE,
  type BackdropStyle,
  type MusicSource,
  type OnlineSource,
  type PaletteTheme,
  type ThemeMode,
  type Track,
  type VinylMaterial
} from '../../../shared/types'
import damnCover from '../assets/onboarding/damn.jpg'
import yeCover from '../assets/onboarding/ye.jpg'
import { useAppStore } from '../store/useAppStore'
import {
  computeButtonMaterialVars,
  resolveButtonMaterialLevel,
  resolveButtonMaterialTier
} from '../utils/buttonMaterial'
import { FluidBackdrop } from './FluidBackdrop'
import { SourceLogo } from './SourceLogo'
import { VinylDisc } from './VinylDisc'

type OnboardingStep = 'intro' | 'appearance' | 'sources' | 'finish'
const STEP_ORDER: OnboardingStep[] = ['intro', 'appearance', 'sources', 'finish']
const STEP_LABELS: Record<OnboardingStep, string> = {
  intro: 'Знакомство',
  appearance: 'Внешний вид',
  sources: 'Источники',
  finish: 'Готово'
}

const PROFILE_SOURCES: Array<Exclude<OnlineSource, 'custom'>> = [
  'yandex',
  'youtube',
  'spotify',
  'soundcloud',
  'vk'
]

const SOURCE_LABELS: Record<MusicSource, string> = {
  yandex: 'Яндекс Музыка',
  youtube: 'YouTube Music',
  spotify: 'Spotify',
  soundcloud: 'SoundCloud',
  vk: 'VK Музыка',
  custom: __t("Custom source"),
  local: __t("Local music")
}

const SOURCE_HINTS: Record<MusicSource, string> = {
  yandex: 'Ваши альбомы, подборки и любимые треки',
  youtube: 'Музыка из YouTube Music',
  spotify: 'Плейлисты и сохранённые альбомы',
  soundcloud: 'Треки, лайки и плейлисты',
  vk: 'Аудиозаписи из вашего профиля',
  custom: 'Subsonic, Navidrome или свой сервер',
  local: 'FLAC, MP3, WAV, M4A и тексты рядом с файлами'
}

const INTRO_WELCOME = {
  kicker: 'VINYL',
  title: 'Добро пожаловать в Vinyl',
  sub: 'Любимые треки из всех ваших сервисов — в одном приложении. Сейчас настроим внешний вид и подключим источники музыки.'
}

const MATERIAL_OPTIONS: Array<{ id: VinylMaterial; label: string }> = [
  { id: 'tinted', label: __t("Cover-tinted vinyl") },
  { id: 'splatter', label: __t("Multicolor vinyl") },
  { id: 'classic', label: __t("Classic black vinyl") },
  { id: 'frosted', label: __t("Crystal CD") }
]

const BACKDROP_OPTIONS: Array<{ id: BackdropStyle; label: string }> = [
  { id: 'liquid', label: __t("Liquid silk") },
  { id: 'vinyl_rings', label: __t("Gravity record track") },
  { id: 'caustics', label: __t("Deep sea caustics") },
  { id: 'aurora_veil', label: __t("Aurora silk screen") },
  { id: 'eclipse_halo', label: __t("Solar eclipse obsidian ring") }
]

const THEME_OPTIONS: Array<{ id: ThemeMode; label: string }> = [
  { id: 'dark', label: __t("Dark") },
  { id: 'light', label: __t("Light") },
  { id: 'system', label: __t("System") }
]

const DAMN_PALETTE: PaletteTheme = {
  ...DEFAULT_PALETTE,
  bgPrimary: '#7e2a32',
  bgSecondary: '#3f1a20',
  bgTertiary: '#160d10',
  meshColors: ['#9a3038', '#521e25', '#d58e52', '#241216', '#edb071'],
  accent: '#f0bf7b',
  vinylTint: '#b56f76',
  vinylLabelBg: '#8d2832',
  vinylLabelText: '#fff3e3'
}

const YE_PALETTE: PaletteTheme = {
  ...DEFAULT_PALETTE,
  bgPrimary: '#3d5a52',
  bgSecondary: '#1e302c',
  bgTertiary: '#0c1513',
  meshColors: ['#486b60', '#243d37', '#92aa9c', '#12211d', '#cfe0d2'],
  accent: '#cfe0d2',
  vinylTint: '#84a699',
  vinylLabelBg: '#345249',
  vinylLabelText: '#f1f7f2'
}

const PREVIEW_ALBUMS: Array<{
  id: string
  title: string
  artist: string
  cover: string
  palette: PaletteTheme
  track: Track
}> = [
  {
    id: 'damn',
    title: 'DAMN.',
    artist: 'Kendrick Lamar',
    cover: damnCover,
    palette: DAMN_PALETTE,
    track: {
      id: 'onboarding-damn',
      source: 'local',
      title: 'DNA.',
      artist: 'Kendrick Lamar',
      albumId: 'onboarding-damn-album',
      albumTitle: 'DAMN.',
      duration: 185,
      trackNo: 2,
      year: 2017
    }
  },
  {
    id: 'ye',
    title: 'Ye',
    artist: 'Kanye West',
    cover: yeCover,
    palette: YE_PALETTE,
    track: {
      id: 'onboarding-ye',
      source: 'local',
      title: 'Ghost Town',
      artist: 'Kanye West',
      albumId: 'onboarding-ye-album',
      albumTitle: 'Ye',
      duration: 271,
      trackNo: 7,
      year: 2018
    }
  }
]

function playSoftTestTone(volume: number): void {
  try {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return
    const ctx = new Ctor()
    const now = ctx.currentTime
    const gain = ctx.createGain()
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(392, now)
    osc.frequency.exponentialRampToValueAtTime(523.25, now + 0.38)
    const peak = Math.max(0.0001, Math.min(0.25, volume * 0.16))
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.linearRampToValueAtTime(peak, now + 0.05)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.75)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.8)
    osc.onended = () => void ctx.close().catch(() => {})
  } catch {
    // ignore optional test tone failure
  }
}

export const OnboardingFlow: React.FC = () => {
  const showOnboarding = useAppStore((s) => s.showOnboarding)
  const settings = useAppStore((s) => s.settings)
  const authStatuses = useAppStore((s) => s.authStatuses)
  const localFolders = useAppStore((s) => s.localFolders)
  const volume = useAppStore((s) => s.volume)
  const setVolume = useAppStore((s) => s.setVolume)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const previewSettings = useAppStore((s) => s.previewSettings)
  const finishOnboarding = useAppStore((s) => s.finishOnboarding)
  const setAuthModalSource = useAppStore((s) => s.setAuthModalSource)
  const pickAndAddLocalFolder = useAppStore((s) => s.pickAndAddLocalFolder)
  const refreshAuthStatuses = useAppStore((s) => s.refreshAuthStatuses)
  const refreshLocalFolders = useAppStore((s) => s.refreshLocalFolders)
  const setSourceEnabled = useAppStore((s) => s.setSourceEnabled)
  const isMaximized = useAppStore((s) => s.isMaximized)

  const initialStep = Math.max(
    0,
    Math.min(STEP_ORDER.length - 1, Number(settings.onboardingStep ?? 0) || 0)
  ) as number
  const [step, setStep] = useState<OnboardingStep>(STEP_ORDER[initialStep])
  const [introLeaving, setIntroLeaving] = useState(false)
  const [askMore, setAskMore] = useState(false)
  const [localBusy, setLocalBusy] = useState(false)
  const [lastAddedSource, setLastAddedSource] = useState<MusicSource | null>(null)
  const prevConnectedRef = useRef<MusicSource[] | null>(null)
  const [volumeOsd, setVolumeOsd] = useState(false)
  const volumeTimerRef = useRef<number | null>(null)
  const volumeCardRef = useRef<HTMLDivElement | null>(null)

  const disabledSources = useMemo(
    () => new Set<MusicSource>(settings.disabledSources ?? []),
    [settings.disabledSources]
  )
  const connectedSources = useMemo<MusicSource[]>(() => {
    return [
      ...PROFILE_SOURCES.filter(
        (src) => Boolean(authStatuses[src]?.loggedIn) && !disabledSources.has(src)
      ),
      ...(authStatuses.custom?.loggedIn && !disabledSources.has('custom')
        ? (['custom'] as MusicSource[])
        : []),
      ...(localFolders.length > 0 && !disabledSources.has('local')
        ? (['local'] as MusicSource[])
        : [])
    ]
  }, [authStatuses, localFolders, disabledSources])
  const profileCount = PROFILE_SOURCES.filter(
    (src) => Boolean(authStatuses[src]?.loggedIn) && !disabledSources.has(src)
  ).length

  const changeStep = (next: OnboardingStep) => {
    setStep(next)
    setAskMore(false)
    void updateSettings({ onboardingStep: STEP_ORDER.indexOf(next) })
  }

  // Refresh source state whenever onboarding opens or returns from the auth modal.
  useEffect(() => {
    if (!showOnboarding) return
    void refreshAuthStatuses()
    void refreshLocalFolders()
  }, [showOnboarding, refreshAuthStatuses, refreshLocalFolders])

  // Detect a freshly connected source and offer to add another one.
  useEffect(() => {
    if (!showOnboarding) return
    const prev = prevConnectedRef.current
    if (prev) {
      const added = connectedSources.find((src) => !prev.includes(src))
      if (added) {
        setLastAddedSource(added)
        setAskMore(true)
        // Keep the preloaded library in sync while the user is still in onboarding.
        // Provider logins made from an already-unified view refresh it in AuthModal.
        const st = useAppStore.getState()
        if (!(st.activeSource === 'all' && added !== 'local')) {
          const preload: 'all' | MusicSource = connectedSources.length >= 2 ? 'all' : added
          void st.refreshSource(preload)
        }
      }
    }
    prevConnectedRef.current = connectedSources
  }, [showOnboarding, connectedSources])

  useEffect(() => {
    return () => {
      if (volumeTimerRef.current) window.clearTimeout(volumeTimerRef.current)
    }
  }, [])

  // Non-passive wheel listener so the mouse wheel adjusts the volume card without scrolling.
  useEffect(() => {
    if (!showOnboarding || step !== 'finish') return
    const el = volumeCardRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const st = useAppStore.getState()
      const delta = e.deltaY < 0 ? 0.05 : -0.05
      const next = Math.max(0, Math.min(1, Number((st.volume + delta).toFixed(2))))
      st.setVolume(next)
      setVolumeOsd(true)
      if (volumeTimerRef.current) window.clearTimeout(volumeTimerRef.current)
      volumeTimerRef.current = window.setTimeout(() => setVolumeOsd(false), 1200)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [showOnboarding, step])

  if (!showOnboarding) return null

  const handleSkipAll = () => {
    void finishOnboarding()
  }

  const advanceIntro = () => {
    if (introLeaving) return
    setIntroLeaving(true)
    window.setTimeout(() => {
      setIntroLeaving(false)
      changeStep('appearance')
    }, 220)
  }

  const applyVolume = (next: number) => {
    const clamped = Math.max(0, Math.min(1, Number(next.toFixed(2))))
    setVolume(clamped)
    setVolumeOsd(true)
    if (volumeTimerRef.current) window.clearTimeout(volumeTimerRef.current)
    volumeTimerRef.current = window.setTimeout(() => setVolumeOsd(false), 1200)
  }

  const materialLevel = resolveButtonMaterialLevel(settings)
  const materialTier = resolveButtonMaterialTier(materialLevel)
  const backdropStyle: BackdropStyle = settings.backdropStyle ?? 'liquid'
  const vinylMaterial: VinylMaterial = settings.vinylMaterial ?? 'tinted'
  const themeMode: ThemeMode = settings.themeMode ?? 'dark'
  const systemLight =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: light)').matches
  const previewLight = themeMode === 'light' || (themeMode === 'system' && systemLight)
  const glassColorMode = settings.glassColorMode ?? 'ambient'
  const previewButtonStyle = computeButtonMaterialVars(materialLevel, {
    colorMode: glassColorMode,
    tintColor: settings.glassTintColor ?? '#4f9cf9',
    resolvedTheme: previewLight ? 'light' : 'dark'
  })
  const glassProgress = Math.max(0, Math.min(1, materialLevel / 100))
  const glassRgb = previewLight ? '244, 248, 255' : '18, 22, 32'
  const previewGlassButtonStyle: React.CSSProperties = {
    color: previewLight && materialLevel < 55 ? '#111827' : previewLight ? '#0b1220' : '#ffffff',
    background: `linear-gradient(155deg, rgba(255,255,255,${(0.34 - glassProgress * 0.2).toFixed(3)}) 0%, rgba(255,255,255,${(0.06 + glassProgress * 0.04).toFixed(3)}) 48%, rgba(255,255,255,${(0.1 + glassProgress * 0.08).toFixed(3)}) 100%), rgba(${glassRgb}, ${(0.94 - glassProgress * 0.84).toFixed(3)})`,
    backdropFilter: `blur(${(1 + glassProgress * 22).toFixed(1)}px) saturate(${(105 + glassProgress * 120).toFixed(0)}%) brightness(${(1 + glassProgress * 0.14).toFixed(2)})`,
    WebkitBackdropFilter: `blur(${(1 + glassProgress * 22).toFixed(1)}px) saturate(${(105 + glassProgress * 120).toFixed(0)}%) brightness(${(1 + glassProgress * 0.14).toFixed(2)})`,
    border: `1px solid rgba(${previewLight ? '15, 23, 42' : '255, 255, 255'}, ${(0.16 + glassProgress * 0.46).toFixed(3)})`,
    boxShadow: `0 ${(3 + glassProgress * 10).toFixed(1)}px ${(10 + glassProgress * 24).toFixed(1)}px rgba(0,0,0,${(0.32 - glassProgress * 0.14).toFixed(2)}), inset 0 1px 0 rgba(255,255,255,${(0.22 + glassProgress * 0.48).toFixed(2)}), inset 0 -1px 0 rgba(255,255,255,${(glassProgress * 0.24).toFixed(2)})`
  }

  const connectSource = async (src: MusicSource) => {
    setAskMore(false)
    if (src === 'local') {
      setLocalBusy(true)
      try {
        await pickAndAddLocalFolder()
        await refreshLocalFolders()
      } finally {
        setLocalBusy(false)
      }
      return
    }
    setAuthModalSource(src)
  }

  const connectedOnline = connectedSources.filter((s) => s !== 'local')
  const stepIndex = STEP_ORDER.indexOf(step)

  return (
    <div
      className={`onboarding-overlay onboarding-step-${step}`}
      role="dialog"
      aria-modal="true"
      aria-label={__t("Vinyl first-run setup")}
    >
      <div className="onboarding-ambient" aria-hidden="true">
        <span className="onboarding-aura aura-a" />
        <span className="onboarding-aura aura-b" />
        <span className="onboarding-grain" />
      </div>

      <div className="onboarding-topbar">
        <div className="onboarding-brand">
          <span className="onboarding-brand-disc" aria-hidden="true" />
          <span>VINYL</span>
        </div>
        <div className="onboarding-topbar-right">
          {step !== 'finish' && (
            <button type="button" className="onboarding-skip" onClick={handleSkipAll}>
              {__t("Skip setup")}
            </button>
          )}
          {!window.vinylAPI?.isMac && (
            <div className="onboarding-win-ctrls">
              <button
                type="button"
                className="onboarding-win-btn"
                onClick={() => void window.vinylAPI?.minimizeWindow()}
                title={__t("Minimize")}
                aria-label={__t("Minimize")}
              >
                <Minus size={14} />
              </button>
              <button
                type="button"
                className="onboarding-win-btn"
                onClick={() => void window.vinylAPI?.maximizeWindow()}
                title={isMaximized ? __t("Restore down") : __t("Maximize")}
                aria-label={isMaximized ? __t("Restore down") : __t("Maximize")}
              >
                {isMaximized ? <Copy size={12} /> : <Square size={12} />}
              </button>
              <button
                type="button"
                className="onboarding-win-btn close"
                onClick={() => void window.vinylAPI?.closeWindow()}
                title={__t("Close")}
                aria-label={__t("Close")}
              >
                <X size={14} />
              </button>
            </div>
          )}
        </div>
      </div>

      {step !== 'intro' && (
        <div className="onboarding-steps" aria-label={__t("Setup progress")}>
          {STEP_ORDER.map((s, i) => (
            <div
              key={s}
              className={`onboarding-step-pill ${i === stepIndex ? 'is-active' : ''} ${i < stepIndex ? 'is-done' : ''}`}
            >
              <span>{i < stepIndex ? <Check size={11} /> : i + 1}</span>
              <em>{__t(STEP_LABELS[s])}</em>
            </div>
          ))}
        </div>
      )}

      {/* Step 1: thematic intro frames after "Click to enter" */}
      {step === 'intro' && (
        <div className={`onboarding-intro ${introLeaving ? 'is-leaving' : ''}`}>
          <div className="onboarding-intro-stage">
            <div className="onboarding-hero-disc-wrap" aria-hidden="true">
              <div className="onboarding-hero-orbit orbit-1" />
              <div className="onboarding-hero-orbit orbit-2" />
              <div className="onboarding-hero-disc">
                <div className="onboarding-hero-label">
                  <span>VINYL</span>
                  <em>33⅓</em>
                </div>
              </div>
              <svg viewBox="0 0 340 340" className="onboarding-hero-arm-svg" aria-hidden="true">
                <defs>
                  <linearGradient id="onboardingArmGold" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#f5e1ba" />
                    <stop offset="55%" stopColor="#cda568" />
                    <stop offset="100%" stopColor="#8b683c" />
                  </linearGradient>
                </defs>
                <circle cx="296" cy="42" r="18" fill="#1a1d25" stroke="rgba(255,255,255,0.22)" strokeWidth="1.2" />
                <circle cx="296" cy="42" r="13" fill="none" stroke="url(#onboardingArmGold)" strokeWidth="2" />
                <circle cx="296" cy="42" r="5.5" fill="url(#onboardingArmGold)" />
                <path
                  d="M291 54 L239 181"
                  fill="none"
                  stroke="url(#onboardingArmGold)"
                  strokeWidth="8.5"
                  strokeLinecap="round"
                />
                <path
                  d="M291 54 L239 181"
                  fill="none"
                  stroke="rgba(255,255,255,0.3)"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
                <g transform="translate(238 184) rotate(20)">
                  <rect
                    x="-16"
                    y="-8"
                    width="36"
                    height="23"
                    rx="6"
                    fill="#1b1f28"
                    stroke="rgba(255,255,255,0.24)"
                    strokeWidth="1"
                  />
                  <rect x="-10" y="-3" width="13" height="13" rx="3" fill="#b8925f" opacity="0.55" />
                  <path d="M-7 15 L-15 27" stroke="#f7e6c6" strokeWidth="2.2" strokeLinecap="round" />
                </g>
                <circle cx="217" cy="209" r="2.8" fill="#fff4df" />
                <ellipse cx="217" cy="212" rx="7" ry="2.2" fill="rgba(0,0,0,0.45)" />
              </svg>
            </div>
            <div className="onboarding-intro-copy">
              <div className="onboarding-kicker">{INTRO_WELCOME.kicker}</div>
              <h1>{__t(INTRO_WELCOME.title)}</h1>
              <p>{__t(INTRO_WELCOME.sub)}</p>
            </div>
          </div>
          <div className="onboarding-intro-footer">
            <button
              type="button"
              className="onboarding-primary-btn"
              onClick={advanceIntro}
            >
              {__t("Start setup")}
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {/* Step 2: live appearance setup */}
      {step === 'appearance' && (
        <div className="onboarding-appearance">
          <div className="onboarding-panel onboarding-look-panel">
            <div className="onboarding-panel-head">
              <span className="onboarding-eyebrow">{__t("Make it yours")}</span>
              <h2>{__t("How should your player look?")}</h2>
              <p>{__t("Every choice is applied instantly in the live preview. You can change everything later in Settings.")}</p>
            </div>

            <div className="onboarding-control-group">
              <label>{__t("Interface theme")}</label>
              <div className="onboarding-choice-row cols-3">
                {THEME_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`onboarding-choice ${themeMode === opt.id ? 'is-active' : ''}`}
                    onClick={() => void updateSettings({ themeMode: opt.id })}
                  >
                    {__t(opt.label)}
                  </button>
                ))}
              </div>
            </div>

            <div className="onboarding-control-group">
              <label>{__t("Vinyl record")}</label>
              <div className="onboarding-choice-row cols-2">
                {MATERIAL_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`onboarding-choice ${vinylMaterial === opt.id ? 'is-active' : ''}`}
                    onClick={() => void updateSettings({ vinylMaterial: opt.id })}
                  >
                    {__t(opt.label)}
                  </button>
                ))}
              </div>
            </div>

            <div className="onboarding-control-group">
              <label>{__t("Stage background")}</label>
              <div className="onboarding-choice-row cols-2">
                {BACKDROP_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`onboarding-choice ${backdropStyle === opt.id ? 'is-active' : ''}`}
                    onClick={() => void updateSettings({ backdropStyle: opt.id })}
                  >
                    {__t(opt.label)}
                  </button>
                ))}
              </div>
            </div>

            <div className="onboarding-control-group">
              <div className="onboarding-control-label-row">
                <label>{__t("Buttons and glass")}</label>
                <span>{__t(materialTier.label)} · {materialLevel}</span>
              </div>
              <div className="onboarding-slider-wrap">
                <span>{__t("Matte")}</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={materialLevel}
                  onChange={(e) => {
                    const next = Number(e.target.value)
                    previewSettings({
                      buttonMaterialLevel: next,
                      buttonMaterial: resolveButtonMaterialTier(next).id
                    })
                  }}
                  onPointerUp={(e) => {
                    const next = Number((e.target as HTMLInputElement).value)
                    void updateSettings({
                      buttonMaterialLevel: next,
                      buttonMaterial: resolveButtonMaterialTier(next).id
                    })
                  }}
                  onKeyUp={(e) => {
                    const next = Number((e.target as HTMLInputElement).value)
                    void updateSettings({
                      buttonMaterialLevel: next,
                      buttonMaterial: resolveButtonMaterialTier(next).id
                    })
                  }}
                  className="onboarding-range"
                  style={{ '--vol': `${materialLevel}%` } as React.CSSProperties}
                  aria-label={__t("Glass transparency")}
                />
                <span>{__t("Liquid glass")}</span>
              </div>
            </div>

            <div className="onboarding-nav-row">
              <button type="button" className="onboarding-ghost-btn" onClick={() => changeStep('intro')}>
                <ArrowLeft size={15} />
                {__t("Back")}
              </button>
              <button type="button" className="onboarding-primary-btn" onClick={() => changeStep('sources')}>
                {__t("Next")}
                <ArrowRight size={16} />
              </button>
            </div>
          </div>

          <div className={`onboarding-preview ${previewLight ? 'is-light' : ''}`} aria-label={__t("Live preview")}>
            <div className="onboarding-preview-stage">
              <FluidBackdrop
                colors={previewLight ? ['#e8edf6', '#cdd7e7', '#f6e7d0', '#d8dfee', '#ffffff'] : DEFAULT_PALETTE.meshColors}
                isPlaying
                styleMode={backdropStyle}
              />
              <div className="onboarding-preview-scrim" aria-hidden="true" />
              <div className="onboarding-preview-top">
                <span className="onboarding-preview-logo">VINYL</span>
                <span className="onboarding-preview-badge">
                  <Disc3 size={12} />
                  {__t("Live preview")}
                </span>
              </div>
              <div className="onboarding-previews-grid">
                {PREVIEW_ALBUMS.map((preview) => (
                  <div key={preview.id} className="onboarding-preview-card">
                    <div className="onboarding-preview-art">
                      <div className="onboarding-preview-sleeve onboarding-preview-sleeve-real">
                        <img src={preview.cover} alt={preview.title} draggable={false} />
                      </div>
                      <div className="onboarding-preview-disc">
                        <VinylDisc
                          track={preview.track}
                          isPlaying
                          material={vinylMaterial}
                          palette={preview.palette}
                          sideLabel="A"
                          compact
                        />
                      </div>
                    </div>
                    <div className="onboarding-preview-meta">
                      <strong>{preview.title}</strong>
                      <span>{preview.artist}</span>
                    </div>
                    <div
                      className="onboarding-preview-actions"
                      data-btn-material={materialTier.id}
                      data-glass-color={glassColorMode}
                      style={previewButtonStyle}
                    >
                      <span
                        className="onboarding-preview-round glass-circle-btn"
                        style={previewGlassButtonStyle}
                      >
                        <Play size={13} fill="currentColor" />
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Step 3: sources — connect one, offer another, explain the merged library */}
      {step === 'sources' && (
        <div className="onboarding-sources">
          <div className="onboarding-panel onboarding-sources-panel">
            <div className="onboarding-panel-head">
              <span className="onboarding-eyebrow">{__t("Your music")}</span>
              <h2>{__t("Connect your sources")}</h2>
              <p>
                {__t("A paid subscription is not required: a free account is enough to connect. Some tracks or regions may still be limited by the music service itself.")}
              </p>
              <div className="onboarding-slot-line">
                <span className={`onboarding-slot-dot ${connectedSources.length ? 'is-on' : ''}`} />
                {__t("Online profiles:")} <strong>{profileCount} / 5</strong>
                <span className="onboarding-slot-note">
                  {__t("Local folders and your own server do not take profile slots.")}
                </span>
              </div>
            </div>

            {askMore && lastAddedSource && (
              <div className="onboarding-merge-callout">
                <div className="onboarding-merge-callout-icon">
                  <SourceLogo source={lastAddedSource} />
                </div>
                <div>
                  <strong>
                    {__tTpl("{0} is connected. Want to connect another source?", [SOURCE_LABELS[lastAddedSource]])}
                  </strong>
                  <p>{__t("Two or more sources live in one library, and search shows every service that has the track.")}</p>
                  <div className="onboarding-inline-actions">
                    <button
                      type="button"
                      className="onboarding-small-primary"
                      onClick={() => setAskMore(false)}
                    >
                      <Plus size={14} />
                      {__t("Connect one more")}
                    </button>
                    <button
                      type="button"
                      className="onboarding-small-ghost"
                      onClick={() => changeStep('finish')}
                    >
                      {__t("That's enough for now")}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {connectedSources.length >= 2 && (
              <div className="onboarding-merge-explainer">
                <div className="onboarding-merge-visual" aria-hidden="true">
                  <div className="onboarding-merge-stack">
                    {connectedOnline.slice(0, 5).map((src) => (
                      <span key={src}>
                        <SourceLogo source={src} />
                      </span>
                    ))}
                  </div>
                  <ArrowRight size={18} />
                  <div className="onboarding-merge-library">
                    <Music2 size={20} />
                    <span>{__t("One library")}</span>
                  </div>
                </div>
                <div>
                  <strong>
                    {__tTpl("Connected sources now live in one library: {0}.", [
                      connectedOnline.map((src) => SOURCE_LABELS[src]).join(', ')
                    ])}
                  </strong>
                  <p>{__t("In search a single row shows the logos of all services that have the track, and albums and singles are collected together.")}</p>
                </div>
              </div>
            )}

            <div className="onboarding-source-grid">
              {PROFILE_SOURCES.map((src) => {
                const auth = authStatuses[src]
                const isDisabled = disabledSources.has(src)
                const isConnected = Boolean(auth?.loggedIn) && !isDisabled
                const limitReached = !isConnected && !isDisabled && profileCount >= 5
                return (
                  <div
                    key={src}
                    className={`onboarding-source-card ${isConnected ? 'is-connected' : ''} ${isDisabled ? 'is-source-off' : ''}`}
                  >
                    <div className="onboarding-source-logo">
                      <SourceLogo source={src} />
                    </div>
                    <div className="onboarding-source-copy">
                      <strong>{SOURCE_LABELS[src]}</strong>
                      <span>
                        {isDisabled
                          ? __t("Source disabled")
                          : isConnected
                            ? auth?.profile?.nickname || __t("Connected")
                            : __t(SOURCE_HINTS[src])}
                      </span>
                    </div>
                    {isDisabled ? (
                      <button
                        type="button"
                        className="onboarding-source-connect"
                        onClick={() => void setSourceEnabled(src, true)}
                      >
                        {__t("Enable")}
                      </button>
                    ) : isConnected ? (
                      <span className="onboarding-source-check">
                        <Check size={14} />
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="onboarding-source-connect"
                        disabled={limitReached}
                        onClick={() => void connectSource(src)}
                        title={limitReached ? __t("All 5 online profile slots are already connected") : undefined}
                      >
                        {__t("Connect")}
                      </button>
                    )}
                  </div>
                )
              })}

              <div className={`onboarding-source-card ${localFolders.length > 0 ? 'is-connected' : ''}`}>
                <div className="onboarding-source-logo">
                  <SourceLogo source="local" />
                </div>
                <div className="onboarding-source-copy">
                  <strong>{__t("Local music")}</strong>
                  <span>
                    {localFolders.length > 0
                      ? __tTpl("{0} folders connected", [localFolders.length])
                      : __t("Files from a folder on this computer")}
                  </span>
                </div>
                <button
                  type="button"
                  className="onboarding-source-connect"
                  disabled={localBusy}
                  onClick={() => void connectSource('local')}
                >
                  {localBusy ? <Loader2 size={13} className="dock-mini-cover spinning" /> : <FolderPlus size={13} />}
                  {localFolders.length > 0 ? __t("Add folder") : __t("Add folder")}
                </button>
              </div>

              <div className={`onboarding-source-card ${authStatuses.custom?.loggedIn ? 'is-connected' : ''}`}>
                <div className="onboarding-source-logo">
                  <SourceLogo source="custom" />
                </div>
                <div className="onboarding-source-copy">
                  <strong>{__t("Custom source")}</strong>
                  <span>
                    {authStatuses.custom?.loggedIn
                      ? authStatuses.custom?.profile?.nickname || __t("Connected")
                      : __t("Subsonic, Navidrome or your own JSON API")}
                  </span>
                </div>
                <button
                  type="button"
                  className="onboarding-source-connect"
                  onClick={() => void connectSource('custom')}
                >
                  {authStatuses.custom?.loggedIn ? __t("Configure") : __t("Configure")}
                </button>
              </div>
            </div>

            <div className="onboarding-nav-row">
              <button type="button" className="onboarding-ghost-btn" onClick={() => changeStep('appearance')}>
                <ArrowLeft size={15} />
                {__t("Back")}
              </button>
              <div className="onboarding-nav-right">
                <button type="button" className="onboarding-text-btn" onClick={() => changeStep('finish')}>
                  {__t("Later")}
                </button>
                <button type="button" className="onboarding-primary-btn" onClick={() => changeStep('finish')}>
                  {connectedSources.length > 0 ? __t("Continue") : __t("Later")}
                  <ArrowRight size={16} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Step 4: finish + volume check */}
      {step === 'finish' && (
        <div className="onboarding-finish">
          <div className="onboarding-finish-disc" aria-hidden="true">
            <div className="onboarding-finish-vinyl">
              <span>VINYL</span>
            </div>
            <svg viewBox="0 0 190 170" className="onboarding-finish-arm-svg" aria-hidden="true">
              <defs>
                <linearGradient id="onboardingFinishArmGold" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#f5e1ba" />
                  <stop offset="55%" stopColor="#cda568" />
                  <stop offset="100%" stopColor="#8b683c" />
                </linearGradient>
              </defs>
              <circle cx="170" cy="12" r="12.5" fill="#1a1d25" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
              <circle cx="170" cy="12" r="8.5" fill="none" stroke="url(#onboardingFinishArmGold)" strokeWidth="1.6" />
              <circle cx="170" cy="12" r="4" fill="url(#onboardingFinishArmGold)" />
              <path
                d="M168 21 L134 108"
                fill="none"
                stroke="url(#onboardingFinishArmGold)"
                strokeWidth="6.4"
                strokeLinecap="round"
              />
              <path
                d="M168 21 L134 108"
                fill="none"
                stroke="rgba(255,255,255,0.3)"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
              <g transform="translate(133 107) rotate(18)">
                <rect
                  x="-12"
                  y="-7"
                  width="28"
                  height="18"
                  rx="5"
                  fill="#1b1f28"
                  stroke="rgba(255,255,255,0.24)"
                  strokeWidth="1"
                />
                <rect x="-7" y="-3" width="10" height="10" rx="2.5" fill="#b8925f" opacity="0.55" />
                <path d="M-5 11 L-11 21" stroke="#f7e6c6" strokeWidth="2" strokeLinecap="round" />
              </g>
              <circle cx="116" cy="124" r="2.5" fill="#fff4df" />
              <ellipse cx="116" cy="127" rx="6" ry="2" fill="rgba(0,0,0,0.45)" />
            </svg>
          </div>
          <span className="onboarding-eyebrow">{__t("Setup complete")}</span>
          <h1>{__t("Setup complete. The records are ready to listen to.")}</h1>
          <p className="onboarding-finish-sub">
            {connectedSources.length > 0
              ? connectedOnline.length >= 2
                ? __tTpl("Connected sources: {0}. They are collected in one library.", [
                    connectedOnline.map((src) => SOURCE_LABELS[src]).join(', ')
                  ])
                : __t("Your source is connected. You can add more sources at any time.")
              : __t("You can connect music sources later: the button is always available in the lower-left corner of the library.")}
          </p>

          <div className="onboarding-volume-card" ref={volumeCardRef}>
            <div className="onboarding-volume-head">
              <span className="onboarding-volume-icon">
                {volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
              </span>
              <div>
                <strong>{__t("Check the volume")}</strong>
                <span>{__t("New profiles start softly at 40%. The volume control is always at the lower left of the player.")}</span>
              </div>
              <span className="onboarding-volume-value">{Math.round(volume * 100)}%</span>
            </div>
            <div className="onboarding-volume-row">
              <button
                type="button"
                className="onboarding-volume-mute"
                onClick={() => applyVolume(volume > 0 ? 0 : 0.4)}
                title={volume > 0 ? __t("Mute") : __t("Restore volume")}
              >
                {volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={volume}
                onChange={(e) => applyVolume(Number(e.target.value))}
                className="onboarding-range onboarding-volume-range"
                style={{ '--vol': `${Math.round(volume * 100)}%` } as React.CSSProperties}
                aria-label={__t("Master volume")}
              />
              <button
                type="button"
                className="onboarding-volume-test"
                disabled={volume === 0}
                onClick={() => playSoftTestTone(volume)}
              >
                <Play size={12} fill="currentColor" />
                {__t("Test sound")}
              </button>
            </div>
            {volumeOsd && (
              <div className="onboarding-volume-note">
                {__t("Also works with the mouse wheel and Ctrl/Cmd + ↑/↓")}
              </div>
            )}
          </div>

          <div className="onboarding-finish-actions">
            <button type="button" className="onboarding-ghost-btn" onClick={() => changeStep('sources')}>
              <ArrowLeft size={15} />
              {__t("Back")}
            </button>
            <button type="button" className="onboarding-finish-cta" onClick={() => void finishOnboarding()}>
              {__t("Open the library")}
              <ArrowRight size={17} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
