import { t as __t, tTpl as __tTpl } from '../i18n'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { GripVertical, Repeat, Repeat1, Shuffle, X } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import type { Track } from '../../../shared/types'
import { formatDuration } from '../utils/formatTime'
import { CoverArt } from './CoverArt'

interface DragState {
  id: number
  from: number
  /** Insertion index among the remaining rows (also the final queue index). */
  target: number
  active: boolean
  startY: number
  pointerY: number
  grabOffset: number
  tilt: number
  rowHeight: number
  rowLeft: number
  rowTop: number
  rowWidth: number
  pointerId: number
}

type GhostMode = 'drag' | 'landing' | 'fading'

interface GhostState {
  id: number
  track: Track
  mode: GhostMode
  moving: boolean
  left: number
  top: number
  width: number
  height: number
  tilt: number
}

interface LandingRowState {
  key: string
  index: number
  phase: 'hidden' | 'revealing'
}

const ROW_REMOVE_MS = 230
const DRAG_THRESHOLD = 6
const LANDING_MOVE_MS = 270
const LANDING_FADE_MS = 170

function trackKey(track: Track) {
  return `${track.source}:${track.id}`
}

export const QueueDrawer: React.FC = () => {
  const show = useAppStore((s) => s.showQueueDrawer)
  const queue = useAppStore((s) => s.queue)
  const queueIndex = useAppStore((s) => s.queueIndex)
  const setShowQueueDrawer = useAppStore((s) => s.setShowQueueDrawer)
  const playTrackList = useAppStore((s) => s.playTrackList)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const reorderQueue = useAppStore((s) => s.reorderQueue)
  const removeQueueTrackAt = useAppStore((s) => s.removeQueueTrackAt)
  const openTrackMenu = useAppStore((s) => s.openTrackMenu)
  const closeTrackMenu = useAppStore((s) => s.closeTrackMenu)
  const shuffle = useAppStore((s) => s.shuffle)
  const repeatMode = useAppStore((s) => s.repeatMode)
  const toggleShuffle = useAppStore((s) => s.toggleShuffle)
  const cycleRepeatMode = useAppStore((s) => s.cycleRepeatMode)

  const [mounted, setMounted] = useState(show)
  const [visible, setVisible] = useState(false)
  const [drag, setDrag] = useState<DragState | null>(null)
  const [ghost, setGhost] = useState<GhostState | null>(null)
  const [landingRow, setLandingRow] = useState<LandingRowState | null>(null)
  const [removing, setRemoving] = useState<Set<number>>(() => new Set())
  const [justMoved, setJustMoved] = useState<number | null>(null)

  const dragRef = useRef<DragState | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const autoScrollRafRef = useRef<number | null>(null)
  const positionsRef = useRef<Map<string, number>>(new Map())
  const prevKeysRef = useRef<Set<string>>(new Set())
  const ghostSeqRef = useRef(0)
  const flightTimerRef = useRef<number | null>(null)
  const fadeTimerRef = useRef<number | null>(null)
  const windowHandlersRef = useRef<{
    move: ((e: PointerEvent) => void) | null
    up: (() => void) | null
    cancel: (() => void) | null
  }>({ move: null, up: null, cancel: null })

  useEffect(() => {
    if (show) {
      setMounted(true)
      const raf1 = requestAnimationFrame(() => {
        requestAnimationFrame(() => setVisible(true))
      })
      return () => cancelAnimationFrame(raf1)
    } else {
      setVisible(false)
      prevKeysRef.current = new Set()
      const timer = setTimeout(() => setMounted(false), 320)
      return () => clearTimeout(timer)
    }
  }, [show])

  const clearLandingTimers = useCallback(() => {
    if (flightTimerRef.current !== null) {
      window.clearTimeout(flightTimerRef.current)
      flightTimerRef.current = null
    }
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current)
      fadeTimerRef.current = null
    }
  }, [])

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current) {
      cancelAnimationFrame(autoScrollRafRef.current)
      autoScrollRafRef.current = null
    }
  }, [])

  const detachWindowListeners = useCallback(() => {
    const h = windowHandlersRef.current
    if (h.move) window.removeEventListener('pointermove', h.move)
    if (h.up) window.removeEventListener('pointerup', h.up)
    if (h.cancel) window.removeEventListener('pointercancel', h.cancel)
    windowHandlersRef.current = { move: null, up: null, cancel: null }
  }, [])

  useEffect(() => {
    return () => {
      stopAutoScroll()
      detachWindowListeners()
      clearLandingTimers()
      document.body.classList.remove('queue-reordering')
    }
  }, [clearLandingTimers, detachWindowListeners, stopAutoScroll])

  const computeTarget = useCallback((pointerY: number): number => {
    const list = listRef.current
    if (!list) return 0
    const listRect = list.getBoundingClientRect()
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-queue-row]'))
    let target = 0
    for (const row of rows) {
      // offsetTop is immune to FLIP transforms, so target math never jitters while rows animate.
      const top = listRect.top + row.offsetTop - list.scrollTop
      const mid = top + row.offsetHeight / 2
      if (pointerY >= mid) target += 1
      else break
    }
    return Math.max(0, Math.min(rows.length, target))
  }, [])

  const finishDrag = useCallback(
    (cancelled: boolean) => {
      const state = dragRef.current
      if (!state) return
      dragRef.current = null
      detachWindowListeners()
      stopAutoScroll()
      document.body.classList.remove('queue-reordering')
      if (!state.active) {
        setDrag(null)
        setGhost(null)
        return
      }

      const liveQueue = useAppStore.getState().queue
      const target = Math.max(0, Math.min(liveQueue.length - 1, state.target))
      const draggedTrack = liveQueue[state.from]
      const slot = listRef.current?.querySelector<HTMLElement>('.queue-drop-slot')
      const slotRect = slot?.getBoundingClientRect()
      const moved = !cancelled && target !== state.from

      setDrag(null)
      if (!draggedTrack) {
        setGhost(null)
        return
      }

      if (moved) {
        reorderQueue(state.from, target)
        setJustMoved(target)
        window.setTimeout(() => {
          setJustMoved((cur) => (cur === target ? null : cur))
        }, 560)
      }

      const landingIndex = moved ? target : state.from
      const key = trackKey(draggedTrack)
      setLandingRow({ key, index: landingIndex, phase: 'hidden' })

      // The same ghost DOM node that followed the cursor now starts its landing flight,
      // so there is no remount, no opacity dip and no double entrance animation.
      setGhost({
        id: state.id,
        track: draggedTrack,
        mode: 'landing',
        moving: false,
        left: state.rowLeft,
        top: state.pointerY - state.grabOffset,
        width: state.rowWidth,
        height: state.rowHeight,
        tilt: state.tilt
      })

      const end = {
        left: slotRect?.left ?? state.rowLeft,
        top: slotRect?.top ?? state.rowTop,
        width: slotRect?.width ?? state.rowWidth,
        height: slotRect?.height ?? state.rowHeight
      }

      clearLandingTimers()
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setGhost((g) =>
            g && g.id === state.id
              ? {
                  ...g,
                  moving: true,
                  left: end.left,
                  top: end.top,
                  width: end.width,
                  height: end.height,
                  tilt: 0
                }
              : g
          )
          flightTimerRef.current = window.setTimeout(() => {
            flightTimerRef.current = null
            setGhost((g) => (g && g.id === state.id ? { ...g, mode: 'fading' } : g))
            setLandingRow((l) =>
              l && l.key === key && l.index === landingIndex ? { ...l, phase: 'revealing' } : l
            )
            fadeTimerRef.current = window.setTimeout(() => {
              fadeTimerRef.current = null
              setGhost((g) => (g && g.id === state.id ? null : g))
              setLandingRow((l) => (l && l.key === key && l.index === landingIndex ? null : l))
            }, LANDING_FADE_MS)
          }, LANDING_MOVE_MS)
        })
      })
    },
    [clearLandingTimers, detachWindowListeners, reorderQueue, stopAutoScroll]
  )

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>, idx: number) => {
    if (e.button !== 0 || queue.length < 2) return
    const targetEl = e.target as HTMLElement
    if (targetEl.closest('button')) return
    closeTrackMenu()
    const row = e.currentTarget
    const rect = row.getBoundingClientRect()
    if (!listRef.current) return
    const draggedTrack = queue[idx]
    if (!draggedTrack) return
    if (flightTimerRef.current !== null || fadeTimerRef.current !== null) {
      // Starting a new drag while a previous card is still landing: finish it cleanly.
      clearLandingTimers()
      setGhost(null)
      setLandingRow(null)
    }
    detachWindowListeners()
    stopAutoScroll()
    const dragId = ++ghostSeqRef.current
    const state: DragState = {
      id: dragId,
      from: idx,
      target: idx,
      active: false,
      startY: e.clientY,
      pointerY: e.clientY,
      grabOffset: e.clientY - rect.top,
      tilt: 0,
      rowHeight: rect.height,
      rowLeft: rect.left,
      rowTop: rect.top,
      rowWidth: rect.width,
      pointerId: e.pointerId
    }
    dragRef.current = state

    const tickAutoScroll = () => {
      const list = listRef.current
      const cur = dragRef.current
      if (!list || !cur?.active) {
        autoScrollRafRef.current = null
        return
      }
      const listRect = list.getBoundingClientRect()
      let delta = 0
      if (cur.pointerY < listRect.top + 46) delta = -10
      else if (cur.pointerY > listRect.bottom - 46) delta = 10
      if (delta !== 0) {
        const before = list.scrollTop
        list.scrollTop += delta
        if (list.scrollTop !== before) {
          cur.target = computeTarget(cur.pointerY)
          setDrag({ ...cur })
        }
      }
      autoScrollRafRef.current = requestAnimationFrame(tickAutoScroll)
    }

    const onMove = (ev: PointerEvent) => {
      const cur = dragRef.current
      if (!cur || ev.pointerId !== cur.pointerId) return
      const dy = ev.clientY - cur.startY
      if (!cur.active) {
        if (Math.abs(dy) < DRAG_THRESHOLD) return
        cur.active = true
        document.body.classList.add('queue-reordering')
        autoScrollRafRef.current = requestAnimationFrame(tickAutoScroll)
        setGhost({
          id: dragId,
          track: draggedTrack,
          mode: 'drag',
          moving: false,
          left: cur.rowLeft,
          top: cur.pointerY - cur.grabOffset,
          width: cur.rowWidth,
          height: cur.rowHeight,
          tilt: cur.tilt
        })
      }
      ev.preventDefault()
      const velocity = ev.clientY - cur.pointerY
      cur.pointerY = ev.clientY
      cur.tilt = Math.max(-2.8, Math.min(2.8, cur.tilt * 0.55 + velocity * 0.3))
      cur.target = computeTarget(ev.clientY)
      setDrag({ ...cur })
      setGhost((g) =>
        g && g.id === dragId
          ? { ...g, top: ev.clientY - cur.grabOffset, tilt: cur.tilt }
          : g
      )
    }
    const onUp = () => finishDrag(false)
    const onCancel = () => finishDrag(true)
    windowHandlersRef.current = { move: onMove, up: onUp, cancel: onCancel }
    window.addEventListener('pointermove', onMove, { passive: false })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  const handleRemove = (e: React.MouseEvent, idx: number) => {
    e.stopPropagation()
    if (removing.has(idx)) return
    const snapshotTrack = useAppStore.getState().queue[idx]
    const snapshotKey = snapshotTrack ? trackKey(snapshotTrack) : ''
    setRemoving((prev) => new Set(prev).add(idx))
    window.setTimeout(() => {
      // Snapshot the collapsed layout so the follow-up FLIP only animates the
      // tiny gap removal instead of replaying the whole collapse.
      const list = listRef.current
      if (list) {
        const snapshot = new Map<string, number>()
        list.querySelectorAll<HTMLElement>('[data-flip-key]').forEach((row) => {
          snapshot.set(row.dataset.flipKey ?? '', row.offsetTop)
        })
        positionsRef.current = snapshot
      }
      const liveQueue = useAppStore.getState().queue
      const liveIdx = snapshotKey
        ? liveQueue.findIndex((track) => trackKey(track) === snapshotKey)
        : -1
      const targetIdx = liveIdx >= 0 ? liveIdx : Math.min(idx, Math.max(0, liveQueue.length - 1))
      if (liveQueue.length > 0) removeQueueTrackAt(targetIdx)
      setRemoving((prev) => {
        const next = new Set(prev)
        next.delete(idx)
        return next
      })
    }, ROW_REMOVE_MS)
  }

  const keySignature = (() => {
    const counts = new Map<string, number>()
    return queue
      .map((track) => {
        const base = trackKey(track)
        const n = counts.get(base) ?? 0
        counts.set(base, n + 1)
        return `${base}#${n}`
      })
      .join('|')
  })()
  useLayoutEffect(() => {
    if (!show) {
      prevKeysRef.current = new Set()
      return
    }
    prevKeysRef.current = new Set(keySignature ? keySignature.split('|') : [])
  }, [keySignature, show])

  // FLIP: animate rows into their new positions when the drop slot moves or a row
  // is removed, so rows never jump or overlap during reordering.
  const orderSignature = queue.map((t, i) => `${i}:${trackKey(t)}`).join('|')
  const gapIndex = drag?.active ? drag.target : -1
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-flip-key]'))
    const prev = positionsRef.current
    const next = new Map<string, number>()
    for (const row of rows) {
      const key = row.dataset.flipKey ?? ''
      // Layout position (ignores inline FLIP transforms and list scroll).
      const top = row.offsetTop
      next.set(key, top)
      const old = prev.get(key)
      if (old !== undefined && Math.abs(old - top) > 1) {
        const dy = old - top
        row.style.transition = 'none'
        row.style.transform = `translate3d(0, ${dy}px, 0)`
        // Force style flush so the transition below animates from the inverted offset.
        void row.offsetHeight
        row.style.transition = 'transform 280ms cubic-bezier(0.2, 0.85, 0.25, 1)'
        row.style.transform = ''
        const clear = () => {
          row.style.transition = ''
          row.style.transform = ''
          row.removeEventListener('transitionend', clear)
        }
        row.addEventListener('transitionend', clear)
      }
    }
    positionsRef.current = next
  }, [orderSignature, gapIndex, drag?.active, removing])

  if (!mounted) return null

  const dragging = Boolean(drag?.active)
  const counts = new Map<string, number>()
  const entries = queue.map((track, origIndex) => {
    const base = trackKey(track)
    const occurrence = counts.get(base) ?? 0
    counts.set(base, occurrence + 1)
    return { track, origIndex, key: `${base}#${occurrence}` }
  })
  const enteringKeys = new Set<string>()
  if (!dragging) {
    for (const entry of entries) {
      if (!prevKeysRef.current.has(entry.key)) enteringKeys.add(entry.key)
    }
  }
  const remainingEntries = dragging && drag ? entries.filter((entry) => entry.origIndex !== drag.from) : entries

  const rowProps = (entry: { track: Track; origIndex: number; key: string }) => {
    const landingPhase =
      landingRow && landingRow.key === entry.key && landingRow.index === entry.origIndex
        ? landingRow.phase
        : null
    return {
      key: `row-${entry.key}`,
      flipKey: entry.key,
      track: entry.track,
      origIndex: entry.origIndex,
      active: entry.origIndex === queueIndex,
      justMoved: justMoved === entry.origIndex,
      removing: removing.has(entry.origIndex),
      landingPhase,
      entering: enteringKeys.has(entry.key) && !landingPhase,
      dragging,
      onPointerDown: handlePointerDown,
      onRemove: handleRemove,
      onPlay: (i: number) => {
        const t = queue[i]
        const cur = useAppStore.getState().currentTrack
        if (t && cur && t.id === cur.id && t.source === cur.source) void togglePlayPause()
        else void playTrackList(queue, i, false)
      },
      onContextMenu: (t: Track, x: number, y: number, i: number) =>
        openTrackMenu(t, x, y, () => {
          const cur = useAppStore.getState().currentTrack
          if (cur && t.id === cur.id && t.source === cur.source) void togglePlayPause()
          else void playTrackList(queue, i, false)
        })
    }
  }

  const ghostScale = ghost?.mode === 'drag' || (ghost?.mode === 'landing' && !ghost.moving) ? 1.035 : 1

  return (
    <div
      className={`drawer-backdrop queue-drawer-backdrop ${visible ? 'open' : ''}`}
      onClick={() => {
        if (!dragging) setShowQueueDrawer(false)
      }}
    >
      <div
        className={`queue-drawer ${visible ? 'open' : ''} ${dragging ? 'is-reordering' : ''}`}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          if ((e.target as HTMLElement).closest('[data-queue-row]')) return
          e.preventDefault()
        }}
      >
        <div className="queue-drawer-header">
          <div>
            <h3 className="queue-drawer-title">{__t("Play queue")}</h3>
            <span className="queue-drawer-sub">
              {__tTpl("Total: {0} tracks", [queue.length])}
              {shuffle
                ? ` · ${__t("Shuffle")}`
                : repeatMode === 'one'
                  ? ` · ${__t("Single loop")}`
                  : ''}
            </span>
          </div>
          <div className="queue-drawer-header-actions">
            <button
              type="button"
              className={`queue-mode-btn ${shuffle ? 'active' : ''}`}
              onClick={() => toggleShuffle()}
              title={shuffle ? __t("Shuffle is on") : __t("Shuffle")}
              aria-label={__t("Shuffle")}
              aria-pressed={shuffle}
            >
              <Shuffle size={15} />
            </button>
            <button
              type="button"
              className={`queue-mode-btn ${repeatMode !== 'off' ? 'active' : ''} ${
                repeatMode === 'one' ? 'is-one' : ''
              }`}
              onClick={() => cycleRepeatMode()}
              title={
                repeatMode === 'off'
                  ? __t("Repeat is off")
                  : repeatMode === 'all'
                    ? __t("Repeat all")
                    : __t("Repeat one track")
              }
              aria-label={__t("Repeat")}
            >
              {repeatMode === 'one' ? <Repeat1 size={15} /> : <Repeat size={15} />}
            </button>
            <button
              className="glass-circle-btn queue-close-btn"
              onClick={() => setShowQueueDrawer(false)}
              title={__t("Close play queue")}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {queue.length === 0 ? (
          <div className="queue-drawer-empty">
            <p>{__t("Play queue is empty")}</p>
            <div className="queue-drawer-empty-actions">
              <button
                type="button"
                className="queue-drawer-empty-btn"
                onClick={() => {
                  setShowQueueDrawer(false)
                  useAppStore.getState().goToShelf()
                }}
              >
                {__t("Open library")}
              </button>
              <button
                type="button"
                className="queue-drawer-empty-btn primary"
                onClick={() => {
                  setShowQueueDrawer(false)
                  useAppStore.getState().openSearchView()
                }}
              >
                {__t("Find music")}
              </button>
            </div>
          </div>
        ) : (
          <div className="queue-drawer-list" ref={listRef}>
            {dragging && drag ? (
              <>
                {remainingEntries.slice(0, drag.target).map((entry) => (
                  <QueueRow {...rowProps(entry)} />
                ))}
                <div
                  className="queue-drop-slot"
                  style={{ height: drag.rowHeight }}
                  aria-hidden="true"
                >
                  <span className="queue-drop-slot-glow" />
                </div>
                {remainingEntries.slice(drag.target).map((entry) => (
                  <QueueRow {...rowProps(entry)} />
                ))}
              </>
            ) : (
              remainingEntries.map((entry) => <QueueRow {...rowProps(entry)} />)
            )}
          </div>
        )}
      </div>

      {ghost &&
        createPortal(
          <div
            className={`queue-drag-ghost ${
              ghost.mode === 'landing' || ghost.mode === 'fading' ? 'is-landing' : ''
            } ${ghost.moving ? 'is-moving' : ''} ${ghost.mode === 'fading' ? 'is-fading' : ''}`}
            style={{
              left: ghost.left,
              top: ghost.top,
              width: ghost.width,
              height: ghost.height,
              transform: `rotate(${ghost.tilt.toFixed(2)}deg) scale(${ghostScale})`
            }}
          >
            <span className="queue-drag-handle" aria-hidden="true">
              <GripVertical size={15} />
            </span>
            <div className="queue-item-cover">
              <CoverArt src={ghost.track.coverUrl} alt={ghost.track.title} thumb />
            </div>
            <div className="queue-item-meta">
              <div className="queue-item-title">{ghost.track.title}</div>
              <div className="queue-item-artist">{ghost.track.artist}</div>
            </div>
            <span className="queue-item-dur">{formatDuration(ghost.track.duration)}</span>
            <span className="queue-drag-sheen" aria-hidden="true" />
          </div>,
          document.body
        )}
    </div>
  )
}

