import { t as __t, tTpl as __tTpl } from '../i18n'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ChevronsLeft,
  Crosshair,
  Disc3,
  Heart,
  ListMusic,
  ListPlus,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX
} from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'
import { CoverArt } from './CoverArt'

interface FloatingDockProps {
  onHoverChange?: (hovering: boolean) => void
  cinemaHidden?: boolean
}

/** Auto-scrolling marquee for overflowing title / artist+album lines; centers cleanly when text fits */
const MorphMarqueeText: React.FC<{
  text: string
  expanded: boolean
  variant?: 'title' | 'subtitle'
}> = ({ text, expanded, variant = 'title' }) => {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const measureRef = useRef<HTMLSpanElement | null>(null)
  const [overflowPx, setOverflowPx] = useState(0)

  useLayoutEffect(() => {
    const vp = viewportRef.current
    const el = measureRef.current
    if (!vp || !el) return
    const check = () => {
      const diff = el.scrollWidth - vp.clientWidth
      setOverflowPx(diff > 4 ? diff : 0)
    }
    check()
    const observer = new ResizeObserver(check)
    observer.observe(vp)
    return () => observer.disconnect()
  }, [text, expanded])

  const shouldScroll = expanded && overflowPx > 0
  const durationSec = Math.max(7.5, Math.min(22, text.length * 0.26 + 4.8))
  const isSub = variant === 'subtitle'

  return (
    <div
      ref={viewportRef}
      className={`morph-title-viewport ${isSub ? 'is-sub' : ''} ${shouldScroll ? 'is-scrolling' : ''}`}
      title={text}
    >
      <span
        ref={measureRef}
        className={isSub ? 'morph-sub-measure' : 'morph-title-measure'}
        aria-hidden="true"
      >
        {text}
      </span>
      {shouldScroll ? (
        <div
          className="morph-title-marquee-track"
          style={{ '--marquee-duration': `${durationSec.toFixed(1)}s` } as React.CSSProperties}
        >
          <span className={isSub ? 'morph-sub-item' : 'morph-title-item'}>{text}</span>
          <span className={isSub ? 'morph-sub-item' : 'morph-title-item'} aria-hidden="true">
            {text}
          </span>
        </div>
      ) : (
        <span className={isSub ? 'morph-sub-static' : 'morph-title-static'}>{text}</span>
      )}
    </div>
  )
}

