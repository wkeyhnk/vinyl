import React, { useEffect, useRef, useState } from 'react'
import { Disc3 } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'

interface ToastView {
  id: number
  message: string
  action: { label: string; onClick: () => void } | null
}

const TOAST_EXIT_MS = 240

/**
 * Keeps the last toast on screen for its exit animation even after the store
 * clears the message, and lays it out in a safe region above the player dock.
 */
export const ToastHost: React.FC = () => {
  const toastMessage = useAppStore((s) => s.toastMessage)
  const toastAction = useAppStore((s) => s.toastAction)
  const toastId = useAppStore((s) => s.toastId)
  const [view, setView] = useState<ToastView | null>(null)
  const [leaving, setLeaving] = useState(false)
  const hideTimer = useRef<number | null>(null)

  useEffect(() => {
    if (toastMessage) {
      if (hideTimer.current !== null) {
        window.clearTimeout(hideTimer.current)
        hideTimer.current = null
      }
      setLeaving(false)
      setView({ id: toastId, message: toastMessage, action: toastAction })
    } else if (view) {
      setLeaving(true)
      hideTimer.current = window.setTimeout(() => {
        setView(null)
        setLeaving(false)
        hideTimer.current = null
      }, TOAST_EXIT_MS)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toastMessage, toastAction, toastId])

  useEffect(() => {
    return () => {
      if (hideTimer.current !== null) window.clearTimeout(hideTimer.current)
    }
  }, [])

  if (!view) return null

  return (
    <div className="toast-region" aria-live="polite" aria-atomic="true">
      <div
        key={view.id}
        className={`toast-banner ${leaving ? 'is-leaving' : ''}`}
        role="status"
      >
        <span className="toast-sheen" aria-hidden="true" />
        <span className="toast-badge" aria-hidden="true">
          <Disc3 size={16} strokeWidth={1.9} />
        </span>
        <span className="toast-text">{view.message}</span>
        {view.action && (
          <button
            type="button"
            className="toast-action-btn"
            onClick={() => {
              const action = view.action
              useAppStore.setState({ toastMessage: null, toastAction: null })
              action?.onClick()
            }}
          >
            <span className="toast-action-label">{view.action.label}</span>
          </button>
        )}
      </div>
    </div>
  )
}
