import React from 'react'
import { HardDrive, Server } from 'lucide-react'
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