interface QueueRowProps {
  track: Track
  origIndex: number
  active: boolean
  justMoved: boolean
  removing: boolean
  landingPhase: 'hidden' | 'revealing' | null
  entering: boolean
  dragging: boolean
  flipKey: string
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>, idx: number) => void
  onRemove: (e: React.MouseEvent, idx: number) => void
  onPlay: (idx: number) => void
  onContextMenu: (track: Track, x: number, y: number, idx: number) => void
}

const QueueRow: React.FC<QueueRowProps> = ({
  track,
  origIndex,
  active,
  justMoved,
  removing,
  landingPhase,
  entering,
  dragging,
  flipKey,
  onPointerDown,
  onRemove,
  onPlay,
  onContextMenu
}) => {
  return (
    <div
      data-queue-row
      data-queue-index={origIndex}
      data-flip-key={flipKey}
      role="button"
      tabIndex={0}
      className={`queue-item-row ${active ? 'active' : ''} ${justMoved ? 'is-just-moved' : ''} ${
        removing ? 'is-removing' : ''
      } ${landingPhase === 'hidden' ? 'is-landing-placeholder' : ''} ${
        landingPhase === 'revealing' ? 'is-landing-reveal' : ''
      } ${entering ? 'is-row-entering' : ''}`}
      onPointerDown={(e) => {
        if (!removing) onPointerDown(e, origIndex)
      }}
      onClick={() => {
        if (removing || dragging) return
        onPlay(origIndex)
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (removing) return
        onContextMenu(track, e.clientX, e.clientY, origIndex)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          if (!removing) onPlay(origIndex)
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault()
          if (!removing)
            onRemove({ stopPropagation: () => {} } as unknown as React.MouseEvent, origIndex)
        } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
          e.preventDefault()
          const rect = e.currentTarget.getBoundingClientRect()
          onContextMenu(track, rect.left + 40, rect.bottom, origIndex)
        }
      }}
      title={__t("Click to play · drag to reorder")}
    >
      <span className="queue-drag-handle" aria-hidden="true">
        <GripVertical size={15} />
      </span>
      <div className="queue-item-cover">
        <CoverArt src={track.coverUrl} alt={track.title} thumb />
      </div>
      <div className="queue-item-meta">
        <div className="queue-item-title">{track.title}</div>
        <div className="queue-item-artist">{track.artist}</div>
      </div>
      <div className="queue-item-trail">
        <span className="queue-item-dur">{formatDuration(track.duration)}</span>
        <button
          type="button"
          className="queue-item-remove"
          onClick={(e) => {
            e.stopPropagation()
            onRemove(e, origIndex)
          }}
          onPointerDown={(e) => e.stopPropagation()}
          title={__t("Remove from queue")}
          aria-label={__tTpl("Remove \"{0}\" from the queue", [track.title])}
        >
          <X size={13} />
        </button>
      </div>
    </div>
  )
}
