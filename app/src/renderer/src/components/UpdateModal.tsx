import { t as __t } from '../i18n'
import React, { useEffect, useMemo, useState } from 'react'
import { Check, Disc3, Loader2, RefreshCw, X } from 'lucide-react'
import type { UpdateState } from '../../../shared/types'

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 МБ'
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`
}

export const UpdateModal: React.FC = () => {
  const [state, setState] = useState<UpdateState | null>(null)
  const [dismissedVersion, setDismissedVersion] = useState<string | undefined>()
  const [dismissedReady, setDismissedReady] = useState(false)
  const [requested, setRequested] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    window.vinylAPI
      ?.getUpdateState?.()
      .then((next) => {
        if (alive) setState(next)
      })
      .catch(() => {})
    const off = window.vinylAPI?.onUpdateStatus?.((next) => {
      if (!alive) return
      setState(next)
      if (next.status === 'downloading') setDismissedReady(false)
    })
    return () => {
      alive = false
      off?.()
    }
  }, [])

  const visible = useMemo(() => {
    if (!state) return false
    if (state.status === 'downloading') return true
    if (state.status === 'ready') return !dismissedReady
    if (state.status === 'available' && state.version && state.version !== dismissedVersion) return true
    if (state.status === 'error' && requested) return true
    return false
  }, [state, dismissedVersion, dismissedReady, requested])

  if (!visible || !state) return null

  const status = state.status
  const percent = Math.max(0, Math.min(100, Math.round(state.progress?.percent ?? 0)))
  const notes = (state.releaseNotes || '').trim()

  const handleUpdate = async (): Promise<void> => {
    setBusy(true)
    setRequested(true)
    try {
      const ok = await window.vinylAPI.downloadUpdate()
      if (!ok) {
        const next = await window.vinylAPI.getUpdateState()
        setState(next)
      }
    } catch {
      // state is updated by main process
    } finally {
      setBusy(false)
    }
  }

  const handleRetry = async (): Promise<void> => {
    setBusy(true)
    try {
      const next = await window.vinylAPI.checkForUpdates()
      setState(next)
      if (next.status === 'available') setRequested(false)
    } finally {
      setBusy(false)
    }
  }

  const handleInstall = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.vinylAPI.installUpdate()
    } finally {
      setBusy(false)
    }
  }

  const handleLater = (): void => {
    if (status === 'available') setDismissedVersion(state.version)
    else if (status === 'ready') setDismissedReady(true)
    else if (status === 'error') setRequested(false)
  }

  return (
    <div className="update-modal-backdrop" role="dialog" aria-modal="true" aria-label={__t("Update available")}>
      <div className="update-modal-card">
        <div className="update-modal-glow" aria-hidden="true" />
        <div className="update-modal-head">
          <div className={`update-modal-disc ${status === 'downloading' ? 'is-spinning' : ''}`}>
            {status === 'ready' ? (
              <Check size={22} strokeWidth={2.4} />
            ) : (
              <Disc3 size={25} strokeWidth={1.8} />
            )}
          </div>
          <div className="update-modal-titles">
            <span className="update-modal-eyebrow">VINYL UPDATE</span>
            <h2>
              {status === 'ready'
                ? __t("Update downloaded")
                : status === 'downloading'
                  ? __t("Downloading update…")
                  : status === 'error'
                    ? __t("Update failed")
                    : __t("Update available")}
            </h2>
          </div>
          {status !== 'downloading' && (
            <button
              type="button"
              className="update-modal-close"
              aria-label={__t("Close")}
              onClick={handleLater}
            >
              <X size={16} />
            </button>
          )}
        </div>

        {state.version && (
          <div className="update-modal-versions">
            <span className="update-modal-version muted">v{state.currentVersion}</span>
            <span className="update-modal-arrow">→</span>
            <span className="update-modal-version accent">v{state.version}</span>
          </div>
        )}

        {status === 'available' && (
          <>
            <p className="update-modal-desc">
              {__t("A new version of Vinyl is ready to download from GitHub.")}
            </p>
            {notes && (
              <div className="update-modal-notes">
                <div className="update-modal-notes-title">{__t("What's new")}</div>
                <div className="update-modal-notes-body">{notes}</div>
              </div>
            )}
            {state.message && <div className="update-modal-error">{state.message}</div>}
            <div className="update-modal-actions">
              <button
                type="button"
                className="update-modal-btn ghost"
                onClick={handleLater}
                disabled={busy}
              >
                {__t("Later")}
              </button>
              <button
                type="button"
                className="update-modal-btn primary"
                onClick={() => void handleUpdate()}
                disabled={busy}
              >
                {busy ? <Loader2 size={15} className="dock-mini-cover spinning" /> : <RefreshCw size={15} />}
                <span>{__t("Update")}</span>
              </button>
            </div>
          </>
        )}

        {status === 'downloading' && (
          <>
            <p className="update-modal-desc">
              {__t("Downloading from GitHub…")} {percent}%
            </p>
            <div className="update-modal-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
              <div className="update-modal-progress-fill" style={{ width: `${Math.max(3, percent)}%` }} />
            </div>
            <div className="update-modal-progress-meta">
              <span>
                {formatBytes(state.progress?.transferred ?? 0)} / {formatBytes(state.progress?.total ?? 0)}
              </span>
              <span>{percent}%</span>
            </div>
          </>
        )}

        {status === 'ready' && (
          <>
            <p className="update-modal-desc">
              {__t("Restart Vinyl to finish installing the update.")}
            </p>
            <div className="update-modal-actions">
              <button
                type="button"
                className="update-modal-btn ghost"
                onClick={handleLater}
                disabled={busy}
              >
                {__t("Later")}
              </button>
              <button
                type="button"
                className="update-modal-btn primary"
                onClick={() => void handleInstall()}
                disabled={busy}
              >
                {busy ? <Loader2 size={15} className="dock-mini-cover spinning" /> : <Check size={15} />}
                <span>{__t("Restart and install")}</span>
              </button>
            </div>
          </>
        )}

        {status === 'error' && (
          <>
            <p className="update-modal-desc">
              {__t("Could not update Vinyl. Check your internet connection and try again.")}
            </p>
            {state.message && <div className="update-modal-error">{state.message}</div>}
            <div className="update-modal-actions">
              <button
                type="button"
                className="update-modal-btn ghost"
                onClick={handleLater}
                disabled={busy}
              >
                {__t("Close")}
              </button>
              <button
                type="button"
                className="update-modal-btn primary"
                onClick={() => void handleRetry()}
                disabled={busy}
              >
                {busy ? <Loader2 size={15} className="dock-mini-cover spinning" /> : <RefreshCw size={15} />}
                <span>{__t("Retry")}</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
