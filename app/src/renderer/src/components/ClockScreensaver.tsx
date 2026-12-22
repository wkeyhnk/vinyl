import { t as __t, tTpl as __tTpl } from '../i18n'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { SlidersHorizontal, Sparkles } from 'lucide-react'
import {
  findActiveLyricIndex,
  findPreviewLyricIndex,
  getLineVocalEndTime,
  getVisibleTranslation
} from '../../../shared/lrcParser'
import { getLyricPreviewVisual } from '../utils/lyricPreview'
import type {
  BackdropStyle,
  ClockScreensaverStyle,
  ClockScreensaverVinylMode,
  LyricLine,
  PaletteTheme,
  Track,
  VinylMaterial
} from '../../../shared/types'
import { CoverArt } from './CoverArt'
import { FluidBackdrop } from './FluidBackdrop'
import { buildKaraokeTokens, renderKaraokeLine, useMonotonicPlaybackTime } from './LyricsOverlay'
import { VinylDisc } from './VinylDisc'

interface ClockScreensaverProps {
  open: boolean
  track: Track | null
  motionCoverUrl?: string | null
  isPlaying: boolean
  currentTime: number
  duration: number
  lines: LyricLine[]
  showTranslation: boolean
  palette: PaletteTheme
  vinylMaterial: VinylMaterial
  backdropStyle: BackdropStyle
  clockStyle: ClockScreensaverStyle
  clockScale: number
  fontScale: number
  vinylMode: ClockScreensaverVinylMode
  showLyrics: boolean
  onChangeClockStyle: (style: ClockScreensaverStyle) => void
  onChangeClockScale: (scale: number, commit: boolean) => void
  onChangeFontScale: (scale: number, commit: boolean) => void
  onChangeVinylMode: (mode: ClockScreensaverVinylMode) => void
  onChangeShowLyrics: (show: boolean) => void
  onChangeBackdropStyle: (style: BackdropStyle) => void
  onClose: () => void
}

const WEEKDAYS_ZH = [__t("Sunday"), __t("Monday"), __t("Tuesday"), __t("Wednesday"), __t("Thursday"), __t("Friday"), __t("Saturday")]

const CLOCK_STYLE_OPTIONS: Array<{ id: ClockScreensaverStyle; label: string }> = [
  { id: 'frosted', label: __t("Classic glass") },
  { id: 'frosted-crystal', label: __t("Ice crystal refraction") },
  { id: 'liquid-chrome', label: __t("Liquid metal") },
  { id: 'brushed-gold', label: __t("Champagne gilt") },
  { id: 'aurora-prism', label: __t("Aurora prism") },
  { id: 'porcelain', label: __t("Warm and moist ceramics") },
  { id: 'hollow', label: __t("Hollow stroke") },
  { id: 'double-hollow', label: __t("Double layer hollow") },
  { id: 'editorial', label: __t("Elegant serifs") },
  { id: 'neon', label: __t("Neon atmosphere") },
  { id: 'monolith', label: __t("Minimalist and heavy") },
  { id: 'dot-matrix', label: __t("Retro dot matrix") }
]

const CLOCK_SCALE_PRESETS = [80, 100, 125, 150]
const FONT_SCALE_PRESETS = [80, 100, 125, 150]

