import { t as __t } from '../i18n'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  findActiveLyricIndex,
  getLineVocalEndTime,
  isForeignLyrics
} from '../../../shared/lrcParser'
import type { LyricLine } from '../../../shared/types'
import { getExactLyricClock, useAppStore } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'
import { isWindowBackgrounded, subscribeWindowVisibility } from '../utils/windowVisibility'

interface LyricsOverlayProps {
  lines: LyricLine[]
  currentTime: number
  duration: number
  isPlaying: boolean
  isDarkText: boolean
  active: boolean
  showTranslation: boolean
  onToggleTranslation: () => void
  onSeek: (timeSec: number) => void
  onClose: () => void
}

export interface KaraokeToken {
  text: string
  isSpace: boolean
  start: number
  end: number
}

const HAS_LATIN_WORD_RE = /[A-Za-z0-9\u0400-\u04FF]/

/** Splits a lyric line into sequential tokens with proportional [0..1] progress slices so multi-line English wraps sweep strictly one line at a time */
export function buildKaraokeTokens(text: string): KaraokeToken[] {
  const rawParts = HAS_LATIN_WORD_RE.test(text)
    ? text.match(/(\s+|[^\s]+)/g) ?? [text]
    : Array.from(text)

  const totalWeight = rawParts.reduce(
    (acc, part) => acc + (/^\s+$/.test(part) ? 0.35 : Math.max(1, part.length)),
    0
  )
  if (totalWeight <= 0) return []

  let cursor = 0
  return rawParts.map((part) => {
    const isSpace = /^\s+$/.test(part)
    const weight = isSpace ? 0.35 : Math.max(1, part.length)
    const start = cursor / totalWeight
    cursor += weight
    const end = cursor / totalWeight
    return { text: part, isSpace, start, end }
  })
}

/**
 * Renders an active lyric line with word-level timing
 * when available, or proportional vocal-window karaoke sweep for line-level LRC.
 */
export function renderKaraokeLine(
  line: LyricLine,
  smoothTime: number,
  lineEndTime: number,
  litTextColor: string,
  dimTextColor: string,
  fallbackTokens?: KaraokeToken[],
  solidHighlight = true
): React.ReactNode {
  // +0.05s perceptual lead for clip karaoke subtitles; user sync offset handles device latency
  const visualTime = smoothTime + 0.05

  if (line.words && line.words.length > 0) {
    return line.words.map((w, wIdx) => {
      if (/^\s+$/.test(w.text)) {
        return <React.Fragment key={wIdx}>{w.text}</React.Fragment>
      }
      // Lift leading/trailing spaces outside the inline-block span so CSS whitespace collapsing never merges English words
      const leadSpace = /^\s+/.exec(w.text)?.[0] ?? ''
      const trailSpace = /\s+$/.exec(w.text)?.[0] ?? ''
      const core = w.text.slice(leadSpace.length, w.text.length - trailSpace.length)
      if (!core) {
        return <React.Fragment key={wIdx}>{w.text}</React.Fragment>
      }
      const dur = Math.min(0.9, Math.max(0.04, w.duration))
      const localRatio = Math.max(0, Math.min(1, (visualTime - w.time) / dur))
      if (solidHighlight) {
        const flash = 1 - Math.pow(1 - localRatio, 4)
        const alpha = (0.42 + 0.58 * flash).toFixed(3)
        const color = `rgba(255,255,255,${alpha})`
        return (
          <React.Fragment key={wIdx}>
            {leadSpace}
            <span
              className="karaoke-word karaoke-word-solid"
              style={{ color, WebkitTextFillColor: color, backgroundImage: 'none' }}
            >
              {core}
            </span>
            {trailSpace}
          </React.Fragment>
        )
      }
      const edgeStart = (localRatio * 116 - 16).toFixed(1)
      const edgeEnd = (localRatio * 116).toFixed(1)
      return (
        <React.Fragment key={wIdx}>
          {leadSpace}
          <span
            className="karaoke-word"
            style={{
              backgroundImage: `linear-gradient(90deg, ${litTextColor} 0%, ${litTextColor} ${edgeStart}%, ${dimTextColor} ${edgeEnd}%, ${dimTextColor} 100%)`
            }}
          >
            {core}
          </span>
          {trailSpace}
        </React.Fragment>
      )
    })
  }

  const tokens = fallbackTokens ?? buildKaraokeTokens(line.text)
  const lineDur = Math.max(0.4, lineEndTime - line.time)
  const prog = Math.max(0, Math.min(1, (visualTime - line.time) / lineDur))

  return tokens.map((tok, tIdx) => {
    if (tok.isSpace) return <React.Fragment key={tIdx}>{tok.text}</React.Fragment>
    const localRatio = Math.max(
      0,
      Math.min(1, (prog - tok.start) / Math.max(0.001, tok.end - tok.start))
    )
    if (solidHighlight) {
      const flash = 1 - Math.pow(1 - localRatio, 4)
      const alpha = (0.42 + 0.58 * flash).toFixed(3)
      const color = `rgba(255,255,255,${alpha})`
      return (
        <span
          key={tIdx}
          className="karaoke-word karaoke-word-solid"
          style={{ color, WebkitTextFillColor: color, backgroundImage: 'none' }}
        >
          {tok.text}
        </span>
      )
    }
    const edgeStart = (localRatio * 116 - 16).toFixed(1)
    const edgeEnd = (localRatio * 116).toFixed(1)
    return (
      <span
        key={tIdx}
        className="karaoke-word"
        style={{
          backgroundImage: `linear-gradient(90deg, ${litTextColor} 0%, ${litTextColor} ${edgeStart}%, ${dimTextColor} ${edgeEnd}%, ${dimTextColor} 100%)`
        }}
      >
        {tok.text}
      </span>
    )
  })
}

