import { t as __t, tTpl as __tTpl } from '../i18n'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Compass,
  Heart,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Shuffle
} from 'lucide-react'
import type { PaletteTheme, Track } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { extractPaletteFromUrl } from '../utils/colorExtractor'
import { CoverArt } from './CoverArt'

interface ExploreViewProps {
  isActive: boolean
  onPaletteChange?: (palette: PaletteTheme) => void
}

function formatSec(sec: number): string {
  if (!sec || !Number.isFinite(sec)) return '--:--'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export const ExploreView: React.FC<ExploreViewProps> = ({ isActive, onPaletteChange }) => {
  const activeSource = useAppStore((s) => s.activeSource)
  const space = useAppStore((s) => s.spaces[s.activeSource])
  const currentTrack = useAppStore((s) => s.currentTrack)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const guessRadioMode = useAppStore((s) => s.guessRadioMode)
  const guessMoreLoading = useAppStore((s) => s.guessMoreLoading)

  const loadExploreFeed = useAppStore((s) => s.loadExploreFeed)
  const loadMoreGuessYouLike = useAppStore((s) => s.loadMoreGuessYouLike)
  const startGuessYouLikeRadio = useAppStore((s) => s.startGuessYouLikeRadio)
  const playTrackList = useAppStore((s) => s.playTrackList)
  const openTrackMenu = useAppStore((s) => s.openTrackMenu)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const toggleLikeTrack = useAppStore((s) => s.toggleLikeTrack)
  const favoriteKeys = useAppStore((s) => s.favoriteKeys)
  const openArtist = useAppStore((s) => s.openArtist)
  const openAlbum = useAppStore((s) => s.openAlbum)

  const [expandDaily30, setExpandDaily30] = useState(false)
  const [guessExhausted, setGuessExhausted] = useState(false)

  const feed = space.exploreFeed
  const loading = space.exploreLoading
  const lastPaletteCoverRef = useRef<string | null>(null)
  const guessScrollRef = useRef<HTMLDivElement | null>(null)
  const guessSentinelRef = useRef<HTMLDivElement | null>(null)
  const lastAutoLoadTsRef = useRef<number>(0)
  const autoLoadingRef = useRef<boolean>(false)
  const pretoppedFeedKeyRef = useRef<string | null>(null)

  useEffect(() => {
    setGuessExhausted(false)
    pretoppedFeedKeyRef.current = null
  }, [activeSource, feed?.generatedAt])

  const triggerAutoLoadGuess = useCallback(async () => {
    if (autoLoadingRef.current || guessMoreLoading || guessExhausted) return
    if (!feed || feed.guessYouLike.length >= 120) return
    const now = Date.now()
    if (now - lastAutoLoadTsRef.current < 1200) return
    lastAutoLoadTsRef.current = now
    autoLoadingRef.current = true
    try {
      const added = await loadMoreGuessYouLike(guessRadioMode)
      if (!added || added.length === 0) {
        setGuessExhausted(true)
      }
    } finally {
      autoLoadingRef.current = false
    }
  }, [feed, guessExhausted, guessMoreLoading, guessRadioMode, loadMoreGuessYouLike])

  useEffect(() => {
    if (isActive && !feed && !loading) {
      void loadExploreFeed(activeSource, false)
    }
  }, [isActive, activeSource, feed, loading, loadExploreFeed])

  // Auto top-up one batch on entry if initial guess list is short, so user never has to click manually
  useEffect(() => {
    if (!isActive || !feed || loading || guessMoreLoading || guessExhausted) return
    const key = `${activeSource}::${feed.generatedAt}`
    if (pretoppedFeedKeyRef.current === key) return
    if (feed.guessYouLike.length > 0 && feed.guessYouLike.length < 18) {
      pretoppedFeedKeyRef.current = key
      void triggerAutoLoadGuess()
    }
  }, [
    isActive,
    activeSource,
    feed,
    loading,
    guessMoreLoading,
    guessExhausted,
    triggerAutoLoadGuess
  ])

  // Infinite scroll auto-loader inside the Guess You Like list
  useEffect(() => {
    if (!isActive || !feed || guessExhausted) return
    const root = guessScrollRef.current
    const sentinel = guessSentinelRef.current
    if (!root || !sentinel || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void triggerAutoLoadGuess()
        }
      },
      { root, rootMargin: '0px 0px 140px 0px', threshold: 0.01 }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [isActive, feed, feed?.guessYouLike.length, guessExhausted, triggerAutoLoadGuess])

  useEffect(() => {
    if (!feed || !onPaletteChange) return
    const heroCover =
      feed.guessYouLike.find((t) => t.coverUrl)?.coverUrl ??
      feed.daily30.find((t) => t.coverUrl)?.coverUrl ??
      feed.top30Days.find((t) => t.coverUrl)?.coverUrl
    if (!heroCover || heroCover === lastPaletteCoverRef.current) return
    lastPaletteCoverRef.current = heroCover
    let cancelled = false
    void extractPaletteFromUrl(heroCover).then((p) => {
      if (!cancelled) onPaletteChange(p)
    })
    return () => {
      cancelled = true
    }
  }, [feed, onPaletteChange])

  const handlePlayRow = (list: Track[], index: number, isGuessRadio = false) => {
    const target = list[index]
    if (!target) return
    if (currentTrack?.id === target.id && currentTrack?.source === target.source) {
      void togglePlayPause()
      return
    }
    if (isGuessRadio) {
      void startGuessYouLikeRadio(index)
      return
    }
    void playTrackList(list, index, false)
  }

  const handleShufflePlay = (list: Track[]) => {
    if (list.length === 0) return
    const copy = [...list]
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const tmp = copy[i]
      copy[i] = copy[j]
      copy[j] = tmp
    }
    void playTrackList(copy, 0, false)
  }

  if (loading && !feed) {
    return (
      <div className="explore-loading-wrap">
        <Loader2 size={28} className="dock-mini-cover spinning" />
        <div className="explore-loading-title">{__t("Reading your account exclusive recommendations...")}</div>
        <div className="explore-loading-sub">{__t("Guess your favorite radio stations simultaneously · 30 songs every day · Replay list in the past 30 days")}</div>
      </div>
    )
  }

  if (
    !feed ||
    (feed.guessYouLike.length === 0 &&
      feed.daily30.length === 0 &&
      feed.top30Days.length === 0 &&
      feed.similarTracks.length === 0)
  ) {
    return (
      <div className="explore-loading-wrap">
        <Compass size={32} strokeWidth={1.5} />
        <div className="explore-loading-title">{__t("No personalized exploration data yet")}</div>
        <div className="explore-loading-sub">
          {__t("Please log in to your music account or play a few songs first, and the explore page will automatically sync exclusive recommendations for you.")}</div>
        <button
          type="button"
          className="secondary-pill-btn"
          style={{ marginTop: 14 }}
          onClick={() => void loadExploreFeed(activeSource, true)}
        >
          <RefreshCw size={14} />
          {__t("Reload recommendations")}</button>
      </div>
    )
  }

  const visibleDaily = expandDaily30 ? feed.daily30 : feed.daily30.slice(0, 10)
  const guessMosaic = feed.guessYouLike.slice(0, 4)

  const renderTrackRow = (
    t: Track,
    idx: number,
    list: Track[],
    options?: { rank?: number; showPlayCount?: boolean; isGuessRadio?: boolean }
  ) => {
    const isCurrent = currentTrack?.id === t.id && currentTrack?.source === t.source
    const isRowPlaying = isCurrent && isPlaying
    const singerEntries: Array<{ name: string; mid?: string }> = []
    const singerMap = new Map<string, string>()
    for (const pair of (t.extra?.singerMids ?? '').split('|')) {
      const sep = pair.lastIndexOf(':')
      if (sep > 0) {
        const name = pair.slice(0, sep).trim()
        const mid = pair.slice(sep + 1).trim()
        if (name) {
          singerMap.set(name.toLowerCase(), mid)
          singerEntries.push({ name, mid: mid || undefined })
        }
      }
    }
    const artists: Array<{ name: string; mid?: string }> =
      singerEntries.length > 1
        ? singerEntries
        : (t.artist || '')
            .split(/\s*(?:\/|、|，|,\s+)\s*/)
            .map((s) => s.trim())
            .filter(Boolean)
            .map((name) => ({ name, mid: singerMap.get(name.toLowerCase()) }))
    const displayArtists =
      artists.length > 0 ? artists : [{ name: t.artist || __t("Unknown singer"), mid: undefined }]

    return (
      <div
        key={`${t.source}-${t.id}-${idx}`}
        className={`explore-track-row ${isCurrent ? 'is-current' : ''}`}
        onClick={() => handlePlayRow(list, idx, options?.isGuessRadio)}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
          openTrackMenu(t, e.clientX, e.clientY, () =>
            handlePlayRow(list, idx, options?.isGuessRadio)
          )
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            handlePlayRow(list, idx, options?.isGuessRadio)
          }
        }}
      >
        {options?.rank !== undefined && (
          <span className={`explore-rank-num ${options.rank <= 3 ? 'is-top' : ''}`}>
            {String(options.rank).padStart(2, '0')}
          </span>
        )}
        <div className="explore-track-cover">
          <CoverArt src={t.coverUrl} alt={t.title} thumb />
          <div className="explore-track-play-badge">
            {isRowPlaying ? (
              <Pause size={12} fill="currentColor" />
            ) : (
              <Play size={12} fill="currentColor" />
            )}
          </div>
        </div>
        <div className="explore-track-meta">
          <div className="explore-track-title">{t.title}</div>
          <div className="explore-track-sub">
            {displayArtists.map((art, aIdx) => (
              <React.Fragment key={`${art.name}-${aIdx}`}>
                <button
                  type="button"
                  className="explore-artist-link"
                  onClick={(e) => {
                    e.stopPropagation()
                    void openArtist(t.source, art.name, art.mid)
                  }}
                  title={__tTpl("View singer {0}", [art.name])}
                >
                  {art.name}
                </button>
                {aIdx < displayArtists.length - 1 && (
                  <span className="explore-artist-sep"> / </span>
                )}
              </React.Fragment>
            ))}
            {t.albumTitle && t.albumTitle !== 'Unknown album' && (
              <>
                <span className="explore-track-album"> · </span>
                <button
                  type="button"
                  className="explore-artist-link explore-track-album"
                  onClick={(e) => {
                    e.stopPropagation()
                    const sp = useAppStore.getState().spaces[t.source]
                    const existing = [
                      ...(sp?.shelf?.visibleAlbums ?? []),
                      ...(sp?.shelf?.hiddenAlbums ?? [])
                    ].find((a) => a.id === t.albumId)
                    void openAlbum(
                      existing ?? {
                        id: t.albumId,
                        source: t.source,
                        title: t.albumTitle,
                        artist: t.artist,
                        coverUrl: t.coverUrl,
                        year: t.year,
                        trackCount: 0,
                        totalPlayCount: 0,
                        collectedTrackCount: 0
                      }
                    )
                  }}
                  title={__tTpl("View the album \"{0}\"", [t.albumTitle])}
                >
                  {t.albumTitle}
                </button>
              </>
            )}
          </div>
        </div>
        {options?.showPlayCount && (t.playCount ?? 0) > 0 && (
          <span className="explore-play-pill">{t.playCount} {" "}{__t("Times")}</span>
        )}
        <span className="explore-track-dur">{formatSec(t.duration)}</span>
        <button
          type="button"
          className={`explore-heart-btn ${favoriteKeys.has(`${t.source}::${t.id}`) ? 'is-liked' : ''}`}
          onClick={(e) => {
            e.stopPropagation()
            void toggleLikeTrack(t)
          }}
          title={
            favoriteKeys.has(`${t.source}::${t.id}`)
              ? __t("Remove from Favorites")
              : __t("Add to Favorites")
          }
        >
          <Heart
            size={14}
            fill={favoriteKeys.has(`${t.source}::${t.id}`) ? 'currentColor' : 'none'}
          />
        </button>
      </div>
    )
  }

  return (
    <div className="explore-scroll-stage">
      <div className="explore-container">
        {/* Top Taste Profile Header */}
        <header className="explore-hero-header">
          <div className="explore-hero-copy">
            <h1 className="explore-main-title">{__t("Explore your sonic taste")}</h1>
          </div>
        </header>

        {/* Dual Featured Bento Row:  +  */}
        <section className="explore-bento-grid">
          {/* Card 1: Endless Official Account Guess You Like Radio */}
          <div className="explore-glass-card explore-guess-card">
            <div className="explore-card-head">
              <div className="explore-card-title-group">
                <h2 className="explore-card-heading">{__t("Guess you like")}</h2>
              </div>
              <div className="explore-card-actions">
                <button
                  type="button"
                  className="explore-action-btn primary"
                  onClick={() => void startGuessYouLikeRadio(0)}
                  disabled={feed.guessYouLike.length === 0}
                  title={__t("Enable continuous radio playback and automatically resume playback at the end with new recommendations")}
                >
                  <Play size={13} fill="currentColor" />
                  <span>{__t("Continuous play")}</span>
                </button>
              </div>
            </div>

            {guessMosaic.length > 0 && (
              <div className="explore-mosaic-strip">
                {guessMosaic.map((t, i) => (
                  <button
                    key={`mosaic-${t.id}-${i}`}
                    type="button"
                    className="explore-mosaic-tile"
                    onClick={() => handlePlayRow(feed.guessYouLike, i, true)}
                    title={`${t.title} · ${t.artist}`}
                  >
                    <CoverArt src={t.coverUrl} alt={t.title} thumb />
                    <div className="explore-mosaic-overlay">
                      <Play size={16} fill="currentColor" />
                    </div>
                  </button>
                ))}
              </div>
            )}

            <div
              ref={guessScrollRef}
              className="explore-track-list explore-guess-scroll"
              onScroll={(e) => {
                const el = e.currentTarget
                if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) {
                  void triggerAutoLoadGuess()
                }
              }}
            >
              {feed.guessYouLike.map((t, i) =>
                renderTrackRow(t, i, feed.guessYouLike, { isGuessRadio: true })
              )}
              <div ref={guessSentinelRef} style={{ height: 1, flexShrink: 0 }} aria-hidden="true" />
            </div>

            <div
              className="explore-expand-btn"
              style={{ cursor: 'default', opacity: 0.72 }}
            >
              {guessMoreLoading ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Loader2 size={13} className="dock-mini-cover spinning" />
                  {__t("Automatically adding new recommendations for you...")}</span>
              ) : (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {__t("Loaded")}{" "}{feed.guessYouLike.length} {" "}{__t("· After listening to several songs, new songs will be added automatically")}</span>
              )}
            </div>
          </div>

          {/* Card 2: Official Daily 30 Songs */}
          <div className="explore-glass-card explore-daily-card">
            <div className="explore-card-head">
              <div className="explore-card-title-group">
                <h2 className="explore-card-heading">{__t("Recommended 30 songs every day")}</h2>
              </div>
              <div className="explore-card-actions">
                <button
                  type="button"
                  className="explore-action-btn primary"
                  onClick={() => void playTrackList(feed.daily30, 0, false)}
                  disabled={feed.daily30.length === 0}
                >
                  <Play size={13} fill="currentColor" />
                  <span>{__t("Play 30 songs")}</span>
                </button>
                <button
                  type="button"
                  className="explore-action-btn"
                  onClick={() => handleShufflePlay(feed.daily30)}
                  disabled={feed.daily30.length === 0}
                  title={__t("Shuffle 30 songs daily")}
                >
                  <Shuffle size={13} />
                </button>
              </div>
            </div>

            <div className="explore-track-list">
              {visibleDaily.map((t, i) =>
                renderTrackRow(t, i, feed.daily30, { rank: i + 1 })
              )}
            </div>

            {feed.daily30.length > 10 && (
              <button
                type="button"
                className="explore-expand-btn"
                onClick={() => setExpandDaily30((v) => !v)}
              >
                {expandDaily30 ? __t("Collapse list") : __tTpl("Expand all {0} daily recommendations", [feed.daily30.length])}
              </button>
            )}
          </div>
        </section>

        {/* Section 3:  */}
        {feed.top30Days.length > 0 && (
          <section className="explore-section">
            <div className="explore-section-head">
              <div className="explore-section-titles">
                <h2 className="explore-section-heading">{__t("Most listened songs in the last 30 days")}</h2>
              </div>
              <button
                type="button"
                className="explore-action-btn"
                onClick={() => void playTrackList(feed.top30Days, 0, false)}
              >
                <Play size={13} fill="currentColor" />
                <span>{__t("Continuous broadcast list")}</span>
              </button>
            </div>

            <div className="explore-two-col-grid">
              {feed.top30Days
                .slice(0, 12)
                .map((t, i) =>
                  renderTrackRow(t, i, feed.top30Days, { rank: i + 1, showPlayCount: true })
                )}
            </div>
          </section>
        )}

        {/* Section 4:  */}
        {feed.similarTracks.length > 0 && (
          <section className="explore-section">
            <div className="explore-section-head">
              <div className="explore-section-titles">
                <h2 className="explore-section-heading">{__t("A treasured single that may suit your taste")}</h2>
              </div>
              <button
                type="button"
                className="explore-action-btn"
                onClick={() => void playTrackList(feed.similarTracks, 0, false)}
              >
                <Play size={13} fill="currentColor" />
                <span>{__t("Play discovery list")}</span>
              </button>
            </div>

            <div className="explore-two-col-grid">
              {feed.similarTracks
                .slice(0, 14)
                .map((t, i) => renderTrackRow(t, i, feed.similarTracks))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
