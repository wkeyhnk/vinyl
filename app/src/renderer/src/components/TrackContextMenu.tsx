import { t as __t } from '../i18n'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Disc3, FileText, Heart, LayoutGrid, ListMusic, ListPlus, ListStart, Play, UserRound, X } from 'lucide-react'
import { favoriteTrackKey, useAppStore } from '../store/useAppStore'
import { CoverArt } from './CoverArt'

export const TrackContextMenu: React.FC = () => {
  const menu = useAppStore((s) => s.trackMenu)
  const close = useAppStore((s) => s.closeTrackMenu)
  const playTrackList = useAppStore((s) => s.playTrackList)
  const playTrackNext = useAppStore((s) => s.playTrackNext)
  const addTrackToQueue = useAppStore((s) => s.addTrackToQueue)
  const removeQueueTrackAt = useAppStore((s) => s.removeQueueTrackAt)
  const toggleLikeTrack = useAppStore((s) => s.toggleLikeTrack)
  const wallKeys = useAppStore((s) => s.wallKeys)
  const toggleWallTrack = useAppStore((s) => s.toggleWallTrack)
  const openPlaylistPicker = useAppStore((s) => s.openPlaylistPicker)
  const openTrackLyrics = useAppStore((s) => s.openTrackLyrics)
  const openAlbum = useAppStore((s) => s.openAlbum)
  const openArtist = useAppStore((s) => s.openArtist)
  const favoriteKeys = useAppStore((s) => s.favoriteKeys)
  const queue = useAppStore((s) => s.queue)

  const menuRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)

  useLayoutEffect(() => {
    if (!menu) {
      setPos(null)
      return
    }
    const el = menuRef.current
    const w = el?.offsetWidth ?? 248
    const h = el?.offsetHeight ?? 300
    const pad = 10
    const x = Math.max(pad, Math.min(window.innerWidth - w - pad, menu.x + 2))
    const y = Math.max(pad, Math.min(window.innerHeight - h - pad, menu.y + 2))
    setPos({ x, y })
  }, [menu])

  useEffect(() => {
    if (!menu) return
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    const onDismiss = () => close()
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('wheel', onDismiss, true)
    window.addEventListener('resize', onDismiss)
    window.addEventListener('blur', onDismiss)
    const raf = requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLButtonElement>('.track-menu-item')?.focus()
    })
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('wheel', onDismiss, true)
      window.removeEventListener('resize', onDismiss)
      window.removeEventListener('blur', onDismiss)
    }
  }, [menu, close])

  if (!menu) return null

  const track = menu.track
  const canOpenAlbum = Boolean(
    track.albumId &&
      track.albumTitle &&
      track.albumTitle !== 'SoundCloud' &&
      track.albumTitle !== 'YouTube Music' &&
      !track.albumId.startsWith('sc-user-') &&
      !track.albumId.startsWith('yt-channel-') &&
      !track.albumId.startsWith('yt-liked-') &&
      !track.albumId.startsWith('yt-search-')
  )
  const queueIdx = queue.findIndex((t) => t.id === track.id && t.source === track.source)
  const isFavorite = favoriteKeys.has(favoriteTrackKey(track))
  const isOnWall = wallKeys.has(favoriteTrackKey(track))
  const run = (fn: () => void) => {
    close()
    fn()
  }

  return createPortal(
    <div
      ref={menuRef}
      className="track-menu"
      role="menu"
      aria-label={__t("Track actions")}
      style={pos ? { left: pos.x, top: pos.y } : { left: -9999, top: -9999 }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const buttons = Array.from(
          menuRef.current?.querySelectorAll<HTMLButtonElement>('.track-menu-item') ?? []
        )
        if (buttons.length === 0) return
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
        const next =
          e.key === 'ArrowDown'
            ? (current + 1 + buttons.length) % buttons.length
            : (current - 1 + buttons.length) % buttons.length
        buttons[next]?.focus()
      }}
    >
      <div className="track-menu-head">
        <span className="track-menu-cover">
          <CoverArt src={track.coverUrl} alt={track.title} thumb />
        </span>
        <span className="track-menu-head-text">
          <strong>{track.title}</strong>
          <em>{track.artist}</em>
        </span>
      </div>
      <div className="track-menu-list">
        <button
          type="button"
          role="menuitem"
          className="track-menu-item"
          onClick={() =>
            run(() => {
              if (menu.playNow) menu.playNow()
              else void playTrackList([track], 0, true)
            })
          }
        >
          <Play size={15} fill="currentColor" />
          <span>{__t("Play now")}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="track-menu-item"
          onClick={() => run(() => void playTrackList([track], 0, true))}
        >
          <Play size={15} />
          <span>{__t("Only this track")}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="track-menu-item"
          onClick={() => run(() => playTrackNext(track))}
        >
          <ListStart size={15} />
          <span>{__t("Play next")}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="track-menu-item"
          onClick={() => run(() => addTrackToQueue(track))}
        >
          <ListPlus size={15} />
          <span>{__t("Add to queue")}</span>
        </button>
        {queueIdx >= 0 && (
          <button
            type="button"
            role="menuitem"
            className="track-menu-item is-danger"
            onClick={() => run(() => removeQueueTrackAt(queueIdx))}
          >
            <X size={15} />
            <span>{__t("Remove from queue")}</span>
          </button>
        )}
        <button
          type="button"
          role="menuitem"
          className="track-menu-item"
          onClick={() => run(() => void openTrackLyrics(track))}
        >
          <FileText size={15} />
          <span>{__t("Song lyrics")}</span>
        </button>
        {canOpenAlbum && (
          <button
            type="button"
            role="menuitem"
            className="track-menu-item"
            onClick={() =>
              run(() =>
                void openAlbum({
                  id: track.albumId,
                  source: track.source,
                  title: track.albumTitle,
                  artist: track.artist,
                  coverUrl: track.coverUrl,
                  year: track.year,
                  genre: track.genre,
                  trackCount: 0,
                  totalPlayCount: 0,
                  collectedTrackCount: 0
                })
              )
            }
          >
            <Disc3 size={15} />
            <span>{__t("Go to album")}</span>
          </button>
        )}
        {track.artist && (
          <button
            type="button"
            role="menuitem"
            className="track-menu-item"
            onClick={() => run(() => void openArtist(track.source, track.artist))}
          >
            <UserRound size={15} />
            <span>{__t("Go to artist")}</span>
          </button>
        )}
        <div className="track-menu-sep" />
        <button
          type="button"
          role="menuitem"
          className="track-menu-item"
          onClick={() => run(() => void toggleWallTrack(track))}
        >
          <LayoutGrid size={15} />
          <span>{isOnWall ? __t("Remove from wall") : __t("Add to wall")}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="track-menu-item"
          onClick={() => run(() => void toggleLikeTrack(track))}
        >
          <Heart
            size={15}
            fill={isFavorite ? 'currentColor' : 'none'}
            className={isFavorite ? 'is-liked' : ''}
          />
          <span>{isFavorite ? __t("Remove from Favorites") : __t("Add to Favorites")}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="track-menu-item"
          onClick={() => run(() => openPlaylistPicker(track))}
        >
          <ListMusic size={15} />
          <span>{__t("Add to playlist…")}</span>
        </button>
      </div>
    </div>,
    document.body
  )
}