/**
 * Hardware-locked real-time lyric clock:
 * Polls HTMLAudioElement.currentTime directly on an unbroken rAF loop (zero tear-down stutter),
 * accounts for output latency + preview/user offsets, and freezes immediately during buffering/switching.
 */
export function useMonotonicPlaybackTime(
  currentTime: number,
  isPlaying: boolean,
  active: boolean
): number {
  const lyricOffsetSec = useAppStore((s) => s.lyricOffsetSec)
  const streamOffsetSec = useAppStore((s) => s.streamOffsetSec)

  const fallbackTimeRef = useRef(currentTime)
  fallbackTimeRef.current = currentTime

  const [smoothTime, setSmoothTime] = useState(() => getExactLyricClock(currentTime).time)
  const anchorRef = useRef({
    rawTime: getExactLyricClock(currentTime).time,
    rawWall: performance.now(),
    emitted: getExactLyricClock(currentTime).time
  })

  // Immediate snap on pause, seek, track switch, or manual offset nudge
  useEffect(() => {
    const clk = getExactLyricClock(currentTime)
    const now = performance.now()
    if (!isPlaying || clk.paused || clk.buffering || Math.abs(clk.time - anchorRef.current.emitted) > 0.12) {
      anchorRef.current = { rawTime: clk.time, rawWall: now, emitted: clk.time }
      setSmoothTime(clk.time)
    }
  }, [currentTime, isPlaying, lyricOffsetSec, streamOffsetSec])

  useEffect(() => {
    if (!active || !isPlaying) return
    let rafId = 0
    let lastEmitTs = 0
    let backgrounded = isWindowBackgrounded()

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    const tick = (now: number) => {
      rafId = 0
      if (backgrounded) return

      // Throttle React state re-renders to ~30Hz (33ms): smooth karaoke sweeps with 75% lower React CPU!
      if (lastEmitTs > 0 && now - lastEmitTs < 32) {
        rafId = requestAnimationFrame(tick)
        return
      }
      lastEmitTs = now

      const clk = getExactLyricClock(fallbackTimeRef.current)
      const a = anchorRef.current

      if (clk.paused || clk.buffering) {
        if (Math.abs(clk.time - a.emitted) > 0.004) {
          a.rawTime = clk.time
          a.rawWall = now
          a.emitted = clk.time
          setSmoothTime(clk.time)
        }
        rafId = requestAnimationFrame(tick)
        return
      }

      if (Math.abs(clk.time - a.rawTime) > 0.0005) {
        a.rawTime = clk.time
        a.rawWall = now
      }

      // Tight 32ms micro-interpolation between Chromium's ~10ms audio render quantums (zero runaway drift!)
      const sinceRaw = Math.max(0, (now - a.rawWall) / 1000)
      const target = clk.live
        ? a.rawTime + (sinceRaw < 0.055 ? Math.min(0.032, sinceRaw) : 0)
        : a.rawTime + Math.min(0.25, sinceRaw)

      const next =
        target < a.emitted - 0.015 || target > a.emitted + 0.08
          ? target
          : Math.max(a.emitted, target)

      if (Math.abs(next - a.emitted) > 0.008) {
        a.emitted = next
        setSmoothTime(next)
      }
      rafId = requestAnimationFrame(tick)
    }

    const startLoop = () => {
      if (rafId || backgrounded) return
      lastEmitTs = 0
      rafId = requestAnimationFrame(tick)
    }

    const unsubVis = subscribeWindowVisibility((hidden) => {
      backgrounded = hidden
      if (hidden) stopLoop()
      else startLoop()
    })

    startLoop()
    return () => {
      stopLoop()
      unsubVis()
    }
  }, [active, isPlaying])

  return smoothTime
}

