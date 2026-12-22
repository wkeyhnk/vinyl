import { t as __t, tTpl as __tTpl } from '../i18n'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Heart,
  LayoutGrid,
  Loader2,
  Music2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  X
} from 'lucide-react'
import type { Track } from '../../../shared/types'
import { getConnectedSearchSources } from '../../../shared/searchFilter'
import { favoriteTrackKey, useAppStore } from '../store/useAppStore'
import { CoverArt } from './CoverArt'

const ROW_HEIGHT = 58

const SOURCE_LABEL: Record<string, string> = {
  local: 'Local',
  yandex: 'Яндекс',
  youtube: 'YouTube',
  spotify: 'Spotify',
  soundcloud: 'SoundCloud',
  vk: 'VK',
  custom: 'Custom'
}

function formatDuration(sec: number): string {
  if (!sec || !Number.isFinite(sec)) return ''
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

function shuffleCopy(list: Track[]): Track[] {
  const copy = [...list]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const tmp = copy[i]
    copy[i] = copy[j]
    copy[j] = tmp
  }
  return copy
}

interface AllTracksViewProps {
  isActive: boolean
}

export const AllTracksView: React.FC<AllTracksViewProps> = ({ isActive }) => {
  const activeSource = useAppStore((s) => s.activeSource)
  const libraryTracks = useAppStore((s) => s.allTracksBySource[s.activeSource])
  const loading = useAppStore((s) => Boolean(s.allTracksLoadingBySource[s.activeSource]))
  const loadAllTracks = useAppStore((s) => s.loadAllTracks)
  const favoriteKeys = useAppStore((s) => s.favoriteKeys)
  const toggleLikeTrack = useAppStore((s) => s.toggleLikeTrack)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const playTrackList = useAppStore((s) => s.playTrackList)
  const openTrackMenu = useAppStore((s) => s.openTrackMenu)
  const openCollageView = useAppStore((s) => s.openCollageView)
  const shuffle = useAppStore((s) => s.shuffle)
  const toggleShuffle = useAppStore((s) => s.toggleShuffle)

  const [query, setQuery] = useState('')
  const [remoteTracks, setRemoteTracks] = useState<Track[] | null>(null)
  const [remoteQuery, setRemoteQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [onlyFavorites, setOnlyFavorites] = useState(false)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportH, setViewportH] = useState(620)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!isActive) return
    void loadAllTracks(activeSource, false)
  }, [isActive, activeSource, loadAllTracks])

  useEffect(() => {
    setQuery('')
    setRemoteTracks(null)
    setRemoteQuery('')
    setScrollTop(0)
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [activeSource])

  // Hybrid search across connected sources, debounced while typing.
  useEffect(() => {
    const q = query.trim()
    if (!isActive || q.length < 2 || !window.vinylAPI) {
      setSearching(false)
      setRemoteTracks(null)
      setRemoteQuery('')
      return
    }
    let cancelled = false
    setSearching(true)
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
        setRemoteTracks(Array.isArray(res?.tracks) ? res.tracks : [])
        setRemoteQuery(q)
      } catch {
        if (cancelled) return
        setRemoteTracks(null)
        setRemoteQuery('')
      } finally {
        if (!cancelled) setSearching(false)
      }
    }, 320)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [query, isActive])

  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      setViewportH(el.clientHeight || 620)
    })
    ro.observe(el)
    setViewportH(el.clientHeight || 620)
    return () => ro.disconnect()
  }, [])

  const trimmedQuery = query.trim()
  const usingRemote = trimmedQuery.length >= 2 && remoteTracks !== null && remoteQuery === trimmedQuery
  const baseList: Track[] = useMemo(() => {
    if (trimmedQuery.length >= 2 && remoteTracks !== null && remoteQuery === trimmedQuery) {
      return remoteTracks
    }
    const lib = libraryTracks ?? []
    if (!trimmedQuery) return lib
    const q = trimmedQuery.toLowerCase()
    return lib.filter((t) =>
      `${t.title} ${t.artist} ${t.albumTitle}`.toLowerCase().includes(q)
    )
  }, [libraryTracks, remoteTracks, remoteQuery, trimmedQuery])

  const list: Track[] = useMemo(() => {
    if (!onlyFavorites) return baseList
    return baseList.filter((t) => favoriteKeys.has(favoriteTrackKey(t)))
  }, [baseList, favoriteKeys, onlyFavorites])

  const totalHeight = list.length * ROW_HEIGHT
  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 4)
  const endIdx = Math.min(
    list.length,
    Math.ceil((scrollTop + viewportH) / ROW_HEIGHT) + 6
  )
  const visibleRows = list.slice(startIdx, endIdx)

  const loaded = libraryTracks !== undefined
  const pendingList = loading && !loaded && !usingRemote

  const playRow = useCallback(
    (track: Track, idx: number) => {
      const cur = useAppStore.getState().currentTrack
      if (cur?.id === track.id && cur?.source === track.source) {
        void togglePlayPause()
        return
      }
      void playTrackList(list, idx, false)
    },
    [list, playTrackList, togglePlayPause]
  )

  const handlePlayAll = () => {
    if (list.length === 0) return
    void playTrackList(list, 0, false)
  }

  const handleShuffle = () => {
    if (list.length === 0) return
    if (!shuffle) toggleShuffle()
    void playTrackList(shuffleCopy(list), 0, false)
  }

  const isRemoteActive = usingRemote || (trimmedQuery.length >= 2 && searching)
  return (
    <div className="all-tracks-view" data-glass-surface="true">
      <div className="all-tracks-shell">
        <div className="all-tracks-toolbar liquid-glass-panel">
          <div className="all-tracks-heading">
            <span className="all-tracks-kicker">{__t("Your music")}</span>
            <div className="all-tracks-title-row">
              <h2>{__t("All songs")}</h2>
              <span className="all-tracks-count">
                {searching && trimmedQuery.length >= 2
                  ? __t("Searching...")
                  : __tTpl("{0} tracks", [list.length])}
              </span>
            </div>
          </div>

          <div className="all-tracks-search">
            <Search size={15} className="all-tracks-search-icon" />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                if (scrollRef.current) scrollRef.current.scrollTop = 0
                setScrollTop(0)
              }}
              placeholder={__t("Search in all songs and across connected sources...")}
              aria-label={__t("Search songs")}
              spellCheck={false}
            />
            {query && (
              <button
                type="button"
                className="all-tracks-search-clear"
                onClick={() => {
                  setQuery('')
                  setRemoteTracks(null)
                  setRemoteQuery('')
                }}
                title={__t("Clear")}
                aria-label={__t("Clear")}
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="all-tracks-actions">
            <button
              type="button"
              className="all-tracks-pill primary"
              onClick={handlePlayAll}
              disabled={list.length === 0}
            >
              {currentTrack && isPlaying && list.some((t) => t.id === currentTrack.id && t.source === currentTrack.source) ? (
                <Pause size={14} fill="currentColor" />
              ) : (
                <Play size={14} fill="currentColor" />
              )}
              <span>{__t("Listen")}</span>
            </button>
            <button
              type="button"
              className={`all-tracks-pill ${shuffle ? 'is-active' : ''}`}
              onClick={handleShuffle}
              disabled={list.length === 0}
              title={__t("Shuffle all songs")}
            >
              <Shuffle size={14} />
              <span>{__t("Shuffle")}</span>
            </button>
            <button
              type="button"
              className={`all-tracks-pill ${onlyFavorites ? 'is-active' : ''}`}
              onClick={() => {
                setOnlyFavorites((v) => !v)
                if (scrollRef.current) scrollRef.current.scrollTop = 0
                setScrollTop(0)
              }}
              title={__t("Only favorites")}
              aria-pressed={onlyFavorites}
            >
              <Heart size={14} fill={onlyFavorites ? 'currentColor' : 'none'} />
              <span>{__t("Favorites")}</span>
            </button>
            <button
              type="button"
              className="all-tracks-pill"
              onClick={() => void loadAllTracks(activeSource, true)}
              title={__t("Refresh track list")}
              aria-label={__t("Refresh track list")}
            >
              <RefreshCw size={14} className={loading ? 'spin-icon' : ''} />
            </button>
            <button
              type="button"
              className="all-tracks-pill"
              onClick={() => openCollageView('tracks')}
              title={__t("Open track wall")}
            >
              <LayoutGrid size={14} />
              <span>{__t("Wall")}</span>
            </button>
          </div>
        </div>

        {trimmedQuery.length > 0 && (
          <div className="all-tracks-search-note">
            {isRemoteActive
              ? searching && !usingRemote
                ? __t("Searching across connected sources...")
                : __tTpl("Search across all connected sources · {0} found", [list.length])
              : __t("Filtering the current library")}
          </div>
        )}

        <div
          ref={scrollRef}
          className="all-tracks-scroll"
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        >
          {pendingList ? (
            <div className="all-tracks-empty">
              <Loader2 size={26} className="spin-icon" />
              <div className="all-tracks-empty-title">{__t("Collecting songs from your sources...")}</div>
              <div className="all-tracks-empty-sub">
                {__t("The list will appear as soon as the first tracks are ready.")}
              </div>
            </div>
          ) : list.length === 0 ? (
            <div className="all-tracks-empty">
              <Music2 size={30} strokeWidth={1.5} />
              <div className="all-tracks-empty-title">
                {trimmedQuery
                  ? __t("Nothing found for this query")
                  : onlyFavorites
                    ? __t("No favorite songs yet")
                    : __t("No songs yet")}
              </div>
              <div className="all-tracks-empty-sub">
                {trimmedQuery
                  ? __t("Try another title, artist or album name.")
                  : onlyFavorites
                    ? __t("Tap the heart on any track to add it to Favorites.")
                    : __t("Connect a source or add a folder with music to see songs here.")}
              </div>
            </div>
          ) : (
            <div className="all-tracks-list" style={{ height: totalHeight, position: 'relative' }}>
              {visibleRows.map((track, i) => {
                const idx = startIdx + i
                const key = `${track.source}::${track.id}`
                const liked = favoriteKeys.has(key)
                const isCurrent =
                  currentTrack?.id === track.id && currentTrack?.source === track.source
                const isRowPlaying = isCurrent && isPlaying
                return (
                  <div
                    key={`${key}-${idx}`}
                    className={`all-track-row ${isCurrent ? 'is-current' : ''}`}
                    style={{ transform: `translateY(${idx * ROW_HEIGHT}px)` }}
                    role="button"
                    tabIndex={0}
                    onClick={() => playRow(track, idx)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        playRow(track, idx)
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      openTrackMenu(track, e.clientX, e.clientY, () => playRow(track, idx))
                    }}
                  >
                    <div className="all-track-cover">
                      <CoverArt src={track.coverUrl} alt={track.title} thumb />
                      <span className="all-track-play-overlay">
                        {isRowPlaying ? (
                          <Pause size={13} fill="currentColor" />
                        ) : (
                          <Play size={13} fill="currentColor" />
                        )}
                      </span>
                    </div>
                    <div className="all-track-meta">
                      <div className="all-track-title">{track.title}</div>
                      <div className="all-track-sub">
                        <span>{track.artist}</span>
                        {track.albumTitle && track.albumTitle !== 'Unknown album' && (
                          <span className="all-track-album"> · {track.albumTitle}</span>
                        )}
                      </div>
                    </div>
                    <span className={`all-track-source source-${track.source}`}>
                      {SOURCE_LABEL[track.source] ?? track.source}
                    </span>
                    <span className="all-track-duration">{formatDuration(track.duration)}</span>
                    <button
                      type="button"
                      className={`all-track-icon-btn heart ${liked ? 'is-liked' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        void toggleLikeTrack(track)
                      }}
                      title={liked ? __t("Remove from Favorites") : __t("Add to Favorites")}
                      aria-label={liked ? __t("Remove from Favorites") : __t("Add to Favorites")}
                    >
                      <Heart size={14} fill={liked ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
