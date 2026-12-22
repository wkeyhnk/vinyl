import { t as __t, tTpl as __tTpl } from '../i18n'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Disc3, Heart, ListMusic, Music2, Play, Search, User2, X } from 'lucide-react'
import type { MusicSource, Playlist, ArtistSummary, Track } from '../../../shared/types'
import {
  filterSearchResultBySources,
  getConnectedSearchSources
} from '../../../shared/searchFilter'
import { albumRefKey, useAppStore } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'
import { CoverArt } from './CoverArt'
import { SourceLogo } from './SourceLogo'

function splitSearchArtists(
  artistText: string,
  singerMids?: string
): Array<{ name: string; mid?: string }> {
  const midMap = new Map<string, string>()
  if (singerMids) {
    for (const pair of singerMids.split('|')) {
      const idx = pair.lastIndexOf(':')
      if (idx > 0) {
        const n = pair.slice(0, idx).trim()
        const m = pair.slice(idx + 1).trim()
        if (n && m) midMap.set(n.toLowerCase(), m)
      }
    }
  }
  const parts = (artistText || '')
    .split(/\s*(?:\/|&|、|,|，|feat\.?|ft\.?)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean)
  if (parts.length === 0) return []
  return parts.map((name) => ({ name, mid: midMap.get(name.toLowerCase()) }))
}

function getTrackArtists(track: Track): Array<{ name: string; mid?: string }> {
  const list = splitSearchArtists(track.artist, track.extra?.singerMids)
  if (list.length === 1 && !list[0].mid && track.extra?.artistId) {
    list[0].mid = track.extra.artistId
  }
  return list
}

const SOURCE_LABELS: Record<MusicSource, string> = {
  local: __t("Local music"),
  yandex: __t("Yandex Music"),
  youtube: 'YouTube Music',
  spotify: 'Spotify',
  soundcloud: 'SoundCloud',
  vk: 'VK Music',
  custom: __t("Custom source")
}

type SearchTab = 'tracks' | 'albums' | 'playlists' | 'artists'

const SEARCH_TABS: Array<{ id: SearchTab; label: string; icon: React.ReactNode }> = [
  { id: 'tracks', label: __t("Tracks"), icon: <Music2 size={14} /> },
  { id: 'albums', label: __t("Albums"), icon: <Disc3 size={14} /> },
  { id: 'playlists', label: __t("Playlists"), icon: <ListMusic size={14} /> },
  { id: 'artists', label: __t("Artists"), icon: <User2 size={14} /> }
]

