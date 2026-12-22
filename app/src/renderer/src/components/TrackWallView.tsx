import { t as __t, tTpl as __tTpl } from '../i18n'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  Dices,
  Heart,
  ListPlus,
  Loader2,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  X
} from 'lucide-react'
import {
  findActiveLyricIndex,
  findPreviewLyricIndex,
  getVisibleTranslation
} from '../../../shared/lrcParser'
import { getConnectedSearchSources } from '../../../shared/searchFilter'
import { layoutLatin, matchesQuery, normalizeSearch } from '../../../shared/wallSearch'
import type { LyricLine, Track } from '../../../shared/types'
import { favoriteTrackKey, useAppStore } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'
import { isWindowBackgrounded, subscribeWindowVisibility } from '../utils/windowVisibility'
import { CoverArt } from './CoverArt'
import { useMonotonicPlaybackTime } from './LyricsOverlay'

/* ---- Same bento engine/templates as the album wall ---- */
interface BentoSlot {
  c: number
  r: number
  w: number
  h: number
  hero?: boolean
}

const SUPER_COLS = 8
const SUPER_ROWS = 6
const CENTER_BLOCK_SLOTS: BentoSlot[] = [
  { c: 2, r: 1, w: 3, h: 3, hero: true },
  { c: 0, r: 0, w: 2, h: 2 },
  { c: 2, r: 0, w: 1, h: 1 },
  { c: 3, r: 0, w: 1, h: 1 },
  { c: 4, r: 0, w: 1, h: 1 },
  { c: 5, r: 0, w: 1, h: 1 },
  { c: 6, r: 0, w: 2, h: 2 },
  { c: 0, r: 2, w: 2, h: 2 },
  { c: 5, r: 1, w: 1, h: 1 },
  { c: 5, r: 2, w: 1, h: 1 },
  { c: 5, r: 3, w: 1, h: 1 },
  { c: 6, r: 2, w: 2, h: 2 },
  { c: 0, r: 4, w: 2, h: 2 },
  { c: 2, r: 4, w: 2, h: 2 },
  { c: 4, r: 4, w: 1, h: 1 },
  { c: 4, r: 5, w: 1, h: 1 },
  { c: 5, r: 4, w: 2, h: 2 },
  { c: 7, r: 4, w: 1, h: 1 },
  { c: 7, r: 5, w: 1, h: 1 }
]
const SURROUND_BLOCK_SLOTS: BentoSlot[] = [
  { c: 0, r: 0, w: 2, h: 2 },
  { c: 2, r: 0, w: 1, h: 1 },
  { c: 3, r: 0, w: 1, h: 1 },
  { c: 4, r: 0, w: 2, h: 2 },
  { c: 6, r: 0, w: 1, h: 1 },
  { c: 7, r: 0, w: 1, h: 1 },
  { c: 2, r: 1, w: 2, h: 2 },
  { c: 6, r: 1, w: 2, h: 2 },
  { c: 0, r: 2, w: 1, h: 1 },
  { c: 1, r: 2, w: 1, h: 1 },
  { c: 4, r: 2, w: 1, h: 1 },
  { c: 5, r: 2, w: 1, h: 1 },
  { c: 0, r: 3, w: 2, h: 2 },
  { c: 2, r: 3, w: 1, h: 1 },
  { c: 3, r: 3, w: 1, h: 1 },
  { c: 4, r: 3, w: 2, h: 2 },
  { c: 6, r: 3, w: 1, h: 1 },
  { c: 7, r: 3, w: 1, h: 1 },
  { c: 2, r: 4, w: 2, h: 2 },
  { c: 6, r: 4, w: 2, h: 2 },
  { c: 0, r: 5, w: 1, h: 1 },
  { c: 1, r: 5, w: 1, h: 1 },
  { c: 4, r: 5, w: 1, h: 1 },
  { c: 5, r: 5, w: 1, h: 1 }
]
const CENTER_NON_HERO_COUNT = CENTER_BLOCK_SLOTS.length - 1
const SURROUND_SLOT_COUNT = SURROUND_BLOCK_SLOTS.length
const SPIRAL_BLOCK_LIMIT = 121
const SPIRAL_COORDS: Array<{ tx: number; ty: number }> = []
const SPIRAL_INDEX_MAP = new Map<string, number>()
;(function buildSpiralTable() {
  let x = 0
  let y = 0
  SPIRAL_COORDS.push({ tx: 0, ty: 0 })
  SPIRAL_INDEX_MAP.set('0:0', 0)
  let step = 1
  const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]]
  let dirIdx = 0
  while (SPIRAL_COORDS.length < SPIRAL_BLOCK_LIMIT) {
    for (let repeat = 0; repeat < 2; repeat++) {
      const [dx, dy] = dirs[dirIdx % 4]
      for (let s = 0; s < step; s++) {
        x += dx
        y += dy
        const idx = SPIRAL_COORDS.length
        SPIRAL_COORDS.push({ tx: x, ty: y })
        SPIRAL_INDEX_MAP.set(`${x}:${y}`, idx)
        if (SPIRAL_COORDS.length >= SPIRAL_BLOCK_LIMIT) return
      }
      dirIdx++
    }
    step++
  }
})()

function hashCoord(tx: number, ty: number, slotIdx: number, seed: number): number {
  let h =
    Math.imul(tx + 374761393, 668265263) ^
    Math.imul(ty + 1274126177, 2246822519) ^
    Math.imul(slotIdx + 1, 2654435761) ^
    Math.imul(seed + 11, 3266489917)
  h = Math.imul(h ^ (h >>> 15), 2246822519)
  h = Math.imul(h ^ (h >>> 13), 3266489917)
  return (h ^ (h >>> 16)) >>> 0
}

function getSurroundSlots(tx: number, ty: number): BentoSlot[] {
  const flipX = ((tx ^ ty) & 1) !== 0
  const flipY = ((tx * 3 + ty) & 2) !== 0
  if (!flipX && !flipY) return SURROUND_BLOCK_SLOTS
  return SURROUND_BLOCK_SLOTS.map((s) => ({
    c: flipX ? SUPER_COLS - s.c - s.w : s.c,
    r: flipY ? SUPER_ROWS - s.r - s.h : s.r,
    w: s.w,
    h: s.h
  }))
}

interface MacroRange {
  minTx: number
  maxTx: number
  minTy: number
  maxTy: number
}

interface WorldLocation {
  tx: number
  ty: number
  cx: number
  cy: number
}

function computeCellSize(): number {
  if (typeof window === 'undefined') return 160
  return Math.round(Math.max(142, Math.min(176, window.innerHeight * 0.168)))
}

function hueForKey(key: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h % 360
}

function orderTracksBySeed(baseTracks: Track[], seed: number): Track[] {
  if (seed === 0 || baseTracks.length <= 1) return baseTracks
  return [...baseTracks].sort((a, b) => {
    const ha = hashCoord(a.id.length + a.source.length, a.title.charCodeAt(0) || 1, 7, seed)
    const hb = hashCoord(b.id.length + b.source.length, b.title.charCodeAt(0) || 1, 7, seed)
    return ha - hb
  })
}

function pickBlockSlotTrack(
  tracks: Track[],
  spiralIdx: number | undefined,
  tx: number,
  ty: number,
  slotIdx: number,
  seed: number
): Track | undefined {
  const len = tracks.length
  if (len === 0) return undefined
  if (spiralIdx !== undefined) {
    const base =
      spiralIdx === 0
        ? slotIdx
        : CENTER_NON_HERO_COUNT + (spiralIdx - 1) * SURROUND_SLOT_COUNT + slotIdx
    return tracks[base % len]
  }
  return tracks[hashCoord(tx, ty, slotIdx, seed) % len]
}

