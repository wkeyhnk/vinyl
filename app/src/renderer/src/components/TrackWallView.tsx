import { t as __t, tTpl as __tTpl } from '../i18n'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Heart,
  LayoutGrid,
  Loader2,
  Pause,
  Play,
  Plus,
  Search,
  X
} from 'lucide-react'
import type { Track } from '../../../shared/types'
import { getConnectedSearchSources } from '../../../shared/searchFilter'
import { layoutLatin, matchesQuery, normalizeSearch } from '../../../shared/wallSearch'
import { favoriteTrackKey, useAppStore } from '../store/useAppStore'
import { CoverArt } from './CoverArt'

const PAD_X = 34
const PAD_TOP = 84
const PAD_BOTTOM = 190
const GAP = 10
const MIN_TILE = 116

function hashKey(input: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h >>> 0
}

function hueForKey(key: string): number {
  return hashKey(key) % 360
}

interface TrackWallViewProps {
  isVisible?: boolean
}

export const TrackWallView: React.FC<TrackWallViewProps> = ({ isVisible = true }) => {
  const allTracksBySource = useAppStore((s) => s.allTracksBySource)
  const activeSource = useAppStore((s) => s.activeSource)
  const loadingAll = useAppStore((s) => Boolean(s.allTracksLoadingBySource.all))
  const loadAllTracks = useAppStore((s) => s.loadAllTracks)
  const wallTracks = useAppStore((s) => s.wallTracks)
  const wallKeys = useAppStore((s) => s.wallKeys)
  const toggleWallTrack = useAppStore((s) => s.toggleWallTrack)
  const favoriteKeys = useAppStore((s) => s.favoriteKeys)
  const toggleLikeTrack = useAppStore((s) => s.toggleLikeTrack)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const playTrackList = useAppStore((s) => s.playTrackList)

  const [query, setQuery] = useState('')
  const [activeMatchPos, setActiveMatchPos] = useState(0)
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportW, setViewportW] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1280))
  const [viewportH, setViewportH] = useState(() => (typeof window !== 'undefined' ? window.innerHeight : 800))

  const [searchQuery, setSearchQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchResults, setSearchResults] = useState<Track[]>([])
  const [searchingRemote, setSearchingRemote] = useState(false)
  const [searchInputFocused, setSearchInputFocused] = useState(false)

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const searchWrapRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef({
    active: false,
    pointerId: -1,
    startY: 0,
    startTop: 0,
    moved: false
  })
  const suppressClickRef = useRef(false)

  useEffect(() => {
    if (!isVisible) return
    void loadAllTracks('all', false)
  }, [isVisible, loadAllTracks])

  const libraryTracks = useMemo(() => {
    return allTracksBySource.all ?? allTracksBySource[activeSource] ?? []
  }, [allTracksBySource, activeSource])

  const libraryKeys = useMemo(
    () => new Set(libraryTracks.map((t) => favoriteTrackKey(t))),
    [libraryTracks]
  )

  // Wall = whole available library (mixed deterministically so one album's covers
  // do not sit in a monotonous block) + tracks manually pinned from wall search.
  const wallList = useMemo(() => {
    const map = new Map<string, Track>()
    for (const t of libraryTracks) map.set(favoriteTrackKey(t), t)
    for (const t of wallTracks) map.set(favoriteTrackKey(t), t)
    const list = Array.from(map.values())
    list.sort((a, b) => {
      const ha = hashKey(favoriteTrackKey(a))
      const hb = hashKey(favoriteTrackKey(b))
      return ha - hb
    })
    return list
  }, [libraryTracks, wallTracks])

  const searchIndex = useMemo(
    () =>
      wallList.map((t) =>
        normalizeSearch(`${t.title} ${t.artist} ${t.albumTitle} ${t.year ?? ''}`)
      ),
    [wallList]
  )

  // Type-to-find, Dota hero-pick style: matched covers rise & glow, the rest dim.
  const matchIndices = useMemo(() => {
    const q = query.trim()
    if (!q) return [] as number[]
    const found: Array<{ idx: number; score: number; title: string }> = []
    for (let i = 0; i < wallList.length; i++) {
      const res = matchesQuery(searchIndex[i] ?? '', q)
      if (res.ok) found.push({ idx: i, score: res.score, title: wallList[i].title })
    }
    found.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'ru'))
    return found.map((f) => f.idx)
  }, [query, wallList, searchIndex])

  useEffect(() => {
    setActiveMatchPos(0)
  }, [query])

  const matchIndexSet = useMemo(() => new Set(matchIndices), [matchIndices])
  const activeMatchIdx =
    matchIndices.length > 0
      ? matchIndices[Math.max(0, Math.min(matchIndices.length - 1, activeMatchPos))]
      : null

  // Current/last selected card for spotlight preview.
  const spotIdx = useMemo(() => {
    if (activeMatchIdx !== null) return activeMatchIdx
    if (hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < wallList.length) return hoveredIdx
    if (currentTrack) {
      const idx = wallList.findIndex(
        (t) => t.source === currentTrack.source && t.id === currentTrack.id
      )
      if (idx >= 0) return idx
    }
    return wallList.length > 0 ? 0 : null
  }, [activeMatchIdx, hoveredIdx, currentTrack, wallList])

  const spotTrack = spotIdx !== null ? wallList[spotIdx] ?? null : null
  const spotIsCurrent =
    Boolean(spotTrack && currentTrack && spotTrack.id === currentTrack.id && spotTrack.source === currentTrack.source)
  const spotIsPlaying = spotIsCurrent && isPlaying

  // Responsive tiled grid
  const { cols, tileSize, rowH } = useMemo(() => {
    const usable = Math.max(320, viewportW - PAD_X * 2)
    const c = Math.max(4, Math.min(13, Math.floor((usable + GAP) / (MIN_TILE + GAP))))
    const size = Math.max(78, Math.floor((usable - GAP * (c - 1)) / c))
    return { cols: c, tileSize: size, rowH: size + GAP }
  }, [viewportW])

  const totalRows = Math.ceil(wallList.length / cols)
  const contentHeight = PAD_TOP + totalRows * rowH + PAD_BOTTOM
  const firstRow = Math.max(0, Math.floor((scrollTop - PAD_TOP) / rowH) - 2)
  const lastRow = Math.min(totalRows, Math.ceil((scrollTop + viewportH - PAD_TOP) / rowH) + 2)

  const visibleTiles: Array<{ idx: number; row: number; col: number; track: Track }> = []
  for (let r = firstRow; r < lastRow; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c
      if (idx >= wallList.length) break
      visibleTiles.push({ idx, row: r, col: c, track: wallList[idx] })
    }
  }

  const scrollToIdx = useCallback(
    (idx: number, smooth = true) => {
      const el = scrollRef.current
      if (!el) return
      const row = Math.floor(idx / cols)
      const targetTop = PAD_TOP + row * rowH - el.clientHeight * 0.34
      if (Math.abs(el.scrollTop - targetTop) < 24) return
      el.scrollTo({ top: Math.max(0, targetTop), behavior: smooth ? 'smooth' : 'auto' })
    },
    [cols, rowH]
  )

  // Keyboard typing search
  const stateRef = useRef({
    matchIndices,
    activeMatchPos,
    wallList,
    cols,
    rowH,
    query
  })
  stateRef.current = { matchIndices, activeMatchPos, wallList, cols, rowH, query }

  const playIdx = useCallback(
    (idx: number) => {
      const list = stateRef.current.wallList
      const t = list[idx]
      if (!t) return
      const cur = useAppStore.getState().currentTrack
      if (cur?.id === t.id && cur?.source === t.source) {
        void togglePlayPause()
        return
      }
      void playTrackList(list, idx, false)
    },
    [playTrackList, togglePlayPause]
  )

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
      const {
        matchIndices: matches,
        activeMatchPos: pos,
        wallList: list
      } = stateRef.current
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
        const idx = matches[Math.max(0, Math.min(matches.length - 1, pos))]
        if (idx !== undefined) playIdx(idx)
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
        // Allow the normal Space play/pause shortcut while there is no typed query.
        if (e.key === ' ' && !currentQ) return
        e.preventDefault()
        e.stopImmediatePropagation()
        setQuery((q) => (q.length >= 64 ? q : q + e.key))
        return
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [isVisible, playIdx])

  // Keep the active match visible when cycling through results.
  useEffect(() => {
    if (!query.trim() || activeMatchIdx === null) return
    scrollToIdx(activeMatchIdx, true)
  }, [activeMatchIdx, query, scrollToIdx])

  // Resize observation
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const sync = () => {
      setViewportW(el.clientWidth || window.innerWidth)
      setViewportH(el.clientHeight || window.innerHeight)
    }
    sync()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    return () => ro.disconnect()
  }, [isVisible])

  // Close top-right search dropdown on outside click
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setSearchOpen(false)
      }
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [])

  // Deliberate hybrid search in the wall's top-right glass search field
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

  const onTileClick = (idx: number, track: Track) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    const cur = useAppStore.getState().currentTrack
    if (cur?.id === track.id && cur?.source === track.source) {
      void togglePlayPause()
    } else {
      void playTrackList(wallList, idx, false)
    }
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    if (target.closest('button, input')) return
    const el = scrollRef.current
    if (!el) return
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startY: e.clientY,
      startTop: el.scrollTop,
      moved: false
    }
    suppressClickRef.current = false
    try {
      el.setPointerCapture(e.pointerId)
    } catch {
      // ignore
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag.active || drag.pointerId !== e.pointerId) return
    const el = scrollRef.current
    if (!el) return
    const dy = e.clientY - drag.startY
    if (!drag.moved && Math.abs(dy) > 5) drag.moved = true
    if (drag.moved) {
      suppressClickRef.current = true
      el.scrollTop = drag.startTop - dy
    }
  }

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag.active) return
    drag.active = false
    try {
      scrollRef.current?.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    if (drag.moved) {
      window.setTimeout(() => {
        suppressClickRef.current = false
      }, 80)
    }
  }

  const showHint = !query.trim()
  const queryNormalized = normalizeSearch(query)
  const layoutNormalized = normalizeSearch(layoutLatin(query))
  const queryHasCyrillic = /[а-яё]/i.test(query)
  return (
    <section
      className="track-wall-scene"
      style={
        {
          '--track-wall-cols': cols,
          '--track-wall-tile': `${tileSize}px`
        } as React.CSSProperties
      }
    >
      <div className="track-wall-aurora" aria-hidden="true" />

      {/* Top-right Liquid Glass search: deliberately add any song to the wall */}
      <div ref={searchWrapRef} className="track-wall-search-wrap">
        <div className={`track-wall-search ${searchOpen || searchInputFocused ? 'is-focused' : ''}`}>
          <Search size={15} className="track-wall-search-icon" />
          <input
            type="text"
            value={searchQuery}
            placeholder={__t("Find a song for the wall...")}
            aria-label={__t("Search songs for the wall")}
            spellCheck={false}
            onFocus={() => {
              setSearchInputFocused(true)
              setSearchOpen(true)
            }}
            onBlur={() => setSearchInputFocused(false)}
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
          {searchQuery ? (
            <button
              type="button"
              className="track-wall-search-clear"
              onClick={() => {
                setSearchQuery('')
                setSearchResults([])
              }}
              title={__t("Clear")}
              aria-label={__t("Clear")}
            >
              <X size={14} />
            </button>
          ) : null}
        </div>

        {searchOpen && searchQuery.trim().length >= 2 && (
          <div className="track-wall-search-dropdown">
            {searchingRemote && searchResults.length === 0 ? (
              <div className="track-wall-search-empty">
                <Loader2 size={15} className="spin-icon" />
                <span>{__t("Searching music...")}</span>
              </div>
            ) : searchResults.length === 0 ? (
              <div className="track-wall-search-empty">{__t("Nothing found")}</div>
            ) : (
              searchResults.map((t) => {
                const key = favoriteTrackKey(t)
                const inLibrary = libraryKeys.has(key)
                const pinned = wallKeys.has(key)
                return (
                  <div
                    key={key}
                    className="track-wall-search-item"
                    role="button"
                    tabIndex={0}
                    onClick={() => void playTrackList([t], 0, false)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void playTrackList([t], 0, false)
                    }}
                  >
                    <div className="track-wall-search-thumb">
                      <CoverArt src={t.coverUrl} alt={t.title} thumb />
                    </div>
                    <div className="track-wall-search-meta">
                      <div className="track-wall-search-title">{t.title}</div>
                      <div className="track-wall-search-sub">{t.artist}</div>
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

      {/* Dota-style typing HUD */}
      {query.trim() && (
        <div className="track-wall-query-hud">
          <Search size={14} />
          <span className="track-wall-query-text">{query}</span>
          {layoutNormalized !== queryNormalized && queryHasCyrillic && (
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

      {showHint && wallList.length > 0 && (
        <div className="track-wall-hint">
          <span>{__t("Start typing to find a song on the wall")}</span>
          <span className="track-wall-hint-dot" />
          <span>{__t("Drag to move around")}</span>
        </div>
      )}

      <div
        ref={scrollRef}
        className={`track-wall-viewport ${dragRef.current.active ? 'is-dragging' : ''}`}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {wallList.length === 0 ? (
          <div className="track-wall-empty">
            {(loadingAll || allTracksBySource.all === undefined) && (
              <Loader2 size={24} className="spin-icon" />
            )}
            <LayoutGrid size={34} strokeWidth={1.4} />
            <div className="track-wall-empty-title">
              {loadingAll || allTracksBySource.all === undefined
                ? __t("Collecting songs for the wall...")
                : __t("There are no songs on the wall yet")}
            </div>
            <div className="track-wall-empty-sub">
              {__t("Connect a source or find songs with the search in the top-right corner and add them to the wall.")}
            </div>
          </div>
        ) : (
          <div className="track-wall-canvas" style={{ height: contentHeight }}>
            {visibleTiles.map(({ idx, row, col, track }) => {
              const key = favoriteTrackKey(track)
              const matched = !query.trim() || matchIndexSet.has(idx)
              const isMatch = Boolean(query.trim()) && matched
              const dimmed = Boolean(query.trim()) && !matched
              const isSelected = activeMatchIdx === idx
              const isCurrent =
                currentTrack?.id === track.id && currentTrack?.source === track.source
              const isPlayingTile = isCurrent && isPlaying
              const hue = hueForKey(key)
              return (
                <button
                  type="button"
                  key={key}
                  className={`track-wall-tile ${isMatch ? 'is-match' : ''} ${
                    isSelected ? 'is-selected' : ''
                  } ${dimmed ? 'is-dim' : ''} ${isCurrent ? 'is-current' : ''}`}
                  style={
                    {
                      left: PAD_X + col * (tileSize + GAP),
                      top: PAD_TOP + row * rowH,
                      width: tileSize,
                      height: tileSize,
                      '--tile-hue': hue,
                      animationDelay: `${(hashKey(key) % 40) * -0.12}s`
                    } as React.CSSProperties
                  }
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx((cur) => (cur === idx ? null : cur))}
                  onClick={() => onTileClick(idx, track)}
                  onDoubleClick={() => void playTrackList(wallList, idx, true)}
                  title=""
                  aria-label={track.title + ' — ' + track.artist}
                >
                  <span className="track-wall-tile-art">
                    <CoverArt src={track.coverUrl} alt={track.title} thumb />
                  </span>
                  <span className="track-wall-tile-accent" aria-hidden="true" />
                  <span className="track-wall-tile-vinyl" aria-hidden="true" />
                  {isCurrent && (
                    <span className="track-wall-tile-playing" aria-hidden="true">
                      {isPlayingTile ? (
                        <span className="track-wall-eq">
                          <i />
                          <i />
                          <i />
                        </span>
                      ) : (
                        <Pause size={11} />
                      )}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Spotlight of hovered / highlighted / playing track */}
      {spotTrack && (
        <div className="track-wall-spotlight">
          <div className="track-wall-spotlight-cover">
            <CoverArt src={spotTrack.coverUrl} alt={spotTrack.title} thumb />
          </div>
          <div className="track-wall-spotlight-meta">
            <div className="track-wall-spotlight-title">{spotTrack.title}</div>
            <div className="track-wall-spotlight-sub">
              {spotTrack.artist}
              {spotTrack.albumTitle && spotTrack.albumTitle !== 'Unknown album'
                ? ` · ${spotTrack.albumTitle}`
                : ''}
            </div>
          </div>
          <div className="track-wall-spotlight-actions">
            <button
              type="button"
              className="track-wall-spot-btn primary"
              onClick={() => {
                if (spotIsCurrent) void togglePlayPause()
                else if (spotIdx !== null) playIdx(spotIdx)
              }}
              title={spotIsPlaying ? __t("Pause") : __t("Listen")}
              aria-label={spotIsPlaying ? __t("Pause") : __t("Listen")}
            >
              {spotIsPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
            </button>
            <button
              type="button"
              className={`track-wall-spot-btn ${favoriteKeys.has(favoriteTrackKey(spotTrack)) ? 'is-liked' : ''}`}
              onClick={() => void toggleLikeTrack(spotTrack)}
              title={
                favoriteKeys.has(favoriteTrackKey(spotTrack))
                  ? __t("Remove from Favorites")
                  : __t("Add to Favorites")
              }
              aria-label={
                favoriteKeys.has(favoriteTrackKey(spotTrack))
                  ? __t("Remove from Favorites")
                  : __t("Add to Favorites")
              }
            >
              <Heart
                size={15}
                fill={favoriteKeys.has(favoriteTrackKey(spotTrack)) ? 'currentColor' : 'none'}
              />
            </button>
            {!libraryKeys.has(favoriteTrackKey(spotTrack)) && (
              <button
                type="button"
                className="track-wall-spot-btn"
                onClick={() => void toggleWallTrack(spotTrack)}
                title={
                  wallKeys.has(favoriteTrackKey(spotTrack))
                    ? __t("Remove from wall")
                    : __t("Add to wall")
                }
                aria-label={
                  wallKeys.has(favoriteTrackKey(spotTrack))
                    ? __t("Remove from wall")
                    : __t("Add to wall")
                }
              >
                {wallKeys.has(favoriteTrackKey(spotTrack)) ? (
                  <Check size={15} />
                ) : (
                  <Plus size={15} />
                )}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
