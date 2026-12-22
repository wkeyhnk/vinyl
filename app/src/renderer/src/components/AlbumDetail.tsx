import { t as __t, tTpl as __tTpl } from '../i18n'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Dices,
  Heart,
  Image as ImageIcon,
  ListPlus,
  ListStart,
  Loader2,
  Lock,
  Pause,
  Pencil,
  Play,
  Plus,
  Shuffle,
  Trash2,
  X
} from 'lucide-react'
import type { BackdropStyle, Track } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { formatDurationPrime } from '../utils/formatTime'
import { CoverArt } from './CoverArt'
import { FluidBackdrop } from './FluidBackdrop'

interface AlbumDetailProps {
  skipReveal?: boolean
}

export const AlbumDetail: React.FC<AlbumDetailProps> = ({ skipReveal = false }) => {
  const activeView = useAppStore((s) => s.activeView)
  const selectedAlbum = useAppStore((s) => s.selectedAlbum)
  const selectedAlbumLoading = useAppStore((s) => s.selectedAlbumLoading)
  const selectedPlaylist = useAppStore((s) => s.selectedPlaylist)
  const selectedPlaylistTracks = useAppStore((s) => s.selectedPlaylistTracks)
  const selectedPlaylistLoading = useAppStore((s) => s.selectedPlaylistLoading)
  const palette = useAppStore((s) => s.detailPalette)
  const transitionOrigin = useAppStore((s) => s.detailTransitionOrigin)
  const clearDetailTransitionOrigin = useAppStore((s) => s.clearDetailTransitionOrigin)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const currentMotionCoverUrl = useAppStore((s) => s.currentMotionCoverUrl)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const queue = useAppStore((s) => s.queue)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const backdropStyle: BackdropStyle = useAppStore((s) => s.settings.backdropStyle ?? 'liquid')
  const detailAutoOpenPlayer = useAppStore((s) => s.settings.detailPlayAutoOpenPlayer !== false)

  const playTrackList = useAppStore((s) => s.playTrackList)
  const playTrackNext = useAppStore((s) => s.playTrackNext)
  const addTrackToQueue = useAppStore((s) => s.addTrackToQueue)
  const openTrackMenu = useAppStore((s) => s.openTrackMenu)
  const startCrossAlbumHop = useAppStore((s) => s.startCrossAlbumHop)
  const crossAlbumHop = useAppStore((s) => s.crossAlbumHop)
  const toggleLikeTrack = useAppStore((s) => s.toggleLikeTrack)
  const favoriteKeys = useAppStore((s) => s.favoriteKeys)
  const savedAlbumKeys = useAppStore((s) => s.savedAlbumKeys)
  const toggleCollectAlbum = useAppStore((s) => s.toggleCollectAlbum)
  const openArtist = useAppStore((s) => s.openArtist)
  const openPlaylistTracksPicker = useAppStore((s) => s.openPlaylistTracksPicker)
  const removeTrackFromSelectedPlaylist = useAppStore((s) => s.removeTrackFromSelectedPlaylist)
  const moveTrackInSelectedPlaylist = useAppStore((s) => s.moveTrackInSelectedPlaylist)
  const renameSelectedPlaylist = useAppStore((s) => s.renameSelectedPlaylist)
  const deleteSelectedPlaylist = useAppStore((s) => s.deleteSelectedPlaylist)
  const copySelectedPlaylistToVinyl = useAppStore((s) => s.copySelectedPlaylistToVinyl)
  const setSelectedPlaylistCover = useAppStore((s) => s.setSelectedPlaylistCover)
  const removeSelectedPlaylistCover = useAppStore((s) => s.removeSelectedPlaylistCover)
  const setSelectedPlaylistDescription = useAppStore((s) => s.setSelectedPlaylistDescription)
  const hideAlbumFromLibrary = useAppStore((s) => s.hideAlbumFromLibrary)
  const hidePlaylistFromLibrary = useAppStore((s) => s.hidePlaylistFromLibrary)

  const sleeveRef = useRef<HTMLDivElement | null>(null)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [playlistBusy, setPlaylistBusy] = useState(false)
  const [editingDescription, setEditingDescription] = useState(false)
  const [descriptionDraft, setDescriptionDraft] = useState('')
  const detailKey = activeView === 'playlistDetail' ? selectedPlaylist?.id : selectedAlbum?.id
  useEffect(() => {
    setEditingDescription(false)
    setDescriptionDraft('')
    setEditingTitle(false)
    setConfirmDelete(false)
  }, [detailKey])
  const [isReturningFromPlayer] = useState(() => transitionOrigin?.mode === 'flat')

  // Shared-element FLIP morph from either 3D shelf sleeve or flat VinylPlayer sleeve
  useLayoutEffect(() => {
    const el = sleeveRef.current
    if (!el) return

    if (transitionOrigin) {
      const target = el.getBoundingClientRect()
      const dx = transitionOrigin.left + transitionOrigin.width / 2 - (target.left + target.width / 2)
      const dy = transitionOrigin.top + transitionOrigin.height / 2 - (target.top + target.height / 2)
      const scale = Math.max(0.42, Math.min(1.45, transitionOrigin.height / Math.max(1, target.height)))
      const isFlat = transitionOrigin.mode === 'flat' || transitionOrigin.mode === 'collage'

      el.style.transition = 'none'
      el.style.transform = isFlat
        ? `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`
        : `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(3)}) perspective(1200px) rotateY(32deg)`
      el.style.opacity = isFlat ? '1' : '0.92'
      void el.offsetWidth

      const raf = requestAnimationFrame(() => {
        el.style.transition =
          'transform 620ms cubic-bezier(0.16, 1, 0.3, 1), opacity 400ms ease, box-shadow 620ms cubic-bezier(0.16, 1, 0.3, 1)'
        el.style.transform = isFlat
          ? 'translate3d(0, 0, 0) scale(1)'
          : 'translate3d(0, 0, 0) scale(1) perspective(1200px) rotateY(0deg)'
        el.style.opacity = '1'
      })
      clearDetailTransitionOrigin()
      return () => cancelAnimationFrame(raf)
    }

    if (skipReveal) {
      el.style.transition = 'none'
      el.style.transform = 'translate3d(0, 0, 0) scale(1)'
      el.style.opacity = '1'
      return
    }

    // Gentle fallback reveal when opened from Search or Back navigation
    el.style.transition = 'none'
    el.style.transform = 'translate3d(0, 14px, 0) scale(0.96)'
    el.style.opacity = '0'
    void el.offsetWidth
    const raf = requestAnimationFrame(() => {
      el.style.transition = 'transform 520ms cubic-bezier(0.16, 1, 0.3, 1), opacity 420ms ease'
      el.style.transform = 'translate3d(0, 0, 0) scale(1)'
      el.style.opacity = '1'
    })
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailKey])

  const isPlaylist = activeView === 'playlistDetail'
  const title = isPlaylist
    ? selectedPlaylist?.isFavoritesPlaylist
      ? __t("Favorites")
      : selectedPlaylist?.title ?? ''
    : selectedAlbum?.title ?? ''
  const subtitle = isPlaylist
    ? selectedPlaylist?.creator || __t("Playlists")
    : selectedAlbum?.artist ?? ''
  const coverUrl = isPlaylist ? selectedPlaylist?.coverUrl : selectedAlbum?.coverUrl
  const tracks: Track[] = isPlaylist ? selectedPlaylistTracks : selectedAlbum?.tracks ?? []
  const loading = isPlaylist ? selectedPlaylistLoading : selectedAlbumLoading
  const playlistEditable = Boolean(
    isPlaylist && selectedPlaylist && (selectedPlaylist.isVinylPlaylist || selectedPlaylist.canEdit)
  )
  const playlistReadOnly = Boolean(isPlaylist && selectedPlaylist && !playlistEditable)

  const albumIncomplete = Boolean(!isPlaylist && selectedAlbum && selectedAlbum.tracklistComplete === false)
  const metaLine = isPlaylist
    ? [
        __tTpl("{0} tracks total", [tracks.length]),
        selectedPlaylist?.isVinylPlaylist
          ? __t("Vinyl playlist · all sources")
          : selectedPlaylist?.canEdit
            ? __t("Editable in the music service")
            : __t("Read-only playlist")
      ]
        .filter(Boolean)
        .join(' · ')
    : [
        selectedAlbum?.genre,
        selectedAlbum?.year,
        albumIncomplete
          ? __t("Available tracks from your library")
          : selectedAlbum && selectedAlbum.totalPlayCount > 0
            ? __tTpl("Played {0} times in total", [selectedAlbum.totalPlayCount])
            : selectedAlbum
              ? __tTpl("{0} tracks total", [selectedAlbum.trackCount || tracks.length])
              : ''
      ]
        .filter(Boolean)
        .join(' · ')

  const textColor = '#f5f8fc'
  const subTextColor = 'rgba(245, 248, 252, 0.78)'

  const sameQueue =
    tracks.length > 0 &&
    queue.length === tracks.length &&
    queue.every((t, i) => t.id === tracks[i].id && t.source === tracks[i].source)
  const sameListPlaying = sameQueue && isPlaying

  const handlePlayButton = () => {
    if (tracks.length === 0) return
    if (sameQueue) {
      void togglePlayPause()
      return
    }
    void playTrackList(tracks, 0, detailAutoOpenPlayer)
  }

  const handleShufflePlay = () => {
    if (tracks.length === 0) return
    const shuffled = [...tracks].sort(() => Math.random() - 0.5)
    void playTrackList(shuffled, 0, detailAutoOpenPlayer)
  }

  return (
    <section
      className={`detail-scene ${isReturningFromPlayer ? 'from-player' : ''}`}
      style={{
        color: textColor,
        background: `radial-gradient(circle at 24% 36%, ${palette.meshColors[0] || palette.bgPrimary} 0%, ${palette.meshColors[1] || palette.bgSecondary} 56%, ${palette.bgTertiary} 100%)`
      }}
    >
      {/* Multi-color fluid ambient canvas extracted directly from the album cover */}
      <FluidBackdrop
        colors={palette.meshColors}
        isPlaying={isPlaying}
        styleMode={backdropStyle}
      />
      <div className="detail-backdrop-scrim" aria-hidden="true" />

      <div className="detail-body">
        {/* Left Album Cover Sleeve (FLIP morph target — native motion cover ONLY if currently playing album) */}
        <div ref={sleeveRef} className="detail-sleeve">
          <CoverArt
            src={coverUrl}
            alt={title}
            highRes
            motionUrl={
              !isPlaylist && selectedAlbum?.id && currentTrack?.albumId === selectedAlbum.id
                ? currentMotionCoverUrl
                : null
            }
          />
          {isPlaylist && selectedPlaylist?.isVinylPlaylist && !selectedPlaylist.isFavoritesPlaylist && (
            <div className="detail-cover-tools">
              <button
                type="button"
                className="detail-cover-tool-btn"
                onClick={(e) => {
                  e.stopPropagation()
                  void setSelectedPlaylistCover()
                }}
                title={__t("Choose a picture for this playlist")}
              >
                <ImageIcon size={14} />
                {__t("Change cover")}
              </button>
              {selectedPlaylist.extra?.customCover && (
                <button
                  type="button"
                  className="detail-cover-tool-btn"
                  onClick={(e) => {
                    e.stopPropagation()
                    void removeSelectedPlaylistCover()
                  }}
                  title={__t("Use the first track cover again")}
                >
                  {__t("Auto cover")}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Right Info + Play / Shuffle + Tracklist */}
        <div className={`detail-right ${isReturningFromPlayer ? 'from-player' : ''}`}>
          <div style={{ textAlign: 'center', marginBottom: 4 }}>
            {isPlaylist && editingTitle ? (
              <form
                className="playlist-title-edit"
                onSubmit={async (e) => {
                  e.preventDefault()
                  if (!titleDraft.trim() || playlistBusy) return
                  setPlaylistBusy(true)
                  const ok = await renameSelectedPlaylist(titleDraft.trim())
                  setPlaylistBusy(false)
                  if (ok) setEditingTitle(false)
                }}
              >
                <input
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  maxLength={120}
                  aria-label={__t("Playlist name")}
                />
                <button type="submit" disabled={!titleDraft.trim() || playlistBusy} title={__t("Save")}>
                  {playlistBusy ? <Loader2 size={15} className="spin-icon" /> : <Check size={16} />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingTitle(false)
                    setTitleDraft('')
                  }}
                  title={__t("Cancel")}
                >
                  <X size={16} />
                </button>
              </form>
            ) : (
              <div className="playlist-title-row">
                <h1
                  style={{
                    fontSize: 28,
                    fontWeight: 700,
                    letterSpacing: '-0.01em',
                    lineHeight: 1.22,
                    marginBottom: 6
                  }}
                >
                  {title}
                </h1>
                {playlistEditable && !selectedPlaylist?.isFavoritesPlaylist && (
                  <button
                    type="button"
                    className="playlist-title-tool"
                    onClick={() => {
                      setTitleDraft(title)
                      setEditingTitle(true)
                      setConfirmDelete(false)
                    }}
                    title={__t("Rename playlist")}
                    aria-label={__t("Rename playlist")}
                  >
                    <Pencil size={14} />
                  </button>
                )}
              </div>
            )}
            {!isPlaylist && selectedAlbum ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexWrap: 'wrap',
                  gap: 6,
                  fontSize: 16,
                  fontWeight: 500,
                  color: subTextColor
                }}
              >
                {subtitle
                  .split(/\s*(?:\/|、)\s*/)
                  .map((s) => s.trim())
                  .filter(Boolean)
                  .map((artistName, i, arr) => (
                    <React.Fragment key={`${artistName}-${i}`}>
                      <button
                        type="button"
                        className="detail-artist-link"
                        style={{ color: subTextColor }}
                        onClick={() => void openArtist(selectedAlbum.source, artistName)}
                        title={__tTpl("View the homepage of singer \"{0}\"", [artistName])}
                      >
                        {artistName}
                      </button>
                      {i < arr.length - 1 && <span style={{ opacity: 0.45 }}>/</span>}
                    </React.Fragment>
                  ))}
              </div>
            ) : (
              <div style={{ fontSize: 16, fontWeight: 500, color: subTextColor }}>{subtitle}</div>
            )}
            {metaLine && (
              <div style={{ fontSize: 13, marginTop: 6, color: subTextColor, opacity: 0.85 }}>
                {metaLine}
              </div>
            )}
            {isPlaylist && selectedPlaylist?.isVinylPlaylist && !selectedPlaylist.isFavoritesPlaylist && (
              <div className="playlist-description-block">
                {editingDescription ? (
                  <form
                    className="playlist-description-form"
                    onSubmit={async (e) => {
                      e.preventDefault()
                      setPlaylistBusy(true)
                      const ok = await setSelectedPlaylistDescription(descriptionDraft)
                      setPlaylistBusy(false)
                      if (ok) setEditingDescription(false)
                    }}
                  >
                    <textarea
                      autoFocus
                      value={descriptionDraft}
                      onChange={(e) => setDescriptionDraft(e.target.value)}
                      maxLength={600}
                      rows={3}
                      placeholder={__t("Tell people what this playlist is about...")}
                      aria-label={__t("Playlist description")}
                    />
                    <div className="playlist-description-actions">
                      <button type="submit" disabled={playlistBusy} title={__t("Save")}>
                        {playlistBusy ? <Loader2 size={14} className="spin-icon" /> : <Check size={14} />}
                        {__t("Save")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingDescription(false)
                          setDescriptionDraft(selectedPlaylist.description ?? '')
                        }}
                      >
                        {__t("Cancel")}
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    {selectedPlaylist.description && (
                      <p className="playlist-description-text">{selectedPlaylist.description}</p>
                    )}
                    <button
                      type="button"
                      className="playlist-description-edit-btn"
                      onClick={() => {
                        setDescriptionDraft(selectedPlaylist.description ?? '')
                        setEditingDescription(true)
                      }}
                    >
                      <Pencil size={12} />
                      {selectedPlaylist.description ? __t("Edit description") : __t("Add description")}
                    </button>
                  </>
                )}
              </div>
            )}
            {albumIncomplete && (
              <div className="album-incomplete-note">
                {__t("This source does not provide the full track list. Showing the tracks available in your library.")}
              </div>
            )}
          </div>

          <div className="detail-actions">
            <button
              className="detail-action-pill"
              onClick={handlePlayButton}
              disabled={tracks.length === 0}
            >
              {sameListPlaying ? (
                <Pause size={15} fill="currentColor" />
              ) : (
                <Play size={15} fill="currentColor" />
              )}
              {sameListPlaying ? __t("Pause") : __t("Play")}
            </button>
            <button
              className="detail-action-pill"
              onClick={handleShufflePlay}
              disabled={tracks.length === 0}
            >
              <Shuffle size={15} />
              {__t("Shuffle")}</button>
            {!isPlaylist && selectedAlbum && selectedAlbum.source !== 'local' && (() => {
              const albumSaved = savedAlbumKeys.has(
                `${selectedAlbum.source}::${selectedAlbum.id}`
              )
              return (
                <button
                  type="button"
                  className={`detail-action-pill album-collect-pill ${albumSaved ? 'is-collected' : ''}`}
                  onClick={() => void toggleCollectAlbum(selectedAlbum)}
                  disabled={selectedAlbumLoading}
                  title={
                    albumSaved
                      ? __t("Remove album from saved library")
                      : __t("Add album to library")
                  }
                  aria-pressed={albumSaved}
                >
                  <Heart
                    size={15}
                    fill={albumSaved ? 'currentColor' : 'none'}
                    style={albumSaved ? { color: '#fb7185' } : undefined}
                  />
                  {albumSaved ? __t("In library") : __t("Add to library")}
                </button>
              )
            })()}
            {!isPlaylist && selectedAlbum && (
              <button
                className={`detail-action-pill ${crossAlbumHop ? 'active-hop' : ''}`}
                onClick={() =>
                  void startCrossAlbumHop(selectedAlbum, tracks, detailAutoOpenPlayer)
                }
                disabled={tracks.length === 0}
                title={__t("After playing one song from this album, it will automatically switch to the next album randomly to play one song.")}
              >
                <Dices size={15} />
                {__t("Travel across albums")}</button>
            )}
            {isPlaylist && selectedPlaylist && playlistEditable && (
              <>
                <button
                  className="detail-action-pill playlist-edit-pill"
                  onClick={() => openPlaylistTracksPicker(selectedPlaylist)}
                >
                  <Plus size={15} />
                  {__t("Add tracks")}
                </button>
                {!selectedPlaylist.isFavoritesPlaylist && (
                  <button
                    className={`detail-action-pill playlist-delete-pill ${confirmDelete ? 'is-confirming' : ''}`}
                    onClick={() => setConfirmDelete((v) => !v)}
                    title={__t("Delete playlist")}
                  >
                    <Trash2 size={15} />
                    {__t("Delete")}
                  </button>
                )}
              </>
            )}
            {!isPlaylist && selectedAlbum && (
              <button
                className="detail-action-pill playlist-delete-pill"
                onClick={() => void hideAlbumFromLibrary(selectedAlbum)}
                title={__t("Remove album from library")}
              >
                <Trash2 size={15} />
                {__t("Remove")}
              </button>
            )}
            {isPlaylist && selectedPlaylist && playlistReadOnly && (
              <>
                <button
                  className="detail-action-pill playlist-copy-pill"
                  onClick={() => void copySelectedPlaylistToVinyl()}
                  title={__t("Save an editable copy as a Vinyl playlist. The original stays unchanged.")}
                >
                  <Copy size={15} />
                  {__t("Save a copy to Vinyl")}
                </button>
                <button
                  className="detail-action-pill playlist-delete-pill"
                  onClick={() => void hidePlaylistFromLibrary(selectedPlaylist)}
                  title={__t("Hide playlist from library")}
                >
                  <Trash2 size={15} />
                  {__t("Hide")}
                </button>
              </>
            )}
          </div>

          {isPlaylist && selectedPlaylist && playlistReadOnly && (
            <div className="playlist-readonly-note">
              <Lock size={13} />
              <span>
                {__t("This playlist is read-only because the service does not allow editing it. Save a Vinyl copy to add, remove and reorder tracks across any sources.")}
              </span>
            </div>
          )}

          {isPlaylist && selectedPlaylist && confirmDelete && (
            <div className="playlist-delete-confirm">
              <span>
                {selectedPlaylist.isVinylPlaylist
                  ? __t("Delete this Vinyl playlist? Tracks stay in your library.")
                  : __tTpl("Delete playlist “{0}” in the music service? This cannot be undone.", [selectedPlaylist.title])}
              </span>
              <button
                type="button"
                className="playlist-delete-confirm-yes"
                disabled={playlistBusy}
                onClick={async () => {
                  setPlaylistBusy(true)
                  await deleteSelectedPlaylist()
                  setPlaylistBusy(false)
                }}
              >
                {playlistBusy ? <Loader2 size={13} className="spin-icon" /> : <Trash2 size={13} />}
                {__t("Delete playlist")}
              </button>
              <button
                type="button"
                className="playlist-delete-confirm-no"
                onClick={() => setConfirmDelete(false)}
              >
                {__t("Cancel")}
              </button>
            </div>
          )}

          {loading ? (
            <div
              style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                color: subTextColor
              }}
            >
              <Loader2 size={20} className="dock-mini-cover spinning" />
              <span style={{ fontSize: 13 }}>{__t("Loading track list...")}</span>
            </div>
          ) : tracks.length === 0 ? (
            <div
              style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: subTextColor,
                fontSize: 14
              }}
            >
              {__t("No tracks yet")}</div>
          ) : (
            <div className="tracklist-scroll">
              {tracks.map((track, idx) => {
                const active = currentTrack?.id === track.id && currentTrack?.source === track.source
                const favorite = favoriteKeys.has(`${track.source}::${track.id}`)
                return (
                  <div
                    key={`${track.id}-${idx}`}
                    className={`track-row ${active ? 'playing' : ''}`}
                    onClick={() => {
                      if (active) void togglePlayPause()
                      else void playTrackList(tracks, idx, detailAutoOpenPlayer)
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      openTrackMenu(track, e.clientX, e.clientY, () =>
                        active ? void togglePlayPause() : void playTrackList(tracks, idx, detailAutoOpenPlayer)
                      )
                    }}
                  >
                    <span
                      style={{
                        fontSize: 13,
                        fontVariantNumeric: 'tabular-nums',
                        color: subTextColor
                      }}
                    >
                      {String(track.trackNo ?? idx + 1).padStart(2, '0')}
                    </span>

                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 15,
                          fontWeight: active ? 600 : 500,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8
                        }}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {track.title}
                        </span>
                        {active && isPlaying && (
                          <span
                            style={{
                              fontSize: 11,
                              padding: '1px 7px',
                              borderRadius: 999,
                              background: 'rgba(255,255,255,0.22)'
                            }}
                          >
                            {__t("Playing")}</span>
                        )}
                      </div>
                      {isPlaylist && (
                        <div
                          style={{
                            fontSize: 12,
                            color: subTextColor,
                            marginTop: 2,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {track.artist} · {track.albumTitle}
                        </div>
                      )}
                    </div>

                    <div className="detail-track-actions">
                      {isPlaylist && playlistEditable && (
                        <>
                          <button
                            type="button"
                            className="detail-track-action-btn playlist-track-move"
                            disabled={idx === 0 || playlistBusy}
                            onClick={async (e) => {
                              e.stopPropagation()
                              setPlaylistBusy(true)
                              await moveTrackInSelectedPlaylist(track, -1)
                              setPlaylistBusy(false)
                            }}
                            title={__t("Move up")}
                            aria-label={__tTpl("Move {0} up", [track.title])}
                            style={{ color: subTextColor, opacity: idx === 0 ? 0.28 : undefined }}
                          >
                            <ArrowUp size={14} />
                          </button>
                          <button
                            type="button"
                            className="detail-track-action-btn playlist-track-move"
                            disabled={idx === tracks.length - 1 || playlistBusy}
                            onClick={async (e) => {
                              e.stopPropagation()
                              setPlaylistBusy(true)
                              await moveTrackInSelectedPlaylist(track, 1)
                              setPlaylistBusy(false)
                            }}
                            title={__t("Move down")}
                            aria-label={__tTpl("Move {0} down", [track.title])}
                            style={{
                              color: subTextColor,
                              opacity: idx === tracks.length - 1 ? 0.28 : undefined
                            }}
                          >
                            <ArrowDown size={14} />
                          </button>
                          <button
                            type="button"
                            className="detail-track-action-btn playlist-track-remove"
                            disabled={playlistBusy}
                            onClick={async (e) => {
                              e.stopPropagation()
                              setPlaylistBusy(true)
                              await removeTrackFromSelectedPlaylist(track)
                              setPlaylistBusy(false)
                            }}
                            title={__t("Remove from playlist")}
                            aria-label={__tTpl("Remove {0} from playlist", [track.title])}
                            style={{ color: subTextColor }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="detail-track-action-btn"
                        onClick={(e) => {
                          e.stopPropagation()
                          playTrackNext(track)
                        }}
                        title={__t("Play next")}
                        aria-label={__tTpl("Play {0} next", [track.title])}
                        style={{ color: subTextColor }}
                      >
                        <ListStart size={14} />
                      </button>
                      <button
                        type="button"
                        className="detail-track-action-btn"
                        onClick={(e) => {
                          e.stopPropagation()
                          addTrackToQueue(track)
                        }}
                        title={__t("Add to queue")}
                        aria-label={__tTpl("Add {0} to play queue", [track.title])}
                        style={{ color: subTextColor }}
                      >
                        <ListPlus size={14} />
                      </button>
                      <button
                        type="button"
                        className={`detail-track-heart ${favorite ? 'is-liked' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void toggleLikeTrack(track)
                        }}
                        title={
                          favorite
                            ? __t("Remove from Favorites")
                            : __t("Add to Favorites")
                        }
                        style={{
                          color: favorite ? '#f43f5e' : subTextColor
                        }}
                      >
                        <Heart size={14} fill={favorite ? 'currentColor' : 'none'} />
                      </button>
                    </div>

                    <span
                      style={{
                        fontSize: 13,
                        fontVariantNumeric: 'tabular-nums',
                        color: subTextColor
                      }}
                    >
                      {formatDurationPrime(track.duration)}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