export const SearchOverlay: React.FC = () => {
  const activeSource = useAppStore((s) => s.activeSource)
  const searchKeyword = useAppStore((s) => s.searchKeyword)
  const searchResult = useAppStore((s) => s.searchResult)
  const searchLoading = useAppStore((s) => s.searchLoading)
  const palette = useAppStore((s) => s.playerPalette)

  const runSearch = useAppStore((s) => s.runSearch)
  const openAlbum = useAppStore((s) => s.openAlbum)
  const openPlaylist = useAppStore((s) => s.openPlaylist)
  const openArtist = useAppStore((s) => s.openArtist)
  const playTrackList = useAppStore((s) => s.playTrackList)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const openTrackMenu = useAppStore((s) => s.openTrackMenu)
  const goBack = useAppStore((s) => s.goBack)
  const detailAutoOpenPlayer = useAppStore((s) => s.settings.detailPlayAutoOpenPlayer !== false)
  const authStatuses = useAppStore((s) => s.authStatuses)
  const localFolders = useAppStore((s) => s.localFolders)
  const disabledSources = useAppStore((s) => s.settings.disabledSources)
  const searchExcludedSources = useAppStore((s) => s.searchExcludedSources)
  const setSearchSourceEnabled = useAppStore((s) => s.setSearchSourceEnabled)
  const resetSearchSources = useAppStore((s) => s.resetSearchSources)
  const savedAlbumKeys = useAppStore((s) => s.savedAlbumKeys)
  const toggleCollectAlbum = useAppStore((s) => s.toggleCollectAlbum)

  const [input, setInput] = useState(searchKeyword)
  const [tab, setTab] = useState<SearchTab>('tracks')
  const [sourcePopoverOpen, setSourcePopoverOpen] = useState(false)
  const [sourcePopoverPos, setSourcePopoverPos] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0
  })
  const sourcePopoverRef = useRef<HTMLDivElement | null>(null)
  const sourceTriggerRef = useRef<HTMLButtonElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setInput(searchKeyword)
  }, [searchKeyword])

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true })
  }, [activeSource])

  useEffect(() => {
    if (!sourcePopoverOpen) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (target && sourcePopoverRef.current?.contains(target)) return
      if (target && sourceTriggerRef.current?.contains(target)) return
      setSourcePopoverOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setSourcePopoverOpen(false)
    }
    const onDismiss = () => setSourcePopoverOpen(false)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onDismiss)
    window.addEventListener('blur', onDismiss)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onDismiss)
      window.removeEventListener('blur', onDismiss)
    }
  }, [sourcePopoverOpen])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!input.trim()) return
    void runSearch(input.trim())
  }

  const connectedSources = useMemo(
    () =>
      getConnectedSearchSources({
        authStatuses,
        localFolders,
        disabledSources
      }),
    [authStatuses, localFolders, disabledSources]
  )
  const activeSearchSources = useMemo(() => {
    const excluded = new Set(searchExcludedSources)
    return connectedSources.filter((src) => !excluded.has(src))
  }, [connectedSources, searchExcludedSources])
  const activeSearchCount = activeSearchSources.length
  const filterActive = activeSearchCount < connectedSources.length && connectedSources.length > 0

  const filteredResult = useMemo(
    () => (searchResult ? filterSearchResultBySources(searchResult, activeSearchSources) : null),
    [searchResult, activeSearchSources]
  )

  const tracks = filteredResult?.tracks ?? []
  const albums = filteredResult?.albums ?? []
  const playlists: Playlist[] = filteredResult?.playlists ?? []
  const artists: ArtistSummary[] = filteredResult?.artists ?? []
  const tabIndex = Math.max(0, SEARCH_TABS.findIndex((t) => t.id === tab))
  const spaceLabel =
    connectedSources.length === 0
      ? __t("No sources connected")
      : filterActive
        ? __tTpl("{0} of {1} sources", [activeSearchCount, connectedSources.length])
        : __t("All connected sources")
  const failedLabels = (filteredResult?.failedSources ?? [])
    .map((src) => SOURCE_LABELS[src])
    .filter(Boolean)

  const counts: Record<SearchTab, number> = {
    tracks: tracks.length,
    albums: albums.length,
    playlists: playlists.length,
    artists: artists.length
  }

  const toggleSearchSource = (src: MusicSource) => {
    const isEnabled = activeSearchSources.includes(src)
    if (isEnabled && activeSearchCount <= 1) return
    setSearchSourceEnabled(src, !isEnabled)
  }

  const openSourcePopover = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (sourcePopoverOpen) {
      setSourcePopoverOpen(false)
      return
    }
    const rect = e.currentTarget.getBoundingClientRect()
    const width = 264
    const left = Math.max(12, Math.min(window.innerWidth - width - 12, rect.right - width))
    const top = Math.min(window.innerHeight - 280, rect.bottom + 10)
    setSourcePopoverPos({ top: Math.max(12, top), left })
    setSourcePopoverOpen(true)
  }

  return (
    <section
      className="vsearch-scene"
      style={
        {
          '--vs-glow-a': palette.meshColors[0],
          '--vs-glow-b': palette.meshColors[2],
          '--vs-accent': palette.accent
        } as React.CSSProperties
      }
    >
      {/* Luminous Smoked-Obsidian Ambient Aurora Backdrop */}
      <div className="vsearch-aurora vsearch-aurora-a" aria-hidden="true" />
      <div className="vsearch-aurora vsearch-aurora-b" aria-hidden="true" />

      <div className="vsearch-shell">
        {/* Command-Palette Floating Glass Search Header */}
        <form className="vsearch-bar" onSubmit={handleSubmit}>
          <Search size={18} className="vsearch-bar-icon" />
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={__t("Search tracks and albums across all connected sources...")}
            className="vsearch-input"
            aria-label={__t("Search keywords")}
          />
          {input && (
            <button
              type="button"
              className="vsearch-clear-btn"
              onClick={() => {
                setInput('')
                void runSearch('')
                inputRef.current?.focus()
              }}
              title={__t("Clear input")}
            >
              <X size={14} />
            </button>
          )}
          <div className="vsearch-source-filter-wrap">
            <button
              ref={sourceTriggerRef}
              type="button"
              className={`vsearch-source-chip ${filterActive ? 'is-filtered' : ''}`}
              onClick={openSourcePopover}
              aria-haspopup="dialog"
              aria-expanded={sourcePopoverOpen}
              title={__t("Filter search sources")}
            >
              {activeSource === 'all' && (
                <Disc3 size={12} style={{ flexShrink: 0 }} />
              )}
              <span>{spaceLabel}</span>
              <ChevronDown size={12} style={{ flexShrink: 0, opacity: 0.72 }} />
            </button>
          </div>
          <button
            type="button"
            className="vsearch-esc-chip"
            onClick={goBack}
            title={__t("Return to record rack (Esc)")}
          >
            ESC
          </button>
        </form>

        {sourcePopoverOpen &&
          createPortal(
            <div
              ref={sourcePopoverRef}
              className="vsearch-source-popover"
              role="dialog"
              aria-label={__t("Search sources")}
              style={{ top: sourcePopoverPos.top, left: sourcePopoverPos.left }}
            >
              <div className="vsearch-source-popover-head">
                <span>{__t("Search sources")}</span>
                <button
                  type="button"
                  className="vsearch-source-reset-btn"
                  onClick={() => resetSearchSources()}
                  disabled={!filterActive}
                >
                  {__t("Reset")}
                </button>
              </div>
              {connectedSources.length === 0 ? (
                <div className="vsearch-source-empty">{__t("No sources connected")}</div>
              ) : (
                <div className="vsearch-source-list">
                  {connectedSources.map((src) => {
                    const enabled = activeSearchSources.includes(src)
                    const lastEnabled = enabled && activeSearchCount <= 1
                    return (
                      <label
                        key={src}
                        className={`vsearch-source-option ${enabled ? '' : 'is-off'}`}
                        title={lastEnabled ? __t("At least one search source must stay enabled") : undefined}
                      >
                        <input
                          type="checkbox"
                          checked={enabled}
                          disabled={lastEnabled}
                          onChange={() => toggleSearchSource(src)}
                          aria-label={SOURCE_LABELS[src]}
                        />
                        <SourceLogo source={src} className="vsearch-source-option-logo" />
                        <span className="vsearch-source-option-label">{SOURCE_LABELS[src]}</span>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>,
            document.body
          )}

        {/* Elastic Liquid-Glass 3-Category Segmented Switcher */}
        <div className="vsearch-tabs-bar">
          <div className="vsearch-segmented" role="tablist">
            <div
              className="vsearch-tab-slider"
              style={{ transform: `translate3d(${tabIndex * 100}%, 0, 0)` }}
              aria-hidden="true"
            />
            {SEARCH_TABS.map((t) => {
              const active = tab === t.id
              return (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={active}
                  className={`vsearch-tab-btn ${active ? 'active' : ''}`}
                  onClick={() => setTab(t.id)}
                >
                  {t.icon}
                  <span>{t.label}</span>
                  {searchResult && (
                    <span className="vsearch-tab-count">{counts[t.id]}</span>
                  )}
                </button>
              )
            })}
          </div>
          <span className="vsearch-tab-hint">
            {filterActive
              ? __t("Search runs across the selected sources")
              : __t("Search runs across all connected sources")}
          </span>
        </div>

        {/* 3-Pane Smooth Sliding Results Stage */}
        <div className="vsearch-stage">
          {searchLoading ? (
            <div className="vsearch-skeleton-wrap">
              <div className="vsearch-loading-badge">
                <Disc3 size={18} className="dock-mini-cover spinning" />
                <span>{__t("Retrieving")}{" "}{spaceLabel} {" "}{__t("Music library...")}</span>
              </div>
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="vsearch-skeleton-row"
                  style={{ animationDelay: `${i * 75}ms` }}
                />
              ))}
            </div>
          ) : !searchResult ? (
            <div className="vsearch-idle-state">
              <div className="vsearch-idle-disc">
                <Disc3 size={34} strokeWidth={1.35} />
              </div>
              <h4>{__t("Enter keywords and press Enter to explore immediately")}</h4>
              <p>
                {__t("One merged result list: every service that has the track shows its logo on the right.")}
              </p>
            </div>
          ) : (
            <div className="vsearch-panes-viewport">
              {failedLabels.length > 0 && (
                <div className="vsearch-partial-note">
                  {__t("Some sources did not respond:")} {failedLabels.join(', ')}
                </div>
              )}
              <div
                className="vsearch-panes-track"
                style={{ transform: `translate3d(-${tabIndex * 25}%, 0, 0)` }}
              >
                {/* Pane 1: Single Tracks (Luminous Frosted List) */}
                <div className="vsearch-pane" aria-hidden={tab !== 'tracks'}>
                  {tracks.length === 0 ? (
                    <div className="vsearch-empty-pane">{__t("No related singles found")}</div>
                  ) : (
                    <>
                    <div className="vsearch-track-list">
                      {tracks.map((track, idx) => {
                        const trackArtists = getTrackArtists(track)
                        const availability = track.availability?.length
                          ? track.availability
                          : [{ source: track.source, track }]
                        const isCur =
                          currentTrack?.id === track.id && currentTrack?.source === track.source
                        const playOrToggle = () => {
                          if (isCur) void togglePlayPause()
                          else void playTrackList(tracks, idx, detailAutoOpenPlayer)
                        }
                        return (
                          <div
                            key={`${track.id}-${idx}`}
                            role="button"
                            tabIndex={0}
                            className="vsearch-track-row"
                            onClick={playOrToggle}
                            onContextMenu={(e) => {
                              e.preventDefault()
                              e.stopPropagation()
                              openTrackMenu(track, e.clientX, e.clientY, playOrToggle)
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                playOrToggle()
                              } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                                e.preventDefault()
                                const rect = e.currentTarget.getBoundingClientRect()
                                openTrackMenu(track, rect.left + 32, rect.bottom - 8, playOrToggle)
                              }
                            }}
                          >
                            <span className="vsearch-track-num">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <div className="vsearch-track-cover">
                              <CoverArt src={track.coverUrl} alt={track.title} thumb />
                              <div className="vsearch-track-play">
                                <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
                              </div>
                            </div>
                            <div className="vsearch-track-info">
                              <div className="vsearch-track-title">{track.title}</div>
                              <div className="vsearch-track-sub">
                                <span className="vsearch-artist-wrap">
                                  {trackArtists.length > 0 ? (
                                    trackArtists.map((art, aIdx) => (
                                      <React.Fragment key={`${art.name}-${aIdx}`}>
                                        <button
                                          type="button"
                                          className="vsearch-artist-link"
                                          onClick={(e) => {
                                            e.stopPropagation()
                                            void openArtist(track.source, art.name, art.mid, palette)
                                          }}
                                          title={__tTpl("View singer {0}", [art.name])}
                                        >
                                          {art.name}
                                        </button>
                                        {aIdx < trackArtists.length - 1 && (
                                          <span className="vsearch-artist-sep"> / </span>
                                        )}
                                      </React.Fragment>
                                    ))
                                  ) : (
                                    <span>{track.artist}</span>
                                  )}
                                </span>
                                {track.albumTitle && (
                                  <span className="vsearch-album-pill">{track.albumTitle}</span>
                                )}
                              </div>
                            </div>
                            <span className="vsearch-track-dur">
                              {formatDuration(track.duration)}
                            </span>
                            <div
                              className="vsearch-track-sources"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {availability.map((av) => (
                                <button
                                  key={`${av.source}-${av.track.id}`}
                                  type="button"
                                  className="vsearch-source-badge"
                                  title={__tTpl("Play from {0}", [SOURCE_LABELS[av.source]])}
                                  aria-label={__tTpl("Play from {0}", [SOURCE_LABELS[av.source]])}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    const altQueue = tracks.map((t, i) =>
                                      i === idx ? av.track : t
                                    )
                                    void playTrackList(altQueue, idx, detailAutoOpenPlayer)
                                  }}
                                >
                                  <SourceLogo source={av.source} className="vsearch-source-logo" />
                                </button>
                              ))}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                    </>
                  )}
                </div>

                {/* Pane 2: Albums (Tactile Vinyl-Sleeve Gallery Grid) */}
                <div className="vsearch-pane" aria-hidden={tab !== 'albums'}>
                  {albums.length === 0 ? (
                    <div className="vsearch-empty-pane">{__t("No related albums found")}</div>
                  ) : (
                    <div className="vsearch-album-grid">
                      {albums.map((album, idx) => {
                        const albumArtists = splitSearchArtists(album.artist)
                        return (
                          <div
                            key={`${album.id}-${idx}`}
                            role="button"
                            tabIndex={0}
                            className="vsearch-album-card"
                            onClick={() => void openAlbum(album)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                void openAlbum(album)
                              }
                            }}
                          >
                            <div className="vsearch-album-sleeve-wrap">
                              <div className="vsearch-album-vinyl-peek" aria-hidden="true" />
                              <div className="vsearch-album-cover">
                                <CoverArt src={album.coverUrl} alt={album.title} thumb />
                              </div>
                              {album.source !== 'local' && (() => {
                                const saved = savedAlbumKeys.has(albumRefKey(album.source, album.id))
                                return (
                                  <button
                                    type="button"
                                    className={`album-save-heart-btn vsearch-album-save-btn ${saved ? 'is-saved' : ''}`}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      void toggleCollectAlbum(album)
                                    }}
                                    onKeyDown={(e) => e.stopPropagation()}
                                    title={saved ? __t("Remove from library") : __t("Add album to library")}
                                    aria-label={saved ? __t("Remove from library") : __t("Add album to library")}
                                    aria-pressed={saved}
                                  >
                                    <Heart size={15} fill={saved ? 'currentColor' : 'none'} />
                                  </button>
                                )
                              })()}
                            </div>
                            <div className="vsearch-album-title">{album.title}</div>
                            <div className="vsearch-album-sub">
                              <span className="vsearch-artist-wrap">
                                {albumArtists.length > 0 ? (
                                  albumArtists.map((art, aIdx) => (
                                    <React.Fragment key={`${art.name}-${aIdx}`}>
                                      <button
                                        type="button"
                                        className="vsearch-artist-link"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          void openArtist(album.source, art.name, undefined, palette)
                                        }}
                                        title={__tTpl("View singer {0}", [art.name])}
                                      >
                                        {art.name}
                                      </button>
                                      {aIdx < albumArtists.length - 1 && (
                                        <span className="vsearch-artist-sep"> / </span>
                                      )}
                                    </React.Fragment>
                                  ))
                                ) : (
                                  <span>{album.artist}</span>
                                )}
                              </span>
                              {album.year ? <span>· {album.year}</span> : null}
                              <span className="vsearch-album-source" title={SOURCE_LABELS[album.source]}>
                                <SourceLogo source={album.source} className="vsearch-source-logo" />
                              </span>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* Pane 3: Playlists from all connected sources */}
                <div className="vsearch-pane" aria-hidden={tab !== 'playlists'}>
                  {playlists.length === 0 ? (
                    <div className="vsearch-empty-pane">{__t("No related playlists found")}</div>
                  ) : (
                    <div className="vsearch-playlist-grid">
                      {playlists.map((playlist) => (
                        <button
                          key={`${playlist.source}-${playlist.id}`}
                          type="button"
                          className="vsearch-playlist-card"
                          onClick={() => void openPlaylist(playlist, { palette })}
                        >
                          <div className="vsearch-playlist-cover">
                            <CoverArt src={playlist.coverUrl} alt={playlist.title} thumb />
                          </div>
                          <div className="vsearch-playlist-info">
                            <div className="vsearch-playlist-title">{playlist.title}</div>
                            <div className="vsearch-playlist-creator">{playlist.creator}</div>
                            <div className="vsearch-playlist-badge">
                              <SourceLogo source={playlist.source} className="vsearch-source-logo" />
                              <span>
                                {SOURCE_LABELS[playlist.source]}
                                {playlist.trackCount ? ` · ${__tTpl("{0} tracks", [playlist.trackCount])}` : ''}
                              </span>
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Pane 4: Artists from all connected sources */}
                <div className="vsearch-pane" aria-hidden={tab !== 'artists'}>
                  {artists.length === 0 ? (
                    <div className="vsearch-empty-pane">{__t("No related artists found")}</div>
                  ) : (
                    <div className="vsearch-artist-grid">
                      {artists.map((artist) => (
                        <button
                          key={`${artist.source}-${artist.id}`}
                          type="button"
                          className="vsearch-artist-card"
                          onClick={() => void openArtist(artist.source, artist.name, artist.id, palette)}
                        >
                          <div className="vsearch-artist-avatar">
                            {artist.avatarUrl ? (
                              <CoverArt src={artist.avatarUrl} alt={artist.name} thumb />
                            ) : (
                              <User2 size={34} strokeWidth={1.4} />
                            )}
                          </div>
                          <div className="vsearch-artist-name">{artist.name}</div>
                          <div className="vsearch-artist-meta">
                            {SOURCE_LABELS[artist.source]}
                            {artist.albumCount ? ` · ${__tTpl("{0} albums", [artist.albumCount])}` : ''}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
