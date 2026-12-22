import { t as __t, tTpl as __tTpl } from '../i18n'
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AudioWaveform,
  Check,
  Clock,
  Disc3,
  Eye,
  EyeOff,
  Film,
  Headphones,
  Languages,
  Layers,
  Loader2,
  Moon,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX
} from 'lucide-react'
import {
  BUILTIN_EQ_PRESETS,
  EQ_BAND_LABELS,
  normalizeEqBands
} from '../../../shared/audioDsp'
import {
  DEFAULT_AUDIO_DSP,
  type AudioQuality,
  type BackdropStyle,
  type ClockScreensaverStyle,
  type PlayerHardwareMode,
  type SleepTimerMode,
  type TurntableDeckStyle,
  type VinylMaterial
} from '../../../shared/types'
import { computeVinylSideInfo } from '../../../shared/vinylSide'
import { useAppStore } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'
import { ClockScreensaver } from './ClockScreensaver'
import { mapLyricsToClip } from '../clipTimeline'
import { ClipBackdrop } from './ClipBackdrop'
import { CoverArt } from './CoverArt'
import { FluidBackdrop } from './FluidBackdrop'
import { StageLyricsRibbon } from './LyricsOverlay'
import {
  CassetteDeckStage,
  CdPlayerStage,
  CinemaLyricsStage
} from './PlayerHardwareDecks'
import { SleeveLinerNotes } from './SleeveLinerNotes'
import { Tonearm } from './Tonearm'
import { VinylDisc } from './VinylDisc'

const HARDWARE_MODE_OPTIONS: Array<{ id: PlayerHardwareMode; label: string; desc: string }> = [
  { id: 'vinyl', label: __t("Vinyl Turntable"), desc: __t("Classic Dual Turntable") },
  { id: 'cassette', label: __t("Cassette Deck"), desc: __t("Real-time tape wax and wane") },
  { id: 'cd', label: __t("CD Player"), desc: __t("Laser Rainbow Diffraction") },
  { id: 'cinema', label: __t("Cinema Stage"), desc: __t("Cinema Lyrics") }
]

const MATERIAL_OPTIONS: Array<{ id: VinylMaterial; label: string }> = [
  { id: 'tinted', label: __t("Automatic color glue") },
  { id: 'splatter', label: __t("Splash ink marble") },
  { id: 'picture', label: __t("Picture disc") },
  { id: 'holographic', label: __t("Laser holography") },
  { id: 'classic', label: __t("Classic vinyl") },
  { id: 'frosted', label: __t("Crystal CD") }
]

const BACKDROP_STYLE_OPTIONS: Array<{ id: BackdropStyle; label: string }> = [
  { id: 'liquid', label: __t("Liquid silk") },
  { id: 'prism', label: __t("Prismatic dispersion") },
  { id: 'ripple', label: __t("Quiet water waves") },
  { id: 'bokeh', label: __t("Darkroom out of focus") },
  { id: 'louver', label: __t("Changhong grating") },
  { id: 'vinyl_rings', label: __t("Gravity record track") },
  { id: 'ink_gold', label: __t("Gilt contour lines") },
  { id: 'caustics', label: __t("Deep sea caustics") },
  { id: 'aurora_veil', label: __t("Aurora silk screen") },
  { id: 'eclipse_halo', label: __t("Solar eclipse obsidian ring") }
]

const VALID_BACKDROP_STYLES = new Set<BackdropStyle>(BACKDROP_STYLE_OPTIONS.map((b) => b.id))

const DECK_STYLE_OPTIONS: Array<{ id: TurntableDeckStyle; label: string }> = [
  { id: 'none', label: __t("Minimalist suspension") },
  { id: 'walnut', label: __t("Walnut") },
  { id: 'aluminum', label: __t("Brushed silver aluminum") },
  { id: 'acrylic', label: __t("Transparent acrylic") }
]

type AppearanceTab = 'hardware' | 'craft' | 'atmosphere'
const APPEARANCE_TAB_ORDER: AppearanceTab[] = ['hardware', 'craft', 'atmosphere']

const QUALITY_OPTIONS: Array<{ id: AudioQuality; label: string }> = [
  { id: 'standard', label: __t("Standard 128k") },
  { id: 'high', label: __t("Extremely high 320k") },
  { id: 'lossless', label: __t("Lossless FLAC") },
  { id: 'hires', label: 'Hi-Res' }
]

const SLEEP_MINUTE_PRESETS = [15, 30, 45, 60]

interface VinylPlayerProps {
  onZenChange: (zenHidden: boolean) => void
  onCinemaBarsHiddenChange?: (hidden: boolean) => void
  dockHovering?: boolean
}

type RightPopoverMode = 'appearance' | 'audio' | null
type AudioConsoleTab = 'sound' | 'eq' | 'sleep'
const AUDIO_TAB_ORDER: AudioConsoleTab[] = ['sound', 'eq', 'sleep']

/** Animates container height smoothly whenever tabbed console content expands or shrinks */
const SmoothHeightBox: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const innerRef = useRef<HTMLDivElement | null>(null)
  const [height, setHeight] = useState<number | undefined>(undefined)
  const [ready, setReady] = useState(false)

  useLayoutEffect(() => {
    const inner = innerRef.current
    if (!inner) return
    const measure = () => {
      const h = Math.ceil(inner.offsetHeight)
      if (h > 0) setHeight(h)
    }
    measure()
    const rafId = window.requestAnimationFrame(() => setReady(true))
    const ro = new ResizeObserver(measure)
    ro.observe(inner)
    return () => {
      window.cancelAnimationFrame(rafId)
      ro.disconnect()
    }
  }, [])

  return (
    <div
      className={`console-smooth-height ${ready ? 'is-ready' : ''}`}
      style={height !== undefined ? { height } : undefined}
    >
      <div ref={innerRef} className="console-smooth-height-inner">
        {children}
      </div>
    </div>
  )
}

function useAnimatedPresence(open: boolean, exitMs = 240): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open)
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    if (open) {
      setMounted(true)
      setClosing(false)
      return
    }
    if (!mounted) return
    setClosing(true)
    const timer = window.setTimeout(() => {
      setMounted(false)
      setClosing(false)
    }, exitMs)
    return () => window.clearTimeout(timer)
  }, [open, mounted, exitMs])

  return { mounted, closing }
}

