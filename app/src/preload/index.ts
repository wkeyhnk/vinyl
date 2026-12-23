import { contextBridge, ipcRenderer, webFrame } from 'electron'
import type {
  Album,
  AlbumShelfResult,
  AppSettings,
  ArtistDetail,
  AudioQuality,
  AuthStatus,
  CacheStats,
  CreatePlaylistResult,
  CustomSourceConfig,
  DeviceLoginPollResult,
  DeviceLoginSession,
  DesktopLyricsSettings,
  DesktopLyricsSnapshot,
  ExploreFeed,
  HiddenLibraryItem,
  LibraryMenuAction,
  LibrarySource,
  LocalClipInfo,
  LocalFolderInfo,
  LyricLine,
  LyricResult,
  MusicSource,
  NetworkProxyMode,
  OnlineSource,
  PlayerSnapshot,
  Playlist,
  PlaylistMutationResult,
  QrLoginSession,
  QrPollResult,
  ScanProgressEvent,
  SearchResult,
  StreamResolution,
  Track,
  TrackNote,
  TrackNoteColor,
  UpdateState
} from '../shared/types'

export type RemoteCommand =
  | 'toggle'
  | 'play'
  | 'pause'
  | 'next'
  | 'prev'
  | 'openMain'
  | 'openAlbum'
  | 'openPlayer'
  | 'openArtist'
  | 'toggleLike'

let bgTrimTimer: ReturnType<typeof setTimeout> | null = null
ipcRenderer.on('window:background-changed', (_e, backgrounded: boolean) => {
  if (bgTrimTimer) {
    clearTimeout(bgTrimTimer)
    bgTrimTimer = null
  }
  if (backgrounded) {
    bgTrimTimer = setTimeout(() => {
      bgTrimTimer = null
      try {
        webFrame.clearCache()
      } catch {
        // ignore
      }
    }, 2200)
  }
})

