import React from 'react'
import { Disc3, HardDrive, Server } from 'lucide-react'
import type { MusicSource } from '../../../shared/types'
import yandexLogo from '../assets/sources/yandex-music.svg'
import youtubeMusicLogo from '../assets/sources/youtube-music.svg'
import spotifyLogo from '../assets/sources/spotify.svg'
import soundcloudLogo from '../assets/sources/soundcloud.svg'
import vkLogo from '../assets/sources/vk.svg'

const SOURCE_LOGOS: Partial<Record<MusicSource, string>> = {
  yandex: yandexLogo,
  youtube: youtubeMusicLogo,
  spotify: spotifyLogo,
  soundcloud: soundcloudLogo,
  vk: vkLogo
}

export const SourceLogo: React.FC<{ source: MusicSource; className?: string }> = ({
  source,
  className = ''
}) => {
  const logo = SOURCE_LOGOS[source]
  return (
    <span className={`source-logo source-logo-${source} ${className}`.trim()}>
      {logo ? (
        <img src={logo} alt="" draggable={false} />
      ) : source === 'local' ? (
        <HardDrive size={15} />
      ) : (
        <Server size={15} />
      )}
    </span>
  )
}

/**
 * Compact thematic badge for the merged "All sources" view: shows up to three
 * connected service logos fanned together, plus a "+N" counter when more are on.
 */
export const SourceClusterLogo: React.FC<{
  sources: MusicSource[]
  className?: string
  max?: number
}> = ({ sources, className = '', max = 3 }) => {
  const unique = Array.from(new Set(sources)).slice(0, 64)
  const shown = unique.slice(0, max)
  const extra = Math.max(0, unique.length - shown.length)
  if (shown.length === 0) {
    return (
      <span className={`source-cluster source-cluster-empty ${className}`.trim()}>
        <Disc3 size={17} strokeWidth={1.8} />
      </span>
    )
  }
  return (
    <span
      className={`source-cluster source-cluster-n${shown.length} ${className}`.trim()}
      aria-hidden="true"
    >
      {shown.map((src, idx) => (
        <span
          key={src}
          className={`source-cluster-item source-cluster-item-${idx}`}
          data-source={src}
        >
          <span className="source-cluster-float">
            <SourceLogo source={src} />
          </span>
        </span>
      ))}
      {extra > 0 && <span className="source-cluster-more">+{extra}</span>}
    </span>
  )
}