const BACKDROP_OPTIONS: Array<{ id: BackdropStyle; label: string }> = [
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

const VINYL_MODE_OPTIONS: Array<{ id: ClockScreensaverVinylMode; label: string }> = [
  { id: 'both', label: __t("Vinyl + cover") },
  { id: 'cover', label: __t("Album cover only") },
  { id: 'hidden', label: __t("Hidden records") }
]

/**
 * iOS Lock-Screen / Apple StandBy Depth-Layered Gallery Clock Screensaver:
 * - Mounted via Portal into document.body (z-index: 150)
 * - Mouse cursor & bottom-right exit/customize buttons automatically hide after 2s of stillness
 * - Dedicated bottom-right customize popover for clock materials, clock size, text size, and optical backdrop
 */
export const ClockScreensaver: React.FC<ClockScreensaverProps> = ({
  open,
  track,
  motionCoverUrl,
  isPlaying,
  currentTime,
  duration,
  lines,
  showTranslation,
  palette,
  vinylMaterial,
  backdropStyle,
  clockStyle,
  clockScale,
  fontScale,
  vinylMode,
  showLyrics,
  onChangeClockStyle,
  onChangeClockScale,
  onChangeFontScale,
  onChangeVinylMode,
  onChangeShowLyrics,
  onChangeBackdropStyle,
  onClose
}) => {
  const [rendered, setRendered] = useState(open)
  const [exiting, setExiting] = useState(false)
  const [now, setNow] = useState(() => new Date())
  const [cursorHidden, setCursorHidden] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const idleTimerRef = useRef<number | null>(null)
  const lastMouseRef = useRef<{ x: number; y: number }>({ x: -1, y: -1 })
  const panelOpenRef = useRef(panelOpen)
  panelOpenRef.current = panelOpen
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  // Smooth enter & exit presence lifecycle (keeps overlay mounted during 460ms exit dissolve)
  useEffect(() => {
    if (open) {
      setRendered(true)
      setExiting(false)
      return
    }
    if (!rendered) return
    setPanelOpen(false)
    setCursorHidden(false)
    setExiting(true)
    const timer = window.setTimeout(() => {
      setRendered(false)
      setExiting(false)
    }, 460)
    return () => window.clearTimeout(timer)
  }, [open, rendered])

  useEffect(() => {
    if (!open) {
      setPanelOpen(false)
      return
    }
    setNow(new Date())
    setCursorHidden(false)
    lastMouseRef.current = { x: -1, y: -1 }

    const tickTimer = window.setInterval(() => {
      setNow(new Date())
    }, 1000)

    const armCursorFade = () => {
      if (idleTimerRef.current) {
        window.clearTimeout(idleTimerRef.current)
        idleTimerRef.current = null
      }
      setCursorHidden(false)
      if (!panelOpenRef.current) {
        idleTimerRef.current = window.setTimeout(() => {
          if (!panelOpenRef.current) {
            setCursorHidden(true)
          }
        }, 2000)
      }
    }

    armCursorFade()

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (panelOpenRef.current) {
          setPanelOpen(false)
        } else {
          onCloseRef.current()
        }
      }
    }
    const handleMove = (e: MouseEvent) => {
      const prev = lastMouseRef.current
      if (prev.x >= 0 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 2) return
      lastMouseRef.current = { x: e.clientX, y: e.clientY }
      armCursorFade()
    }

    window.addEventListener('keydown', handleKey, true)
    window.addEventListener('mousemove', handleMove)
    return () => {
      window.clearInterval(tickTimer)
      if (idleTimerRef.current) {
        window.clearTimeout(idleTimerRef.current)
        idleTimerRef.current = null
      }
      window.removeEventListener('keydown', handleKey, true)
      window.removeEventListener('mousemove', handleMove)
    }
  }, [open])

  // Re-arm the 2-second fade immediately when closing the customize popover
  useEffect(() => {
    if (!open) return
    if (idleTimerRef.current) {
      window.clearTimeout(idleTimerRef.current)
      idleTimerRef.current = null
    }
    if (panelOpen) {
      setCursorHidden(false)
      return
    }
    idleTimerRef.current = window.setTimeout(() => {
      setCursorHidden(true)
    }, 2000)
  }, [open, panelOpen])

  const smoothTime = useMonotonicPlaybackTime(currentTime, isPlaying, rendered && lines.length > 0)
  const activeIdx = useMemo(
    () => (rendered && lines.length > 0 ? findActiveLyricIndex(lines, smoothTime) : -1),
    [rendered, lines, smoothTime]
  )
  const activeLine =
    activeIdx >= 0 && lines[activeIdx]?.text?.trim() ? lines[activeIdx] : null
  const previewIdx = useMemo(
    () => (rendered && activeIdx < 0 && lines.length > 0 ? findPreviewLyricIndex(lines, smoothTime) : -1),
    [rendered, activeIdx, lines, smoothTime]
  )
  const previewLine =
    !activeLine && previewIdx >= 0 && lines[previewIdx]?.text?.trim()
      ? lines[previewIdx]
      : null
  const displayLine = activeLine ?? previewLine
  const previewVisual = useMemo(() => getLyricPreviewVisual(palette), [palette])
  const fallbackTokens = useMemo(
    () => (activeLine && !activeLine.words?.length ? buildKaraokeTokens(activeLine.text) : []),
    [activeLine]
  )
  const lineEndTime = useMemo(() => {
    if (!activeLine || activeIdx < 0) return 0
    return getLineVocalEndTime(lines, activeIdx, duration)
  }, [activeLine, activeIdx, lines, duration])

  if (!rendered) return null

  const hh = String(now.getHours()).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')
  const timeText = `${hh}:${mm}`
  const dateLabel = __tTpl("{0}Month {1} day · {2}", [now.getMonth() + 1, now.getDate(), WEEKDAYS_ZH[now.getDay()]])
  const clampedScale = Math.max(60, Math.min(160, Math.round(clockScale || 100)))
  const scaleFactor = clampedScale / 100
  const clampedFontScale = Math.max(70, Math.min(160, Math.round(fontScale || 100)))
  const fontScaleFactor = clampedFontScale / 100

  return createPortal(
    <div
      className={`clock-screensaver-overlay ${cursorHidden ? 'is-cursor-hidden' : ''} ${
        exiting ? 'is-exiting' : ''
      }`}
      style={
        {
          '--clock-font-scale': fontScaleFactor.toFixed(3)
        } as React.CSSProperties
      }
      onClick={() => {
        if (exiting) return
        if (panelOpen) setPanelOpen(false)
        else onClose()
      }}
      role="dialog"
      aria-label={__t("Depth of field large clock standby screensaver")}
    >
      <FluidBackdrop colors={palette.meshColors} isPlaying={isPlaying} styleMode={backdropStyle} />
      <div className="clock-screensaver-vignette" aria-hidden="true" />

      {/* Bottom-Right Dedicated Clock & Text Customizer Control (auto-fades after 2s idle along with cursor) */}
      <div
        className={`clock-hud-corner ${cursorHidden && !panelOpen ? 'is-hidden' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className={`clock-hud-btn ${panelOpen ? 'active' : ''}`}
          onClick={() => setPanelOpen((v) => !v)}
          title={__t("Adjust clock and text styles")}
          aria-label={__t("Adjust clock and text styles")}
        >
          <SlidersHorizontal size={16} />
        </button>

        {panelOpen && (
          <div className="clock-customizer-popover">
            <div className="clock-pop-section">
              <div className="clock-pop-head">
                <Sparkles size={13} />
                <span>{__t("Clock material and style")}</span>
              </div>
              <div className="clock-pop-grid cols-3">
                {CLOCK_STYLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`clock-pop-chip ${clockStyle === opt.id ? 'active' : ''}`}
                    onClick={() => onChangeClockStyle(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="clock-pop-section">
              <div className="clock-pop-head">
                <span>{__t("Clock size")}</span>
                <span className="clock-pop-badge">{clampedScale}%</span>
              </div>
              <input
                type="range"
                min={60}
                max={160}
                step={1}
                value={clampedScale}
                onChange={(e) => onChangeClockScale(Number(e.target.value), false)}
                onPointerUp={(e) =>
                  onChangeClockScale(Number((e.target as HTMLInputElement).value), true)
                }
                onKeyUp={(e) =>
                  onChangeClockScale(Number((e.target as HTMLInputElement).value), true)
                }
                className="clock-size-range"
                aria-label={__t("Clock size scaling (60%-160%)")}
              />
              <div className="clock-pop-grid cols-4">
                {CLOCK_SCALE_PRESETS.map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    className={`clock-pop-chip ${clampedScale === pct ? 'active' : ''}`}
                    onClick={() => onChangeClockScale(pct, true)}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>

            <div className="clock-pop-section">
              <div className="clock-pop-head">
                <span>{__t("Text size")}</span>
                <span className="clock-pop-badge">{clampedFontScale}%</span>
              </div>
              <input
                type="range"
                min={70}
                max={160}
                step={1}
                value={clampedFontScale}
                onChange={(e) => onChangeFontScale(Number(e.target.value), false)}
                onPointerUp={(e) =>
                  onChangeFontScale(Number((e.target as HTMLInputElement).value), true)
                }
                onKeyUp={(e) =>
                  onChangeFontScale(Number((e.target as HTMLInputElement).value), true)
                }
                className="clock-size-range"
                aria-label={__t("Screensaver text size scaling (70%-160%)")}
              />
              <div className="clock-pop-grid cols-4">
                {FONT_SCALE_PRESETS.map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    className={`clock-pop-chip ${clampedFontScale === pct ? 'active' : ''}`}
                    onClick={() => onChangeFontScale(pct, true)}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>

            <div className="clock-pop-section">
              <div className="clock-pop-head">
                <span>{__t("Vinyl record display")}</span>
              </div>
              <div className="clock-pop-grid cols-3">
                {VINYL_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`clock-pop-chip ${vinylMode === opt.id ? 'active' : ''}`}
                    onClick={() => onChangeVinylMode(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="clock-pop-section">
              <div className="clock-pop-head">
                <span>{__t("Screensaver lyrics")}</span>
              </div>
              <div className="clock-pop-grid cols-2">
                <button
                  type="button"
                  className={`clock-pop-chip ${showLyrics ? 'active' : ''}`}
                  onClick={() => onChangeShowLyrics(true)}
                >
                  {__t("Show lyrics")}</button>
                <button
                  type="button"
                  className={`clock-pop-chip ${!showLyrics ? 'active' : ''}`}
                  onClick={() => onChangeShowLyrics(false)}
                >
                  {__t("Hide lyrics")}</button>
              </div>
            </div>

            <div className="clock-pop-section">
              <div className="clock-pop-head">
                <span>{__t("Optical background")}</span>
              </div>
              <div className="clock-pop-grid cols-2">
                {BACKDROP_OPTIONS.map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    className={`clock-pop-chip ${backdropStyle === bg.id ? 'active' : ''}`}
                    onClick={() => onChangeBackdropStyle(bg.id)}
                  >
                    {bg.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Middle Depth Layer: Monumental iOS-Style Clock Behind the Record */}
      <div
        className="clock-depth-hero"
        style={
          {
            '--clock-scale': scaleFactor.toFixed(3),
            '--clock-accent': palette.accent
          } as React.CSSProperties
        }
      >
        <div className="clock-depth-date">{dateLabel}</div>
        <div
          className={`clock-depth-digits clock-style-${clockStyle}`}
          data-text={timeText}
        >
          <span>{hh}</span>
          <span className="clock-depth-colon">:</span>
          <span>{mm}</span>
        </div>

        {/* Foreground Depth Occlusion Layer: Optional Spinning Vinyl + Floating Album Sleeve */}
        {vinylMode !== 'hidden' && (
          <div className={`clock-depth-subject ${vinylMode === 'cover' ? 'is-cover-only' : ''}`}>
            {vinylMode === 'both' && (
              <div className="clock-subject-disc">
                <VinylDisc
                  track={track}
                  isPlaying={isPlaying}
                  material={vinylMaterial}
                  palette={palette}
                />
              </div>
            )}
            {track?.coverUrl && (
              <div className="clock-subject-sleeve">
                <CoverArt
                  src={track.coverUrl}
                  motionUrl={motionCoverUrl}
                  alt={track.title}
                  highRes
                  eager
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pure Minimalist Live Karaoke Lyric Strip (toggleable in customizer popover) */}
      {showLyrics && displayLine && (() => {
        const previewing = !activeLine
        const translation = showTranslation ? getVisibleTranslation(displayLine) : undefined
        return (
        <div
          key={previewing ? `preview-${previewIdx}` : 'active'}
          className={`clock-depth-footer ${previewing ? 'is-preview' : ''}`}
        >
          <div className={`clock-depth-lyric ${previewing ? 'is-preview' : ''}`}>
            <div
              className={`clock-depth-lyric-main apple-lyric-main ${activeLine ? 'karaoke-lit' : 'is-preview'}`}
              style={previewing ? previewVisual.style : undefined}
            >
              <span style={{ color: previewing ? previewVisual.color : '#ffffff' }}>
                {displayLine.text}
              </span>
            </div>
            {translation && (
              <div
                className="clock-depth-lyric-trans"
                style={previewing ? { color: previewVisual.color, opacity: 0.62 } : undefined}
              >
                {translation}
              </div>
            )}
          </div>
        </div>
        )
      })()}
    </div>,
    document.body
  )
}