/** Canonical world coordinates of the first tile showing orderedTracks[index]. */
function locationForTrackIndex(
  index: number,
  isFloatingMode: boolean,
  cellSize: number,
  macroW: number,
  macroH: number
): WorldLocation | null {
  if (index < 0) return null
  if (index < (isFloatingMode ? SURROUND_SLOT_COUNT : CENTER_NON_HERO_COUNT)) {
    const slots = isFloatingMode ? getSurroundSlots(0, 0) : CENTER_BLOCK_SLOTS.slice(1)
    const slot = slots[index]
    if (!slot) return null
    return {
      tx: 0,
      ty: 0,
      cx: (slot.c + slot.w / 2) * cellSize,
      cy: (slot.r + slot.h / 2) * cellSize
    }
  }
  const offset = index - CENTER_NON_HERO_COUNT
  const blockIdx = 1 + Math.floor(offset / SURROUND_SLOT_COUNT)
  const slotIdx = offset % SURROUND_SLOT_COUNT
  const coord = SPIRAL_COORDS[blockIdx]
  if (!coord) return null
  const slot = getSurroundSlots(coord.tx, coord.ty)[slotIdx]
  if (!slot) return null
  return {
    tx: coord.tx,
    ty: coord.ty,
    cx: coord.tx * macroW + (slot.c + slot.w / 2) * cellSize,
    cy: coord.ty * macroH + (slot.r + slot.h / 2) * cellSize
  }
}

/* ---- Track tile: album-wall styling + colored block tint + labels ---- */
interface TrackTileProps {
  track: Track
  tileKey: string
  left: number
  top: number
  width: number
  height: number
  isLarge: boolean
  isSelected: boolean
  isMatch: boolean
  isDim: boolean
  isCurrent: boolean
  isPlayingTile: boolean
  dragMovedRef: React.MutableRefObject<boolean>
  onPlayTrack: (track: Track) => void
}

const TrackTile: React.FC<TrackTileProps> = React.memo(
  ({
    track,
    left,
    top,
    width,
    height,
    isLarge,
    isSelected,
    isMatch,
    isDim,
    isCurrent,
    isPlayingTile,
    dragMovedRef,
    onPlayTrack
  }) => {
    const key = favoriteTrackKey(track)
    const hue = hueForKey(key)
    const play = () => {
      if (dragMovedRef.current) return
      onPlayTrack(track)
    }
    return (
      <div
        role="button"
        tabIndex={0}
        className={`collage-tile track-tile ${isLarge ? 'is-large' : ''} ${isSelected ? 'is-selected' : ''} ${
          isMatch ? 'is-track-match' : ''
        } ${isDim ? 'is-track-dim' : ''} ${isCurrent ? 'is-track-current' : ''}`}
        style={{ left, top, width, height, '--track-hue': hue } as React.CSSProperties}
        onClick={play}
        onKeyDown={(ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault()
            play()
          }
        }}
        aria-label={`${track.title} — ${track.artist}`}
      >
        <div className="collage-tile-flipper">
          <div className="collage-tile-inner collage-tile-face collage-tile-front track-tile-inner">
            <CoverArt src={track.coverUrl} alt={track.title} thumb={!isLarge} eager />
            <div className="track-tile-color" aria-hidden="true" />
            <div className="collage-tile-scrim" />
            <div className="collage-tile-meta">
              <div className="collage-tile-title">{track.title}</div>
              <div className="collage-tile-artist">{track.artist}</div>
            </div>
            {isCurrent && (
              <span className="track-tile-current-badge" aria-label={__t("Now playing")}>
                {isPlayingTile ? (
                  <Pause size={11} fill="currentColor" />
                ) : (
                  <Play size={11} fill="currentColor" />
                )}
              </span>
            )}
            <div className="track-tile-veil" aria-hidden="true" />
          </div>
        </div>
      </div>
    )
  }
)

/* ---- Floating / embedded player card (same Liquid Glass hero as album wall) ---- */
interface TrackHeroCardProps {
  fallbackTrack: Track | null
  left?: number
  top?: number
  width: number
  height: number
  floating?: boolean
  isFocusPulsing?: boolean
  onSingleClick?: () => void
  onDoubleClick?: (el: HTMLElement) => void
  dragMovedRef?: React.MutableRefObject<boolean>
}