const vinylAPI = {
  isMac: process.platform === 'darwin',
  onLibraryMenu: (cb: (action: LibraryMenuAction) => void) => {
    const handler = (_event: unknown, action: LibraryMenuAction) => cb(action)
    ipcRenderer.on('library:menu', handler)
    return () => { ipcRenderer.removeListener('library:menu', handler) }
  },
  // Memory hygiene
  trimMemory: (): void => {
    try {
      webFrame.clearCache()
    } catch {
      // ignore
    }
  },
  // App info
  getAppVersionInfo: (): Promise<{
    version: string
    electron: string
    chrome: string
    platform: string
  }> => ipcRenderer.invoke('app:getVersionInfo'),
  // Window
  minimizeWindow: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  maximizeWindow: (): Promise<boolean> => ipcRenderer.invoke('window:maximize'),
  closeWindow: (): Promise<void> => ipcRenderer.invoke('window:close'),
  isWindowMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:isMaximized'),
  toggleFullscreen: (): Promise<boolean> => ipcRenderer.invoke('window:toggleFullscreen'),
  isWindowFullscreen: (): Promise<boolean> => ipcRenderer.invoke('window:isFullscreen'),
  toggleMiniWidget: (): Promise<boolean> => ipcRenderer.invoke('window:toggleMini'),
  isMiniWidgetOpen: (): Promise<boolean> => ipcRenderer.invoke('window:isMiniOpen'),
  beginMiniWidgetResize: (): void => ipcRenderer.send('window:beginMiniResize'),
  previewMiniWidgetSize: (size: number): void => ipcRenderer.send('window:previewMiniSize', size),
  endMiniWidgetResize: (size: number): void => ipcRenderer.send('window:endMiniResize', size),
  toggleDesktopLyrics: (): Promise<boolean> => ipcRenderer.invoke('window:toggleDesktopLyrics'),
  isDesktopLyricsOpen: (): Promise<boolean> => ipcRenderer.invoke('window:isDesktopLyricsOpen'),
  setDesktopLyricsLocked: (locked: boolean): Promise<boolean> =>
    ipcRenderer.invoke('window:setDesktopLyricsLocked', locked),
  isDesktopLyricsLocked: (): Promise<boolean> => ipcRenderer.invoke('window:isDesktopLyricsLocked'),
  showMainWindow: (): Promise<void> => ipcRenderer.invoke('window:showMain'),
  sendRemoteSeek: (sec: number): void => ipcRenderer.send('player:remote-seek', sec),

  // Vinyl Song Notes
  getTrackNotes: (source: MusicSource, trackId: string): Promise<TrackNote[]> =>
    ipcRenderer.invoke('notes:getForTrack', source, trackId),
  addTrackNote: (input: {
    source: MusicSource
    trackId: string
    content: string
    timestampSec: number | null
    color: TrackNoteColor
  }): Promise<TrackNote> => ipcRenderer.invoke('notes:add', input),
  deleteTrackNote: (noteId: string): Promise<void> => ipcRenderer.invoke('notes:delete', noteId),

  // Local
  getLocalFolders: (): Promise<LocalFolderInfo[]> => ipcRenderer.invoke('local:getFolders'),
  pickAndAddLocalFolder: (): Promise<LocalFolderInfo[] | null> => ipcRenderer.invoke('local:pickAndAddFolder'),
  removeLocalFolder: (folderPath: string): Promise<LocalFolderInfo[]> =>
    ipcRenderer.invoke('local:removeFolder', folderPath),
  rescanLocalFolders: (): Promise<LocalFolderInfo[]> => ipcRenderer.invoke('local:rescan'),
  toggleLocalLike: (trackId: string): Promise<boolean> => ipcRenderer.invoke('local:toggleLike', trackId),
  createLocalPlaylist: (title: string): Promise<string> => ipcRenderer.invoke('local:createPlaylist', title),
  addTrackToLocalPlaylist: (playlistId: string, trackId: string): Promise<void> =>
    ipcRenderer.invoke('local:addTrackToPlaylist', playlistId, trackId),
  deleteLocalPlaylist: (playlistId: string): Promise<void> =>
    ipcRenderer.invoke('local:deletePlaylist', playlistId),

  // Library & playback
  getProfileSlots: (): Promise<{ used: number; max: number; profileSources: OnlineSource[] }> =>
    ipcRenderer.invoke('library:getProfileSlots'),
  getHiddenItems: (): Promise<HiddenLibraryItem[]> =>
    ipcRenderer.invoke('library:getHiddenItems'),
  getProxyStatus: (): Promise<{ mode: NetworkProxyMode; resolved: string; manualError?: string }> =>
    ipcRenderer.invoke('network:proxyStatus'),
  hideAlbum: (album: Album): Promise<{ ok: boolean; key: string }> =>
    ipcRenderer.invoke('library:hideAlbum', album),
  hidePlaylist: (playlist: Playlist): Promise<{ ok: boolean; key: string }> =>
    ipcRenderer.invoke('library:hidePlaylist', playlist),
  restoreHiddenItem: (key: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('library:restoreHiddenItem', key),
  getAlbumShelf: (source: LibrarySource, force?: boolean): Promise<AlbumShelfResult> =>
    ipcRenderer.invoke('library:getAlbumShelf', source, Boolean(force)),
  getWallTracks: (source: LibrarySource, force?: boolean): Promise<Track[]> =>
    ipcRenderer.invoke('library:getWallTracks', source, Boolean(force)),
  listBlockedTracks: (): Promise<Array<{ key: string; source: MusicSource; trackId: string; sig: string; title?: string; artist?: string }>> =>
    ipcRenderer.invoke('library:listBlockedTracks'),
  blockTrack: (track: Track): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('library:blockTrack', track),
  unblockTrack: (source: MusicSource, trackId: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('library:unblockTrack', source, trackId),
  listWallTracks: (): Promise<Track[]> => ipcRenderer.invoke('library:listWallTracks'),
  addWallTrack: (track: Track): Promise<{ ok: boolean; added: boolean }> =>
    ipcRenderer.invoke('library:addWallTrack', track),
  removeWallTrack: (source: MusicSource, trackId: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('library:removeWallTrack', source, trackId),
  getPlaylists: (source: LibrarySource, force?: boolean): Promise<Playlist[]> =>
    ipcRenderer.invoke('library:getPlaylists', source, Boolean(force)),
  getExploreFeed: (source: LibrarySource, refreshSeed?: number): Promise<ExploreFeed> =>
    ipcRenderer.invoke('library:getExploreFeed', source, refreshSeed),
  getGuessYouLikeBatch: (source: LibrarySource, excludeSongIds: string[]): Promise<Track[]> =>
    ipcRenderer.invoke('library:getGuessYouLikeBatch', source, excludeSongIds),
  getAlbumDetail: (source: LibrarySource, albumId: string, hintAlbum?: Album): Promise<Album | null> =>
    ipcRenderer.invoke('library:getAlbumDetail', source, albumId, hintAlbum),
  getPlaylistTracks: (source: MusicSource, playlistId: string): Promise<Track[]> =>
    ipcRenderer.invoke('library:getPlaylistTracks', source, playlistId),
  getArtistDetail: (
    source: MusicSource,
    artistName: string,
    hintId?: string
  ): Promise<ArtistDetail | null> =>
    ipcRenderer.invoke('library:getArtistDetail', source, artistName, hintId),
  getArtistDetailUnified: (
    source: MusicSource,
    artistName: string,
    hintId?: string
  ): Promise<ArtistDetail | null> =>
    ipcRenderer.invoke('library:getArtistDetailUnified', source, artistName, hintId),
  search: (source: LibrarySource, keyword: string, allowedSources?: MusicSource[]): Promise<SearchResult> =>
    ipcRenderer.invoke('library:search', source, keyword, allowedSources),
  resolveStream: (
    track: Track,
    quality: AudioQuality,
    skipMusicKit?: boolean
  ): Promise<StreamResolution> =>
    ipcRenderer.invoke('library:resolveStream', track, quality, Boolean(skipMusicKit)),
  prefetchStream: (track: Track, quality: AudioQuality): Promise<StreamResolution | null> =>
    ipcRenderer.invoke('library:prefetchStream', track, quality),
  getLyrics: (track: Track, fastCacheOnly?: boolean): Promise<LyricResult> =>
    ipcRenderer.invoke('library:getLyrics', track, Boolean(fastCacheOnly)),
  prefetchLyrics: (tracks: Track[]): Promise<boolean> =>
    ipcRenderer.invoke('library:prefetchLyrics', tracks),
  recordPlay: (source: MusicSource, trackId: string): Promise<number> =>
    ipcRenderer.invoke('library:recordPlay', source, trackId),
  toggleLikeTrack: (
    track: Track,
    targetLiked: boolean
  ): Promise<{ ok: boolean; liked: boolean; synced: boolean; message?: string }> =>
    ipcRenderer.invoke('library:toggleLikeTrack', track, targetLiked),
  toggleCollectAlbum: (
    album: Album,
    targetCollected: boolean
  ): Promise<{ ok: boolean; collected: boolean; synced: boolean; message?: string; album?: Album }> =>
    ipcRenderer.invoke('library:toggleCollectAlbum', album, targetCollected),
  listSavedAlbums: (): Promise<Album[]> => ipcRenderer.invoke('library:listSavedAlbums'),
  addTrackToPlaylist: (playlist: Playlist, track: Track): Promise<PlaylistMutationResult> =>
    ipcRenderer.invoke('library:addTrackToPlaylist', playlist, track),
  createPlaylist: (source: MusicSource, title: string): Promise<CreatePlaylistResult> =>
    ipcRenderer.invoke('library:createPlaylist', source, title),

  // Vinyl-owned cross-source playlists
  listVinylPlaylists: (): Promise<Playlist[]> =>
    ipcRenderer.invoke('vinyl:listPlaylists'),
  createVinylPlaylist: (title: string, track?: Track | null): Promise<Playlist> =>
    ipcRenderer.invoke('vinyl:createPlaylist', title, track ?? null),
  getVinylPlaylistTracks: (playlistId: string): Promise<Track[]> =>
    ipcRenderer.invoke('vinyl:getPlaylistTracks', playlistId),
  addTrackToVinylPlaylist: (playlistId: string, track: Track): Promise<PlaylistMutationResult> =>
    ipcRenderer.invoke('vinyl:addTrack', playlistId, track),
  removeTrackFromVinylPlaylist: (
    playlistId: string,
    source: MusicSource,
    trackId: string
  ): Promise<PlaylistMutationResult> =>
    ipcRenderer.invoke('vinyl:removeTrack', playlistId, source, trackId),
  moveTrackInVinylPlaylist: (
    playlistId: string,
    fromIndex: number,
    toIndex: number
  ): Promise<PlaylistMutationResult> =>
    ipcRenderer.invoke('vinyl:moveTrack', playlistId, fromIndex, toIndex),
  renameVinylPlaylist: (playlistId: string, title: string): Promise<PlaylistMutationResult> =>
    ipcRenderer.invoke('vinyl:renamePlaylist', playlistId, title),
  deleteVinylPlaylist: (playlistId: string): Promise<PlaylistMutationResult> =>
    ipcRenderer.invoke('vinyl:deletePlaylist', playlistId),
  setVinylPlaylistCover: (playlistId: string): Promise<Playlist | null> =>
    ipcRenderer.invoke('vinyl:setCover', playlistId),
  removeVinylPlaylistCover: (playlistId: string): Promise<Playlist | null> =>
    ipcRenderer.invoke('vinyl:removeCover', playlistId),
  setVinylPlaylistDescription: (playlistId: string, description: string): Promise<Playlist | null> =>
    ipcRenderer.invoke('vinyl:setDescription', playlistId, description),
  removeTrackFromPlaylist: (playlist: Playlist, track: Track): Promise<PlaylistMutationResult> =>
    ipcRenderer.invoke('library:removeTrackFromPlaylist', playlist, track),
  moveTrackInPlaylist: (
    playlist: Playlist,
    track: Track,
    direction: -1 | 1
  ): Promise<PlaylistMutationResult> =>
    ipcRenderer.invoke('library:moveTrackInPlaylist', playlist, track, direction),
  renamePlaylist: (playlist: Playlist, title: string): Promise<PlaylistMutationResult> =>
    ipcRenderer.invoke('library:renamePlaylist', playlist, title),
  deletePlaylist: (playlist: Playlist): Promise<PlaylistMutationResult> =>
    ipcRenderer.invoke('library:deletePlaylist', playlist),
  copyPlaylistToVinyl: (playlist: Playlist, tracks?: Track[]): Promise<Playlist> =>
    ipcRenderer.invoke('library:copyPlaylistToVinyl', playlist, tracks),
  cacheRemoteCover: (url: string): Promise<string> => ipcRenderer.invoke('cover:cacheRemote', url),
  getLocalClip: (trackId: string): Promise<LocalClipInfo | null> =>
    ipcRenderer.invoke('clip:getForTrack', trackId),
  getMotionCover: (
    albumTitle: string,
    artist: string,
    albumHint?: {
      source?: MusicSource
      albumId?: string
      trackId?: string
      trackTitle?: string
      coverUrl?: string
    }
  ): Promise<string | null> =>
    ipcRenderer.invoke('cover:getMotionCover', albumTitle, artist, albumHint),

  // Auth
  getAuthStatus: (source: OnlineSource): Promise<AuthStatus> =>
    ipcRenderer.invoke('auth:getStatus', source),
  openWebLoginFallback: (source: OnlineSource): Promise<AuthStatus> =>
    ipcRenderer.invoke('auth:webFallback', source),
  startDeviceLogin: (source: OnlineSource): Promise<DeviceLoginSession | null> =>
    ipcRenderer.invoke('auth:deviceStart', source),
  pollDeviceLogin: (source: OnlineSource, loginId: string): Promise<DeviceLoginPollResult> =>
    ipcRenderer.invoke('auth:devicePoll', source, loginId),
  openExternal: (url: string): Promise<boolean> => ipcRenderer.invoke('app:openExternal', url),
  openAuthUrl: (
    url: string
  ): Promise<{ ok: boolean; browser: string; message: string }> =>
    ipcRenderer.invoke('app:openAuthUrl', url),
  getUpdateState: (): Promise<UpdateState> => ipcRenderer.invoke('update:getState'),
  checkForUpdates: (): Promise<UpdateState> => ipcRenderer.invoke('update:check'),
  downloadUpdate: (): Promise<boolean> => ipcRenderer.invoke('update:download'),
  installUpdate: (): Promise<boolean> => ipcRenderer.invoke('update:install'),
  onUpdateStatus: (cb: (state: UpdateState) => void) => {
    const handler = (_e: unknown, state: UpdateState) => cb(state)
    ipcRenderer.on('update:status', handler)
    return () => {
      ipcRenderer.removeListener('update:status', handler)
    }
  },
  setAuthToken: (source: OnlineSource, token: string): Promise<AuthStatus> =>
    ipcRenderer.invoke('auth:setToken', source, token),
  logout: (source: OnlineSource): Promise<void> => ipcRenderer.invoke('auth:logout', source),
  getCustomSourceConfig: (): Promise<CustomSourceConfig | null> =>
    ipcRenderer.invoke('customSource:getConfig'),
  saveCustomSourceConfig: (
    config: CustomSourceConfig
  ): Promise<{ ok: boolean; message: string; status: AuthStatus }> =>
    ipcRenderer.invoke('customSource:saveConfig', config),

  // Settings & Cache
  getInitialLanguage: (): 'ru' | 'en' => ipcRenderer.sendSync('app:getLanguageSync'),
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  saveSettings: (partial: Partial<AppSettings>): Promise<AppSettings> =>
    ipcRenderer.invoke('settings:save', partial),
  getCacheStats: (): Promise<CacheStats> => ipcRenderer.invoke('cache:stats'),
  clearCache: (): Promise<CacheStats> => ipcRenderer.invoke('cache:clear'),
  clearAudioCache: (): Promise<CacheStats> => ipcRenderer.invoke('cache:clearAudio'),
  clearMetadataCache: (): Promise<CacheStats> => ipcRenderer.invoke('cache:clearMetadata'),

  // Mini widget & Desktop lyrics sync
  syncPlayerSnapshot: (snapshot: PlayerSnapshot): void =>
    ipcRenderer.send('player:syncSnapshot', snapshot),
  getPlayerSnapshot: (): Promise<PlayerSnapshot> => ipcRenderer.invoke('player:getSnapshot'),
  syncDesktopLyricsSnapshot: (snapshot: DesktopLyricsSnapshot): void =>
    ipcRenderer.send('lyrics:syncSnapshot', snapshot),
  getDesktopLyricsSnapshot: (): Promise<DesktopLyricsSnapshot> =>
    ipcRenderer.invoke('lyrics:getSnapshot'),
  updateDesktopLyricsSettings: (
    partial: Partial<DesktopLyricsSettings>
  ): Promise<DesktopLyricsSettings> => ipcRenderer.invoke('lyrics:updateSettings', partial),
  sendRemoteCommand: (cmd: RemoteCommand): void => ipcRenderer.send('player:remoteCommand', cmd),

  // Event listeners
  onMaximizedChanged: (cb: (maximized: boolean) => void) => {
    const handler = (_e: unknown, val: boolean) => cb(val)
    ipcRenderer.on('window:maximized-changed', handler)
    return () => {
      ipcRenderer.removeListener('window:maximized-changed', handler)
    }
  },
  onFullscreenChanged: (cb: (fullscreen: boolean) => void) => {
    const handler = (_e: unknown, val: boolean) => cb(val)
    ipcRenderer.on('window:fullscreen-changed', handler)
    return () => {
      ipcRenderer.removeListener('window:fullscreen-changed', handler)
    }
  },
  onWindowBackgroundChanged: (cb: (backgrounded: boolean) => void) => {
    const handler = (_e: unknown, val: boolean) => cb(val)
    ipcRenderer.on('window:background-changed', handler)
    return () => {
      ipcRenderer.removeListener('window:background-changed', handler)
    }
  },
  onMiniVisibilityChanged: (cb: (open: boolean) => void) => {
    const handler = (_e: unknown, val: boolean) => cb(val)
    ipcRenderer.on('mini:visibility-changed', handler)
    return () => {
      ipcRenderer.removeListener('mini:visibility-changed', handler)
    }
  },
  onRemoteSeek: (cb: (sec: number) => void) => {
    const handler = (_e: unknown, sec: number) => cb(sec)
    ipcRenderer.on('player:remote-seek', handler)
    return () => {
      ipcRenderer.removeListener('player:remote-seek', handler)
    }
  },
  onMiniSizeSync: (
    cb: (payload: { committedSize: number; previewSize: number; resizing: boolean }) => void
  ) => {
    const handler = (
      _e: unknown,
      payload: { committedSize: number; previewSize: number; resizing: boolean }
    ) => cb(payload)
    ipcRenderer.on('mini:size-sync', handler)
    return () => {
      ipcRenderer.removeListener('mini:size-sync', handler)
    }
  },
  onDesktopLyricsVisibilityChanged: (cb: (open: boolean) => void) => {
    const handler = (_e: unknown, val: boolean) => cb(val)
    ipcRenderer.on('lyrics:visibility-changed', handler)
    return () => {
      ipcRenderer.removeListener('lyrics:visibility-changed', handler)
    }
  },
  onDesktopLyricsLockChanged: (cb: (locked: boolean) => void) => {
    const handler = (_e: unknown, val: boolean) => cb(val)
    ipcRenderer.on('lyrics:lock-changed', handler)
    return () => {
      ipcRenderer.removeListener('lyrics:lock-changed', handler)
    }
  },
  onDesktopLyricsSnapshot: (cb: (snap: DesktopLyricsSnapshot) => void) => {
    const handler = (_e: unknown, snap: DesktopLyricsSnapshot) => cb(snap)
    ipcRenderer.on('lyrics:snapshot', handler)
    return () => {
      ipcRenderer.removeListener('lyrics:snapshot', handler)
    }
  },
  onDesktopLyricsSettingsUpdated: (cb: (settings: DesktopLyricsSettings) => void) => {
    const handler = (_e: unknown, settings: DesktopLyricsSettings) => cb(settings)
    ipcRenderer.on('lyrics:settings-updated', handler)
    return () => {
      ipcRenderer.removeListener('lyrics:settings-updated', handler)
    }
  },
  onScanProgress: (cb: (ev: ScanProgressEvent) => void) => {
    const handler = (_e: unknown, ev: ScanProgressEvent) => cb(ev)
    ipcRenderer.on('local:scan-progress', handler)
    return () => {
      ipcRenderer.removeListener('local:scan-progress', handler)
    }
  },
  onLibraryChanged: (cb: (source: MusicSource) => void) => {
    const handler = (_e: unknown, src: MusicSource) => cb(src)
    ipcRenderer.on('library:changed', handler)
    return () => {
      ipcRenderer.removeListener('library:changed', handler)
    }
  },
  onShelfUpdated: (
    cb: (payload: { source: LibrarySource; shelf: AlbumShelfResult }) => void
  ) => {
    const handler = (
      _e: unknown,
      payload: { source: LibrarySource; shelf: AlbumShelfResult }
    ) => cb(payload)
    ipcRenderer.on('library:shelfUpdated', handler)
    return () => {
      ipcRenderer.removeListener('library:shelfUpdated', handler)
    }
  },
  onWallTracksUpdated: (cb: (source: LibrarySource) => void) => {
    const handler = (_e: unknown, src: LibrarySource) => cb(src)
    ipcRenderer.on('library:wallTracksUpdated', handler)
    return () => {
      ipcRenderer.removeListener('library:wallTracksUpdated', handler)
    }
  },
  onNavigate: (cb: (dir: 'back' | 'forward') => void) => {
    const handler = (_e: unknown, dir: 'back' | 'forward') => cb(dir)
    ipcRenderer.on('app:navigate', handler)
    return () => {
      ipcRenderer.removeListener('app:navigate', handler)
    }
  },
  onPlayerSnapshot: (cb: (snap: PlayerSnapshot) => void) => {
    const handler = (_e: unknown, snap: PlayerSnapshot) => cb(snap)
    ipcRenderer.on('player:snapshot', handler)
    return () => {
      ipcRenderer.removeListener('player:snapshot', handler)
    }
  },
  onRemoteCommand: (cb: (cmd: RemoteCommand) => void) => {
    const handler = (_e: unknown, cmd: RemoteCommand) => cb(cmd)
    ipcRenderer.on('player:remote-command', handler)
    return () => {
      ipcRenderer.removeListener('player:remote-command', handler)
    }
  }
}

export type VinylAPI = typeof vinylAPI

contextBridge.exposeInMainWorld('vinylAPI', vinylAPI)
