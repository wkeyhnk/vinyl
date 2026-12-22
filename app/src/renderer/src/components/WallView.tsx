import React from 'react'
import { t as __t } from '../i18n'
import { Disc3, LayoutGrid } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { AlbumCollageView } from './AlbumCollageView'
import { TrackWallView } from './TrackWallView'

/** Shared "Стена" view: album wall and track wall use the same bento engine and Liquid Glass style. */
export const WallView: React.FC<{ isVisible?: boolean }> = ({ isVisible = true }) => {
  const collageMode = useAppStore((s) => s.collageMode)
  const setCollageMode = useAppStore((s) => s.setCollageMode)
  return (
    <div className="collage-mode-root">
      {collageMode === 'tracks' ? (
        <TrackWallView isVisible={isVisible} />
      ) : (
        <AlbumCollageView isVisible={isVisible} />
      )}
      <div className="wall-mode-switch" role="tablist" aria-label={__t("Wall mode")}>
        <button
          type="button"
          role="tab"
          aria-selected={collageMode === 'albums'}
          className={`wall-mode-btn ${collageMode === 'albums' ? 'is-active' : ''}`}
          onClick={() => setCollageMode('albums')}
        >
          <Disc3 size={13} />
          <span>{__t("Albums")}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={collageMode === 'tracks'}
          className={`wall-mode-btn ${collageMode === 'tracks' ? 'is-active' : ''}`}
          onClick={() => setCollageMode('tracks')}
        >
          <LayoutGrid size={13} />
          <span>{__t("Tracks")}</span>
        </button>
      </div>
    </div>
  )
}
