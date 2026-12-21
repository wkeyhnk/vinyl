import { t as __t, tTpl as __tTpl } from '../i18n'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Loader2, Plus, Search, X } from 'lucide-react'
import type { Album, LibrarySource, Playlist, Track } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { CoverArt } from './CoverArt'
import { SourceLogo } from './SourceLogo'

function flattenShelfTracks(shelf: { visibleAlbums: Album[]; hiddenAlbums: Album[]; singles?: Album[] } | null | undefined): Track[] {
  if (!shelf) return []
  const out: Track[] = []
  const seen = new Set<string>()
  for (const album of [...shelf.visibleAlbums, ...shelf.hiddenAlbums, ...(shelf.singles ?? [])]) {
    for (const track of album.tracks ?? []) {
      const key = `${track.source}::${track.id}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(track)
    }
  }
  return out
}

export const PlaylistTracksPickerModal: React.FC = () => {
  const target = useAppStore((s) => s.playlistTracksTarget)
  const selectedPlaylistTracks = useAppStore((s) => s.selectedPlaylistTracks)
  const close = useAppStore((s) => s.closePlaylistTracksPicker)
  const addTrack = useAppStore((s) => s.addTrackToSelectedPlaylist)

  const [query, setQuery] = useState('')
  const [searchResults, setSearchResults] = useState<Track[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [addingKey, setAddingKey] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)
  const requestIdRef = useRef(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!target) return
    setQuery('')
    setSearchResults(null)
    setFeedback(null)
    setAddingKey(null)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60)
    return () => window.clearTimeout(timer)
  }, [target?.id, target?.source])

  // Debounced search across all sources for Vinyl playlists or the same source for provider playlists.
  useEffect(() => {
    if (!target) return
    const q = query.trim()
    if (!q) {
      setSearchResults(null)
      setSearching(false)
      return
    }
    const requestId = ++requestIdRef.current
    setSearching(true)
    const timer = window.setTimeout(async () => {
      try {
        const res = await window.vinylAPI.search(
          target.isVinylPlaylist ? 'all' : target.source,
          q
        )
        if (requestIdRef.current !== requestId) return
        const tracks = target.isVinylPlaylist
          ? res.tracks
          : res.tracks.filter((t) => t.source === target.source)
        setSearchResults(tracks)
      } catch {
        if (requestIdRef.current === requestId) setSearchResults([])
      } finally {
        if (requestIdRef.current === requestId) setSearching(false)
      }
    }, 280)
    return () => window.clearTimeout(timer)
  }, [query, target?.id, target?.source, target?.isVinylPlaylist])

  const libraryTracks = useMemo(() => {
    if (!target) return []
    const st = useAppStore.getState()
    if (target.isVinylPlaylist) {
      const fromAll = flattenShelfTracks(st.spaces.all?.shelf)
      if (fromAll.length > 0) return fromAll
      const fromActive = flattenShelfTracks(st.spaces[st.activeSource]?.shelf)
      if (fromActive.length > 0) return fromActive
    }
    const fromSource = flattenShelfTracks(st.spaces[target.source]?.shelf)
    return target.isVinylPlaylist
      ? fromSource
      : fromSource.filter((t) => t.source === target.source)
  }, [target])

  const visibleTracks = searchResults ?? libraryTracks
  const existingKeys = useMemo(
    () => new Set(selectedPlaylistTracks.map((t) => `${t.source}::${t.id}`)),
    [selectedPlaylistTracks]
  )
  const sourceKeys = useMemo(
    () => new Set(selectedPlaylistTracks.map((t) => `${t.source}::${t.id}`)),
    [selectedPlaylistTracks]
  )

  if (!target) return null

  const handleAdd = async (track: Track) => {
    const key = `${track.source}::${track.id}`
    if (addingKey) return
    setAddingKey(key)
    setFeedback(null)
    try {
      const ok = await addTrack(track)
      if (!ok) {
        setFeedback(__t("Could not add this track to the playlist"))
      } else {
        const state = useAppStore.getState()
        const added = state.selectedPlaylistTracks.some(
          (t) => t.source === track.source && t.id === track.id
        )
        setFeedback(
          added
            ? __tTpl('Added "{0}"', [track.title])
            : __t("This track is already in the playlist")
        )
      }
    } finally {
      setAddingKey(null)
    }
  }

  const isExisting = (track: Track): boolean => {
    if (existingKeys.has(`${track.source}::${track.id}`)) return true
    // Cross-source duplicate already in a Vinyl playlist.
    if (!target.isVinylPlaylist) return false
    const norm = (v: string) =>
      v
        .toLowerCase()
        .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
    const key = `${norm(track.artist)}::${norm(track.title)}::${Math.round((track.duration || 0) / 3)}`
    return selectedPlaylistTracks.some(
      (t) => `${norm(t.artist)}::${norm(t.title)}::${Math.round((t.duration || 0) / 3)}` === key
    )
  }

  return (
    <div
      className="playlist-tracks-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        className="playlist-tracks-modal"
        role="dialog"
        aria-modal="true"
        aria-label={__t("Add tracks to playlist")}
      >
        <div className="playlist-tracks-head">
          <div className="playlist-tracks-target">
            <div className="playlist-tracks-cover">
              {target.coverUrl ? (
                <CoverArt src={target.coverUrl} alt={target.title} thumb />
              ) : (
                <div className="playlist-tracks-cover-fallback">
                  <Search size={17} />
                </div>
              )}
            </div>
            <div>
              <span className="playlist-tracks-kicker">
                {target.isVinylPlaylist ? __t("Vinyl playlist") : __tTpl("Edit on {0}", [target.source])}
              </span>
              <strong>{target.isFavoritesPlaylist ? __t("Favorites") : target.title}</strong>
              <span className="playlist-tracks-count">
                {selectedPlaylistTracks.length} {__t("tracks")}
              </span>
            </div>
          </div>
          <button type="button" className="playlist-tracks-close" onClick={close} aria-label={__t("Close")}>
            <X size={16} />
          </button>
        </div>

        <div className="playlist-tracks-search">
          <Search size={15} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              target.isVinylPlaylist
                ? __t("Search for any track across connected sources...")
                : __t("Search for tracks in this source...")
            }
            aria-label={__t("Search tracks")}
          />
          {searching && <Loader2 size={15} className="dock-mini-cover spinning" />}
        </div>

        {feedback && <div className="playlist-tracks-feedback">{feedback}</div>}

        <div className="playlist-tracks-body">
          {visibleTracks.length === 0 ? (
            <div className="playlist-tracks-empty">
              {searching
                ? __t("Searching...")
                : query.trim()
                  ? __t("Nothing found. Try another query.")
                  : __t("Start typing to find tracks, or pick from the albums already loaded in your library.")}
            </div>
          ) : (
            visibleTracks.map((track, idx) => {
              const key = `${track.source}::${track.id}`
              const existing = isExisting(track)
              const busy = addingKey === key
              const sources = track.availability?.length
                ? [...new Set(track.availability.map((a) => a.source))]
                : [track.source]
              return (
                <div key={`${key}-${idx}`} className={`playlist-tracks-row ${existing ? 'is-added' : ''}`}>
                  <div className="playlist-tracks-row-cover">
                    <CoverArt src={track.coverUrl} alt={track.title} thumb />
                  </div>
                  <div className="playlist-tracks-row-meta">
                    <strong title={track.title}>{track.title}</strong>
                    <span title={`${track.artist} · ${track.albumTitle}`}>
                      {track.artist}
                      {track.albumTitle ? ` · ${track.albumTitle}` : ''}
                    </span>
                  </div>
                  <div className="playlist-tracks-row-sources" title={sources.join(', ')}>
                    {sources.slice(0, 5).map((src) => (
                      <SourceLogo key={src} source={src} className="playlist-tracks-source-logo" />
                    ))}
                  </div>
                  <button
                    type="button"
                    className={`playlist-tracks-add ${existing ? 'is-added' : ''}`}
                    disabled={existing || Boolean(addingKey)}
                    onClick={() => void handleAdd(track)}
                    title={existing ? __t("Already in this playlist") : __t("Add to playlist")}
                    aria-label={existing ? __t("Already in this playlist") : __tTpl("Add {0} to playlist", [track.title])}
                  >
                    {busy ? (
                      <Loader2 size={15} className="dock-mini-cover spinning" />
                    ) : existing ? (
                      <Check size={15} />
                    ) : (
                      <Plus size={15} />
                    )}
                  </button>
                </div>
              )
            })
          )}
        </div>

        <div className="playlist-tracks-footer">
          <span>
            {target.isVinylPlaylist
              ? __t("Vinyl playlists can mix tracks from every connected source.")
              : __t("Tracks added here are also added to the playlist in the music service.")}
          </span>
          <button type="button" className="playlist-tracks-done" onClick={close}>
            {__t("Done")}
          </button>
        </div>
      </div>
    </div>
  )
}