interface StageLyricsRibbonProps {
  lines: LyricLine[]
  currentTime: number
  duration: number
  isPlaying: boolean
  showTranslation: boolean
  dockExpanded?: boolean
  onClick?: () => void
  solidHighlight?: boolean
  plainLine?: boolean
  showNextLine?: boolean
}

/** Compact synchronized karaoke ribbon displayed beneath the turntable sleeve & vinyl disc (pure white + auto-lifts on dock hover) */
export const StageLyricsRibbon: React.FC<StageLyricsRibbonProps> = ({
  lines,
  currentTime,
  duration,
  isPlaying,
  showTranslation,
  dockExpanded = false,
  onClick,
  solidHighlight = true,
  plainLine = false,
  showNextLine = false
}) => {
  const smoothTime = useMonotonicPlaybackTime(currentTime, isPlaying, lines.length > 0)
  const activeIdx = useMemo(() => findActiveLyricIndex(lines, smoothTime), [lines, smoothTime])
  const activeLine = activeIdx >= 0 ? lines[activeIdx] : lines[0]

  const tokens = useMemo(
    () => (activeLine && !plainLine && !activeLine.words?.length ? buildKaraokeTokens(activeLine.text) : []),
    [activeLine, plainLine]
  )

  const nextLine = useMemo(() => {
    if (!showNextLine || activeIdx < 0) return null
    for (let i = activeIdx + 1; i < lines.length; i++) {
      if (lines[i]?.text?.trim()) return lines[i]
    }
    return null
  }, [lines, activeIdx, showNextLine])

  // Smooth centered vertical reel transition for the player stage lyric.
  const [outIdx, setOutIdx] = useState<number | null>(null)
  const [transitionSeq, setTransitionSeq] = useState(0)
  const prevActiveRef = useRef(activeIdx)
  const outTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useLayoutEffect(() => {
    if (!showNextLine) {
      prevActiveRef.current = activeIdx
      setOutIdx(null)
      return
    }
    if (activeIdx !== prevActiveRef.current) {
      const prev = prevActiveRef.current
      prevActiveRef.current = activeIdx
      setOutIdx(prev >= 0 ? prev : null)
      setTransitionSeq((v) => v + 1)
      if (outTimerRef.current) clearTimeout(outTimerRef.current)
      outTimerRef.current = setTimeout(() => {
        outTimerRef.current = null
        setOutIdx(null)
      }, 620)
    }
  }, [activeIdx, showNextLine])

  useEffect(() => {
    return () => {
      if (outTimerRef.current) clearTimeout(outTimerRef.current)
    }
  }, [])

  if (!activeLine) return null
  // Explicit caption cue end: hide the line during an instrumental/skit gap instead of
  // leaving a finished line frozen on screen until the next cue starts.
  if (
    activeLine.text &&
    typeof activeLine.endTime === 'number' &&
    smoothTime > activeLine.endTime + 0.12
  ) {
    return null
  }

  const lineEndTime =
    activeIdx >= 0
      ? getLineVocalEndTime(lines, activeIdx, duration)
      : activeLine.time + 4.5

  const litTextColor = '#ffffff'
  const dimTextColor = 'rgba(255, 255, 255, 0.42)'

  const getPreviewAfter = (idx: number): LyricLine | null => {
    for (let i = idx + 1; i < lines.length; i++) {
      if (lines[i]?.text?.trim()) return lines[i]
    }
    return null
  }

  const renderLayer = (
    line: LyricLine,
    idx: number,
    outgoing: boolean,
    key: string
  ): React.ReactNode => {
    const preview = showNextLine ? getPreviewAfter(idx) : null
    const layerEndTime =
      idx >= 0 ? getLineVocalEndTime(lines, idx, duration) : line.time + 4.5
    return (
      <div
        key={key}
        className={`stage-lyrics-layer ${
          outgoing ? 'is-leaving' : outIdx !== null ? 'is-entering' : ''
        }`}
        aria-hidden={outgoing || undefined}
      >
        <div className="stage-lyrics-main apple-lyric-main karaoke-lit">
          {!outgoing && !plainLine && idx >= 0
            ? renderKaraokeLine(
                line,
                smoothTime,
                layerEndTime || lineEndTime,
                litTextColor,
                dimTextColor,
                tokens,
                solidHighlight
              )
            : line.text}
        </div>
        {showTranslation && line.translation && (
          <div className="stage-lyrics-trans">({line.translation})</div>
        )}
        {showNextLine && preview && (
          <div
            key={`next-${preview.time}-${idx}`}
            className="stage-lyrics-next"
            aria-hidden="true"
          >
            {preview.text}
          </div>
        )}
      </div>
    )
  }

  const activeLayer = renderLayer(activeLine, activeIdx, false, `cur-${transitionSeq}`)
  const outLine = showNextLine && outIdx !== null && outIdx !== activeIdx ? lines[outIdx] : null
  const content = showNextLine ? (
    <div className="stage-lyrics-reel">
      {outLine && outIdx !== null
        ? renderLayer(outLine, outIdx, true, `out-${transitionSeq}`)
        : null}
      {activeLayer}
    </div>
  ) : (
    activeLayer
  )

  if (!onClick) {
    return (
      <div className={`stage-lyrics-ribbon is-static ${dockExpanded ? 'dock-lifted' : ''}`}>
        {content}
      </div>
    )
  }

  return (
    <button
      className={`stage-lyrics-ribbon ${dockExpanded ? 'dock-lifted' : ''}`}
      onClick={onClick}
      type="button"
    >
      {content}
    </button>
  )
}

