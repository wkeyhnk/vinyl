import React, { useEffect, useRef, useState } from 'react'
import { t as __t } from '../i18n'
import { Disc3, LayoutGrid } from 'lucide-react'
import type { CollageMode } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { AlbumCollageView } from './AlbumCollageView'
import { TrackWallView } from './TrackWallView'

const WALL_TRANSITION_MS = 380

/** Shared "Стена" view: album wall and track wall use the same bento engine and Liquid Glass style. */
export const WallView: React.FC<{ isVisible?: boolean }> = ({ isVisible = true }) => {
  const collageMode = useAppStore((s) => s.collageMode)
  const setCollageMode = useAppStore((s) => s.setCollageMode)
  const [renderedMode, setRenderedMode] = useState<CollageMode>(collageMode)
  const [leavingMode, setLeavingMode] = useState<CollageMode | null>(null)
  const [direction, setDirection] = useState<'to-tracks' | 'to-albums'>('to-tracks')
  const timerRef = useRef<number | null>(null)

  const renderedModeRef = useRef(renderedMode)
  renderedModeRef.current = renderedMode

  useEffect(() => {
    if (collageMode === renderedModeRef.current) return
    const from = renderedModeRef.current
    setDirection(collageMode === 'tracks' ? 'to-tracks' : 'to-albums')
    setLeavingMode(from)
    setRenderedMode(collageMode)
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      setLeavingMode(null)
    }, WALL_TRANSITION_MS)
    return () => {
      if (timerRef.current) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [collageMode])

  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    },
    []
  )

  const switchMode = (next: CollageMode) => {
    if (next === collageMode || leavingMode) return
    setCollageMode(next)
  }

  const layers: CollageMode[] =
    leavingMode && leavingMode !== renderedMode ? [leavingMode, renderedMode] : [renderedMode]

  return (
    <div className="collage-mode-root">
      {layers.map((mode) => {
        const isLeaving = leavingMode === mode && mode !== renderedMode
        const isEntering = mode === renderedMode && leavingMode !== null
        const cls = [
          'wall-mode-layer',
          mode === 'albums' ? 'is-albums' : 'is-tracks',
          mode === renderedMode ? 'is-current' : 'is-leaving',
          isEntering ? `is-entering ${direction}` : '',
          isLeaving ? `is-exiting ${direction}` : ''
        ]
          .filter(Boolean)
          .join(' ')
        return (
          <div key={mode} className={cls} aria-hidden={isLeaving}>
            {mode === 'tracks' ? (
              <TrackWallView isVisible={isVisible && mode === renderedMode} />
            ) : (
              <AlbumCollageView isVisible={isVisible && mode === renderedMode} />
            )}
          </div>
        )
      })}
      <div className="wall-mode-switch" role="tablist" aria-label={__t("Wall mode")}>
        <button
          type="button"
          role="tab"
          aria-selected={collageMode === 'albums'}
          className={`wall-mode-btn ${collageMode === 'albums' ? 'is-active' : ''}`}
          onClick={() => switchMode('albums')}
        >
          <Disc3 size={13} />
          <span>{__t("Albums")}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={collageMode === 'tracks'}
          className={`wall-mode-btn ${collageMode === 'tracks' ? 'is-active' : ''}`}
          onClick={() => switchMode('tracks')}
        >
          <LayoutGrid size={13} />
          <span>{__t("Tracks")}</span>
        </button>
      </div>
    </div>
  )
}
