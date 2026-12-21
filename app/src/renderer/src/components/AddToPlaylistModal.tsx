import { t as __t } from '../i18n'
import React, { useEffect, useRef, useState } from 'react'
import { Check, FolderPlus, Heart, ListMusic, Loader2, Plus, RefreshCw, X } from 'lucide-react'
import type { MusicSource, Playlist, Track } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { CoverArt } from './CoverArt'
import { SourceLogo } from './SourceLogo'

const SOURCE_LABELS: Record<MusicSource, string> = {
  yandex: __t("Yandex Music"),
  youtube: 'YouTube Music',
  spotify: 'Spotify',
  soundcloud: 'SoundCloud',
  vk: 'VK Music',
  custom: __t("Custom source"),
  local: __t("Local library")
}

export const AddToPlaylistModal: React.FC = () => {
  const pickerTrack = useAppStore((s) => s.playlistPickerTrack)
  const closePlaylistPicker = useAppStore((s) => s.closePlaylistPicker)
  const addTrackToPlaylist = useAppStore((s) => s.addTrackToPlaylist)
  const createVinylPlaylist = useAppStore((s) => s.createVinylPlaylist)
  const authStatuses = useAppStore((s) => s.authStatuses)
  const openSourceHub = useAppStore((s) => s.openSourceHub)
  const [availablePlaylists, setAvailablePlaylists] = useState<Playlist[]>([])

  // Keep last non-null track during exit animation so closing glides smoothly
  const [renderedTrack, setRenderedTrack] = useState<Track | null>(pickerTrack)
  const [closing, setClosing] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [busyPlaylistId, setBusyPlaylistId] = useState<string | null>(null)
  const [addedIds, setAddedIds] = useState<Record<string, boolean>>({})

  // Quick create playlist form
  const [creatingOpen, setCreatingOpen] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [creatingBusy, setCreatingBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (pickerTrack) {
      setRenderedTrack(pickerTrack)
      setClosing(false)
      setBusyPlaylistId(null)
      setAddedIds({})
      setCreatingOpen(false)
      setNewTitle('')
      setCreatingBusy(false)
      return
    }
    if (!renderedTrack) return
    setClosing(true)
    const timer = window.setTimeout(() => {
      setRenderedTrack(null)
      setClosing(false)
    }, 220)
    return () => window.clearTimeout(timer)
  }, [pickerTrack, renderedTrack])

  useEffect(() => {
    if (creatingOpen) {
      window.requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [creatingOpen])

  const activeTrack = pickerTrack ?? renderedTrack
  const source = activeTrack?.source ?? 'local'
  const isLoggedIn = source === 'local' ? true : Boolean(authStatuses[source as keyof typeof authStatuses]?.loggedIn)

  const loadPlaylists = async (track: Track, silent = false) => {
    if (!window.vinylAPI) return
    if (!silent) setRefreshing(true)
    try {
      const native = await window.vinylAPI.listVinylPlaylists().catch(() => [])
      let provider: Playlist[] = []
      const logged =
        track.source === 'local' || Boolean(useAppStore.getState().authStatuses[track.source]?.loggedIn)
      if (logged) {
        const all = await window.vinylAPI.getPlaylists(track.source).catch(() => [])
        provider = all.filter(
          (p) => !p.isVinylPlaylist && p.canEdit !== false && p.source === track.source
        )
      }
      setAvailablePlaylists([...native, ...provider])
    } finally {
      if (!silent) setRefreshing(false)
    }
  }

  useEffect(() => {
    if (!pickerTrack) return
    const st = useAppStore.getState()
    const nativeNow = st.spaces.all?.playlists.filter((p) => p.isVinylPlaylist) ?? []
    setAvailablePlaylists(nativeNow)
    void loadPlaylists(pickerTrack)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickerTrack?.id, pickerTrack?.source])

  const handleRefreshPlaylists = async () => {
    if (!activeTrack || refreshing) return
    await loadPlaylists(activeTrack)
  }

  const vinylPlaylists = availablePlaylists.filter((p) => p.isVinylPlaylist)
  const providerPlaylists = availablePlaylists.filter((p) => !p.isVinylPlaylist)

  const handlePickPlaylist = async (playlist: Playlist) => {
    if (!activeTrack || busyPlaylistId || creatingBusy) return
    setBusyPlaylistId(playlist.id)
    try {
      const res = await addTrackToPlaylist(playlist, activeTrack)
      if (res.ok) {
        setAddedIds((prev) => ({ ...prev, [playlist.id]: true }))
      }
    } finally {
      setBusyPlaylistId(null)
    }
  }

  const handleCreateAndAdd = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!activeTrack || creatingBusy) return
    const trimmed = newTitle.trim()
    if (!trimmed) {
      inputRef.current?.focus()
      return
    }
    setCreatingBusy(true)
    try {
      const created = await createVinylPlaylist(trimmed, activeTrack)
      if (created) {
        setAddedIds((prev) => ({ ...prev, [created.id]: true }))
        setAvailablePlaylists((prev) => [created, ...prev.filter((p) => p.id !== created.id)])
        setNewTitle('')
        setCreatingOpen(false)
      }
    } finally {
      setCreatingBusy(false)
    }
  }

  const renderPlaylistRow = (pl: Playlist) => {
    const isBusy = busyPlaylistId === pl.id
    const isAdded = Boolean(addedIds[pl.id])
    return (
      <button
        key={pl.id}
        type="button"
        className={`playlist-picker-row ${isAdded ? 'is-added' : ''}`}
        onClick={() => void handlePickPlaylist(pl)}
        disabled={Boolean(busyPlaylistId) || creatingBusy}
      >
        <div className="playlist-picker-row-cover">
          {pl.coverUrl ? (
            <CoverArt src={pl.coverUrl} alt={pl.title} thumb />
          ) : (
            <div className="playlist-picker-row-fallback">
              {pl.isLikedPlaylist || pl.isFavoritesPlaylist ? <Heart size={15} /> : <ListMusic size={15} />}
            </div>
          )}
        </div>
        <div className="playlist-picker-row-info">
          <div className="playlist-picker-row-title">
            {pl.isFavoritesPlaylist ? __t("Favorites") : pl.title}
            {pl.isVinylPlaylist && <span className="playlist-picker-vinyl-tag">Vinyl</span>}
          </div>
          <div className="playlist-picker-row-sub">
            {pl.trackCount} {__t("Tracks")}
            {pl.isLikedPlaylist ? __t("· I like") : ''}
            {!pl.isVinylPlaylist && pl.source ? ` · ${SOURCE_LABELS[pl.source]}` : ''}
          </div>
        </div>
        <span className={`playlist-picker-row-badge ${isAdded ? 'done' : ''}`}>
          {isBusy ? (
            <Loader2 size={14} className="spin-icon" />
          ) : isAdded ? (
            <>
              <Check size={13} />
              <span>{__t("Already joined")}</span>
            </>
          ) : (
            <Plus size={15} />
          )}
        </span>
      </button>
    )
  }

  if (!activeTrack) return null

  return (
    <div
      className={`playlist-picker-backdrop ${closing ? 'is-closing' : ''}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closePlaylistPicker()
      }}
    >
      <div
        className={`playlist-picker-modal ${closing ? 'is-closing' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={__t("Add to playlist")}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="playlist-picker-head">
          <div className="playlist-picker-track">
            <div className="playlist-picker-cover">
              <CoverArt src={activeTrack.coverUrl} alt={activeTrack.title} thumb />
            </div>
            <div className="playlist-picker-track-meta">
              <div className="playlist-picker-heading-row">
                <span className="playlist-picker-kicker">{__t("Add to playlist")}</span>
              </div>
              <div className="playlist-picker-track-title" title={activeTrack.title}>
                {activeTrack.title}
              </div>
              <div className="playlist-picker-track-sub" title={activeTrack.artist}>
                {activeTrack.artist}
              </div>
            </div>
          </div>

          <div className="playlist-picker-head-actions">
            {isLoggedIn && (
              <button
                type="button"
                className="playlist-picker-icon-btn"
                onClick={() => void handleRefreshPlaylists()}
                disabled={refreshing}
                title={__t("Refresh playlist list")}
              >
                <RefreshCw size={14} className={refreshing ? 'spin-icon' : ''} />
              </button>
            )}
            <button
              type="button"
              className="playlist-picker-icon-btn"
              onClick={closePlaylistPicker}
              title={__t("Close (Esc)")}
              aria-label={__t("Close")}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Quick Create Playlist Trigger / Form (always creates a Vinyl-owned playlist) */}
        <div className="playlist-picker-create-wrap">
          {!creatingOpen ? (
            <button
              type="button"
              className="playlist-picker-create-trigger"
              onClick={() => setCreatingOpen(true)}
            >
              <span className="playlist-picker-create-icon">
                <FolderPlus size={16} />
              </span>
              <span>{__t("New Vinyl playlist with current track")}</span>
              <Plus size={15} className="playlist-picker-create-plus" />
            </button>
          ) : (
            <form className="playlist-picker-create-form" onSubmit={(e) => void handleCreateAndAdd(e)}>
              <input
                ref={inputRef}
                type="text"
                className="playlist-picker-input"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder={__t("Enter new playlist name...")}
                maxLength={48}
                disabled={creatingBusy}
              />
              <button
                type="submit"
                className="playlist-picker-primary-btn"
                disabled={creatingBusy || !newTitle.trim()}
              >
                {creatingBusy ? <Loader2 size={14} className="spin-icon" /> : __t("Create and join")}
              </button>
              <button
                type="button"
                className="playlist-picker-ghost-btn"
                onClick={() => {
                  setCreatingOpen(false)
                  setNewTitle('')
                }}
                disabled={creatingBusy}
              >
                {__t("Cancel")}</button>
            </form>
          )}
        </div>

        {/* Editable Playlists List: native Vinyl first (any source), then same-source provider playlists */}
        <div className="playlist-picker-list">
          {vinylPlaylists.length > 0 && (
            <>
              <div className="playlist-picker-group-title">
                <span className="playlist-picker-group-badge">Vinyl</span>
                {__t("Vinyl playlists accept tracks from every source")}
              </div>
              {vinylPlaylists.map(renderPlaylistRow)}
            </>
          )}

          {providerPlaylists.length > 0 && (
            <>
              <div className="playlist-picker-group-title">
                <SourceLogo source={source} className="playlist-picker-group-logo" />
                {SOURCE_LABELS[source]} · {__t("editable playlists")}
              </div>
              {providerPlaylists.map(renderPlaylistRow)}
            </>
          )}

          {!isLoggedIn && (
            <div className="playlist-picker-empty compact playlist-picker-login-inline">
              <ListMusic size={20} />
              <p>
                {__t("Sign in to")} {SOURCE_LABELS[source]} {__t("to also add tracks to that service's own playlists. Vinyl playlists work without an account.")}
              </p>
              <button
                type="button"
                className="playlist-picker-primary-btn"
                onClick={() => {
                  closePlaylistPicker()
                  openSourceHub(source === 'local' ? undefined : source)
                }}
              >
                {__t("Go to login")}
              </button>
            </div>
          )}

          {vinylPlaylists.length === 0 && providerPlaylists.length === 0 && (
            <div className="playlist-picker-empty compact">
              <ListMusic size={22} />
              <p>
                {refreshing
                  ? __t("Loading playlist...")
                  : __t("There are no playlists yet. Create a Vinyl playlist with the button above.")}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