const TrackHeroCard: React.FC<TrackHeroCardProps> = React.memo(
  ({
    fallbackTrack,
    left = 0,
    top = 0,
    width,
    height,
    floating = false,
    isFocusPulsing = false,
    onSingleClick,
    onDoubleClick,
    dragMovedRef
  }) => {
    const currentTrack = useAppStore((s) => s.currentTrack)
    const currentMotionCoverUrl = useAppStore((s) => s.currentMotionCoverUrl)
    const isPlaying = useAppStore((s) => s.isPlaying)
    const palette = useAppStore((s) => s.playerPalette)
    const currentTime = useAppStore((s) => s.currentTime)
    const duration = useAppStore((s) => s.duration)
    const lyrics = useAppStore((s) => s.lyrics)
    const shuffle = useAppStore((s) => s.shuffle)
    const repeatMode = useAppStore((s) => s.repeatMode)
    const favoriteKeys = useAppStore((s) => s.favoriteKeys)
    const togglePlayPause = useAppStore((s) => s.togglePlayPause)
    const playNext = useAppStore((s) => s.playNext)
    const playPrev = useAppStore((s) => s.playPrev)
    const seekTo = useAppStore((s) => s.seekTo)
    const toggleShuffle = useAppStore((s) => s.toggleShuffle)
    const cycleRepeatMode = useAppStore((s) => s.cycleRepeatMode)
    const toggleLikeTrack = useAppStore((s) => s.toggleLikeTrack)
    const openPlaylistPicker = useAppStore((s) => s.openPlaylistPicker)
    const openPlayerView = useAppStore((s) => s.openPlayerView)
    const playTrackList = useAppStore((s) => s.playTrackList)

    const track = currentTrack ?? fallbackTrack
    const hasTrack = Boolean(currentTrack)
    const smoothTime = useMonotonicPlaybackTime(currentTime, isPlaying, true)
    const playbackProgress =
      currentTrack && duration > 0 ? Math.max(0, Math.min(1, smoothTime / duration)) : 0

    const activeIdx = useMemo(
      () => (lyrics.length > 0 ? findActiveLyricIndex(lyrics, smoothTime) : -1),
      [lyrics, smoothTime]
    )
    const previewIdx = useMemo(
      () => (activeIdx < 0 && lyrics.length > 0 ? findPreviewLyricIndex(lyrics, smoothTime) : -1),
      [activeIdx, lyrics, smoothTime]
    )
    const focusIdx = activeIdx >= 0 ? activeIdx : previewIdx
    const activeLine = focusIdx >= 0 ? lyrics[focusIdx] : null
    const nextLine = activeIdx >= 0 ? lyrics[activeIdx + 1] : null
    const focusLine: LyricLine | null = activeLine
    const translation = focusLine ? getVisibleTranslation(focusLine) : undefined

    if (!track) return null
    const isFavorite = favoriteKeys.has(favoriteTrackKey(track))
    const modeTitle = shuffle
      ? __t("Shuffle (click to cycle through the list)")
      : repeatMode === 'one'
        ? __t("Single loop (click to switch to random play)")
        : repeatMode === 'all'
          ? __t("List loop (click to switch single loop)")
          : __t("Play sequentially (click to switch list loop)")

    const handleProgressPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation()
      if (!currentTrack || duration <= 0) return
      const bar = e.currentTarget
      const scrub = (clientX: number) => {
        const rect = bar.getBoundingClientRect()
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)))
        seekTo(ratio * duration)
      }
      scrub(e.clientX)
      const onMove = (ev: PointerEvent) => scrub(ev.clientX)
      const onUp = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
    }

    const style: React.CSSProperties = floating
      ? { width, height }
      : { left: left + 4, top: top + 4, width: width - 8, height: height - 8 }

    return (
      <div
        className={`collage-hero-tile track-hero-tile ${floating ? 'is-floating' : ''} ${
          isFocusPulsing ? 'focus-pulse' : ''
        }`}
        style={style}
        onClick={(ev) => {
          const target = ev.target as HTMLElement
          if (dragMovedRef?.current || target.closest('.collage-interactive-ctrl')) return
          onSingleClick?.()
        }}
        onDoubleClick={(ev) => {
          if ((ev.target as HTMLElement).closest('.collage-interactive-ctrl')) return
          onDoubleClick?.(ev.currentTarget)
        }}
      >
        <div className="collage-spotlight-art">
          <CoverArt
            src={track.coverUrl}
            alt={track.title}
            highRes
            eager
            motionUrl={currentTrack ? currentMotionCoverUrl : null}
          />
          <div className="collage-spotlight-scrim" />
        </div>

        <div className="collage-spotlight-top">
          <div key={favoriteTrackKey(track)} className="collage-spotlight-heading collage-heading-swap">
            <div className="collage-spotlight-title">{track.title}</div>
            <div className="collage-spotlight-artist">{track.artist}</div>
          </div>
          <div className="collage-spotlight-top-btns collage-interactive-ctrl">
            <button
              className="collage-micro-box-btn"
              onClick={(e) => {
                e.stopPropagation()
                openPlaylistPicker(track)
              }}
              title={__t("Add to playlist")}
              aria-label={__t("Add to playlist")}
            >
              <ListPlus size={14} />
            </button>
            <button
              className={`collage-micro-box-btn ${isFavorite ? 'liked' : ''}`}
              onClick={(e) => {
                e.stopPropagation()
                void toggleLikeTrack(track)
              }}
              title={isFavorite ? __t("Remove from Favorites") : __t("Add to Favorites")}
              aria-label={isFavorite ? __t("Remove from Favorites") : __t("Add to Favorites")}
            >
              <Heart size={13} fill={isFavorite ? 'currentColor' : 'none'} />
            </button>
          </div>
        </div>

        <div className="collage-spotlight-lyrics track-hero-lyrics">
          {lyrics.length === 0 || !hasTrack ? (
            <div className="collage-lyric-placeholder">
              <span>
                {hasTrack
                  ? __t("Pure music / No synchronized lyrics yet")
                  : __t("Double-click the card or press play to start this track")}
              </span>
            </div>
          ) : focusLine ? (
            <>
              <div className={`track-hero-lyric ${activeIdx >= 0 ? 'is-active' : 'is-preview'}`}>
                {focusLine.text}
              </div>
              {translation && <div className="track-hero-trans">{translation}</div>}
              {nextLine && <div className="track-hero-next">{nextLine.text}</div>}
            </>
          ) : (
            <div className="collage-lyric-placeholder">
              <span>{__t("Pure music / No synchronized lyrics yet")}</span>
            </div>
          )}
        </div>

        <div className="collage-spotlight-footer collage-interactive-ctrl">
          <div
            className="collage-progress-track"
            onPointerDown={handleProgressPointerDown}
            role="slider"
            aria-label={__t("Playback progress")}
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(smoothTime)}
          >
            <div
              className="collage-progress-fill"
              style={{ width: `${(playbackProgress * 100).toFixed(2)}%` }}
            >
              <span className="collage-progress-thumb" />
            </div>
          </div>

          <div className="collage-spotlight-bottom">
            <div className="collage-spotlight-controls">
              <button
                className="collage-ctrl-btn"
                disabled={!currentTrack}
                onClick={(e) => {
                  e.stopPropagation()
                  void playPrev()
                }}
                title={__t("Previous song")}
              >
                <SkipBack size={14} />
              </button>
              <button
                className="collage-ctrl-btn collage-ctrl-play"
                onClick={(e) => {
                  e.stopPropagation()
                  if (currentTrack) void togglePlayPause()
                  else void playTrackList([track], 0, false)
                }}
                title={currentTrack ? (isPlaying ? __t("Pause") : __t("Play")) : __t("Play")}
              >
                {isPlaying ? (
                  <Pause size={15} fill="currentColor" />
                ) : (
                  <Play size={15} fill="currentColor" style={{ marginLeft: 1 }} />
                )}
              </button>
              <button
                className="collage-ctrl-btn"
                disabled={!currentTrack}
                onClick={(e) => {
                  e.stopPropagation()
                  void playNext()
                }}
                title={__t("next song")}
              >
                <SkipForward size={14} />
              </button>
              <button
                className={`collage-ctrl-btn ${shuffle ? 'active' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  toggleShuffle()
                }}
                title={modeTitle}
                aria-label={__t("Shuffle")}
              >
                <Shuffle size={13} />
              </button>
              <button
                className={`collage-ctrl-btn ${repeatMode !== 'off' ? 'active' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  cycleRepeatMode()
                }}
                title={
                  repeatMode === 'one'
                    ? __t("Repeat one track")
                    : repeatMode === 'all'
                      ? __t("Repeat all")
                      : __t("Repeat")
                }
                aria-label={__t("Repeat")}
              >
                {repeatMode === 'one' ? <Repeat1 size={13} /> : <Repeat size={13} />}
              </button>
            </div>
            <div className="collage-spotlight-time">
              <span>
                {formatDuration(currentTrack ? smoothTime : 0)} / {formatDuration(track.duration)}
              </span>
              {currentTrack && (
                <button
                  className="collage-ctrl-btn"
                  onClick={(e) => {
                    e.stopPropagation()
                    openPlayerView()
                  }}
                  title={__t("Full screen vinyl interface")}
                >
                  <ArrowUpRight size={14} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    )
  }
)

/* ---- Memoized 8x6 macro block of the infinite bento wall ---- */
interface TrackMacroBlockProps {
  tx: number
  ty: number
  cellSize: number
  macroW: number
  macroH: number
  tracks: Track[]
  layoutSeed: number
  spotlightTrack: Track | null
  hasFloatingSpotlight: boolean
  selectedTrackKey: string | null
  matchKeys: Set<string> | null
  currentKey: string | null
  isPlaying: boolean
  isFocusPulsing: boolean
  dragMovedRef: React.MutableRefObject<boolean>
  onPlayTrack: (track: Track) => void
  onSelectHero: () => void
  onPlayHero: () => void
}