export const LyricsOverlay: React.FC<LyricsOverlayProps> = ({
  lines,
  currentTime,
  duration,
  isPlaying,
  isDarkText,
  active,
  showTranslation,
  onToggleTranslation,
  onSeek,
  onClose
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([])

  const lyricOffsetSec = useAppStore((s) => s.lyricOffsetSec)
  const adjustLyricOffset = useAppStore((s) => s.adjustLyricOffset)
  const resetLyricOffset = useAppStore((s) => s.resetLyricOffset)

  // Unified hardware-locked real-time audio clock
  const smoothTime = useMonotonicPlaybackTime(currentTime, isPlaying, active && lines.length > 0)

  // Interactive drag / wheel browsing state (un-blurs all lyrics while browsing)
  const [isBrowsing, setIsBrowsing] = useState(false)
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const browseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dragRef = useRef({
    down: false,
    startY: 0,
    lastY: 0,
    startScrollTop: 0,
    velocity: 0,
    moved: false
  })

  const activeIdx = useMemo(() => findActiveLyricIndex(lines, smoothTime), [lines, smoothTime])
  const hasTranslations = useMemo(
    () => lines.some((l) => Boolean(l.translation?.trim())) || isForeignLyrics(lines),
    [lines]
  )

  const scrollToLine = useCallback((idx: number, smooth = true) => {
    const container = containerRef.current
    const el = lineRefs.current[idx]
    if (!container || !el) return
    // Always center the active line dead-middle (50% vertically) inside the lyrics container
    const targetTop = el.offsetTop - container.clientHeight * 0.5 + el.clientHeight / 2
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: smooth ? 'smooth' : 'auto'
    })
  }, [])

  // Auto-follow active line when not manually browsing; snap instantly to center on first reveal
  const prevActivePanelRef = useRef(false)
  useEffect(() => {
    if (!active) {
      prevActivePanelRef.current = false
      return
    }
    const targetIdx = activeIdx >= 0 ? activeIdx : 0
    if (!isBrowsing && lines.length > 0) {
      const justOpened = !prevActivePanelRef.current
      prevActivePanelRef.current = true
      scrollToLine(targetIdx, !justOpened)
    }
  }, [activeIdx, active, isBrowsing, lines.length, scrollToLine])

  // On-demand momentum inertia after pointer drag release (0% idle CPU when not coasting!)
  const momentumRafRef = useRef<number | null>(null)
  const stopMomentum = useCallback(() => {
    if (momentumRafRef.current !== null) {
      cancelAnimationFrame(momentumRafRef.current)
      momentumRafRef.current = null
    }
  }, [])

  const startMomentum = useCallback(() => {
    if (momentumRafRef.current !== null) return
    const tick = () => {
      momentumRafRef.current = null
      const dr = dragRef.current
      if (!dr.down && Math.abs(dr.velocity) > 0.35 && containerRef.current) {
        containerRef.current.scrollTop += dr.velocity
        dr.velocity *= 0.91
        momentumRafRef.current = requestAnimationFrame(tick)
      } else if (!dr.down) {
        dr.velocity = 0
      }
    }
    momentumRafRef.current = requestAnimationFrame(tick)
  }, [])

  useEffect(() => stopMomentum, [stopMomentum])

  const enterBrowsingMode = useCallback(() => {
    setIsBrowsing(true)
    if (browseTimerRef.current) clearTimeout(browseTimerRef.current)
    browseTimerRef.current = setTimeout(() => {
      setIsBrowsing(false)
      setHoveredIdx(null)
    }, 2400)
  }, [])

  useEffect(() => {
    return () => {
      if (browseTimerRef.current) clearTimeout(browseTimerRef.current)
    }
  }, [])

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = containerRef.current
    if (!el) return
    stopMomentum()
    dragRef.current = {
      down: true,
      startY: e.clientY,
      lastY: e.clientY,
      startScrollTop: el.scrollTop,
      velocity: 0,
      moved: false
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const dr = dragRef.current
    const el = containerRef.current
    if (!dr.down || !el) return
    const dy = e.clientY - dr.startY
    if (Math.abs(dy) > 5) {
      dr.moved = true
      enterBrowsingMode()
    }
    const step = dr.lastY - e.clientY
    dr.lastY = e.clientY
    dr.velocity = step * 0.95
    el.scrollTop = dr.startScrollTop - dy
  }

  const handlePointerUp = () => {
    dragRef.current.down = false
    if (Math.abs(dragRef.current.velocity) > 0.35) {
      startMomentum()
    }
  }

  const handleWheel = () => {
    enterBrowsingMode()
  }

  const handleLineClick = (e: React.MouseEvent, line: LyricLine) => {
    e.stopPropagation()
    if (dragRef.current.moved) return
    if (browseTimerRef.current) clearTimeout(browseTimerRef.current)
    setIsBrowsing(false)
    setHoveredIdx(null)
    onSeek(line.time)
  }

  const handleBlankAreaClick = () => {
    if (dragRef.current.moved) return
    onClose()
  }

  // Always pure crisp white lyrics across every album color theme
  const primaryColor = '#ffffff'
  const dimTextColor = 'rgba(255, 255, 255, 0.42)'
  const litTextColor = '#ffffff'

  return (
    <div
      className="apple-lyrics-card"
      onClick={handleBlankAreaClick}
      title={__t("Click on the blank space to return to the album cover")}
      style={{
        width: '100%',
        height: '100%',
        borderRadius: 10,
        background: 'rgba(12, 16, 22, 0.34)',
        backdropFilter: 'blur(30px) saturate(145%)',
        border: '1px solid rgba(255,255,255,0.16)',
        padding: '18px 24px 16px',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        cursor: 'pointer'
      }}
    >
      {/* Minimal Top Bar (Return button removed — clicking any blank area flips back!) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 4,
          minHeight: 28,
          flexShrink: 0,
          zIndex: 4
        }}
      >
        <div>
          {isBrowsing && (
            <span
              style={{
                fontSize: 11,
                padding: '2px 8px',
                borderRadius: 999,
                background: 'rgba(255,255,255,0.14)',
                color: primaryColor,
                opacity: 0.86
              }}
            >
              {__t("Drag to browse · Click to jump")}</span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {lines.length > 0 && (
            <div
              className="lyric-offset-pill"
              onClick={(e) => e.stopPropagation()}
              title={__t("Lyric time offset fine-tuning (automatically saved for the current song)")}
            >
              <button
                type="button"
                className="lyric-offset-step"
                onClick={() => adjustLyricOffset(-0.2)}
                title={__t("Lyrics delayed by 0.2 seconds")}
              >
                −
              </button>
              <button
                type="button"
                className={`lyric-offset-val ${Math.abs(lyricOffsetSec) > 0.01 ? 'adjusted' : ''}`}
                onClick={resetLyricOffset}
                title={__t("Click to reset the lyrics offset to 0.0s")}
              >
                {lyricOffsetSec > 0 ? '+' : ''}
                {lyricOffsetSec.toFixed(1)}s
              </button>
              <button
                type="button"
                className="lyric-offset-step"
                onClick={() => adjustLyricOffset(0.2)}
                title={__t("Lyrics advanced 0.2 seconds")}
              >
                +
              </button>
            </div>
          )}
          {hasTranslations && (
            <button
              className={`lyric-trans-btn ${showTranslation ? 'active' : ''}`}
              onClick={(e) => {
                e.stopPropagation()
                onToggleTranslation()
              }}
              title={showTranslation ? __t("Hide translation") : __t("Show translation")}
              style={{ color: primaryColor }}
            >
              {__t("translate")}</button>
          )}
        </div>
      </div>

      {lines.length === 0 ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: dimTextColor,
            fontSize: 15,
            textAlign: 'center',
            lineHeight: 1.7
          }}
        >
          {__t("No synchronized lyrics yet")}<br />
          <span style={{ fontSize: 12 }}>{__t("Local songs support automatically reading .lrc files with the same name in the same directory")}</span>
        </div>
      ) : (
        <div
          ref={containerRef}
          className="lyrics-scroll-mask apple-lyrics-scroll"
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
        >
          {lines.map((line, idx) => {
            const isActive = idx === activeIdx
            const dist = activeIdx >= 0 ? idx - activeIdx : idx
            const absDist = Math.abs(dist)

            // Depth-of-field blur for inactive lines
            const blurPx =
              isBrowsing || isActive
                ? 0
                : absDist === 1
                  ? 1.35
                  : absDist === 2
                    ? 2.7
                    : Math.min(4.8, 3.2 + (absDist - 2) * 0.7)

            const lineOpacity = isActive
              ? 1
              : isBrowsing
                ? hoveredIdx === idx
                  ? 0.96
                  : 0.62
                : absDist === 1
                  ? 0.5
                  : absDist === 2
                    ? 0.32
                    : 0.18

            const lineEndTime = isActive
              ? getLineVocalEndTime(lines, idx, duration)
              : line.time + 4

            // Staggered spring wave delay when lines cascade
            const cascadeDelayMs = isBrowsing ? 0 : Math.min(absDist, 4) * 32

            return (
              <button
                key={`${line.time}-${idx}`}
                ref={(el) => {
                  lineRefs.current[idx] = el
                }}
                className={`apple-lyric-line ${isActive ? 'active' : ''} ${
                  isBrowsing && hoveredIdx === idx ? 'browsing-hover' : ''
                }`}
                onClick={(e) => handleLineClick(e, line)}
                onMouseEnter={() => {
                  if (isBrowsing) setHoveredIdx(idx)
                }}
                onMouseLeave={() => {
                  if (hoveredIdx === idx) setHoveredIdx(null)
                }}
                style={{
                  opacity: lineOpacity,
                  filter: blurPx > 0 ? `blur(${blurPx.toFixed(2)}px)` : 'none',
                  transform: isActive
                    ? 'scale(1.03) translateY(-1px)'
                    : isBrowsing && hoveredIdx === idx
                      ? 'scale(1.015) translateX(4px)'
                      : 'scale(0.975)',
                  transitionDelay: `${cascadeDelayMs}ms`,
                  color: primaryColor
                }}
              >
                <div className="apple-lyric-row-head">
                  <div
                    className={`apple-lyric-main ${isActive ? 'karaoke-lit' : ''}`}
                    style={{ color: isActive ? litTextColor : primaryColor }}
                  >
                    {line.text}
                  </div>

                  {isBrowsing && hoveredIdx === idx && (
                    <span className="apple-lyric-time-chip">{formatDuration(line.time)}</span>
                  )}
                </div>

                {showTranslation && line.translation && (
                  <div
                    className="apple-lyric-trans"
                    style={{
                      opacity: isActive ? 0.86 : 0.68,
                      transform: isActive ? 'translateY(0)' : 'translateY(-2px)'
                    }}
                  >
                    {line.translation}
                  </div>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
