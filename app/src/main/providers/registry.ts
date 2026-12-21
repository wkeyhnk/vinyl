import type { MusicSource, OnlineSource } from '../../shared/types'
import { CustomSourceProvider } from './customSourceProvider'
import { LocalProvider } from './localProvider'
import { SoundCloudProvider } from './soundcloudProvider'
import { SpotifyProvider } from './spotifyProvider'
import type { MusicProvider, OnlineMusicProvider, ProviderContext } from './types'
import { YandexMusicProvider } from './yandexProvider'
import { YouTubeProvider } from './youtubeProvider'
import { VkMusicProvider } from './vkProvider'

export class ProviderRegistry {
  readonly local: LocalProvider
  readonly yandex: YandexMusicProvider
  readonly youtube: YouTubeProvider
  readonly spotify: SpotifyProvider
  readonly soundcloud: SoundCloudProvider
  readonly vk: VkMusicProvider
  readonly custom: CustomSourceProvider

  constructor(ctx: ProviderContext) {
    this.local = new LocalProvider(ctx)
    this.yandex = new YandexMusicProvider(ctx)
    this.youtube = new YouTubeProvider(ctx)
    this.spotify = new SpotifyProvider(ctx)
    this.soundcloud = new SoundCloudProvider(ctx)
    this.vk = new VkMusicProvider(ctx)
    this.custom = new CustomSourceProvider(ctx)
  }

  get(source: MusicSource): MusicProvider {
    switch (source) {
      case 'local':
        return this.local
      case 'yandex':
        return this.yandex
      case 'youtube':
        return this.youtube
      case 'spotify':
        return this.spotify
      case 'soundcloud':
        return this.soundcloud
      case 'vk':
        return this.vk
      case 'custom':
        return this.custom
    }
  }

  getOnline(source: OnlineSource): OnlineMusicProvider {
    switch (source) {
      case 'yandex':
        return this.yandex
      case 'youtube':
        return this.youtube
      case 'spotify':
        return this.spotify
      case 'soundcloud':
        return this.soundcloud
      case 'vk':
        return this.vk
      case 'custom':
        return this.custom
    }
  }

  dispose(): void {
    this.local.dispose()
  }
}