const TrackMacroBlock: React.FC<TrackMacroBlockProps> = React.memo(
  ({
    tx,
    ty,
    cellSize,
    macroW,
    macroH,
    tracks,
    layoutSeed,
    spotlightTrack,
    hasFloatingSpotlight,
    selectedTrackKey,
    matchKeys,
    currentKey,
    isPlaying,
    isFocusPulsing,
    dragMovedRef,
    onPlayTrack,
    onSelectHero,
    onPlayHero
  }) => {
    const isOrigin = tx === 0 && ty === 0 && !hasFloatingSpotlight
    const slots = useMemo(
      () => (isOrigin ? CENTER_BLOCK_SLOTS : getSurroundSlots(tx, ty)),
      [isOrigin, tx, ty]
    )
    const blockLeft = tx * macroW
    const blockTop = ty * macroH
    const spiralIdx = SPIRAL_INDEX_MAP.get(`${tx}:${ty}`)
    let nonHeroCounter = 0

    return (
      <div
        className="collage-macro-block"
        style={{
          transform: `translate3d(${blockLeft}px, ${blockTop}px, 0)`,
          width: macroW,
          height: macroH
        }}
      >
        {slots.map((slot, sIdx) => {
          const left = slot.c * cellSize
          const top = slot.r * cellSize
          const width = slot.w * cellSize
          const height = slot.h * cellSize

          if (slot.hero && spotlightTrack) {
            return (
              <TrackHeroCard
                key="hero-spotlight"
                fallbackTrack={spotlightTrack}
                left={left}
                top={top}
                width={width}
                height={height}
                isFocusPulsing={isFocusPulsing}
                onSingleClick={onSelectHero}
                onDoubleClick={onPlayHero}
                dragMovedRef={dragMovedRef}
              />
            )
          }

          const slotIdx = nonHeroCounter++
          const track = pickBlockSlotTrack(tracks, spiralIdx, tx, ty, slotIdx, layoutSeed)
          if (!track) return null
          const key = favoriteTrackKey(track)
          const tileKey = `${tx}:${ty}:${sIdx}`
          const isLarge = slot.w >= 2 && slot.h >= 2
          const isMatch = Boolean(matchKeys && matchKeys.has(key))
          const isDim = Boolean(matchKeys && !isMatch)
          return (
            <TrackTile
              key={tileKey}
              tileKey={tileKey}
              track={track}
              left={left}
              top={top}
              width={width}
              height={height}
              isLarge={isLarge}
              isSelected={selectedTrackKey === key}
              isMatch={isMatch}
              isDim={isDim}
              isCurrent={currentKey === key}
              isPlayingTile={currentKey === key && isPlaying}
              dragMovedRef={dragMovedRef}
              onPlayTrack={onPlayTrack}
            />
          )
        })}
      </div>
    )
  }
)

interface TrackWallViewProps {
  isVisible?: boolean
}

