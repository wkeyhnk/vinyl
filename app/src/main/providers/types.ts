import type { BrowserWindow } from 'electron'
import type {
  Album,
  AlbumShelfResult,
  ArtistDetail,
  AudioQuality,
  AuthStatus,
  CreatePlaylistResult,
  DeviceLoginPollResult,
  DeviceLoginSession,
  ExploreFeed,
  LyricResult,
  MusicSource,
  OnlineSource,
  Playlist,
  PlaylistMutationResult,
  QrLoginSession,
  QrPollResult,
  ScanProgressEvent,
  SearchResult,
  StreamResolution,
  Track
} from '../../shared/types'
import type { VinylDatabase } from '../storage/database'
import type { CredentialVault } from '../storage/credentialVault'
import type { DiskCache } from '../storage/diskCache'

export interface ProviderContext {
  db: VinylDatabase
  vault: CredentialVault
  cache: DiskCache
  getMainWindow: () => BrowserWindow | null
  emitScanProgress: (event: ScanProgressEvent) => void
  emitLibraryChanged: (source: MusicSource) => void
}

export interface LikeSyncResult {
  ok: boolean
  liked: boolean
  synced: boolean
  message?: string
}

export interface CollectAlbumResult {
  ok: boolean
  collected: boolean
  synced: boolean
  message?: string
}

export interface MusicProvider {
  readonly source: MusicSource
  getAlbumShelf(): Promise<AlbumShelfResult>
  getPlaylists(): Promise<Playlist[]>
  getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null>
  getPlaylistTracks(playlistId: string): Promise<Track[]>
  getArtistDetail(artistName: string, hintId?: string): Promise<ArtistDetail | null>
  search(keyword: string): Promise<SearchResult>
  resolveStreamUrl(track: Track, quality: AudioQuality): Promise<StreamResolution>
  getLyrics(track: Track): Promise<LyricResult>
  getExploreFeed?(refreshSeed?: number): Promise<ExploreFeed>
  getGuessYouLikeBatch?(excludeSongIds: string[]): Promise<Track[]>
  getLyricsPrefetchTracks?(): Promise<Track[]>
  toggleLikeTrack?(track: Track, targetLiked: boolean): Promise<LikeSyncResult>
  toggleCollectAlbum?(album: Album, targetCollected: boolean): Promise<CollectAlbumResult>
  addTrackToPlaylist?(playlist: Playlist, track: Track): Promise<PlaylistMutationResult>
  removeTrackFromPlaylist?(playlist: Playlist, track: Track): Promise<PlaylistMutationResult>
  moveTrackInPlaylist?(playlist: Playlist, track: Track, direction: -1 | 1): Promise<PlaylistMutationResult>
  renamePlaylist?(playlist: Playlist, title: string): Promise<PlaylistMutationResult>
  deletePlaylist?(playlist: Playlist): Promise<PlaylistMutationResult>
  createPlaylist?(title: string): Promise<CreatePlaylistResult>
}

export interface OnlineMusicProvider extends MusicProvider {
  readonly source: OnlineSource
  getAuthStatus(): Promise<AuthStatus>
  startQrLogin?(variant?: string): Promise<QrLoginSession>
  pollQrLogin?(sessionId: string): Promise<QrPollResult>
  openWebLoginFallback?(): Promise<AuthStatus>
  startDeviceLogin?(): Promise<DeviceLoginSession>
  pollDeviceLogin?(loginId: string): Promise<DeviceLoginPollResult>
  setToken?(token: string): Promise<AuthStatus>
  logout(): Promise<void>
}
