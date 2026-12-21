import { t as __t, tTpl as __tTpl } from '../i18n'
import React, { useEffect, useRef, useState } from 'react'
import { GripVertical, X } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'
import { CoverArt } from './CoverArt'

interface DragState {
  from: number
  target: number
  dy: number
  active: boolean
  startY: number
  pointerId: number
}

export const QueueDrawer: React.FC = () => {
  const show = useAppStore((s) => s.showQueueDrawer)
  const queue = useAppStore((s) => s.queue)
  const queueIndex = useAppStore((s) => s.queueIndex)
  const setShowQueueDrawer = useAppStore((s) => s.setShowQueueDrawer)
  const playTrackList = useAppStore((s) => s.playTrackList)
  const reorderQueue = useAppStore((s) => s.reorderQueue)

  const [mounted, setMounted] = useState(show)
  const [visible, setVisible] = useState(false)
  const [drag, setDrag] = useState<DragState | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const suppressClickRef = useRef(false)
  const autoScrollRafRef = useRef<number | null>(null)
  const pointerYRef = useRef(0)

  useEffect(() => {
    if (show) {
      setMounted(true)
      const raf1 = requestAnimationFrame(() => {
        requestAnimationFrame(() => setVisible(true))
      })
      return () => cancelAnimationFrame(raf1)
    } else {
      setVisible(false)
      const timer = setTimeout(() => setMounted(false), 320)
      return () => clearTimeout(timer)
    }
  }, [show])

  useEffect(() => {
    return () => {
      if (autoScrollRafRef.current) cancelAnimationFrame(autoScrollRafRef.current)
    }
  }, [])

  const updateTarget = (state: DragState) => {
    const list = listRef.current
    if (!list) return
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-queue-index]'))
    let target = state.from
    for (const row of rows) {
      const idx = Number(row.dataset.queueIndex)
      const rect = row.getBoundingClientRect()
      if (pointerYRef.current >= rect.top && pointerYRef.current <= rect.bottom) {
        target = idx
        break
      }
    }
    const listRect = list.getBoundingClientRect()
    if (pointerYRef.current < listRect.top + 34 && list.scrollTop > 0) {
      target = 0
    } else if (pointerYRef.current > listRect.bottom - 34 && list.scrollTop + list.clientHeight < list.scrollHeight) {
      target = Math.max(0, queue.length - 1)
    }
    state.target = target
    state.dy = pointerYRef.current - state.startY
  }

  const stopAutoScroll = () => {
    if (autoScrollRafRef.current) {
      cancelAnimationFrame(autoScrollRafRef.current)
      autoScrollRafRef.current = null
    }
  }

  const runAutoScroll = () => {
    const list = listRef.current
    const state = dragRef.current
    if (!list || !state?.active) {
      autoScrollRafRef.current = null
      return
    }
    const rect = list.getBoundingClientRect()
    let delta = 0
    if (pointerYRef.current < rect.top + 34) delta = -8
    else if (pointerYRef.current > rect.bottom - 34) delta = 8
    if (delta !== 0) {
      const before = list.scrollTop
      list.scrollTop += delta
      if (list.scrollTop !== before) {
        updateTarget(state)
        setDrag({ ...state })
      }
    }
    autoScrollRafRef.current = requestAnimationFrame(runAutoScroll)
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>, idx: number) => {
    if (e.button !== 0 || queue.length < 2) return
    suppressClickRef.current = false
    pointerYRef.current = e.clientY
    const state: DragState = {
      from: idx,
      target: idx,
      dy: 0,
      active: false,
      startY: e.clientY,
      pointerId: e.pointerId
    }
    dragRef.current = state
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current
    if (!state || e.pointerId !== state.pointerId) return
    pointerYRef.current = e.clientY
    if (!state.active) {
      if (Math.abs(e.clientY - state.startY) < 6) return
      state.active = true
      if (!autoScrollRafRef.current) autoScrollRafRef.current = requestAnimationFrame(runAutoScroll)
    }
    e.preventDefault()
    updateTarget(state)
    setDrag({ ...state })
  }

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const state = dragRef.current
    if (!state || e.pointerId !== state.pointerId) return
    dragRef.current = null
    stopAutoScroll()
    setDrag(null)
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    if (!state.active) return
    suppressClickRef.current = true
    window.setTimeout(() => {
      suppressClickRef.current = false
    }, 80)
    if (!cancelled && state.target !== state.from) {
      reorderQueue(state.from, state.target)
    }
  }

  if (!mounted) return null

  const dragging = Boolean(drag?.active)

  return (
    <div
      className={`drawer-backdrop queue-drawer-backdrop ${visible ? 'open' : ''}`}
      onClick={() => setShowQueueDrawer(false)}
    >
      <div
        className={`queue-drawer ${visible ? 'open' : ''} ${dragging ? 'is-reordering' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="queue-drawer-header">
          <div>
            <h3 className="queue-drawer-title">{__t("Play queue")}</h3>
            <span className="queue-drawer-sub">{__tTpl("Total: {0} tracks", [queue.length])}</span>
          </div>
          <button
            className="glass-circle-btn queue-close-btn"
            onClick={() => setShowQueueDrawer(false)}
            title={__t("Close play queue")}
          >
            <X size={15} />
          </button>
        </div>

        {queue.length === 0 ? (
          <div className="queue-drawer-empty">{__t("Play queue is empty")}</div>
        ) : (
          <div className="queue-drawer-list" ref={listRef}>
            {queue.map((track, idx) => {
              const active = idx === queueIndex
              const isSource = dragging && drag?.from === idx
              const isTarget = dragging && drag?.from !== idx && drag?.target === idx
              const dragStyle = isSource
                ? { transform: `translate3d(0, ${(drag?.dy ?? 0).toFixed(1)}px, 0)` }
                : undefined
              return (
                <div
                  key={`${track.source}-${track.id}-${idx}`}
                  data-queue-index={idx}
                  role="button"
                  tabIndex={0}
                  className={`queue-item-row ${active ? 'active' : ''} ${isSource ? 'is-dragging' : ''} ${
                    isTarget ? `is-drop-target ${(drag?.from ?? 0) > idx ? 'drop-before' : 'drop-after'}` : ''
                  }`}
                  style={dragStyle}
                  onPointerDown={(e) => handlePointerDown(e, idx)}
                  onPointerMove={handlePointerMove}
                  onPointerUp={(e) => finishDrag(e)}
                  onPointerCancel={(e) => finishDrag(e, true)}
                  onClick={() => {
                    if (suppressClickRef.current) return
                    void playTrackList(queue, idx, false)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      void playTrackList(queue, idx, false)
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
                  <span className="queue-item-dur">{formatDuration(track.duration)}</span>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