export const FloatingDock: React.FC<FloatingDockProps> = ({
  onHoverChange,
  cinemaHidden = false
}) => {
  const activeView = useAppStore((s) => s.activeView)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const currentTime = useAppStore((s) => s.currentTime)
  const duration = useAppStore((s) => s.duration)
  const volume = useAppStore((s) => s.volume)
  const setVolume = useAppStore((s) => s.setVolume)
  const lastNonZeroVolumeRef = useRef(volume > 0 ? volume : 0.4)
  useEffect(() => {
    if (volume > 0) lastNonZeroVolumeRef.current = volume
  }, [volume])
  const shuffle = useAppStore((s) => s.shuffle)
  const repeatMode = useAppStore((s) => s.repeatMode)
  const showQueueDrawer = useAppStore((s) => s.showQueueDrawer)
  const pinPlayerDockExpanded = useAppStore((s) => s.settings.pinPlayerDockExpanded)

  const focusFirstAlbumOnShelf = useAppStore((s) => s.focusFirstAlbumOnShelf)
  const focusPlayingAlbumOnShelf = useAppStore((s) => s.focusPlayingAlbumOnShelf)
  const openPlayerView = useAppStore((s) => s.openPlayerView)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const playNext = useAppStore((s) => s.playNext)
  const playPrev = useAppStore((s) => s.playPrev)
  const seekTo = useAppStore((s) => s.seekTo)
  const toggleShuffle = useAppStore((s) => s.toggleShuffle)
  const cycleRepeatMode = useAppStore((s) => s.cycleRepeatMode)
  const toggleLikeTrack = useAppStore((s) => s.toggleLikeTrack)
  const favoriteKeys = useAppStore((s) => s.favoriteKeys)
  const openPlaylistPicker = useAppStore((s) => s.openPlaylistPicker)
  const setShowQueueDrawer = useAppStore((s) => s.setShowQueueDrawer)

  const isPlayerView = activeView === 'player'
  const isCollageView = activeView === 'collage'
  const capsuleVolumeRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (isPlayerView) return
    const el = capsuleVolumeRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const state = useAppStore.getState()
      const next = Math.max(0, Math.min(1, Number((state.volume + (e.deltaY < 0 ? 0.05 : -0.05)).toFixed(2))))
      if (next > 0) lastNonZeroVolumeRef.current = next
      state.setVolume(next)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [isPlayerView, activeView, currentTrack?.id])

  // ---- Non-player standard capsule width tracking ----
  const innerRef = useRef<HTMLDivElement | null>(null)
  const [capsuleWidth, setCapsuleWidth] = useState<number | undefined>(undefined)

  useLayoutEffect(() => {
    if (isPlayerView || isCollageView) return
    const inner = innerRef.current
    if (!inner) return
    const updateWidth = () => {
      const next = Math.ceil(inner.getBoundingClientRect().width) + 28
      if (next > 80) setCapsuleWidth(next)
    }
    updateWidth()
    const observer = new ResizeObserver(updateWidth)
    observer.observe(inner)
    return () => observer.disconnect()
  }, [isPlayerView, isCollageView, currentTrack?.id])

  // ---- Dual-State Hover Pill (ONLY inside VinylPlayer; progress pill NEVER auto-hides!) ----
  const [playerExpanded, setPlayerExpanded] = useState(false)
  const [scrubRatio, setScrubRatio] = useState<number | null>(null)
  const collapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const progressBarRef = useRef<HTMLDivElement | null>(null)

  const isExpanded = isPlayerView && (pinPlayerDockExpanded || playerExpanded)

  useEffect(() => {
    if (!isPlayerView) {
      setPlayerExpanded(false)
      onHoverChange?.(false)
    } else {
      onHoverChange?.(isExpanded)
    }
  }, [isPlayerView, isExpanded, onHoverChange])

  useEffect(() => {
    return () => {
      if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current)
    }
  }, [])

  const handlePlayerDockEnter = () => {
    if (collapseTimerRef.current) {
      clearTimeout(collapseTimerRef.current)
      collapseTimerRef.current = null
    }
    setPlayerExpanded(true)
  }

  const handlePlayerDockLeave = () => {
    if (scrubRatio !== null || pinPlayerDockExpanded) return
    if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current)
    collapseTimerRef.current = setTimeout(() => {
      setPlayerExpanded(false)
    }, 220)
  }

  const ratioFromPointer = (clientX: number): number => {
    const bar = progressBarRef.current
    if (!bar) return 0
    const rect = bar.getBoundingClientRect()
    return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)))
  }

  const handleProgressDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (duration <= 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setScrubRatio(ratioFromPointer(e.clientX))
  }

  const handleProgressMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    setScrubRatio(ratioFromPointer(e.clientX))
  }

  const handleProgressUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (scrubRatio !== null && duration > 0) {
      seekTo(scrubRatio * duration)
    }
    setScrubRatio(null)
  }

  if (isCollageView) return null

  const liveRatio =
    scrubRatio !== null
      ? scrubRatio
      : duration > 0
        ? Math.max(0, Math.min(1, currentTime / duration))
        : 0
  const displayedTime = scrubRatio !== null ? scrubRatio * duration : currentTime

  // ---- Morphing Dual Pill on VinylPlayer (Always visible progress bar, fixed Prev/Next, marquee title, no volume) ----
  if (isPlayerView) {
    const artistAlbumSubtitle = currentTrack
      ? [currentTrack.artist, currentTrack.albumTitle].filter(Boolean).join(' · ')
      : ''

    return (
      <div
        className={`player-morph-dock-wrap ${isExpanded ? 'expanded' : ''} ${
          cinemaHidden ? 'is-cinema-hidden' : ''
        }`}
        onMouseEnter={handlePlayerDockEnter}
        onMouseLeave={handlePlayerDockLeave}
      >
        {/* Floating Upper Mini Action Pill: Heart | Add to Playlist | Unified Mode (Shuffle/Repeat) */}
        <div className={`player-upper-pill ${isExpanded ? 'visible' : ''}`}>
          <button
            className={`upper-pill-btn ${currentTrack && favoriteKeys.has(`${currentTrack.source}::${currentTrack.id}`) ? 'liked' : ''}`}
            onClick={() => {
              if (currentTrack) void toggleLikeTrack(currentTrack)
            }}
            title={
              currentTrack && favoriteKeys.has(`${currentTrack.source}::${currentTrack.id}`)
                ? __t("Remove from Favorites")
                : __t("Add to Favorites")
            }
          >
            <Heart
              size={15}
              fill={
                currentTrack && favoriteKeys.has(`${currentTrack.source}::${currentTrack.id}`)
                  ? 'currentColor'
                  : 'none'
              }
            />
          </button>

          <button
            className="upper-pill-btn"
            onClick={() => {
              if (currentTrack) openPlaylistPicker(currentTrack)
            }}
            disabled={!currentTrack}
            title={__t("Add to playlist")}
            aria-label={__t("Add to playlist")}
          >
            <ListPlus size={15} />
          </button>

          <button
            className={`upper-pill-btn ${shuffle ? 'active' : ''}`}
            onClick={toggleShuffle}
            title={shuffle ? __t("Shuffle is on") : __t("Shuffle")}
            aria-label={__t("Shuffle")}
            aria-pressed={shuffle}
          >
            <Shuffle size={15} />
          </button>
          <button
            className={`upper-pill-btn ${repeatMode !== 'off' ? 'active' : ''}`}
            onClick={cycleRepeatMode}
            title={
              repeatMode === 'off'
                ? __t("Repeat is off")
                : repeatMode === 'all'
                  ? __t("Repeat all")
                  : __t("Repeat one track")
            }
            aria-label={__t("Repeat")}
          >
            {repeatMode === 'one' ? <Repeat1 size={15} /> : <Repeat size={15} />}
          </button>
        </div>

        {/* Main Morphing Bottom Capsule */}
        <div className={`player-main-pill ${isExpanded ? 'expanded' : ''}`}>
          {/* Left Circular White Play/Pause Button */}
          <button
            className={`morph-play-circle ${isExpanded ? 'visible' : ''}`}
            onClick={() => void togglePlayPause()}
            title={isPlaying ? __t("Pause") : __t("Play")}
          >
            {isPlaying ? (
              <Pause size={19} fill="currentColor" />
            ) : (
              <Play size={19} fill="currentColor" style={{ marginLeft: 2 }} />
            )}
          </button>

          {/* Center Column: Fixed [Prev] | Marquee Track Title + Artist·Album | Fixed [Next] + Scrubbable Progress Bar */}
          <div className="morph-center-col">
            <div className={`morph-title-row ${isExpanded ? 'visible' : ''}`}>
              <button
                className="morph-skip-btn"
                onClick={() => void playPrev()}
                title={__t("Previous track")}
                aria-label={__t("Previous track")}
              >
                <SkipBack size={15} />
              </button>

              <div className="morph-meta-stack">
                <MorphMarqueeText
                  text={currentTrack?.title ?? __t("Not playing")}
                  expanded={isExpanded}
                  variant="title"
                />
                {artistAlbumSubtitle && (
                  <MorphMarqueeText
                    text={artistAlbumSubtitle}
                    expanded={isExpanded}
                    variant="subtitle"
                  />
                )}
              </div>

              <button
                className="morph-skip-btn"
                onClick={() => void playNext()}
                title={__t("Next track")}
                aria-label={__t("Next track")}
              >
                <SkipForward size={15} />
              </button>
            </div>

            <div className="morph-progress-row">
              <span className="morph-time">{formatDuration(displayedTime)}</span>
              <div
                ref={progressBarRef}
                className="morph-progress-track"
                onPointerDown={handleProgressDown}
                onPointerMove={handleProgressMove}
                onPointerUp={handleProgressUp}
                title={__t("Click or drag to adjust progress")}
              >
                <div
                  className="morph-progress-fill"
                  style={{ width: `${(liveRatio * 100).toFixed(2)}%` }}
                />
              </div>
              <span className="morph-time">{formatDuration(duration)}</span>
            </div>
          </div>

          {/* Right Action: Queue (cleanly balanced opposite Play/Pause) */}
          <div className={`morph-right-actions single ${isExpanded ? 'visible' : ''}`}>
            <button
              className={`morph-icon-btn ${showQueueDrawer ? 'active' : ''}`}
              onClick={() => setShowQueueDrawer(!showQueueDrawer)}
              title={__t("Play queue")}
            >
              <ListMusic size={18} />
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ---- Non-Player Views: Bottom Liquid Glass Capsule with Left Return-First + Locate-Playing & Bottom Progress Bar ----
  return (
    <aside
      className="bottom-player-capsule"
      style={capsuleWidth ? { width: capsuleWidth } : undefined}
      aria-label={__t("Bottom playback control capsule")}
    >
      <div ref={innerRef} className="capsule-inner">
        <div className="capsule-left-nav">
          <button
            className="capsule-side-btn capsule-nav-btn"
            onClick={focusFirstAlbumOnShelf}
            title={__t("Return to first album")}
            aria-label={__t("Return to first album")}
          >
            <ChevronsLeft size={16.5} />
          </button>

          <button
            className="capsule-side-btn capsule-nav-btn"
            onClick={focusPlayingAlbumOnShelf}
            disabled={!currentTrack}
            title={currentTrack ? __t("Locate the currently playing album") : __t("There are no albums currently playing")}
            aria-label={__t("Locate the currently playing album")}
            style={{ opacity: currentTrack ? 1 : 0.34 }}
          >
            <Crosshair size={15} />
          </button>
        </div>

        <div className="capsule-divider" />

        <div
          className="capsule-now-playing"
          onClick={openPlayerView}
          title={currentTrack ? __t("Click to enter the vinyl playback interface") : __t("No track selected yet")}
          style={{ cursor: 'pointer' }}
        >
          <div className="capsule-cover">
            {currentTrack?.coverUrl ? (
              <CoverArt src={currentTrack.coverUrl} alt={currentTrack.title} thumb />
            ) : (
              <div className="capsule-cover-empty">
                <Disc3 size={18} className={isPlaying ? 'dock-mini-cover spinning' : ''} />
              </div>
            )}
          </div>

          <div className="capsule-meta">
            <div className="capsule-title">{currentTrack ? currentTrack.title : __t("Not playing")}</div>
            <div className="capsule-artist">
              {currentTrack ? currentTrack.artist : __t("Pick a piece of vinyl from the record rack")}
            </div>
          </div>
        </div>

        <div className="capsule-transport">
          <button
            className="capsule-skip-mini"
            onClick={() => void playPrev()}
            disabled={!currentTrack}
            title={__t("Previous track")}
            style={{ opacity: currentTrack ? 1 : 0.35 }}
          >
            <SkipBack size={15} />
          </button>

          <button
            className="capsule-play-mini"
            onClick={() => void togglePlayPause()}
            disabled={!currentTrack}
            title={isPlaying ? __t("Pause") : __t("Play")}
            style={{ opacity: currentTrack ? 1 : 0.4 }}
          >
            {isPlaying ? (
              <Pause size={16} fill="currentColor" />
            ) : (
              <Play size={16} fill="currentColor" />
            )}
          </button>

          <button
            className="capsule-skip-mini"
            onClick={() => void playNext()}
            disabled={!currentTrack}
            title={__t("Next track")}
            style={{ opacity: currentTrack ? 1 : 0.35 }}
          >
            <SkipForward size={15} />
          </button>
        </div>

        <div className="capsule-divider" />

        <div
          ref={capsuleVolumeRef}
          className="capsule-volume"
          title={__tTpl("Volume: {0}%", [Math.round(volume * 100)])}
        >
          <button
            type="button"
            className="capsule-side-btn capsule-volume-btn"
            onClick={() => setVolume(volume > 0 ? 0 : lastNonZeroVolumeRef.current || 0.4)}
            title={volume === 0 ? __t("Restore volume") : __t("Mute")}
            aria-label={volume === 0 ? __t("Restore volume") : __t("Mute")}
          >
            {volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            className="capsule-volume-slider"
            style={{ '--vol': `${Math.round(volume * 100)}%` } as React.CSSProperties}
            aria-label={__t("Master volume")}
          />
        </div>

        <button
          className={`capsule-side-btn ${showQueueDrawer ? 'active' : ''}`}
          onClick={() => setShowQueueDrawer(!showQueueDrawer)}
          title={__t("Play queue")}
        >
          <ListMusic size={18} />
        </button>
      </div>

      {/* Illuminated Glowing Progress Bar (matches video: luminous white filament + blooming glowing orb on hover/scrub) */}
      <div
        ref={progressBarRef}
        className={`capsule-progress-bar ${currentTrack && duration > 0 ? 'is-interactive' : ''} ${
          scrubRatio !== null ? 'is-scrubbing' : ''
        }`}
        onPointerDown={handleProgressDown}
        onPointerMove={handleProgressMove}
        onPointerUp={handleProgressUp}
        onPointerCancel={handleProgressUp}
        title={
          currentTrack && duration > 0
            ? __tTpl("{0}/{1} (click or drag to adjust progress)", [formatDuration(displayedTime), formatDuration(duration)])
            : __t("Progress")
        }
      >
        <div className="capsule-progress-track">
          <div
            className="capsule-progress-fill"
            style={{ width: `${(liveRatio * 100).toFixed(2)}%` }}
          />
          {currentTrack && duration > 0 && (
            <div
              className="capsule-progress-thumb"
              style={{ left: `${(liveRatio * 100).toFixed(2)}%` }}
              aria-hidden="true"
            />
          )}
        </div>
      </div>
    </aside>
  )
}
