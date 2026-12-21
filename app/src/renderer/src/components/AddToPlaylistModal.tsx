import { t as __t } from '../i18n'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Check, FolderPlus, Heart, ListMusic, Loader2, Plus, RefreshCw, X } from 'lucide-react'
import type { MusicSource, Playlist, Track } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { CoverArt } from './CoverArt'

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
  const createPlaylistForSource = useAppStore((s) => s.createPlaylistForSource)
  const spaces = useAppStore((s) => s.spaces)
  const authStatuses = useAppStore((s) => s.authStatuses)
  const openSourceHub = useAppStore((s) => s.openSourceHub)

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
  const space = spaces[source]
  const isLoggedIn = source === 'local' ? true : Boolean(authStatuses[source]?.loggedIn)

  const editablePlaylists = useMemo(() => {
    const raw = space?.playlists ?? []
    return raw.filter((p) => p.canEdit !== false)
  }, [space?.playlists])

  const handleRefreshPlaylists = async () => {
    if (!activeTrack || !window.vinylAPI || refreshing) return
    setRefreshing(true)
    try {
      const playlists = await window.vinylAPI.getPlaylists(activeTrack.source)
      useAppStore.setState((s) => ({
        spaces: {
          ...s.spaces,
          [activeTrack.source]: {
            ...s.spaces[activeTrack.source],
            playlists
          }
        }
      }))
    } finally {
      setRefreshing(false)
    }
  }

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
      const res = await createPlaylistForSource(activeTrack.source, trimmed, activeTrack)
      if (res.ok) {
        if (res.playlist) {
          setAddedIds((prev) => ({ ...prev, [res.playlist!.id]: true }))
        }
        setNewTitle('')
        setCreatingOpen(false)
      }
    } finally {
      setCreatingBusy(false)
    }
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

        {!isLoggedIn ? (
          <div className="playlist-picker-empty">
            <ListMusic size={26} />
            <p>{__t("Please log in first")}{" "}{SOURCE_LABELS[source]} {" "}{__t("Account to synchronize self-created playlists")}</p>
            <button
              type="button"
              className="playlist-picker-primary-btn"
              onClick={() => {
                closePlaylistPicker()
                openSourceHub(source)
              }}
            >
              {__t("Go to login")}</button>
          </div>
        ) : (
          <>
            {/* Quick Create Playlist Trigger / Form */}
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
                  <span>{__t("New playlist with current track")}</span>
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

            {/* Editable Playlists List */}
            <div className="playlist-picker-list">
              {editablePlaylists.length === 0 ? (
                <div className="playlist-picker-empty compact">
                  <ListMusic size={22} />
                  <p>
                    {refreshing
                      ? __t("Loading playlist...")
                      : __t("There is currently no self-created playlist to add. Click the button above to create a new one.")}
                  </p>
                </div>
              ) : (
                editablePlaylists.map((pl) => {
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
                            {pl.isLikedPlaylist ? <Heart size={15} /> : <ListMusic size={15} />}
                          </div>
                        )}
                      </div>
                      <div className="playlist-picker-row-info">
                        <div className="playlist-picker-row-title">{pl.title}</div>
                        <div className="playlist-picker-row-sub">
                          {pl.trackCount} {" "}{__t("Tracks")}{pl.isLikedPlaylist ? __t("· I like") : ''}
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
                })
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