export const VinylPlayer: React.FC<VinylPlayerProps> = ({
  onZenChange,
  onCinemaBarsHiddenChange,
  dockHovering = false
}) => {
  const currentTrack = useAppStore((s) => s.currentTrack)
  const queue = useAppStore((s) => s.queue)
  const queueIndex = useAppStore((s) => s.queueIndex)
  const playbackOriginTab = useAppStore((s) => s.playbackOriginTab)
  const shuffle = useAppStore((s) => s.shuffle)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const playbackStatus = useAppStore((s) => s.playbackStatus)
  const playbackError = useAppStore((s) => s.playbackError)
  const retryCurrentTrack = useAppStore((s) => s.retryCurrentTrack)
  const currentTime = useAppStore((s) => s.currentTime)
  const duration = useAppStore((s) => s.duration)
  const volume = useAppStore((s) => s.volume)
  const actualQuality = useAppStore((s) => s.actualQuality)
  const lyrics = useAppStore((s) => s.lyrics)
  const showLyrics = useAppStore((s) => s.showLyrics)
  const palette = useAppStore((s) => s.playerPalette)
  const currentMotionCoverUrl = useAppStore((s) => s.currentMotionCoverUrl)
  const currentClip = useAppStore((s) => s.currentClip)
  const playerTransitionOrigin = useAppStore((s) => s.playerTransitionOrigin)
  const clearPlayerTransitionOrigin = useAppStore((s) => s.clearPlayerTransitionOrigin)
  const settings = useAppStore((s) => s.settings)
  const sleepTimer = useAppStore((s) => s.sleepTimer)
  const isFlippingSide = useAppStore((s) => s.isFlippingSide)
  const flipTargetSide = useAppStore((s) => s.flipTargetSide)
  const audioOutputDevices = useAppStore((s) => s.audioOutputDevices)
  const showSettings = useAppStore((s) => s.showSettings)
  const showQueueDrawer = useAppStore((s) => s.showQueueDrawer)
  const showSourceHub = useAppStore((s) => s.showSourceHub)
  const playlistPickerOpen = useAppStore((s) => Boolean(s.playlistPickerTrack))

  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const playPrev = useAppStore((s) => s.playPrev)
  const playNext = useAppStore((s) => s.playNext)
  const seekTo = useAppStore((s) => s.seekTo)
  const setVolume = useAppStore((s) => s.setVolume)
  const setVinylMaterial = useAppStore((s) => s.setVinylMaterial)
  const setDeckStyle = useAppStore((s) => s.setDeckStyle)
  const setAudioQuality = useAppStore((s) => s.setAudioQuality)
  const updateAudioDsp = useAppStore((s) => s.updateAudioDsp)
  const selectEqPreset = useAppStore((s) => s.selectEqPreset)
  const setEqBandGain = useAppStore((s) => s.setEqBandGain)
  const saveCustomEqPreset = useAppStore((s) => s.saveCustomEqPreset)
  const deleteCustomEqPreset = useAppStore((s) => s.deleteCustomEqPreset)
  const refreshAudioOutputDevices = useAppStore((s) => s.refreshAudioOutputDevices)
  const setAudioOutputDevice = useAppStore((s) => s.setAudioOutputDevice)
  const setSleepTimer = useAppStore((s) => s.setSleepTimer)
  const cancelSleepTimer = useAppStore((s) => s.cancelSleepTimer)
  const previewSettings = useAppStore((s) => s.previewSettings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const toggleLyrics = useAppStore((s) => s.toggleLyrics)
  const clipFadingOut = useAppStore((s) => s.clipFadingOut)
  const clipAvailable = Boolean(currentClip)
  const clipEnabled = clipAvailable && settings.clipBackgroundEnabled !== false
  const clipVisible = clipAvailable && (settings.clipBackgroundEnabled !== false || clipFadingOut)
  const clipLyricsVisible = settings.clipLyricsVisible !== false
  const clipLyrics = useMemo(() => {
    const base = currentClip
      ? (currentClip.lyrics && currentClip.lyrics.length > 0
          ? currentClip.lyrics
          : mapLyricsToClip(lyrics, currentClip))
      : lyrics
    if (settings.clipLyricsLanguage !== 'ru') return base
    return base.map((line) => {
      const ru = line.translation?.trim()
      if (!ru) return line
      return {
        ...line,
        text: ru,
        translation: undefined,
        words: undefined
      }
    })
  }, [lyrics, currentClip, settings.clipLyricsLanguage])
  const openAlbum = useAppStore((s) => s.openAlbum)
  const openArtist = useAppStore((s) => s.openArtist)

  const [zenHidden, setZenHidden] = useState(false)
  const [cinemaBarsHidden, setCinemaBarsHidden] = useState(false)
  const [rightPopover, setRightPopover] = useState<RightPopoverMode>(null)
  const [appearanceTab, setAppearanceTab] = useState<AppearanceTab>('hardware')
  const [appearanceTabDir, setAppearanceTabDir] = useState<1 | -1>(1)
  const [clockScreensaverOpen, setClockScreensaverOpen] = useState(false)
  const [audioTab, setAudioTab] = useState<AudioConsoleTab>('sound')
  const [audioTabDir, setAudioTabDir] = useState<1 | -1>(1)
  const [outputOpen, setOutputOpen] = useState(false)
  const lastNonZeroVolumeRef = useRef(volume > 0 ? volume : 0.4)
  const volumePillRef = useRef<HTMLDivElement | null>(null)
  const [volumeOsdVisible, setVolumeOsdVisible] = useState(false)
  const volumeOsdTimerRef = useRef<number | null>(null)

  const outputPresence = useAnimatedPresence(outputOpen, 240)
  const appearancePresence = useAnimatedPresence(rightPopover === 'appearance', 240)
  const audioPresence = useAnimatedPresence(rightPopover === 'audio', 240)

  const switchAppearanceTab = (next: AppearanceTab) => {
    if (next === appearanceTab) return
    const prevIdx = APPEARANCE_TAB_ORDER.indexOf(appearanceTab)
    const nextIdx = APPEARANCE_TAB_ORDER.indexOf(next)
    setAppearanceTabDir(nextIdx >= prevIdx ? 1 : -1)
    setAppearanceTab(next)
  }

  const switchAudioTab = (next: AudioConsoleTab) => {
    if (next === audioTab) return
    const prevIdx = AUDIO_TAB_ORDER.indexOf(audioTab)
    const nextIdx = AUDIO_TAB_ORDER.indexOf(next)
    setAudioTabDir(nextIdx >= prevIdx ? 1 : -1)
    setAudioTab(next)
  }
  const [customPresetName, setCustomPresetName] = useState('')
  const [savingPreset, setSavingPreset] = useState(false)
  const [fromShelf] = useState(() => playerTransitionOrigin?.mode === 'shelf')
  type CoverLayer = { key: string; url?: string; alt: string; ready: boolean }
  const [coverLayers, setCoverLayers] = useState<CoverLayer[]>(() => [
    {
      key: `cover-init-${currentTrack?.id ?? 'empty'}`,
      url: currentTrack?.coverUrl,
      alt: currentTrack?.albumTitle ?? 'Vinyl',
      ready: true
    }
  ])
  const coverLayerFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const zenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cinemaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastMousePosRef = useRef<{ x: number; y: number }>({ x: -1, y: -1 })
  const sleeveSceneRef = useRef<HTMLDivElement | null>(null)

  const dsp = settings.audioDsp ?? DEFAULT_AUDIO_DSP
  const eqBands = useMemo(() => normalizeEqBands(dsp.eqBands), [dsp.eqBands])
  const deckStyle: TurntableDeckStyle = settings.deckStyle ?? 'none'
  const hardwareMode: PlayerHardwareMode = settings.playerHardwareMode ?? 'vinyl'
  const sleeveParallaxEnabled = settings.sleeveParallaxEnabled !== false
  const rawBackdropStyle = settings.backdropStyle ?? 'liquid'
  const backdropStyle: BackdropStyle = VALID_BACKDROP_STYLES.has(rawBackdropStyle)
    ? rawBackdropStyle
    : 'eclipse_halo'
  const clockStyle: ClockScreensaverStyle = settings.clockScreensaverStyle ?? 'frosted'
  const clockScale = Math.max(60, Math.min(160, Math.round(settings.clockScreensaverScale ?? 100)))
  const clockFontScale = Math.max(
    70,
    Math.min(160, Math.round(settings.clockScreensaverFontScale ?? 100))
  )
  const clockVinylMode = settings.clockScreensaverVinylMode ?? 'both'
  const clockShowLyrics = settings.clockScreensaverShowLyrics !== false
  const clockIdleSec = Math.max(0, Math.round(settings.clockScreensaverIdleSec ?? 0))

  // Subtle 3D pointer-tilt parallax & holographic foil lighting on the album sleeve
  const handleSleevePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sleeveParallaxEnabled || showLyrics) return
    const el = e.currentTarget
    const rect = el.getBoundingClientRect()
    const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1))
    const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1))
    el.style.setProperty('--sleeve-rx', `${(-ny * 7.5).toFixed(2)}deg`)
    el.style.setProperty('--sleeve-ry', `${(nx * 7.5).toFixed(2)}deg`)
    el.style.setProperty('--sleeve-gx', `${((nx + 1) * 50).toFixed(1)}%`)
    el.style.setProperty('--sleeve-gy', `${((ny + 1) * 50).toFixed(1)}%`)
  }

  const handleSleevePointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    el.style.setProperty('--sleeve-rx', '0deg')
    el.style.setProperty('--sleeve-ry', '0deg')
    el.style.setProperty('--sleeve-gx', '50%')
    el.style.setProperty('--sleeve-gy', '50%')
  }

  const sideInfo = useMemo(
    () => computeVinylSideInfo(queue, queueIndex, playbackOriginTab, shuffle),
    [queue, queueIndex, playbackOriginTab, shuffle]
  )
  const activeSideLabel: 'A' | 'B' = isFlippingSide && flipTargetSide ? flipTargetSide : sideInfo.side
  const anyPopoverOpen =
    rightPopover !== null ||
    outputOpen ||
    showSettings ||
    showQueueDrawer ||
    showSourceHub ||
    playlistPickerOpen

  // Optional idle auto-enter into Depth Clock Screensaver when configured in Settings
  useEffect(() => {
    if (clockIdleSec <= 0 || clockScreensaverOpen) return
    let timer: number | null = null
    const arm = () => {
      if (timer) window.clearTimeout(timer)
      if (anyPopoverOpen) return
      timer = window.setTimeout(() => {
        setClockScreensaverOpen(true)
      }, clockIdleSec * 1000)
    }
    const onMove = () => arm()
    const onKey = () => arm()
    const onDown = () => arm()
    arm()
    window.addEventListener('mousemove', onMove)
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown)
    return () => {
      if (timer) window.clearTimeout(timer)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [clockIdleSec, clockScreensaverOpen, anyPopoverOpen])

  // Preload-gated cover stack: the incoming cover is decoded above the current one,
  // then the old bottom layer is removed after the fade. The active layer is never
  // remounted with a new key, so changing albums never exposes a blank/black frame.
  const activeCoverUrl = coverLayers[coverLayers.length - 1]?.url ?? currentTrack?.coverUrl

  useEffect(() => {
    const nextUrl = currentTrack?.coverUrl
    setCoverLayers((prev) => {
      const top = prev[prev.length - 1]
      if ((top?.url ?? '') === (nextUrl ?? '')) return prev
      const nextLayer: CoverLayer = {
        key: `cover-${Date.now()}-${currentTrack?.id ?? 'empty'}-${nextUrl ?? 'none'}`,
        url: nextUrl,
        alt: currentTrack?.albumTitle ?? 'Vinyl',
        ready: false
      }
      const next = [...prev, nextLayer]
      if (next.length > 4) {
        const readyIdx = next.findIndex((l) => l.ready)
        if (readyIdx >= 0 && readyIdx < next.length - 2) next.splice(readyIdx, 1)
        else next.splice(0, 1)
      }
      return next
    })
  }, [currentTrack?.id, currentTrack?.coverUrl, currentTrack?.albumTitle])

  const markCoverLayerReady = (key: string) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setCoverLayers((prev) =>
          prev.map((l) => (l.key === key && !l.ready ? { ...l, ready: true } : l))
        )
      })
    })
  }

  const topCoverLayer = coverLayers[coverLayers.length - 1]

  useEffect(() => {
    if (!topCoverLayer || topCoverLayer.ready) return
    if (coverLayerFallbackRef.current) clearTimeout(coverLayerFallbackRef.current)
    const key = topCoverLayer.key
    coverLayerFallbackRef.current = setTimeout(() => {
      coverLayerFallbackRef.current = null
      setCoverLayers((prev) => prev.map((l) => (l.key === key ? { ...l, ready: true } : l)))
    }, 950)
    return () => {
      if (coverLayerFallbackRef.current) {
        clearTimeout(coverLayerFallbackRef.current)
        coverLayerFallbackRef.current = null
      }
    }
  }, [topCoverLayer?.key, topCoverLayer?.ready])

  useEffect(() => {
    const top = coverLayers[coverLayers.length - 1]
    if (!top?.ready || coverLayers.length <= 1) return
    const timer = window.setTimeout(() => {
      setCoverLayers((prev) => {
        const last = prev[prev.length - 1]
        if (!last || last.key !== top.key) return prev
        return [last]
      })
    }, 820)
    return () => window.clearTimeout(timer)
  }, [coverLayers])

  // Shared-element FLIP glide from AlbumDetail sleeve into turntable sleeve position
  useLayoutEffect(() => {
    const el = sleeveSceneRef.current
    if (!el) return
    if (playerTransitionOrigin && playerTransitionOrigin.mode === 'flat') {
      const target = el.getBoundingClientRect()
      const dx =
        playerTransitionOrigin.left +
        playerTransitionOrigin.width / 2 -
        (target.left + target.width / 2)
      const dy =
        playerTransitionOrigin.top +
        playerTransitionOrigin.height / 2 -
        (target.top + target.height / 2)
      const scale = Math.max(
        0.65,
        Math.min(1.25, playerTransitionOrigin.height / Math.max(1, target.height))
      )

      el.style.transition = 'none'
      el.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`
      void el.offsetWidth

      let cleanupTimer: ReturnType<typeof setTimeout> | null = null
      const raf = requestAnimationFrame(() => {
        el.style.transition = 'transform 880ms cubic-bezier(0.16, 1, 0.3, 1)'
        el.style.transform = 'translate3d(0, 0, 0) scale(1)'
        cleanupTimer = setTimeout(() => {
          el.style.transition = ''
          el.style.transform = ''
        }, 670)
      })
      clearPlayerTransitionOrigin()
      return () => {
        cancelAnimationFrame(raf)
        if (cleanupTimer) clearTimeout(cleanupTimer)
      }
    }
    if (playerTransitionOrigin) {
      clearPlayerTransitionOrigin()
    }
    return undefined
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const resetZenTimer = () => {
    setZenHidden(false)
    onZenChange(false)
    if (zenTimerRef.current) clearTimeout(zenTimerRef.current)
    const fadeSec = Number(settings.zenAutoFadeSec ?? 3.5)
    if (fadeSec <= 0 || anyPopoverOpen) return
    zenTimerRef.current = setTimeout(() => {
      setZenHidden(true)
      onZenChange(true)
    }, Math.max(800, fadeSec * 1000))
  }

  useEffect(() => {
    resetZenTimer()
    const onGlobalMove = (e: MouseEvent) => {
      const prev = lastMousePosRef.current
      if (prev.x >= 0 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 2) {
        return
      }
      lastMousePosRef.current = { x: e.clientX, y: e.clientY }
      resetZenTimer()
    }
    const onGlobalKey = () => resetZenTimer()
    window.addEventListener('mousemove', onGlobalMove, { passive: true })
    window.addEventListener('keydown', onGlobalKey, { passive: true })
    return () => {
      window.removeEventListener('mousemove', onGlobalMove)
      window.removeEventListener('keydown', onGlobalKey)
      if (zenTimerRef.current) clearTimeout(zenTimerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyPopoverOpen, settings.zenAutoFadeSec])

  useEffect(() => {
    return () => {
      onZenChange(false)
      onCinemaBarsHiddenChange?.(false)
    }
  }, [onZenChange, onCinemaBarsHiddenChange])

  // Optional 1-5s idle auto-hide for Widescreen Cinema top track chip & bottom player dock
  useEffect(() => {
    const enabled =
      hardwareMode === 'cinema' &&
      Boolean(settings.cinemaBarsAutoHide) &&
      !showLyrics &&
      !anyPopoverOpen &&
      !dockHovering &&
      !clockScreensaverOpen

    if (cinemaTimerRef.current) {
      clearTimeout(cinemaTimerRef.current)
      cinemaTimerRef.current = null
    }

    if (!enabled) {
      setCinemaBarsHidden(false)
      onCinemaBarsHiddenChange?.(false)
      return
    }

    const delayMs =
      Math.max(1, Math.min(5, Math.round(settings.cinemaBarsHideSec ?? 3))) * 1000
    let lastX = -1
    let lastY = -1

    const scheduleHide = () => {
      setCinemaBarsHidden(false)
      onCinemaBarsHiddenChange?.(false)
      if (cinemaTimerRef.current) clearTimeout(cinemaTimerRef.current)
      cinemaTimerRef.current = setTimeout(() => {
        setCinemaBarsHidden(true)
        onCinemaBarsHiddenChange?.(true)
      }, delayMs)
    }

    const onMove = (e: MouseEvent) => {
      if (lastX >= 0 && Math.hypot(e.clientX - lastX, e.clientY - lastY) < 2) return
      lastX = e.clientX
      lastY = e.clientY
      scheduleHide()
    }
    const onWake = () => scheduleHide()

    scheduleHide()
    window.addEventListener('mousemove', onMove, { passive: true })
    window.addEventListener('mousedown', onWake, { passive: true })
    window.addEventListener('keydown', onWake, { passive: true })
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mousedown', onWake)
      window.removeEventListener('keydown', onWake)
      if (cinemaTimerRef.current) {
        clearTimeout(cinemaTimerRef.current)
        cinemaTimerRef.current = null
      }
    }
  }, [
    hardwareMode,
    settings.cinemaBarsAutoHide,
    settings.cinemaBarsHideSec,
    showLyrics,
    anyPopoverOpen,
    dockHovering,
    clockScreensaverOpen,
    onCinemaBarsHiddenChange
  ])

  const hudClass = zenHidden ? 'zen-hidden' : ''

  const openCurrentAlbumDetail = () => {
    if (!currentTrack) return
    setRightPopover(null)
    const sp = useAppStore.getState().spaces[currentTrack.source]
    const existing = [
      ...(sp?.shelf?.visibleAlbums ?? []),
      ...(sp?.shelf?.hiddenAlbums ?? [])
    ].find((a) => a.id === currentTrack.albumId)
    void openAlbum(
      existing ?? {
        id: currentTrack.albumId,
        source: currentTrack.source,
        title: currentTrack.albumTitle,
        artist: currentTrack.artist,
        coverUrl: currentTrack.coverUrl,
        year: currentTrack.year,
        trackCount: 0,
        totalPlayCount: 0,
        collectedTrackCount: 0
      },
      { palette }
    )
  }

  // Always-visible volume control: soft-start default, mouse wheel and Ctrl/Cmd + ↑/↓.
  const flashVolumeOsd = () => {
    setVolumeOsdVisible(true)
    if (volumeOsdTimerRef.current) window.clearTimeout(volumeOsdTimerRef.current)
    volumeOsdTimerRef.current = window.setTimeout(() => setVolumeOsdVisible(false), 1100)
  }
  const applyVolume = (next: number) => {
    const clamped = Math.max(0, Math.min(1, Number(next.toFixed(2))))
    if (clamped > 0) lastNonZeroVolumeRef.current = clamped
    setVolume(clamped)
    flashVolumeOsd()
  }
  useEffect(() => {
    if (volume > 0) lastNonZeroVolumeRef.current = volume
  }, [volume])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return
      }
      e.preventDefault()
      const state = useAppStore.getState()
      const step = e.key === 'ArrowUp' ? 0.05 : -0.05
      const next = Math.max(0, Math.min(1, Number((state.volume + step).toFixed(2))))
      if (next > 0) lastNonZeroVolumeRef.current = next
      state.setVolume(next)
      flashVolumeOsd()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (volumeOsdTimerRef.current) window.clearTimeout(volumeOsdTimerRef.current)
    }
  }, [])

  // Native non-passive wheel handler: some Chromium/React passive listeners swallow slider wheel changes.
  useEffect(() => {
    const el = volumePillRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const state = useAppStore.getState()
      const next = Math.max(0, Math.min(1, Number((state.volume + (e.deltaY < 0 ? 0.05 : -0.05)).toFixed(2))))
      if (next > 0) lastNonZeroVolumeRef.current = next
      state.setVolume(next)
      setVolumeOsdVisible(true)
      if (volumeOsdTimerRef.current) window.clearTimeout(volumeOsdTimerRef.current)
      volumeOsdTimerRef.current = window.setTimeout(() => setVolumeOsdVisible(false), 1100)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const sleepBadgeText =
    sleepTimer.mode === 'minutes'
      ? formatDuration(sleepTimer.remainingSec)
      : sleepTimer.mode === 'end_of_track'
        ? __t("After track")
        : sleepTimer.mode === 'end_of_album'
          ? __t("After album")
          : ''

  return (
    <section
      className={`player-scene ${fromShelf ? 'from-shelf' : ''} ${clipVisible ? 'clip-active' : ''}`}
      onPointerDown={() => {
        resetZenTimer()
        if (rightPopover) setRightPopover(null)
        if (outputOpen) setOutputOpen(false)
      }}
    >
      {/* Beat-Reactive Multi-Mode WebGL Optical Backdrop (Liquid Silk / Prism / Ripple / Bokeh) */}
      <FluidBackdrop
        colors={palette.meshColors}
        isPlaying={isPlaying}
        styleMode={backdropStyle}
      />

      {clipVisible && currentClip && (
        <ClipBackdrop
          clip={currentClip}
          trackKey={`${currentTrack?.source ?? ''}:${currentTrack?.id ?? currentClip.index}`}
          coverUrl={activeCoverUrl}
          palette={palette}
        />
      )}

      {/* Main Centerpiece: 4 Physical Player Form Factors (Vinyl / Transparent Cassette / Laser CD / Cinema) */}
      {!clipVisible && hardwareMode === 'vinyl' && (
        <div className={`turntable-stage ${deckStyle !== 'none' ? 'has-deck' : ''}`}>
          <div
            ref={sleeveSceneRef}
            className={`sleeve-flip-scene ${fromShelf ? 'from-shelf' : ''} ${
              sleeveParallaxEnabled && !showLyrics ? 'has-parallax' : ''
            }`}
            onPointerMove={handleSleevePointerMove}
            onPointerLeave={handleSleevePointerLeave}
          >
            <div className={`sleeve-flip-card ${showLyrics ? 'flipped' : ''}`}>
              <div
                className="sleeve-flip-face sleeve-flip-front"
                onClick={toggleLyrics}
                title={__t("Click on the cover to flip over to view the inner pages of the album")}
              >
                {coverLayers.map((layer, idx) => {
                  const isTop = idx === coverLayers.length - 1
                  const isIncoming = coverLayers.length > 1 && isTop
                  return (
                    <div
                      key={layer.key}
                      className={`cover-swap-layer ${
                        isIncoming
                          ? `cover-swap-incoming ${layer.ready ? 'ready' : ''}`
                          : 'cover-swap-base'
                      }`}
                    >
                      <CoverArt
                        src={layer.url}
                        alt={layer.alt}
                        highRes
                        motionUrl={
                          !showLyrics && !isIncoming && coverLayers.length === 1
                            ? currentMotionCoverUrl
                            : null
                        }
                        onImageLoad={() => markCoverLayerReady(layer.key)}
                      />
                    </div>
                  )
                })}
              </div>

              <div className="sleeve-flip-face sleeve-flip-back">
                <SleeveLinerNotes
                  active={showLyrics}
                  isDarkText={palette.isDarkText}
                  onFlipFront={toggleLyrics}
                />
              </div>
            </div>
          </div>

          {/* Turntable Plinth Wrapper (none = exact original floating vinyl; walnut / aluminum / acrylic = physical Hi-Fi deck) */}
          <div className={`turntable-disc-wrap turntable-deck deck-${deckStyle}`}>
            {deckStyle !== 'none' && (
              <>
                <div className="deck-plinth-chassis" aria-hidden="true">
                  <span className="deck-screw tl" />
                  <span className="deck-screw tr" />
                  <span className="deck-screw bl" />
                  <span className="deck-screw br" />
                  <span className={`deck-power-led ${isPlaying && !isFlippingSide ? 'lit' : ''}`} />
                  <span className="deck-speed-plate">33⅓ · HI-FI</span>
                </div>
                <div className="deck-platter-well" aria-hidden="true" />
              </>
            )}

            <VinylDisc
              track={currentTrack}
              isPlaying={isPlaying && !isFlippingSide}
              material={settings.vinylMaterial}
              palette={palette}
              sideLabel={activeSideLabel}
              isFlipping={isFlippingSide}
              onClickDisc={() => void togglePlayPause()}
            />
            <Tonearm
              isPlaying={isPlaying && !isFlippingSide}
              currentTime={currentTime}
              duration={duration}
              holdOnGroove={
                Boolean(currentTrack) &&
                !isFlippingSide &&
                (playbackStatus === 'resolving' ||
                  playbackStatus === 'buffering' ||
                  playbackStatus === 'retrying' ||
                  playbackStatus === 'stalled')
              }
              onTogglePlay={() => void togglePlayPause()}
              onSeek={seekTo}
            />
          </div>
        </div>
      )}

      {!clipVisible && hardwareMode === 'cassette' && (
        <CassetteDeckStage
          track={currentTrack}
          isPlaying={isPlaying}
          currentTime={currentTime}
          duration={duration}
          palette={palette}
          showLinerNotes={showLyrics}
          onTogglePlay={() => void togglePlayPause()}
          onPrev={() => void playPrev()}
          onNext={() => void playNext()}
          onToggleLinerNotes={toggleLyrics}
        />
      )}

      {!clipVisible && hardwareMode === 'cd' && (
        <CdPlayerStage
          track={currentTrack}
          isPlaying={isPlaying}
          currentTime={currentTime}
          duration={duration}
          palette={palette}
          showLinerNotes={showLyrics}
          onTogglePlay={() => void togglePlayPause()}
          onPrev={() => void playPrev()}
          onNext={() => void playNext()}
          onToggleLinerNotes={toggleLyrics}
        />
      )}

      {!clipVisible && hardwareMode === 'cinema' && (
        <CinemaLyricsStage
          track={currentTrack}
          lines={lyrics}
          currentTime={currentTime}
          duration={duration}
          isPlaying={isPlaying}
          showTranslation={settings.showLyricTranslation}
          palette={palette}
          showLinerNotes={showLyrics}
          barsHidden={cinemaBarsHidden}
          onToggleLinerNotes={toggleLyrics}
          onSeek={seekTo}
        />
      )}

      {/* Synchronized Pure-White Karaoke Lyrics centered strictly between Hardware Stage and Bottom Player Dock (hidden in Cinema mode) */}
      {!clipVisible && hardwareMode !== 'cinema' && settings.showStageLyrics && !showLyrics && lyrics.length > 0 && (
        <div
          className={`stage-lyrics-band ${
            dockHovering || settings.pinPlayerDockExpanded ? 'dock-expanded' : ''
          }`}
        >
          <StageLyricsRibbon
            lines={lyrics}
            currentTime={currentTime}
            duration={duration}
            isPlaying={isPlaying}
            showTranslation={settings.showLyricTranslation}
            palette={palette}
            dockExpanded={false}
            plainLine
            showNextLine
          />
        </div>
      )}

      {clipVisible && clipLyricsVisible && clipLyrics.length > 0 && (
        <div
          className={`clip-lyrics-stage ${
            dockHovering || settings.pinPlayerDockExpanded ? 'dock-expanded' : ''
          } ${clipFadingOut ? 'is-fading-out' : ''}`}
        >
          <StageLyricsRibbon
            lines={clipLyrics}
            currentTime={currentTime}
            duration={duration}
            isPlaying={isPlaying}
            showTranslation={false}
            palette={palette}
            dockExpanded={false}
            solidHighlight
          />
        </div>
      )}

      {/* Honest loading / buffering / error states: disc and clock only move once audio is actually playing */}
      {!clipVisible && currentTrack && (
        playbackStatus === 'error' && playbackError ? (
          <div className="player-playback-error" role="alert">
            <strong>{playbackError}</strong>
            <div className="player-playback-error-actions">
              <button type="button" className="player-playback-retry" onClick={() => void retryCurrentTrack()}>
                <RefreshCw size={14} />
                {__t("Retry")}
              </button>
              <button
                type="button"
                className="player-playback-next"
                disabled={queue.length < 2}
                onClick={() => void playNext(true)}
              >
                {__t("Next track")}
              </button>
            </div>
          </div>
        ) : playbackStatus === 'resolving' ||
          playbackStatus === 'buffering' ||
          playbackStatus === 'retrying' ||
          playbackStatus === 'stalled' ? (
          <div className="player-playback-loading" role="status" aria-live="polite">
            <Loader2 size={17} className="dock-mini-cover spinning" />
            <span>
              {playbackStatus === 'retrying'
                ? __t("Connection is unstable. Retrying…")
                : playbackStatus === 'stalled'
                  ? __t("Buffering…")
                  : __t("Loading track…")}
            </span>
          </div>
        ) : null
      )}

      {/* Bottom-Left HUD: Audio Output Device Picker + Volume (Honoring MD Vinyl AirPlay position) */}
      <div
        className={`player-hud-bottom-left-v11 ${hudClass}`}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {outputPresence.mounted && (
          <div
            className={`player-unified-popover output-device-popover ${outputPresence.closing ? 'is-closing' : ''}`}
          >
            <div className="player-unified-popover-scroll">
              <div className="player-pop-section">
                <div className="player-pop-label">
                  <Headphones size={13} />
                  <span>{__t("Audio output device")}</span>
                  <button
                    type="button"
                    className="output-refresh-btn"
                    onClick={() => void refreshAudioOutputDevices()}
                    title={__t("Refresh the system audio device list")}
                  >
                    <RefreshCw size={11} />
                  </button>
                </div>
                <div className="output-device-list">
                  {audioOutputDevices.map((dev) => {
                    const active = (dsp.outputDeviceId || 'default') === dev.deviceId
                    return (
                      <button
                        key={dev.deviceId}
                        type="button"
                        className={`output-device-item ${active ? 'active' : ''}`}
                        onClick={() => void setAudioOutputDevice(dev.deviceId)}
                      >
                        <span className="output-device-name">{dev.label}</span>
                        {active && <Check size={13} />}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Always-visible volume pill: speaker / mute + slider + percent */}
        <div
          ref={volumePillRef}
          className={`player-volume-pill ${volume === 0 ? 'is-muted' : ''}`}
          title={__t("Volume — mouse wheel, Ctrl/Cmd + ↑/↓")}
        >
          <button
            type="button"
            className="player-volume-mute"
            onClick={() => applyVolume(volume > 0 ? 0 : lastNonZeroVolumeRef.current || 0.4)}
            title={volume > 0 ? __t("Mute") : __t("Restore volume")}
            aria-label={volume > 0 ? __t("Mute") : __t("Restore volume")}
          >
            {volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={volume}
            onChange={(e) => applyVolume(Number(e.target.value))}
            className="player-volume-slider"
            style={{ '--vol': `${Math.round(volume * 100)}%` } as React.CSSProperties}
            aria-label={__t("Master volume")}
          />
          <span className="player-volume-value">{Math.round(volume * 100)}%</span>
        </div>

        <button
          className={`glass-circle-btn ${outputOpen ? 'active' : ''}`}
          onClick={() => {
            const next = !outputOpen
            setOutputOpen(next)
            if (next) {
              setRightPopover(null)
              void refreshAudioOutputDevices()
            }
          }}
          title={__t("Audio output device")}
          aria-label={__t("Audio output device")}
          style={{
            background: outputOpen ? 'rgba(255,255,255,0.26)' : undefined
          }}
        >
          <Headphones size={17} />
        </button>

        {volumeOsdVisible && (
          <div className="player-volume-osd" role="status" aria-live="polite">
            {volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
            <span>{Math.round(volume * 100)}%</span>
          </div>
        )}
      </div>

      {/* Bottom-Right HUD: Sleep Countdown Pill + Appearance Popover + Audio Console Popover */}
      <div
        className={`player-hud-bottom-right ${hudClass}`}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* 1. Unified Appearance Workshop Popover (Tabbed: Hardware Decks | Bespoke Disc Craft | Optical Backdrop & Clock) */}
        {appearancePresence.mounted && (
          <div
            className={`player-unified-popover appearance-workshop-popover ${appearancePresence.closing ? 'is-closing' : ''}`}
            style={{ width: 316 }}
          >
            <div className="player-unified-popover-scroll">
              <div className="console-tab-bar" role="tablist">
                <div
                  className="console-tab-indicator"
                  style={{
                    transform: `translate3d(${APPEARANCE_TAB_ORDER.indexOf(appearanceTab) * 100}%, 0, 0)`
                  }}
                  aria-hidden="true"
                />
                <button
                  type="button"
                  role="tab"
                  aria-selected={appearanceTab === 'hardware'}
                  className={`console-tab-btn ${appearanceTab === 'hardware' ? 'active' : ''}`}
                  onClick={() => switchAppearanceTab('hardware')}
                >
                  {__t("Form")}</button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={appearanceTab === 'craft'}
                  className={`console-tab-btn ${appearanceTab === 'craft' ? 'active' : ''}`}
                  onClick={() => switchAppearanceTab('craft')}
                >
                  {__t("Craftsmanship")}</button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={appearanceTab === 'atmosphere'}
                  className={`console-tab-btn ${appearanceTab === 'atmosphere' ? 'active' : ''}`}
                  onClick={() => switchAppearanceTab('atmosphere')}
                >
                  {__t("Light and shadow")}</button>
              </div>

              <SmoothHeightBox>
                <div
                  key={appearanceTab}
                  className={`console-tab-panel ${appearanceTabDir > 0 ? 'from-right' : 'from-left'}`}
                >
              {appearanceTab === 'hardware' && (
                <>
                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <Layers size={13} />
                      <span>{__t("Physical player form")}</span>
                    </div>
                    <div className="player-pop-chips cols-2">
                      {HARDWARE_MODE_OPTIONS.map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          className={`player-pop-chip is-hardware-tile ${hardwareMode === mode.id ? 'active' : ''}`}
                          onClick={() => void updateSettings({ playerHardwareMode: mode.id })}
                        >
                          <strong>{mode.label}</strong>
                          <span>{mode.desc}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {hardwareMode === 'vinyl' && (
                    <div className="player-pop-section">
                      <div className="player-pop-label">
                        <Sparkles size={13} />
                        <span>{__t("Phono base skin")}</span>
                      </div>
                      <div className="player-pop-chips cols-2">
                        {DECK_STYLE_OPTIONS.map((d) => (
                          <button
                            key={d.id}
                            type="button"
                            className={`player-pop-chip ${deckStyle === d.id ? 'active' : ''}`}
                            onClick={() => void setDeckStyle(d.id)}
                          >
                            {d.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {hardwareMode === 'cinema' &&
                    (() => {
                      const cinemaAutoHide = Boolean(settings.cinemaBarsAutoHide)
                      const hideSec = Math.max(
                        1,
                        Math.min(5, Math.round(settings.cinemaBarsHideSec ?? 3))
                      )
                      return (
                        <div className="player-pop-section">
                          <div className="player-pop-label">
                            <Clock size={13} />
                            <span>{__t("Automatically hide upper and lower components")}</span>
                            <span className="player-pop-badge">
                              {cinemaAutoHide ? __tTpl("{0} seconds", [hideSec]) : __t("Closed")}
                            </span>
                          </div>
                          <div className="player-pop-sfx-box">
                            <label className="player-pop-sfx-row">
                              <span>{__t("Automatically hide the top capsule and bottom playback bar")}</span>
                              <input
                                type="checkbox"
                                checked={cinemaAutoHide}
                                onChange={(e) =>
                                  void updateSettings({ cinemaBarsAutoHide: e.target.checked })
                                }
                              />
                            </label>
                            <div
                              className="player-pop-cinema-delay"
                              style={{
                                opacity: cinemaAutoHide ? 1 : 0.42,
                                transition: 'opacity 0.18s ease'
                              }}
                            >
                              <input
                                type="range"
                                min={1}
                                max={5}
                                step={1}
                                disabled={!cinemaAutoHide}
                                value={hideSec}
                                onChange={(e) =>
                                  previewSettings({ cinemaBarsHideSec: Number(e.target.value) })
                                }
                                onPointerUp={(e) =>
                                  void updateSettings({
                                    cinemaBarsHideSec: Number((e.target as HTMLInputElement).value)
                                  })
                                }
                                onKeyUp={(e) =>
                                  void updateSettings({
                                    cinemaBarsHideSec: Number((e.target as HTMLInputElement).value)
                                  })
                                }
                                className="btn-mat-range is-aligned-5"
                                aria-label={__t("Automatic hiding time of upper and lower components of wide screen cinema (seconds)")}
                              />
                              <div className="player-pop-chips cols-5">
                                {[1, 2, 3, 4, 5].map((sec) => (
                                  <button
                                    key={sec}
                                    type="button"
                                    disabled={!cinemaAutoHide}
                                    className={`player-pop-chip is-compact ${
                                      cinemaAutoHide && hideSec === sec ? 'active' : ''
                                    }`}
                                    onClick={() =>
                                      void updateSettings({ cinemaBarsHideSec: sec })
                                    }
                                  >
                                    {sec}s
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                      )
                    })()}
                </>
              )}

              {appearanceTab === 'craft' && (
                <>
                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <Disc3 size={13} />
                      <span>{__t("Vinyl high-definition dial")}</span>
                    </div>
                    <div className="player-pop-chips cols-2">
                      {MATERIAL_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`player-pop-chip ${settings.vinylMaterial === opt.id ? 'active' : ''}`}
                          onClick={() => void setVinylMaterial(opt.id)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <Sparkles size={13} />
                      <span>{__t("Envelope 3D Parallax")}</span>
                    </div>
                    <div className="player-pop-sfx-box">
                      <label className="player-pop-sfx-row">
                        <span>{__t("Envelope mouse tilt 3D parallax")}</span>
                        <input
                          type="checkbox"
                          checked={sleeveParallaxEnabled}
                          onChange={(e) =>
                            void updateSettings({ sleeveParallaxEnabled: e.target.checked })
                          }
                        />
                      </label>
                    </div>
                  </div>
                </>
              )}

              {appearanceTab === 'atmosphere' && (
                <>
                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <Film size={13} />
                      <span>{__t("Full-screen clip")}</span>
                      <span className="player-pop-badge">{clipAvailable ? 'READY' : '—'}</span>
                    </div>
                    <div className="player-pop-sfx-box">
                      <label className="player-pop-sfx-row">
                        <span>{__t("Replace player with clip when available")}</span>
                        <input
                          type="checkbox"
                          disabled={!clipAvailable}
                          checked={settings.clipBackgroundEnabled !== false}
                          onChange={(e) =>
                            void updateSettings({ clipBackgroundEnabled: e.target.checked })
                          }
                        />
                      </label>
                      <label className="player-pop-sfx-row">
                        <span>{__t("Large subtitles over clip")}</span>
                        <input
                          type="checkbox"
                          disabled={!clipAvailable}
                          checked={settings.clipLyricsVisible !== false}
                          onChange={(e) =>
                            void updateSettings({ clipLyricsVisible: e.target.checked })
                          }
                        />
                      </label>
                      <div className="player-pop-subnote">
                        {clipAvailable
                          ? __tTpl("V Switch video/vinyl interface · T Hide/show lyrics · Synced {0}×{1}", [currentClip?.width ?? '', currentClip?.height ?? ''])
                          : __t("There is no synchronized video for the current track, and the player interface remains the same.")}
                      </div>
                    </div>
                  </div>

                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <Sparkles size={13} />
                      <span>{__t("Dynamic optical background")}</span>
                    </div>
                    <div className="player-pop-chips cols-2">
                      {BACKDROP_STYLE_OPTIONS.map((bg) => (
                        <button
                          key={bg.id}
                          type="button"
                          className={`player-pop-chip ${backdropStyle === bg.id ? 'active' : ''}`}
                          onClick={() => void updateSettings({ backdropStyle: bg.id })}
                        >
                          {bg.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <Clock size={13} />
                      <span>{__t("Depth of field large clock standby screensaver")}</span>
                    </div>
                    <div className="player-pop-sfx-box">
                      <button
                        type="button"
                        className="player-pop-chip flip-action-btn"
                        onClick={() => {
                          setRightPopover(null)
                          setClockScreensaverOpen(true)
                        }}
                      >
                        <Clock size={13} />
                        <span>{__t("Enter the Depth of Field Big Clock Screensaver now")}</span>
                      </button>
                      <div className="player-pop-subnote">
                        {__t("You can configure the automatic entry time without operation in \"Settings → Depth of Field Clock\"")}</div>
                    </div>
                  </div>
                </>
              )}
                </div>
              </SmoothHeightBox>
            </div>
          </div>
        )}

        {/* 2. Audio Console Popover (Track Card + Tabbed Sound / 10-Band EQ & Crossfade / Sleep Timer) */}
        {audioPresence.mounted && (
          <div
            className={`player-unified-popover audio-console-popover ${audioPresence.closing ? 'is-closing' : ''}`}
          >
            <div className="player-unified-popover-scroll">
              {currentTrack && (
                <div className="player-pop-track-card">
                  <button
                    type="button"
                    className="player-pop-track-cover"
                    onClick={openCurrentAlbumDetail}
                    title={__tTpl("View the album \"{0}\"", [currentTrack.albumTitle])}
                  >
                    <CoverArt
                      src={currentTrack.coverUrl}
                      alt={currentTrack.albumTitle}
                      motionUrl={currentMotionCoverUrl}
                    />
                  </button>

                  <div className="player-pop-track-meta">
                    <div className="player-pop-track-title" title={currentTrack.title}>
                      {currentTrack.title}
                    </div>
                    <div className="player-pop-track-artists">
                      {currentTrack.artist
                        .split(/\s*(?:\/|、)\s*/)
                        .map((s) => s.trim())
                        .filter(Boolean)
                        .map((artistName, idx, arr) => {
                          const singerMap = new Map<string, string>()
                          for (const pair of (currentTrack.extra?.singerMids ?? '').split('|')) {
                            const sep = pair.lastIndexOf(':')
                            if (sep > 0) {
                              singerMap.set(
                                pair.slice(0, sep).trim().toLowerCase(),
                                pair.slice(sep + 1).trim()
                              )
                            }
                          }
                          const hintMid = singerMap.get(artistName.toLowerCase())
                          return (
                            <React.Fragment key={`${artistName}-${idx}`}>
                              <button
                                type="button"
                                className="player-pop-link is-artist"
                                onClick={() => {
                                  setRightPopover(null)
                                  void openArtist(currentTrack.source, artistName, hintMid)
                                }}
                                title={__tTpl("View the homepage of singer \"{0}\"", [artistName])}
                              >
                                {artistName}
                              </button>
                              {idx < arr.length - 1 && (
                                <span className="player-pop-sep" aria-hidden="true">
                                  /
                                </span>
                              )}
                            </React.Fragment>
                          )
                        })}
                    </div>
                    {currentTrack.albumTitle &&
                      !/^(Unknown album|Неизвестный альбом|unknown)$/i.test(currentTrack.albumTitle) && (
                        <button
                          type="button"
                          className="player-pop-link is-album"
                          onClick={openCurrentAlbumDetail}
                          title={__tTpl("View the album \"{0}\"", [currentTrack.albumTitle])}
                        >
                          {currentTrack.albumTitle}
                        </button>
                      )}
                  </div>
                </div>
              )}

              {/* Compact 3-Tab Console Switcher with Elastic Sliding Indicator */}
              <div className="console-tab-bar" role="tablist">
                <div
                  className="console-tab-indicator"
                  style={{
                    transform: `translate3d(${AUDIO_TAB_ORDER.indexOf(audioTab) * 100}%, 0, 0)`
                  }}
                  aria-hidden="true"
                />
                <button
                  type="button"
                  role="tab"
                  aria-selected={audioTab === 'sound'}
                  className={`console-tab-btn ${audioTab === 'sound' ? 'active' : ''}`}
                  onClick={() => switchAudioTab('sound')}
                >
                  {__t("Sound quality and noise floor")}</button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={audioTab === 'eq'}
                  className={`console-tab-btn ${audioTab === 'eq' ? 'active' : ''}`}
                  onClick={() => switchAudioTab('eq')}
                >
                  {__t("EQ and fades")}</button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={audioTab === 'sleep'}
                  className={`console-tab-btn ${audioTab === 'sleep' ? 'active' : ''}`}
                  onClick={() => switchAudioTab('sleep')}
                >
                  {__t("Sleep timer")}</button>
              </div>

              <SmoothHeightBox>
              <div
                key={audioTab}
                className={`console-tab-panel ${audioTabDir > 0 ? 'from-right' : 'from-left'}`}
              >
              {audioTab === 'sound' && (
                <>
                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <SlidersHorizontal size={13} />
                      <span>{__t("Online sound quality")}</span>
                      <span className="player-pop-badge">
                        {(actualQuality ?? settings.audioQuality).toUpperCase()}
                      </span>
                    </div>
                    <div className="player-pop-chips cols-2">
                      {QUALITY_OPTIONS.map((q) => (
                        <button
                          key={q.id}
                          className={`player-pop-chip ${settings.audioQuality === q.id ? 'active' : ''}`}
                          onClick={() => void setAudioQuality(q.id)}
                        >
                          {q.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <Sparkles size={13} />
                      <span>{__t("Vinyl analog sound effects")}</span>
                    </div>
                    <div className="player-pop-sfx-box">
                      <label className="player-pop-sfx-row">
                        <span>{__t("Warm fried beans")}</span>
                        <input
                          type="checkbox"
                          checked={settings.sfx.crackleEnabled}
                          onChange={(e) =>
                            void updateSettings({
                              sfx: { ...settings.sfx, crackleEnabled: e.target.checked }
                            })
                          }
                        />
                      </label>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={settings.sfx.crackleVolume}
                        disabled={!settings.sfx.crackleEnabled}
                        onChange={(e) =>
                          void updateSettings({
                            sfx: { ...settings.sfx, crackleVolume: Number(e.target.value) }
                          })
                        }
                      />
                      <label className="player-pop-sfx-row">
                        <span>{__t("Needle drop click feel")}</span>
                        <input
                          type="checkbox"
                          checked={settings.sfx.needleDropEnabled}
                          onChange={(e) =>
                            void updateSettings({
                              sfx: { ...settings.sfx, needleDropEnabled: e.target.checked }
                            })
                          }
                        />
                      </label>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={settings.sfx.needleDropVolume}
                        disabled={!settings.sfx.needleDropEnabled}
                        onChange={(e) =>
                          void updateSettings({
                            sfx: { ...settings.sfx, needleDropVolume: Number(e.target.value) }
                          })
                        }
                      />
                    </div>
                  </div>
                </>
              )}

              {audioTab === 'eq' && (
                <>
                  {/* 10-Band Graphic Equalizer */}
                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <AudioWaveform size={13} />
                      <span>{__t("10-band fever equalizer")}</span>
                      <label className="eq-master-switch">
                        <input
                          type="checkbox"
                          checked={dsp.eqEnabled}
                          onChange={(e) => void updateAudioDsp({ eqEnabled: e.target.checked })}
                        />
                      </label>
                    </div>

                    <div className="player-pop-chips cols-3">
                      {BUILTIN_EQ_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className={`player-pop-chip ${dsp.eqPresetId === preset.id ? 'active' : ''}`}
                          onClick={() => void selectEqPreset(preset.id)}
                          title={__t(preset.description)}
                        >
                          {__t(preset.name)}
                        </button>
                      ))}
                    </div>

                    {(dsp.customEqPresets?.length ?? 0) > 0 && (
                      <div className="custom-eq-row">
                        {dsp.customEqPresets.map((cp) => (
                          <div key={cp.id} className="custom-eq-chip-wrap">
                            <button
                              type="button"
                              className={`player-pop-chip ${dsp.eqPresetId === cp.id ? 'active' : ''}`}
                              onClick={() => void selectEqPreset(cp.id)}
                            >
                              {cp.name}
                            </button>
                            <button
                              type="button"
                              className="custom-eq-del"
                              onClick={() => void deleteCustomEqPreset(cp.id)}
                              title={__t("Delete custom preset")}
                            >
                              <Trash2 size={10} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className={`eq-sliders-grid ${!dsp.eqEnabled ? 'is-bypassed' : ''}`}>
                      {EQ_BAND_LABELS.map((freqLabel, idx) => (
                        <div key={freqLabel} className="eq-band-col">
                          <span className="eq-db-val">
                            {eqBands[idx] > 0 ? `+${eqBands[idx]}` : eqBands[idx]}
                          </span>
                          <div className="eq-slider-slot">
                            <input
                              type="range"
                              min={-12}
                              max={12}
                              step={0.5}
                              value={eqBands[idx]}
                              onChange={(e) => void setEqBandGain(idx, Number(e.target.value))}
                              className="eq-range-vertical"
                              aria-label={`${freqLabel}Hz`}
                            />
                          </div>
                          <span className="eq-freq-label">{freqLabel}</span>
                        </div>
                      ))}
                    </div>

                    {savingPreset ? (
                      <form
                        className="eq-save-form"
                        onSubmit={async (e) => {
                          e.preventDefault()
                          if (!customPresetName.trim()) return
                          await saveCustomEqPreset(customPresetName)
                          setCustomPresetName('')
                          setSavingPreset(false)
                        }}
                      >
                        <input
                          autoFocus
                          value={customPresetName}
                          onChange={(e) => setCustomPresetName(e.target.value)}
                          placeholder={__t("Enter default name...")}
                          className="eq-save-input"
                        />
                        <button type="submit" className="player-pop-chip active">
                          {__t("Save")}</button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="player-pop-chip eq-add-preset-btn"
                        onClick={() => setSavingPreset(true)}
                      >
                        <Plus size={12} />
                        <span>{__t("Save current curve as custom preset")}</span>
                      </button>
                    )}
                  </div>

                  {/* Loudness Normalization & Smart Crossfade */}
                  <div className="player-pop-section">
                    <div className="player-pop-sfx-box">
                      <label className="player-pop-sfx-row">
                        <span>{__t("Cross-platform intelligent loudness equalization")}</span>
                        <input
                          type="checkbox"
                          checked={dsp.loudnessNormalization}
                          onChange={(e) =>
                            void updateAudioDsp({ loudnessNormalization: e.target.checked })
                          }
                        />
                      </label>

                      <label className="player-pop-sfx-row">
                        <span>{__t("Cut songs to fade in and out (")}{dsp.crossfadeDurationSec.toFixed(1)}s)</span>
                        <input
                          type="checkbox"
                          checked={dsp.crossfadeEnabled}
                          onChange={(e) =>
                            void updateAudioDsp({ crossfadeEnabled: e.target.checked })
                          }
                        />
                      </label>

                      <input
                        type="range"
                        min={0.5}
                        max={8}
                        step={0.5}
                        value={dsp.crossfadeDurationSec}
                        disabled={!dsp.crossfadeEnabled}
                        onChange={(e) =>
                          void updateAudioDsp({ crossfadeDurationSec: Number(e.target.value) })
                        }
                      />

                      <label className="player-pop-sfx-row" style={{ opacity: dsp.crossfadeEnabled ? 0.88 : 0.45 }}>
                        <span>{__t("Also enable fading when playing albums sequentially")}</span>
                        <input
                          type="checkbox"
                          disabled={!dsp.crossfadeEnabled}
                          checked={dsp.crossfadeAlbums}
                          onChange={(e) =>
                            void updateAudioDsp({ crossfadeAlbums: e.target.checked })
                          }
                        />
                      </label>
                    </div>
                  </div>
                </>
              )}

              {audioTab === 'sleep' && (
                <div className="player-pop-section">
                  <div className="player-pop-label">
                    <Moon size={13} />
                    <span>{__t("Sleep timer (smooth fade out and needle raise in the last 15 seconds)")}</span>
                  </div>

                  <div className="player-pop-chips cols-2">
                    {SLEEP_MINUTE_PRESETS.map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        className={`player-pop-chip ${
                          sleepTimer.mode === 'minutes' && sleepTimer.label === __tTpl('{0} minutes', [mins])
                            ? 'active'
                            : ''
                        }`}
                        onClick={() => setSleepTimer('minutes', mins)}
                      >
                        {mins} {" "}{__t("Minutes later")}</button>
                    ))}
                    {(
                      [
                        { mode: 'end_of_track', label: __t("After this track") },
                        { mode: 'end_of_album', label: __t("Stop after this album") }
                      ] as Array<{ mode: SleepTimerMode; label: string }>
                    ).map((item) => (
                      <button
                        key={item.mode}
                        type="button"
                        className={`player-pop-chip ${sleepTimer.mode === item.mode ? 'active' : ''}`}
                        onClick={() => setSleepTimer(item.mode)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>

                  {sleepTimer.mode !== 'off' && (
                    <div className="sleep-active-box">
                      <span>
                        <Moon size={12} /> {sleepBadgeText}
                      </span>
                      <button
                        type="button"
                        className="player-pop-chip"
                        onClick={cancelSleepTimer}
                        style={{ padding: '4px 10px' }}
                      >
                        {__t("Cancel timer")}</button>
                    </div>
                  )}
                </div>
              )}
              </div>
              </SmoothHeightBox>
            </div>
          </div>
        )}

        {/* Bottom-Right Trigger Row: Optional Sleep Countdown Pill + Appearance + Audio Console */}
        <div className="player-br-btn-row">
          {sleepTimer.mode !== 'off' && (
            <button
              type="button"
              className="sleep-timer-pill"
              onClick={() => {
                setOutputOpen(false)
                setRightPopover('audio')
                setAudioTab('sleep')
              }}
              title={__t("Click to adjust or cancel sleep schedule")}
            >
              <Moon size={12} />
              <span>{sleepBadgeText}</span>
            </button>
          )}

          {clipAvailable && (
            <button
              type="button"
              className={`glass-circle-btn ${clipEnabled ? 'active' : ''}`}
              onClick={() => {
                setOutputOpen(false)
                setRightPopover(null)
                void updateSettings({ clipBackgroundEnabled: !clipEnabled })
              }}
              title={clipEnabled ? __t("Switch to vinyl player (V)") : __t("Enable full-screen clip (V)")}
              style={{ background: clipEnabled ? 'rgba(255,255,255,0.26)' : undefined }}
            >
              <Film size={17} />
            </button>
          )}

          {clipEnabled && (
            <button
              type="button"
              className={`glass-circle-btn ${clipLyricsVisible ? 'active' : ''}`}
              onClick={() => {
                setOutputOpen(false)
                setRightPopover(null)
                void updateSettings({ clipLyricsVisible: !clipLyricsVisible })
              }}
              title={clipLyricsVisible ? __t("Hide clip subtitles (T)") : __t("Show clip subtitles (T)")}
              style={{ background: clipLyricsVisible ? 'rgba(255,255,255,0.26)' : undefined }}
            >
              {clipLyricsVisible ? <Eye size={17} /> : <EyeOff size={17} />}
            </button>
          )}

          {clipEnabled && (
            <button
              type="button"
              className={`glass-circle-btn ${settings.clipLyricsLanguage === 'ru' ? 'active' : ''}`}
              onClick={() => {
                setOutputOpen(false)
                setRightPopover(null)
                void updateSettings({
                  clipLyricsLanguage: settings.clipLyricsLanguage === 'ru' ? 'original' : 'ru'
                })
              }}
              title={__t("Toggle clip subtitle language: original / translated (R)")}
              style={{
                background:
                  settings.clipLyricsLanguage === 'ru' ? 'rgba(255,255,255,0.26)' : undefined
              }}
            >
              <Languages size={17} />
            </button>
          )}

          <button
            className={`glass-circle-btn ${rightPopover === 'appearance' ? 'active' : ''}`}
            onClick={() => {
              setOutputOpen(false)
              setRightPopover((cur) => (cur === 'appearance' ? null : 'appearance'))
            }}
            title={__t("Appearance workshop (player shape · High-definition disc and cover · Optical background · Depth of field clock)")}
            style={{
              background: rightPopover === 'appearance' ? 'rgba(255,255,255,0.26)' : undefined
            }}
          >
            <Disc3 size={17} />
          </button>

          <button
            className={`glass-circle-btn ${rightPopover === 'audio' ? 'active' : ''}`}
            onClick={() => {
              setOutputOpen(false)
              setRightPopover((cur) => (cur === 'audio' ? null : 'audio'))
            }}
            title={__t("Audio workbench (sound quality · 10-band EQ · loudness · fade · sleep timer)")}
            style={{
              background: rightPopover === 'audio' ? 'rgba(255,255,255,0.26)' : undefined
            }}
          >
            <SlidersHorizontal size={17} />
          </button>
        </div>
      </div>
      {/* iOS Lock-Screen / StandBy Depth-Layered Gallery Clock Screensaver */}
      <ClockScreensaver
        open={clockScreensaverOpen}
        track={currentTrack}
        motionCoverUrl={currentMotionCoverUrl}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={duration}
        lines={lyrics}
        showTranslation={settings.showLyricTranslation}
        palette={palette}
        vinylMaterial={settings.vinylMaterial}
        backdropStyle={backdropStyle}
        clockStyle={clockStyle}
        clockScale={clockScale}
        fontScale={clockFontScale}
        vinylMode={clockVinylMode}
        showLyrics={clockShowLyrics}
        onChangeClockStyle={(nextStyle) => void updateSettings({ clockScreensaverStyle: nextStyle })}
        onChangeClockScale={(nextScale, commit) => {
          previewSettings({ clockScreensaverScale: nextScale })
          if (commit) void updateSettings({ clockScreensaverScale: nextScale })
        }}
        onChangeFontScale={(nextScale, commit) => {
          previewSettings({ clockScreensaverFontScale: nextScale })
          if (commit) void updateSettings({ clockScreensaverFontScale: nextScale })
        }}
        onChangeVinylMode={(nextMode) =>
          void updateSettings({ clockScreensaverVinylMode: nextMode })
        }
        onChangeShowLyrics={(nextShow) =>
          void updateSettings({ clockScreensaverShowLyrics: nextShow })
        }
        onChangeBackdropStyle={(nextBg) => void updateSettings({ backdropStyle: nextBg })}
        onClose={() => setClockScreensaverOpen(false)}
      />
    </section>
  )
}
