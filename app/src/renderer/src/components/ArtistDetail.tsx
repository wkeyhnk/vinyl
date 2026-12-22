import { t as __t, tTpl as __tTpl } from '../i18n'
import React, { useMemo, useState } from 'react'
import { Disc3, Heart, Loader2, Play, RefreshCw, Shuffle, User2 } from 'lucide-react'
import type { Album, Track } from '../../../shared/types'
import { albumRefKey, useAppStore, favoriteTrackKey } from '../store/useAppStore'
import { formatDurationPrime } from '../utils/formatTime'
import { CoverArt } from './CoverArt'

export const ArtistDetail: React.FC = () => {
  const artistDetail = useAppStore((s) => s.selectedArtist)
  const loading = useAppStore((s) => s.selectedArtistLoading)
  const artistError = useAppStore((s) => s.selectedArtistError)
  const refreshSelectedArtist = useAppStore((s) => s.refreshSelectedArtist)
  const palette = useAppStore((s) => s.artistPalette)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const isPlaying = useAppStore((s) => s.isPlaying)

  const playTrackList = useAppStore((s) => s.playTrackList)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const openTrackMenu = useAppStore((s) => s.openTrackMenu)
  const openAlbum = useAppStore((s) => s.openAlbum)
  const toggleLikeTrack = useAppStore((s) => s.toggleLikeTrack)
  const favoriteKeys = useAppStore((s) => s.favoriteKeys)
  const savedAlbumKeys = useAppStore((s) => s.savedAlbumKeys)
  const toggleCollectAlbum = useAppStore((s) => s.toggleCollectAlbum)

  const [bioExpanded, setBioExpanded] = useState(false)
  const [tracksExpanded, setTracksExpanded] = useState(false)

  const hotTracks: Track[] = artistDetail?.hotTracks ?? []
  const albums: Album[] = artistDetail?.albums ?? []

  // Group discography strictly by release year (newest year first, undated albums at end)
  const yearGroups = useMemo(() => {
    const groups = new Map<string, Album[]>()
    for (const album of albums) {
      const key = album.year && album.year > 1900 ? String(album.year) : __t("Other years")
      const list = groups.get(key)
      if (list) list.push(album)
      else groups.set(key, [album])
    }
    return Array.from(groups.entries()).sort(([a], [b]) => {
      if (a === __t("Other years")) return 1
      if (b === __t("Other years")) return -1
      return Number(b) - Number(a)
    })
  }, [albums])

  const visibleTracks = tracksExpanded ? hotTracks : hotTracks.slice(0, 10)
  const bioText = artistDetail?.bio?.trim() || __t("There are currently no further detailed introductions to the singers.")
  const isLongBio = bioText.length > 130 || bioText.includes('\n')

  const handlePlayAll = () => {
    if (hotTracks.length === 0) return
    void playTrackList(hotTracks, 0, true)
  }

  const handleShufflePlay = () => {
    if (hotTracks.length === 0) return
    const shuffled = [...hotTracks].sort(() => Math.random() - 0.5)
    void playTrackList(shuffled, 0, true)
  }

  const handleOpenAlbumCard = (album: Album, el: HTMLElement | null) => {
    const rect = el?.getBoundingClientRect()
    void openAlbum(album, {
      rect: rect
        ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height, mode: 'flat' }
        : undefined
    })
  }

  const handleJumpTrackAlbum = (track: Track) => {
    if (!track.albumId || /^(Unknown album|Неизвестный альбом|unknown)$/i.test(track.albumTitle)) return
    const existing = albums.find((a) => a.id === track.albumId)
    void openAlbum(
      existing ?? {
        id: track.albumId,
        source: track.source,
        title: track.albumTitle,
        artist: track.artist,
        coverUrl: track.coverUrl,
        year: track.year,
        trackCount: 0,
        totalPlayCount: 0,
        collectedTrackCount: 0
      }
    )
  }

  return (
    <section
      className="artist-scene"
      style={
        {
          '--artist-bg-primary': palette.bgPrimary,
          '--artist-bg-secondary': palette.bgSecondary
        } as React.CSSProperties
      }
    >
      <div className="artist-scroll-shell">
        <div className="artist-content">
          {/* Hero Artist Header & Bio */}
          <header className="artist-hero">
            <div className="artist-avatar-ring">
              {artistDetail?.avatarUrl ? (
                <CoverArt src={artistDetail.avatarUrl} alt={artistDetail.name} highRes />
              ) : (
                <div className="artist-avatar-fallback">
                  <User2 size={46} strokeWidth={1.4} />
                </div>
              )}
            </div>

            <div className="artist-hero-meta">
              <div className="artist-eyebrow">{__t("ARTIST · Singer homepage")}</div>
              <h1 className="artist-name">{artistDetail?.name ?? __t("Loading...")}</h1>

              {!loading && (
                <div className="artist-stats-line">
                  <span>{hotTracks.length} {" "}{__t("Hit singles")}</span>
                  <span className="artist-dot">·</span>
                  <span>{albums.length} {" "}{__t("Album released")}</span>
                </div>
              )}

              <div className="artist-hero-actions">
                <button
                  type="button"
                  className="artist-btn-primary"
                  disabled={hotTracks.length === 0}
                  onClick={handlePlayAll}
                >
                  <Play size={15} fill="currentColor" />
                  <span>{__t("Play hit singles")}</span>
                </button>
                <button
                  type="button"
                  className="artist-btn-ghost"
                  disabled={hotTracks.length === 0}
                  onClick={handleShufflePlay}
                >
                  <Shuffle size={14} />
                  <span>{__t("Shuffle")}</span>
                </button>
              </div>
            </div>
          </header>

          {loading ? (
            <div className="artist-loading-box">
              <Loader2 size={28} className="dock-mini-cover spinning" />
              <span>{__t("Loading artist profile, hit singles and released albums...")}</span>
            </div>
          ) : artistError && hotTracks.length === 0 && albums.length === 0 ? (
            <div className="artist-error-box" role="alert">
              <p>{artistError}</p>
              <button
                type="button"
                className="artist-btn-primary"
                onClick={() => void refreshSelectedArtist()}
              >
                <RefreshCw size={14} />
                <span>{__t("Retry")}</span>
              </button>
            </div>
          ) : (
            <>
              {/* Section 1: artist bio */}
              <section className="artist-section">
                <div className="artist-section-head">
                  <h2>{__t("Singer profile")}</h2>
                </div>
                <div className="artist-bio-card">
                  <p className={`artist-bio-text ${bioExpanded ? 'is-expanded' : ''}`}>
                    {bioText}
                  </p>
                  {isLongBio && (
                    <button
                      type="button"
                      className="artist-bio-toggle"
                      onClick={() => setBioExpanded((v) => !v)}
                    >
                      {bioExpanded ? __t("Collapse introduction") : __t("Expand all introductions")}
                    </button>
                  )}
                </div>
              </section>

              {/* Section 2: popular tracks */}
              <section className="artist-section">
                <div className="artist-section-head">
                  <h2>{__t("Popular tracks")}</h2>
                  <span className="artist-section-badge">{__t("Sort by popularity")}</span>
                </div>

                {hotTracks.length === 0 ? (
                  <div className="artist-empty-hint">{__t("No popular singles to display yet")}</div>
                ) : (
                  <>
                    <div className="artist-track-list">
                      {visibleTracks.map((track, idx) => {
                        const isCur =
                          currentTrack?.id === track.id && currentTrack?.source === track.source
                        const playOrToggle = () => {
                          if (isCur) void togglePlayPause()
                          else void playTrackList(hotTracks, idx, true)
                        }
                        return (
                          <div
                            key={`${track.id}-${idx}`}
                            className={`artist-track-row ${isCur ? 'is-active' : ''}`}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                playOrToggle()
                              }
                            }}
                            role="button"
                            tabIndex={0}
                            onClick={playOrToggle}
                            onContextMenu={(e) => {
                              e.preventDefault()
                              e.stopPropagation()
                              openTrackMenu(track, e.clientX, e.clientY, playOrToggle)
                            }}
                          >
                            <span className="artist-track-rank">
                              {isCur && isPlaying ? (
                                <span className="cf-eq-bars playing" aria-hidden="true">
                                  <i />
                                  <i />
                                  <i />
                                </span>
                              ) : (
                                String(idx + 1).padStart(2, '0')
                              )}
                            </span>

                            <div className="artist-track-thumb">
                              <CoverArt src={track.coverUrl} alt={track.title} thumb />
                            </div>

                            <div className="artist-track-main">
                              <div className="artist-track-title">{track.title}</div>
                              <div className="artist-track-sub">
                                <span>{track.artist}</span>
                                {track.albumTitle &&
                                  !/^(Unknown album|Неизвестный альбом|unknown)$/i.test(track.albumTitle) && (
                                    <>
                                      <span className="artist-dot">·</span>
                                      <button
                                        type="button"
                                        className="artist-inline-album-btn"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          handleJumpTrackAlbum(track)
                                        }}
                                      >
                                        {track.albumTitle}
                                      </button>
                                    </>
                                  )}
                              </div>
                            </div>

                            {track.playCount && track.playCount > 0 ? (
                              <span className="artist-track-plays">{track.playCount} {" "}{__t("Times")}</span>
                            ) : null}

                            <span className="artist-track-dur">
                              {formatDurationPrime(track.duration)}
                            </span>

                            <button
                              type="button"
                              className={`artist-track-like ${favoriteKeys.has(favoriteTrackKey(track)) ? 'liked' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                void toggleLikeTrack(track)
                              }}
                              title={
                                favoriteKeys.has(favoriteTrackKey(track))
                                  ? __t("Remove from Favorites")
                                  : __t("Add to Favorites")
                              }
                            >
                              <Heart
                                size={14}
                                fill={favoriteKeys.has(favoriteTrackKey(track)) ? 'currentColor' : 'none'}
                              />
                            </button>
                          </div>
                        )
                      })}
                    </div>

                    {hotTracks.length > 10 && (
                      <div className="artist-expand-wrap">
                        <button
                          type="button"
                          className="artist-expand-btn"
                          onClick={() => setTracksExpanded((v) => !v)}
                        >
                          {tracksExpanded
                            ? __t("Hide hits")
                            : __tTpl("Expand all popular singles ({0} in total)", [hotTracks.length])}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </section>

              {/* Section 3: albums */}
              <section className="artist-section">
                <div className="artist-section-head">
                  <h2>{__t("Release album")}</h2>
                  <span className="artist-section-badge">{__t("Issued by year")}</span>
                </div>

                {yearGroups.length === 0 ? (
                  <div className="artist-empty-hint">{__t("There are currently no album records to display")}</div>
                ) : (
                  <div className="artist-year-timeline">
                    {yearGroups.map(([yearLabel, groupAlbums]) => (
                      <div key={yearLabel} className="artist-year-block">
                        <div className="artist-year-header">
                          <span className="artist-year-label">{yearLabel}</span>
                          <span className="artist-year-line" aria-hidden="true" />
                          <span className="artist-year-count">{groupAlbums.length} {" "}{__t("Items")}</span>
                        </div>

                        <div className="artist-album-grid">
                          {groupAlbums.map((alb) => {
                            const albumSaved = savedAlbumKeys.has(albumRefKey(alb.source, alb.id))
                            return (
                              <div
                                key={alb.id}
                                role="button"
                                tabIndex={0}
                                className="artist-album-card"
                                onClick={(e) =>
                                  handleOpenAlbumCard(
                                    alb,
                                    e.currentTarget.querySelector('.artist-album-cover')
                                  )
                                }
                                onKeyDown={(e) => {
                                  if (e.key !== 'Enter' && e.key !== ' ') return
                                  e.preventDefault()
                                  handleOpenAlbumCard(
                                    alb,
                                    e.currentTarget.querySelector('.artist-album-cover')
                                  )
                                }}
                              >
                                <div className="artist-album-cover">
                                  <CoverArt src={alb.coverUrl} alt={alb.title} thumb />
                                  <div className="artist-album-hover-badge" aria-hidden="true">
                                    <Disc3 size={16} />
                                  </div>
                                  {alb.source !== 'local' && (
                                    <button
                                      type="button"
                                      className={`album-save-heart-btn artist-album-save-btn ${albumSaved ? 'is-saved' : ''}`}
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        void toggleCollectAlbum(alb)
                                      }}
                                      onKeyDown={(e) => e.stopPropagation()}
                                      title={
                                        albumSaved
                                          ? __t("Remove from library")
                                          : __t("Add album to library")
                                      }
                                      aria-label={
                                        albumSaved
                                          ? __t("Remove from library")
                                          : __t("Add album to library")
                                      }
                                      aria-pressed={albumSaved}
                                    >
                                      <Heart size={15} fill={albumSaved ? 'currentColor' : 'none'} />
                                    </button>
                                  )}
                                </div>
                                <div className="artist-album-title">{alb.title}</div>
                                <div className="artist-album-meta">
                                  {[
                                    alb.releaseDate || (alb.year ? String(alb.year) : ''),
                                    alb.genre
                                  ]
                                    .filter(Boolean)
                                    .join(' · ') || __tTpl("{0} tracks", [alb.trackCount || ''])}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </section>
  )
}