export const TrackWallView: React.FC<TrackWallViewProps> = ({ isVisible = true }) => {
  const allTracksBySource = useAppStore((s) => s.allTracksBySource)
  const activeSource = useAppStore((s) => s.activeSource)
  const loadAllTracks = useAppStore((s) => s.loadAllTracks)
  const wallTracks = useAppStore((s) => s.wallTracks)
  const wallKeys = useAppStore((s) => s.wallKeys)
  const toggleWallTrack = useAppStore((s) => s.toggleWallTrack)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const playerPalette = useAppStore((s) => s.playerPalette)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const playTrackList = useAppStore((s) => s.playTrackList)
  const openPlayerView = useAppStore((s) => s.openPlayerView)
  const collageDriftSpeed = useAppStore((s) => s.settings.collageDriftSpeed ?? 50)
  const collageDriftDirection = useAppStore((s) => s.settings.collageDriftDirection ?? 'horizontal')
  const collageCursorAutoHide = useAppStore((s) => s.settings.collageCursorAutoHide !== false)
  const collageCursorHideSec = useAppStore((s) => s.settings.collageCursorHideSec ?? 3)

  const [layoutSeed, setLayoutSeed] = useState(0)
  const [cellSize, setCellSize] = useState<number>(() => computeCellSize())
  const [macroRange, setMacroRange] = useState<MacroRange>({ minTx: -1, maxTx: 1, minTy: -1, maxTy: 1 })
  const [selectedTrackKey, setSelectedTrackKey] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [activeMatchPos, setActiveMatchPos] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const [isFocusPulsing, setIsFocusPulsing] = useState(false)
  const [cursorHidden, setCursorHidden] = useState(false)
  const [isShuffling, setIsShuffling] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchResults, setSearchResults] = useState<Track[]>([])
  const [searchingRemote, setSearchingRemote] = useState(false)

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const worldRef = useRef<HTMLDivElement | null>(null)
  const searchWrapRef = useRef<HTMLDivElement | null>(null)
  const cursorTimerRef = useRef<number | null>(null)
  const focusPulseTimerRef = useRef<number | null>(null)
  const shuffleTimerRef = useRef<number | null>(null)
  const manualInteractUntilRef = useRef(0)
  const dragMovedRef = useRef(false)
  const dragRef = useRef({
    active: false,
    captured: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    moved: false
  })
  const camRef = useRef({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    targetX: null as number | null,
    targetY: null as number | null,
    springRate: 0.16
  })

  const macroW = SUPER_COLS * cellSize
  const macroH = SUPER_ROWS * cellSize
  const computeRange = useCallback(
    (camX: number, camY: number, cSize: number): MacroRange => {
      const mW = SUPER_COLS * cSize
      const mH = SUPER_ROWS * cSize
      const vpW = viewportRef.current?.clientWidth || window.innerWidth
      const vpH = viewportRef.current?.clientHeight || window.innerHeight
      const overscan = cSize * 0.65
      return {
        minTx: Math.floor((camX - overscan) / mW),
        maxTx: Math.floor((camX + vpW + overscan) / mW),
        minTy: Math.floor((camY - overscan) / mH),
        maxTy: Math.floor((camY + vpH + overscan) / mH)
      }
    },
    []
  )
  const macroRangeRef = useRef(macroRange)

  useEffect(() => {
    if (!isVisible) return
    void loadAllTracks('all', false)
  }, [isVisible, loadAllTracks])

  const libraryTracks = useMemo(
    () => allTracksBySource.all ?? allTracksBySource[activeSource] ?? [],
    [allTracksBySource, activeSource]
  )
  const libraryKeys = useMemo(
    () => new Set(libraryTracks.map((t) => favoriteTrackKey(t))),
    [libraryTracks]
  )
  const wallTrackList = useMemo(() => {
    const map = new Map<string, Track>()
    for (const t of libraryTracks) map.set(favoriteTrackKey(t), t)
    for (const t of wallTracks) map.set(favoriteTrackKey(t), t)
    return Array.from(map.values())
  }, [libraryTracks, wallTracks])

  const orderedTracks = useMemo(
    () => orderTracksBySeed(wallTrackList, layoutSeed),
    [wallTrackList, layoutSeed]
  )
  const orderedTracksRef = useRef(orderedTracks)
  orderedTracksRef.current = orderedTracks

  const searchIndex = useMemo(
    () => orderedTracks.map((t) => normalizeSearch(`${t.title} ${t.artist} ${t.albumTitle} ${t.year ?? ''}`)),
    [orderedTracks]
  )

  const matchEntries = useMemo(() => {
    const q = query.trim()
    if (!q) return [] as Array<{ idx: number; score: number; title: string }>
    const found: Array<{ idx: number; score: number; title: string }> = []
    for (let i = 0; i < orderedTracks.length; i++) {
      const res = matchesQuery(searchIndex[i] ?? '', q)
      if (res.ok) found.push({ idx: i, score: res.score, title: orderedTracks[i].title })
    }
    found.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'ru'))
    return found
  }, [query, orderedTracks, searchIndex])
  const matchIndices = useMemo(() => matchEntries.map((e) => e.idx), [matchEntries])
  const matchKeySet = useMemo(() => {
    if (!query.trim()) return null
    return new Set(matchEntries.map((e) => favoriteTrackKey(orderedTracks[e.idx])))
  }, [matchEntries, orderedTracks, query])
  const activeMatchIdx =
    matchIndices.length > 0
      ? matchIndices[Math.max(0, Math.min(matchIndices.length - 1, activeMatchPos))]
      : null

  const currentKey = currentTrack ? favoriteTrackKey(currentTrack) : null
  const isFloatingMode = Boolean(currentTrack)
  const selectedTrack = useMemo(
    () => orderedTracks.find((t) => favoriteTrackKey(t) === selectedTrackKey) ?? null,
    [orderedTracks, selectedTrackKey]
  )
  const spotlightTrack = currentTrack ?? selectedTrack ?? orderedTracks[0] ?? null

  // Refs consumed by the RAF camera loop and keyboard handler (no re-renders per frame)
  const isPlayingRef = useRef(isPlaying)
  const driftSpeedRef = useRef(0)
  const driftDirectionRef = useRef<'horizontal' | 'vertical'>('horizontal')
  const queryRef = useRef('')
  const stateRef = useRef({
    matchIndices,
    activeMatchPos,
    orderedTracks,
    query
  })
  stateRef.current = { matchIndices, activeMatchPos, orderedTracks, query }
  useEffect(() => {
    isPlayingRef.current = isPlaying
  }, [isPlaying])
  useEffect(() => {
    driftSpeedRef.current = Math.max(0, Math.min(100, collageDriftSpeed)) * 1.48
  }, [collageDriftSpeed])
  useEffect(() => {
    driftDirectionRef.current = collageDriftDirection === 'vertical' ? 'vertical' : 'horizontal'
  }, [collageDriftDirection])
  useEffect(() => {
    queryRef.current = query.trim() ? query : ''
  }, [query])

  // Keep camera centered on the hero card initially and when cellSize changes.
  const initializedRef = useRef(false)
  const lastCellSizeRef = useRef(cellSize)
  useLayoutEffect(() => {
    const vp = viewportRef.current
    if (!vp) return
    const vpW = vp.clientWidth || window.innerWidth
    const vpH = vp.clientHeight || window.innerHeight
    if (!initializedRef.current || lastCellSizeRef.current !== cellSize) {
      lastCellSizeRef.current = cellSize
      initializedRef.current = true
      const cam = camRef.current
      cam.x = 3.5 * cellSize - vpW / 2
      cam.y = 2.5 * cellSize - vpH / 2
      cam.vx = 0
      cam.vy = 0
      cam.targetX = null
      cam.targetY = null
      const range = computeRange(cam.x, cam.y, cellSize)
      macroRangeRef.current = range
      setMacroRange(range)
      if (worldRef.current) {
        worldRef.current.style.transform = `translate3d(${-cam.x.toFixed(2)}px, ${-cam.y.toFixed(2)}px, 0)`
      }
    }
  }, [cellSize, computeRange, isVisible])

  useEffect(() => {
    const onResize = () => setCellSize(computeCellSize())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const getCamForWorldPoint = useCallback((wx: number, wy: number) => {
    const vpW = viewportRef.current?.clientWidth || window.innerWidth
    const vpH = viewportRef.current?.clientHeight || window.innerHeight
    return { x: wx - vpW / 2, y: wy - vpH / 2 }
  }, [])

  const glideCameraTo = useCallback(
    (wx: number, wy: number, springRate = 0.16, snapDist = 2600) => {
      const target = getCamForWorldPoint(wx, wy)
      const cam = camRef.current
      const dx = target.x - cam.x
      const dy = target.y - cam.y
      const dist = Math.hypot(dx, dy)
      if (dist > snapDist) {
        const scale = Math.min(920, snapDist * 0.4) / dist
        cam.x = target.x - dx * scale
        cam.y = target.y - dy * scale
        if (worldRef.current) {
          worldRef.current.style.transform = `translate3d(${(-cam.x).toFixed(2)}px, ${(-cam.y).toFixed(2)}px, 0)`
        }
      }
      const rCur = computeRange(cam.x, cam.y, cellSize)
      const rDst = computeRange(target.x, target.y, cellSize)
      const merged: MacroRange = {
        minTx: Math.min(rCur.minTx, rDst.minTx),
        maxTx: Math.max(rCur.maxTx, rDst.maxTx),
        minTy: Math.min(rCur.minTy, rDst.minTy),
        maxTy: Math.max(rCur.maxTy, rDst.maxTy)
      }
      macroRangeRef.current = merged
      setMacroRange(merged)
      cam.vx = 0
      cam.vy = 0
      cam.springRate = springRate
      cam.targetX = target.x
      cam.targetY = target.y
    },
    [cellSize, computeRange, getCamForWorldPoint]
  )

  // Single RAF camera loop: drift + inertia + glide, direct transform on the world layer.
  useEffect(() => {
    if (!isVisible) return
    let rafId = 0
    let lastTs = performance.now()
    let backgrounded = isWindowBackgrounded()
    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
    }
    const tick = (now: number) => {
      rafId = 0
      if (backgrounded) return
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000))
      lastTs = now
      const cam = camRef.current
      let changed = false
      if (!dragRef.current.active) {
        if (cam.targetX !== null && cam.targetY !== null) {
          const dx = cam.targetX - cam.x
          const dy = cam.targetY - cam.y
          if (Math.hypot(dx, dy) < 0.5) {
            cam.x = cam.targetX
            cam.y = cam.targetY
            cam.targetX = null
            cam.targetY = null
            cam.vx = 0
            cam.vy = 0
          } else {
            const springAlpha = 1 - Math.exp(-(cam.springRate * 62) * dt)
            cam.x += dx * springAlpha
            cam.y += dy * springAlpha
          }
          changed = true
        } else if (Math.abs(cam.vx) > 0.08 || Math.abs(cam.vy) > 0.08) {
          const stepScale = dt * 60
          cam.x += cam.vx * stepScale
          cam.y += cam.vy * stepScale
          const decay = Math.exp(-7.2 * dt)
          cam.vx *= decay
          cam.vy *= decay
          if (Math.abs(cam.vx) <= 0.08) cam.vx = 0
          if (Math.abs(cam.vy) <= 0.08) cam.vy = 0
          changed = true
        } else if (
          driftSpeedRef.current > 0 &&
          !queryRef.current &&
          now >= manualInteractUntilRef.current
        ) {
          const speedScale = isPlayingRef.current ? 1 : 0.35
          if (driftDirectionRef.current === 'vertical') {
            cam.y += driftSpeedRef.current * speedScale * dt
          } else {
            cam.x -= driftSpeedRef.current * speedScale * dt
          }
          changed = true
        }
      }
      if (changed && worldRef.current) {
        worldRef.current.style.transform = `translate3d(${(-cam.x).toFixed(2)}px, ${(-cam.y).toFixed(2)}px, 0)`
        const nextRange = computeRange(cam.x, cam.y, cellSize)
        const cur = macroRangeRef.current
        if (
          nextRange.minTx !== cur.minTx ||
          nextRange.maxTx !== cur.maxTx ||
          nextRange.minTy !== cur.minTy ||
          nextRange.maxTy !== cur.maxTy
        ) {
          macroRangeRef.current = nextRange
          setMacroRange(nextRange)
        }
      }
      rafId = window.requestAnimationFrame(tick)
    }
    const startLoop = () => {
      if (rafId || backgrounded) return
      lastTs = performance.now()
      rafId = window.requestAnimationFrame(tick)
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
  }, [cellSize, computeRange, isVisible])

  // Cursor auto-hide (same settings as album wall)
  const resetCursorIdleTimer = useCallback(() => {
    setCursorHidden(false)
    if (cursorTimerRef.current !== null) {
      window.clearTimeout(cursorTimerRef.current)
      cursorTimerRef.current = null
    }
    if (!collageCursorAutoHide || searchOpen) return
    const delayMs = Math.max(1, Math.min(15, collageCursorHideSec)) * 1000
    cursorTimerRef.current = window.setTimeout(() => {
      cursorTimerRef.current = null
      setCursorHidden(true)
    }, delayMs)
  }, [collageCursorAutoHide, collageCursorHideSec, searchOpen])

  useEffect(() => {
    resetCursorIdleTimer()
    return () => {
      if (cursorTimerRef.current !== null) {
        window.clearTimeout(cursorTimerRef.current)
        cursorTimerRef.current = null
      }
    }
  }, [resetCursorIdleTimer])
  useEffect(() => {
    return () => {
      if (focusPulseTimerRef.current) window.clearTimeout(focusPulseTimerRef.current)
      if (shuffleTimerRef.current) window.clearTimeout(shuffleTimerRef.current)
    }
  }, [])

  // Pointer drag + inertia + wheel pan (same interaction model as album wall)
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    if (target.closest('.collage-interactive-ctrl')) return
    dragRef.current = {
      active: true,
      captured: false,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false
    }
    dragMovedRef.current = false
    camRef.current.targetX = null
    camRef.current.targetY = null
    camRef.current.vx = 0
    camRef.current.vy = 0
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active || dragRef.current.pointerId !== e.pointerId) return
    const dx = e.clientX - dragRef.current.lastX
    const dy = e.clientY - dragRef.current.lastY
    if (!dragRef.current.moved) {
      if (Math.hypot(e.clientX - dragRef.current.startX, e.clientY - dragRef.current.startY) <= 5) {
        return
      }
      dragRef.current.moved = true
      dragMovedRef.current = true
      if (!dragRef.current.captured) {
        dragRef.current.captured = true
        setIsDragging(true)
        e.currentTarget.setPointerCapture(e.pointerId)
      }
    }
    dragRef.current.lastX = e.clientX
    dragRef.current.lastY = e.clientY
    const cam = camRef.current
    cam.x -= dx
    cam.y -= dy
    cam.vx = -dx * 0.58
    cam.vy = -dy * 0.58
    if (worldRef.current) {
      worldRef.current.style.transform = `translate3d(${-cam.x}px, ${-cam.y}px, 0)`
    }
    const nextRange = computeRange(cam.x, cam.y, cellSize)
    const cur = macroRangeRef.current
    if (
      nextRange.minTx !== cur.minTx ||
      nextRange.maxTx !== cur.maxTx ||
      nextRange.minTy !== cur.minTy ||
      nextRange.maxTy !== cur.maxTy
    ) {
      macroRangeRef.current = nextRange
      setMacroRange(nextRange)
    }
  }

  const endPointerDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active || dragRef.current.pointerId !== e.pointerId) return
    const wasCaptured = dragRef.current.captured
    dragRef.current.active = false
    dragRef.current.captured = false
    setIsDragging(false)
    if (dragRef.current.moved) manualInteractUntilRef.current = performance.now() + 1800
    if (wasCaptured && e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    window.setTimeout(() => {
      dragRef.current.moved = false
      dragMovedRef.current = false
    }, 0)
  }

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    manualInteractUntilRef.current = performance.now() + 1800
    const cam = camRef.current
    cam.targetX = null
    cam.targetY = null
    const rawDx = e.shiftKey && Math.abs(e.deltaX) < 1 ? e.deltaY : e.deltaX
    const rawDy = e.shiftKey && Math.abs(e.deltaX) < 1 ? 0 : e.deltaY
    const dx = Math.max(-140, Math.min(140, rawDx))
    const dy = Math.max(-140, Math.min(140, rawDy))
    cam.x += dx * 0.34
    cam.y += dy * 0.34
    cam.vx = Math.max(-14, Math.min(14, cam.vx * 0.35 + dx * 0.048))
    cam.vy = Math.max(-14, Math.min(14, cam.vy * 0.35 + dy * 0.048))
    if (worldRef.current) {
      worldRef.current.style.transform = `translate3d(${-cam.x}px, ${-cam.y}px, 0)`
    }
    const nextRange = computeRange(cam.x, cam.y, cellSize)
    const cur = macroRangeRef.current
    if (
      nextRange.minTx !== cur.minTx ||
      nextRange.maxTx !== cur.maxTx ||
      nextRange.minTy !== cur.minTy ||
      nextRange.maxTy !== cur.maxTy
    ) {
      macroRangeRef.current = nextRange
      setMacroRange(nextRange)
    }
  }

  // Tile playback
  const handlePlayTrack = useCallback(
    (track: Track) => {
      const list = orderedTracksRef.current
      const idx = list.findIndex((t) => t.source === track.source && t.id === track.id)
      const cur = useAppStore.getState().currentTrack
      setSelectedTrackKey(favoriteTrackKey(track))
      if (cur && cur.id === track.id && cur.source === track.source) {
        void togglePlayPause()
        return
      }
      void playTrackList(list, Math.max(0, idx), false)
    },
    [playTrackList, togglePlayPause]
  )

  const handleSelectHero = useCallback(() => {
    manualInteractUntilRef.current = 0
    setIsFocusPulsing(false)
    if (focusPulseTimerRef.current) window.clearTimeout(focusPulseTimerRef.current)
    window.requestAnimationFrame(() => {
      setIsFocusPulsing(true)
      focusPulseTimerRef.current = window.setTimeout(() => setIsFocusPulsing(false), 780)
    })
  }, [])

  const handlePlayHero = useCallback(
    (el: HTMLElement) => {
      const cur = useAppStore.getState().currentTrack
      if (cur) {
        openPlayerView()
        return
      }
      if (spotlightTrack) {
        handlePlayTrack(spotlightTrack)
        return
      }
      void el
    },
    [handlePlayTrack, openPlayerView, spotlightTrack]
  )

  // Keyboard type-to-find: matches all visible/non-visible tiles, glides to canonical tile.
  const playActiveMatch = useCallback(() => {
    const { matchIndices: matches, activeMatchPos: pos, orderedTracks: list } = stateRef.current
    if (matches.length === 0) return
    const idx = matches[Math.max(0, Math.min(matches.length - 1, pos))]
    const track = list[idx]
    if (track) handlePlayTrack(track)
  }, [handlePlayTrack])

  useEffect(() => {
    if (!isVisible) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      const st = useAppStore.getState()
      if (
        st.showSettings ||
        st.showQueueDrawer ||
        st.showSourceHub ||
        st.playlistPickerTrack ||
        st.trackMenu ||
        st.lyricsPanelOpen ||
        st.showOnboarding
      ) {
        return
      }
      const { matchIndices: matches, activeMatchPos: pos } = stateRef.current
      const currentQ = stateRef.current.query
      if (e.key === 'Escape') {
        if (currentQ) {
          e.preventDefault()
          e.stopImmediatePropagation()
          setQuery('')
        }
        return
      }
      if (e.key === 'Backspace') {
        if (currentQ) {
          e.preventDefault()
          e.stopImmediatePropagation()
          setQuery(currentQ.slice(0, -1))
        }
        return
      }
      if (e.key === 'Enter' && currentQ.trim() && matches.length > 0) {
        e.preventDefault()
        e.stopImmediatePropagation()
        playActiveMatch()
        return
      }
      if (
        currentQ.trim() &&
        matches.length > 0 &&
        (e.key === 'Tab' || e.key === 'ArrowDown' || e.key === 'ArrowRight')
      ) {
        e.preventDefault()
        e.stopImmediatePropagation()
        setActiveMatchPos((p) => (p + 1) % matches.length)
        return
      }
      if (
        currentQ.trim() &&
        matches.length > 0 &&
        (e.key === 'ArrowUp' || e.key === 'ArrowLeft')
      ) {
        e.preventDefault()
        e.stopImmediatePropagation()
        setActiveMatchPos((p) => (p - 1 + matches.length) % matches.length)
        return
      }
      if (e.key.length === 1) {
        if (e.key === ' ' && !currentQ) return
        e.preventDefault()
        e.stopImmediatePropagation()
        setQuery((q) => (q.length >= 64 ? q : q + e.key))
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [isVisible, playActiveMatch])

  useEffect(() => {
    setActiveMatchPos(0)
  }, [query])

  // Glide the camera to the active match (and select it) when the query/selection changes.
  useEffect(() => {
    if (!query.trim() || activeMatchIdx === null) return
    const track = orderedTracks[activeMatchIdx]
    if (!track) return
    setSelectedTrackKey(favoriteTrackKey(track))
    const loc = locationForTrackIndex(activeMatchIdx, isFloatingMode, cellSize, macroW, macroH)
    if (loc) glideCameraTo(loc.cx, loc.cy, 0.16)
  }, [activeMatchIdx, query, orderedTracks, isFloatingMode, cellSize, macroW, macroH, glideCameraTo])

  // Visible macro-blocks (bounded DOM, like album wall)
  const visibleBlocks = useMemo(() => {
    const blocks: Array<{ tx: number; ty: number }> = []
    const seen = new Set<string>()
    for (let ty = macroRange.minTy; ty <= macroRange.maxTy; ty++) {
      for (let tx = macroRange.minTx; tx <= macroRange.maxTx; tx++) {
        const key = `${tx}:${ty}`
        seen.add(key)
        blocks.push({ tx, ty })
      }
    }
    for (const [tx, ty] of [[0, 0], [-1, 0], [1, 0]] as const) {
      const key = `${tx}:${ty}`
      if (!seen.has(key)) {
        seen.add(key)
        blocks.push({ tx, ty })
      }
    }
    return blocks
  }, [macroRange])

  // Search overlay (deliberate search across all connected sources, with "add to wall")
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setSearchOpen(false)
      }
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [])

  useEffect(() => {
    const q = searchQuery.trim()
    if (!isVisible || q.length < 2 || !window.vinylAPI) {
      setSearchResults([])
      setSearchingRemote(false)
      return
    }
    let cancelled = false
    setSearchingRemote(true)
    const timer = window.setTimeout(async () => {
      try {
        const st = useAppStore.getState()
        const connected = getConnectedSearchSources({
          authStatuses: st.authStatuses,
          localFolders: st.localFolders,
          disabledSources: st.settings.disabledSources
        })
        const res = await window.vinylAPI!.search('all', q, connected)
        if (cancelled) return
        setSearchResults(Array.isArray(res?.tracks) ? res.tracks.slice(0, 40) : [])
      } catch {
        if (!cancelled) setSearchResults([])
      } finally {
        if (!cancelled) setSearchingRemote(false)
      }
    }, 300)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [searchQuery, isVisible])

  const handleShuffleWall = () => {
    manualInteractUntilRef.current = performance.now() + 1000
    setLayoutSeed((s) => s + 1)
    setSelectedTrackKey(null)
    setIsShuffling(true)
    if (shuffleTimerRef.current) window.clearTimeout(shuffleTimerRef.current)
    shuffleTimerRef.current = window.setTimeout(() => setIsShuffling(false), 520)
    glideCameraTo(3.5 * cellSize, 2.5 * cellSize, 0.16)
  }

  const handleRandomTrack = () => {
    const list = orderedTracksRef.current
    if (list.length === 0) return
    const idx = Math.floor(Math.random() * list.length)
    const track = list[idx]
    setSelectedTrackKey(favoriteTrackKey(track))
    void playTrackList(list, idx, false)
  }

  const handleMiniCardClick = () => {
    if (currentTrack) {
      openPlayerView()
      return
    }
    glideCameraTo(3.5 * cellSize, 2.5 * cellSize, 0.16)
  }

  const accent = playerPalette.accent || '#e4c997'
  const loadingAll = allTracksBySource.all === undefined
  const hudHasQuery = Boolean(query.trim())

  return (
    <section
      className={`collage-scene track-wall-scene-v2 ${cursorHidden ? 'is-cursor-hidden' : ''} ${
        hudHasQuery ? 'is-wall-searching' : ''
      }`}
      style={{ '--collage-accent': accent } as React.CSSProperties}
      onPointerMove={resetCursorIdleTimer}
      onPointerDown={resetCursorIdleTimer}
      onWheel={resetCursorIdleTimer}
      onPointerLeave={() => {
        if (cursorTimerRef.current !== null) {
          window.clearTimeout(cursorTimerRef.current)
          cursorTimerRef.current = null
        }
        setCursorHidden(false)
      }}
    >
      {/* Top-right in-wall search + random track button */}
      <div
        ref={searchWrapRef}
        className="collage-top-toolbar track-wall-toolbar collage-interactive-ctrl"
      >
        <div className={`collage-search-pill ${searchOpen ? 'focused' : ''}`}>
          <Search size={14} className="collage-search-icon" />
          <input
            type="text"
            className="collage-search-input"
            placeholder={__t("Find a track or album...")}
            value={searchQuery}
            onFocus={() => setSearchOpen(true)}
            onChange={(e) => {
              setSearchQuery(e.target.value)
              setSearchOpen(true)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                ;(e.nativeEvent as KeyboardEvent).stopImmediatePropagation?.()
                if (searchQuery) setSearchQuery('')
                else setSearchOpen(false)
                ;(e.currentTarget as HTMLInputElement).blur()
              } else if (e.key === 'Enter' && searchResults.length > 0) {
                e.preventDefault()
                e.stopPropagation()
                void playTrackList([searchResults[0]], 0, false)
              }
            }}
          />
          {searchQuery && (
            <button
              type="button"
              className="collage-search-clear"
              onClick={() => {
                setSearchQuery('')
                setSearchResults([])
              }}
              title={__t("Clear")}
              aria-label={__t("Clear")}
            >
              <X size={13} />
            </button>
          )}
        </div>

        <button
          type="button"
          className="collage-random-btn"
          onClick={handleRandomTrack}
          disabled={orderedTracks.length === 0}
          title={__t("Pick a random track")}
        >
          <Dices size={15} />
          <span>{__t("Random track")}</span>
        </button>

        {searchOpen && searchQuery.trim().length >= 2 && (
          <div className="collage-search-dropdown track-wall-search-dropdown">
            {searchingRemote && searchResults.length === 0 ? (
              <div className="collage-search-empty">
                <Loader2 size={14} className="spin-icon" /> {__t("Searching music...")}
              </div>
            ) : searchResults.length === 0 ? (
              <div className="collage-search-empty">{__t("Nothing found")}</div>
            ) : (
              searchResults.map((t) => {
                const key = favoriteTrackKey(t)
                const inLibrary = libraryKeys.has(key)
                const pinned = wallKeys.has(key)
                return (
                  <div
                    key={key}
                    className="collage-search-item track-wall-search-item"
                    role="button"
                    tabIndex={0}
                    onClick={() => void playTrackList([t], 0, false)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void playTrackList([t], 0, false)
                    }}
                  >
                    <div className="collage-search-thumb">
                      <CoverArt src={t.coverUrl} alt={t.title} thumb />
                    </div>
                    <div className="collage-search-meta">
                      <div className="collage-search-title">{t.title}</div>
                      <div className="collage-search-sub">{t.artist}</div>
                    </div>
                    {inLibrary ? (
                      <span className="track-wall-added-pill" title={__t("Already on the wall")}>
                        <Check size={12} />
                        <span>{__t("On wall")}</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className={`track-wall-add-btn ${pinned ? 'is-on' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void toggleWallTrack(t)
                        }}
                        title={pinned ? __t("Remove from wall") : __t("Add to wall")}
                      >
                        {pinned ? <Check size={13} /> : <Plus size={13} />}
                        <span>{pinned ? __t("On wall") : __t("Add to wall")}</span>
                      </button>
                    )}
                  </div>
                )
              })
            )}
          </div>
        )}
      </div>

      {/* Typing HUD (same glass pill as before, now over the bento wall) */}
      {hudHasQuery && (
        <div className="track-wall-query-hud">
          <Search size={14} />
          <span className="track-wall-query-text">{query}</span>
          {/[\u0400-\u04FF]/i.test(query) && layoutLatin(query) !== query && (
            <span className="track-wall-query-latin">{layoutLatin(query)}</span>
          )}
          <span className={`track-wall-query-count ${matchIndices.length === 0 ? 'is-empty' : ''}`}>
            {matchIndices.length > 0
              ? `${Math.max(1, activeMatchPos + 1)} / ${matchIndices.length}`
              : __t("Nothing found")}
          </span>
          <span className="track-wall-query-hint">
            {matchIndices.length > 0
              ? __t("Enter — play · Tab — next · Esc — clear")
              : __t("Esc — clear")}
          </span>
        </div>
      )}

      {!hudHasQuery && orderedTracks.length > 0 && (
        <div className="track-wall-hint">
          <span>{__t("Start typing to find a song on the wall")}</span>
          <span className="track-wall-hint-dot" />
          <span>{__t("Drag to move around")}</span>
        </div>
      )}

      {orderedTracks.length === 0 ? (
        <div className="collage-empty">
          {loadingAll ? (
            <>
              <Loader2 size={26} className="spin-icon" />
              <span>{__t("Collecting songs for the wall...")}</span>
            </>
          ) : (
            <>
              <span>{__t("There are no songs on the wall yet")}</span>
              <span className="track-wall-empty-sub">
                {__t(
                  "Connect a source or find songs with the search in the top-right corner and add them to the wall."
                )}
              </span>
            </>
          )}
        </div>
      ) : (
        <div
          ref={viewportRef}
          className={`collage-infinite-viewport ${isDragging ? 'is-dragging' : ''} ${
            isFloatingMode && !hudHasQuery ? 'has-floating-layer' : ''
          }`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endPointerDrag}
          onPointerCancel={endPointerDrag}
          onWheel={handleWheel}
        >
          <div className="collage-shuffle-stage">
            <div ref={worldRef} className="collage-world-layer">
              {visibleBlocks.map(({ tx, ty }) => (
                <TrackMacroBlock
                  key={`${tx}:${ty}`}
                  tx={tx}
                  ty={ty}
                  cellSize={cellSize}
                  macroW={macroW}
                  macroH={macroH}
                  tracks={orderedTracks}
                  layoutSeed={layoutSeed}
                  spotlightTrack={!isFloatingMode && tx === 0 && ty === 0 ? spotlightTrack : null}
                  hasFloatingSpotlight={isFloatingMode}
                  selectedTrackKey={selectedTrackKey}
                  matchKeys={matchKeySet}
                  currentKey={currentKey}
                  isPlaying={isPlaying}
                  isFocusPulsing={!isFloatingMode && tx === 0 && ty === 0 && isFocusPulsing}
                  dragMovedRef={dragMovedRef}
                  onPlayTrack={handlePlayTrack}
                  onSelectHero={handleSelectHero}
                  onPlayHero={() => handlePlayHero(worldRef.current as HTMLElement)}
                />
              ))}
            </div>
          </div>
          <div className="collage-dof-vignette" aria-hidden="true" />
        </div>
      )}

      {/* Floating elevated now-playing card (hidden while typing so matched tiles stay visible) */}
      {isFloatingMode && !hudHasQuery && currentTrack && orderedTracks.length > 0 && (
        <div className="collage-floating-spotlight-layer" aria-label={__t("Playing suspended layer")}>
          <TrackHeroCard
            floating
            fallbackTrack={currentTrack}
            width={Math.max(300, Math.round(cellSize * 3 - 8))}
            height={Math.max(300, Math.round(cellSize * 3 - 8))}
            isFocusPulsing={isFocusPulsing}
            onSingleClick={handleSelectHero}
            onDoubleClick={() => openPlayerView()}
            dragMovedRef={dragMovedRef}
          />
        </div>
      )}

      {/* Bottom-left mini now-playing card (same placement/glass as album wall) */}
      {spotlightTrack && (
        <button
          type="button"
          className="collage-mini-np collage-interactive-ctrl"
          onClick={handleMiniCardClick}
          title={
            currentTrack
              ? __t("Focus on the current album / enter the full vinyl playback page")
              : __t("Focus on the track wall")
          }
        >
          <div className="collage-mini-cover">
            <CoverArt
              src={currentTrack?.coverUrl ?? spotlightTrack.coverUrl}
              alt={currentTrack?.title ?? spotlightTrack.title}
              thumb
            />
          </div>
          <div className="collage-mini-meta">
            <div className="collage-mini-eyebrow">
              {currentTrack ? __t("Now playing") : __t("Track wall")}
            </div>
            <div className="collage-mini-title">
              {currentTrack?.title ?? spotlightTrack.title}
            </div>
            <div className="collage-mini-artist">
              {currentTrack?.artist ?? spotlightTrack.artist}
            </div>
          </div>
        </button>
      )}

      {/* Bottom-right re-shuffle the wall (same FAB as album wall) */}
      <div className="collage-fab-stack">
        <button
          type="button"
          className={`collage-fab-btn collage-shuffle-fab collage-interactive-ctrl ${
            isShuffling ? 'is-shuffling' : ''
          }`}
          onClick={handleShuffleWall}
          disabled={isShuffling || orderedTracks.length === 0}
          title={__t("Re-shuffle the wall")}
          aria-label={__t("Re-shuffle the wall")}
        >
          <Shuffle size={16} />
        </button>
      </div>
    </section>
  )
}

void SPIRAL_INDEX_MAP
void hueForKey
