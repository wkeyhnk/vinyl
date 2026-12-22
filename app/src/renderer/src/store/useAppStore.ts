import { t as __t, tTpl as __tTpl } from '../i18n'
import { create } from 'zustand'
import {
  clampEqGain,
  getBuiltinPresetGains,
  normalizeEqBands,
  resolveCrossfadeDurationSec
} from '../../../shared/audioDsp'
import {
  ALL_ONLINE_SOURCES,
  DEFAULT_APP_SETTINGS,
  DEFAULT_AUDIO_DSP,
  DEFAULT_DESKTOP_LYRICS,
  DEFAULT_PALETTE,
  type Album,
  type AlbumShelfResult,
  type AppSettings,
  type ArtistDetail,
  type AudioDspSettings,
  type CollageMode,
  type AudioQuality,
  type AuthStatus,
  type CreatePlaylistResult,
  type DesktopLyricsSettings,
  type ExploreFeed,
  type HiddenLibraryItem,
  type LastPlaybackSession,
  type LibrarySource,
  type LocalClipInfo,
  type LocalFolderInfo,
  type LyricLine,
  type MusicSource,
  type OnlineSource,
  type PaletteTheme,
  type Playlist,
  type PlaylistMutationResult,
  type RepeatMode,
  type ScanProgressEvent,
  type SearchResult,
  type ShelfTab,
  type SleepTimerMode,
  type SleepTimerState,
  type Track,
  type TurntableDeckStyle,
  type VinylMaterial
} from '../../../shared/types'
import {
  audioTimeToClipTime,
  clipTimeToAudioTime
} from '../clipTimeline'
import {
  computeSleepFadeFactor,
  computeVinylSideInfo,
  isSideAToSideBTransition,
  isUniformAlbumQueue
} from '../../../shared/vinylSide'
import {
  VinylAudioEngine,
  type AudioOutputDeviceInfo,
  type AudioReactiveLevels
} from '../audio/audioEngine'
import { extractPaletteFromUrl } from '../utils/colorExtractor'
import { reorderQueueList } from '../../../shared/queue'
import { getConnectedSearchSources } from '../../../shared/searchFilter'

export type ActiveView =
  | 'shelf'
  | 'albumDetail'
  | 'playlistDetail'
  | 'artistDetail'
  | 'player'
  | 'search'
  | 'collage'

export interface ShelfReturnOrigin {
  itemId: string
  rect: TransitionRect
  palette: PaletteTheme
}

interface SourceSpaceState {
  shelfTab: ShelfTab
  shelf: AlbumShelfResult | null
  expandedHiddenAlbums: boolean
  playlists: Playlist[]
  exploreFeed: ExploreFeed | null
  exploreLoading: boolean
  exploreSeed: number
  loading: boolean
  loaded: boolean
  scrollLeft: number
}

const EXPLORE_CACHE_KEY_PREFIX = 'vinyl_explore_cache_v2:'

function readCachedExploreFeed(source: LibrarySource): ExploreFeed | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null
    const raw = window.localStorage.getItem(`${EXPLORE_CACHE_KEY_PREFIX}${source}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as ExploreFeed
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.guessYouLike)) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function writeCachedExploreFeed(source: LibrarySource, feed: ExploreFeed): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return
    window.localStorage.setItem(`${EXPLORE_CACHE_KEY_PREFIX}${source}`, JSON.stringify(feed))
  } catch {
    // ignore storage quota errors
  }
}

const exploreWarmedThisSession = new Set<LibrarySource>()
const sourceTransientRetries = new Map<LibrarySource, number>()

const createEmptySpace = (source: LibrarySource): SourceSpaceState => ({
  shelfTab: 'albums',
  shelf: null,
  expandedHiddenAlbums: false,
  playlists: [],
  exploreFeed: readCachedExploreFeed(source),
  exploreLoading: false,
  exploreSeed: 0,
  loading: false,
  loaded: false,
  scrollLeft: 0
})

export interface TransitionRect {
  left: number
  top: number
  width: number
  height: number
  /** 'shelf' rotates from 3D tilted sleeve; 'flat' glides between flat sleeves; 'collage' blooms from collage wall */
  mode?: 'shelf' | 'flat' | 'collage'
}

export interface OpenDetailOrigin {
  rect?: TransitionRect
  palette?: PaletteTheme
}

export interface TrackMenuState {
  track: Track
  x: number
  y: number
  playNow?: () => void
}

export const FAVORITES_PLAYLIST_ID = 'vinyl-favorites'
export type PlaybackStatus =
  | 'idle'
  | 'resolving'
  | 'buffering'
  | 'playing'
  | 'stalled'
  | 'retrying'
  | 'error'

export function favoriteTrackKey(track: Pick<Track, 'source' | 'id'>): string {
  return `${track.source}::${track.id}`
}

export function albumRefKey(source: MusicSource, albumId: string): string {
  return `${source}::${albumId}`
}

export interface AppState {
  // Navigation & Space Isolation
  activeSource: LibrarySource
  activeView: ActiveView
  previousView: ActiveView
  viewStack: ActiveView[]
  instantUpperReveal: boolean
  spaces: Record<LibrarySource, SourceSpaceState>
  authStatuses: Record<OnlineSource, AuthStatus>
  localFolders: LocalFolderInfo[]
  scanProgress: ScanProgressEvent | null

  // Selected detail context
  selectedAlbum: Album | null
  selectedAlbumLoading: boolean
  selectedPlaylist: Playlist | null
  selectedPlaylistTracks: Track[]
  selectedPlaylistLoading: boolean
  selectedArtist: ArtistDetail | null
  selectedArtistLoading: boolean
  selectedArtistError: string | null
  selectedArtistHintId: string | null
  artistPalette: PaletteTheme
  detailPalette: PaletteTheme
  detailTransitionOrigin: TransitionRect | null
  playerTransitionOrigin: TransitionRect | null
  shelfReturnOrigin: ShelfReturnOrigin | null
  /** Shelf tab from which the current album/playlist detail was opened. */
  detailOriginTab: ShelfTab | null
  collageMode: CollageMode
  shelfFocusTargetId: string | null
  shelfFocusNonce: number
  shelfReturnFirstNonce: number
  hiddenItems: HiddenLibraryItem[]
  favoriteKeys: Set<string>
  /** Composite `${source}::${albumId}` keys of user-saved external albums. */
  savedAlbumKeys: Set<string>
  /** Experimental track wall pins (user-curated). */
  wallTracks: Track[]
  wallKeys: Set<string>
  /** Unified track library per source space for the "All songs" tab. */
  allTracksBySource: Partial<Record<LibrarySource, Track[]>>
  allTracksLoadingBySource: Partial<Record<LibrarySource, boolean>>

  // Search (scoped strictly to activeSource)
  searchKeyword: string
  searchResult: SearchResult | null
  searchLoading: boolean
  /** In-memory, search-only source filter; resets on app restart. */
  searchExcludedSources: MusicSource[]

  // Playback
  queue: Track[]
  queueIndex: number
  currentTrack: Track | null
  playbackOriginTab: ShelfTab
  isPlaying: boolean
  playbackStatus: PlaybackStatus
  playbackError: string | null
  currentTime: number
  duration: number
  volume: number
  shuffle: boolean
  repeatMode: RepeatMode
  crossAlbumHop: boolean
  crossAlbumVisitedIds: string[]
  guessRadioMode: boolean
  guessRadioSource: LibrarySource | null
  guessMoreLoading: boolean
  actualQuality: AudioQuality | null
  streamNotice: string | null
  streamOffsetSec: number
  lyricOffsetSec: number
  lyrics: LyricLine[]
  showLyrics: boolean
  lyricsPanelOpen: boolean
  showQueueDrawer: boolean
  playerPalette: PaletteTheme
  currentMotionCoverUrl: string | null
  currentMotionCoverAlbumKey: string | null
  currentClip: LocalClipInfo | null
  /** True while the old music-video clip is the audible master (its own soundtrack drives playback). */
  clipPlaybackActive: boolean
  /** Keeps the clip layer mounted for a short fade-out while vinyl audio fades in */
  clipFadingOut: boolean
  toastMessage: string | null
  toastAction: { label: string; onClick: () => void } | null
  toastId: number
  trackMenu: TrackMenuState | null

  // Modals & Window State
  settings: AppSettings
  showSettings: boolean
  showSourceHub: boolean
  playlistPickerTrack: Track | null
  /** Target playlist for the "add tracks from library" picker. */
  playlistTracksTarget: Playlist | null
  /** Replayable onboarding overlay; also shown automatically once for every profile. */
  showOnboarding: boolean
  sourceHubTab: LibrarySource
  authModalSource: OnlineSource | null
  isMaximized: boolean
  isFullscreen: boolean
  isFullscreenTransitioning: boolean
  isMiniOpen: boolean
  isDesktopLyricsOpen: boolean
  isDesktopLyricsLocked: boolean
  sleepTimer: SleepTimerState
  isFlippingSide: boolean
  flipTargetSide: 'A' | 'B' | null
  audioOutputDevices: AudioOutputDeviceInfo[]

  // Actions
  bootstrap: () => Promise<void>
  setActiveSource: (source: LibrarySource) => Promise<void>
  setShelfTab: (tab: ShelfTab) => void
  toggleExpandHiddenAlbums: () => void
  loadExploreFeed: (
    source?: LibrarySource,
    forceRefresh?: boolean,
    options?: { silent?: boolean }
  ) => Promise<void>
  loadMoreGuessYouLike: (appendToQueue?: boolean) => Promise<Track[]>
  startGuessYouLikeRadio: (startIndex?: number) => Promise<void>
  refreshSource: (source: LibrarySource, options?: { force?: boolean }) => Promise<void>
  loadAllTracks: (source: LibrarySource, force?: boolean) => Promise<void>
  loadWallTracks: () => Promise<void>
  refreshAuthStatuses: () => Promise<void>
  refreshLocalFolders: () => Promise<void>
  pickAndAddLocalFolder: () => Promise<boolean>
  removeLocalFolder: (path: string) => Promise<void>
  rescanLocalFolders: () => Promise<void>
  createLocalPlaylist: (title: string) => Promise<void>

  // Navigation
  openAlbum: (album: Album, origin?: OpenDetailOrigin) => Promise<void>
  openPlaylist: (playlist: Playlist, origin?: OpenDetailOrigin) => Promise<void>
  openArtist: (
    source: MusicSource,
    artistName: string,
    hintId?: string,
    initialPalette?: PaletteTheme,
    fromRefresh?: boolean
  ) => Promise<void>
  refreshSelectedArtist: () => Promise<void>
  clearDetailTransitionOrigin: () => void
  clearPlayerTransitionOrigin: () => void
  clearShelfReturnOrigin: () => void
  setShelfScrollLeft: (scrollLeft: number) => void
  openPlayerView: () => void
  openSearchView: (initialKeyword?: string) => void
  openCollageView: (mode?: CollageMode) => void
  setCollageMode: (mode: CollageMode) => void
  goBack: () => void
  goForward: () => Promise<void>
  canGoForward: boolean
  goToShelf: () => void
  focusFirstAlbumOnShelf: () => void
  focusPlayingAlbumOnShelf: () => void

  // Search
  runSearch: (keyword: string) => Promise<void>
  setSearchSourceEnabled: (source: MusicSource, enabled: boolean) => void
  resetSearchSources: () => void

  // Playback Controls
  playTrackList: (
    tracks: Track[],
    startIndex?: number,
    openPlayer?: boolean,
    preserveCrossAlbumHop?: boolean,
    transitionOpts?: { crossfadeSec?: number; suppressNeedleSfx?: boolean }
  ) => Promise<void>
  playInsertedTrack: (track: Track) => Promise<void>
  playTrackNext: (track: Track) => void
  addTrackToQueue: (track: Track) => void
  startCrossAlbumHop: (album: Album, tracks?: Track[], openPlayer?: boolean) => Promise<void>
  playNextRandomAlbumTrack: (openPlayer?: boolean) => Promise<void>
  togglePlayPause: () => Promise<void>
  playNext: (isManualSkip?: boolean) => Promise<void>
  playPrev: () => Promise<void>
  seekTo: (timeSec: number) => void
  setVolume: (vol: number) => void
  reorderQueue: (fromIndex: number, toIndex: number) => void
  /** Removes a queue row and returns it (or null) so the UI can offer Undo. */
  removeFromQueue: (index: number) => Track | null
  /** Removes a queue row with an Undo toast; deleting the playing track advances to the next one. */
  removeQueueTrackAt: (index: number) => void
  /** Puts a previously removed track back at its old queue position. */
  restoreQueueTrack: (track: Track, index: number) => void
  retryCurrentTrack: () => Promise<void>
  syncClipPlaybackTime: (time: number, duration: number) => void
  handleClipEnded: () => void
  enterClipPlaybackIfAvailable: () => void
  leaveClipPlayback: () => void
  fallbackFromClipError: () => void
  toggleShuffle: () => void
  cycleRepeatMode: () => void
  adjustLyricOffset: (deltaSec: number) => void
  resetLyricOffset: () => void
  cyclePlaybackMode: () => void
  toggleLikeTrack: (track: Track) => Promise<void>
  toggleCollectAlbum: (album: Album) => Promise<void>
  addToWall: (track: Track) => Promise<void>
  removeFromWall: (track: Track) => Promise<void>
  toggleWallTrack: (track: Track) => Promise<void>
  openPlaylistPicker: (track: Track) => void
  closePlaylistPicker: () => void
  addTrackToPlaylist: (playlist: Playlist, track: Track) => Promise<PlaylistMutationResult>
  createVinylPlaylist: (title: string, trackToAdd?: Track | null) => Promise<Playlist | null>
  createPlaylistForSource: (
    source: MusicSource,
    title: string,
    trackToAdd?: Track | null
  ) => Promise<CreatePlaylistResult>
  openPlaylistTracksPicker: (playlist: Playlist) => void
  closePlaylistTracksPicker: () => void
  removeTrackFromSelectedPlaylist: (track: Track) => Promise<boolean>
  moveTrackInSelectedPlaylist: (track: Track, direction: -1 | 1) => Promise<boolean>
  addTrackToSelectedPlaylist: (track: Track) => Promise<boolean>
  renameSelectedPlaylist: (title: string) => Promise<boolean>
  deleteSelectedPlaylist: () => Promise<boolean>
  copySelectedPlaylistToVinyl: () => Promise<boolean>
  setSelectedPlaylistCover: () => Promise<boolean>
  removeSelectedPlaylistCover: () => Promise<boolean>
  setSelectedPlaylistDescription: (description: string) => Promise<boolean>
  /** Refresh playlist lists in every loaded space after a mutation. */
  refreshPlaylistCaches: () => Promise<void>
  refreshNativePlaylistsLocal: () => Promise<void>
  syncNativePlaylistsToSpaces: (native: Playlist[]) => void
  refreshHiddenItems: () => Promise<void>
  hideAlbumFromLibrary: (album: Album) => Promise<void>
  hidePlaylistFromLibrary: (playlist: Playlist) => Promise<void>
  restoreHiddenItem: (key: string) => Promise<void>
  setSourceEnabled: (source: MusicSource, enabled: boolean) => Promise<boolean>
  setShowOnboarding: (open: boolean) => void
  finishOnboarding: () => Promise<void>
  replayOnboarding: () => Promise<void>
  setVinylMaterial: (material: VinylMaterial) => Promise<void>
  setDeckStyle: (deckStyle: TurntableDeckStyle) => Promise<void>
  setAbSideFlipEnabled: (enabled: boolean) => Promise<void>
  triggerManualSideFlip: () => Promise<void>
  setAudioQuality: (quality: AudioQuality) => Promise<void>
  updateAudioDsp: (partial: Partial<AudioDspSettings>) => Promise<void>
  selectEqPreset: (presetId: string) => Promise<void>
  setEqBandGain: (bandIndex: number, db: number) => Promise<void>
  saveCustomEqPreset: (name: string) => Promise<void>
  deleteCustomEqPreset: (id: string) => Promise<void>
  refreshAudioOutputDevices: () => Promise<void>
  setAudioOutputDevice: (deviceId: string) => Promise<void>
  setSleepTimer: (mode: SleepTimerMode, minutes?: number) => void
  cancelSleepTimer: () => void
  toggleDesktopLyrics: () => Promise<void>
  setDesktopLyricsLocked: (locked: boolean) => Promise<void>
  updateDesktopLyricsSettings: (partial: Partial<DesktopLyricsSettings>) => Promise<void>
  previewSettings: (partial: Partial<AppSettings>) => void
  updateSettings: (partial: Partial<AppSettings>) => Promise<void>
  toggleLyrics: () => void
  toggleLyricsPanel: () => void
  openLyricsPanel: () => void
  closeLyricsPanel: () => void
  openTrackLyrics: (track: Track) => Promise<void>
  toggleLyricTranslation: () => Promise<void>
  setShowQueueDrawer: (open: boolean) => void

  // Modals
  setShowSettings: (open: boolean) => void
  openSourceHub: (tab?: LibrarySource) => void
  closeSourceHub: () => void
  setSourceHubTab: (tab: LibrarySource) => void
  setAuthModalSource: (source: OnlineSource | null) => void
  toggleFullscreen: () => Promise<void>
  showToast: (msg: string, action?: { label: string; onClick: () => void } | null) => void
  openTrackMenu: (track: Track, x: number, y: number, playNow?: () => void) => void
  closeTrackMenu: () => void
}

let audioEngine: VinylAudioEngine | null = null
let toastTimer: ReturnType<typeof setTimeout> | null = null
let autoSkipTimer: ReturnType<typeof setTimeout> | null = null
let sleepTimerInterval: ReturnType<typeof setInterval> | null = null
let sideFlipTimer: ReturnType<typeof setTimeout> | null = null
let lastPlaybackPersistTs = 0
let playSequence = 0
let searchRequestSeq = 0
let artistRequestSeq = 0
let albumRequestSeq = 0
let playlistRequestSeq = 0
let volumeUserSet = false
const albumCollectBusy = new Set<string>()
let restoredAudioPending = false
let consecutiveAutoSkips = 0
let pendingResumeSec: number | null = null
let guessAutoAppendPlayCount = 0
let guessRadioAdvanceCount = 0
let lastSkipDirection: 1 | -1 = 1
let lastLyricsSnapshotSync = 0
let bufferingDebounceTimer: ReturnType<typeof setTimeout> | null = null
let nearEndPrefetchKey = ''
let prefetchedNextPlan: {
  queueIndex: number
  queueLength: number
  index: number
  trackKey: string
} | null = null

interface NavSnapshot {
  activeView: ActiveView
  activeSource: LibrarySource
  shelfTab: ShelfTab
  collageMode: CollageMode
  album?: Album | null
  playlist?: Playlist | null
  artist?: { source: MusicSource; name: string; hintId?: string } | null
  searchKeyword?: string
  shelfReturnOrigin?: ShelfReturnOrigin | null
}

let forwardHistory: NavSnapshot[] = []
let suppressForwardClear = false

function captureNavSnapshot(state: AppState): NavSnapshot {
  const shelfTab = state.spaces[state.activeSource]?.shelfTab ?? 'albums'
  return {
    activeView: state.activeView,
    activeSource: state.activeSource,
    shelfTab,
    collageMode: state.collageMode,
    album: state.activeView === 'albumDetail' ? state.selectedAlbum : null,
    playlist: state.activeView === 'playlistDetail' ? state.selectedPlaylist : null,
    artist:
      state.activeView === 'artistDetail' && state.selectedArtist
        ? {
            source: state.selectedArtist.source,
            name: state.selectedArtist.name,
            hintId: state.selectedArtistHintId ?? undefined
          }
        : null,
    searchKeyword: state.activeView === 'search' ? state.searchKeyword : undefined,
    shelfReturnOrigin: state.shelfReturnOrigin
  }
}

const LAST_PLAYBACK_STORAGE_KEY = 'vinyl_last_playback_v1'
const MAX_LYRICS_MEM_CACHE = 24
const rendererLyricsCache = new Map<string, LyricLine[]>()

function lyricsCacheKey(track: Track): string {
  return `${track.source}::${track.id}`
}

function putLyricsCache(track: Track, lines: LyricLine[]): void {
  const key = lyricsCacheKey(track)
  if (rendererLyricsCache.size >= MAX_LYRICS_MEM_CACHE && !rendererLyricsCache.has(key)) {
    const oldest = rendererLyricsCache.keys().next().value
    if (oldest) rendererLyricsCache.delete(oldest)
  }
  rendererLyricsCache.set(key, lines)
}

function prefetchNeighborLyrics(queue: Track[], currentIdx: number): void {
  if (!window.vinylAPI || queue.length <= 1) return
  const neighbors: Track[] = []
  if (currentIdx + 1 < queue.length) neighbors.push(queue[currentIdx + 1])
  if (currentIdx - 1 >= 0) neighbors.push(queue[currentIdx - 1])
  for (const nb of neighbors) {
    if (!nb || rendererLyricsCache.has(lyricsCacheKey(nb))) continue
    void window.vinylAPI
      .getLyrics(nb, false)
      .then((res) => {
        if (res?.lines && res.lines.length > 0) {
          putLyricsCache(nb, res.lines)
        }
      })
      .catch(() => {})
  }
}

function pushViewStack(stack: ActiveView[], from: ActiveView, to: ActiveView): ActiveView[] {
  if (from === to) return stack
  if (to === 'collage') return ['shelf']
  return [...stack, from]
}

function buildPersistablePlayback(state: AppState): LastPlaybackSession | null {
  if (!state.currentTrack || state.queue.length === 0) return null
  const MAX_SAVED_QUEUE = 80
  let savedQueue = state.queue
  let savedIdx = Math.max(0, Math.min(state.queue.length - 1, state.queueIndex))
  if (state.queue.length > MAX_SAVED_QUEUE) {
    const start = Math.max(
      0,
      Math.min(state.queue.length - MAX_SAVED_QUEUE, savedIdx - Math.floor(MAX_SAVED_QUEUE / 2))
    )
    savedQueue = state.queue.slice(start, start + MAX_SAVED_QUEUE)
    savedIdx = savedIdx - start
  }
  const persistedTime =
    state.clipPlaybackActive && state.currentClip
      ? clipTimeToAudioTime(state.currentClip, state.currentTime)
      : state.currentTime
  return {
    queue: savedQueue,
    queueIndex: savedIdx,
    currentTime: Math.max(0, Math.floor(persistedTime)),
    volume: state.volume,
    volumeUserSet,
    shuffle: state.shuffle,
    // Single-track repeat is intentionally session-only: a forgotten repeat-one
    // must never trap a fresh app launch on the first track of the queue.
    repeatMode: state.repeatMode === 'one' ? 'all' : state.repeatMode,
    playbackOriginTab: state.playbackOriginTab,
    crossAlbumHop: state.crossAlbumHop
  }
}

let lastLocalPlaybackPersistTs = 0

function persistPlaybackSession(state: AppState, immediate = false): void {
  const payload = buildPersistablePlayback(state)
  if (!payload) return
  const now = performance.now()
  if (immediate || now - lastLocalPlaybackPersistTs >= 5000) {
    lastLocalPlaybackPersistTs = now
    try {
      localStorage.setItem(LAST_PLAYBACK_STORAGE_KEY, JSON.stringify(payload))
    } catch {
      // ignore storage quota errors
    }
  }
  // Avoid flushing full SQLite DB to disk every 4s during background playback
  if (!immediate && now - lastPlaybackPersistTs < 20000) return
  lastPlaybackPersistTs = now
  if (window.vinylAPI) {
    void window.vinylAPI.saveSettings({ lastPlayback: payload })
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

function cleanErrorMessage(raw: string): string {
  return raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '').trim()
}

const LYRIC_OFFSET_STORAGE_KEY = 'vinyl-lyric-offsets-v1'

function loadTrackLyricOffset(track: Track | null): number {
  if (!track) return 0
  try {
    const raw = localStorage.getItem(LYRIC_OFFSET_STORAGE_KEY)
    if (!raw) return 0
    const map = JSON.parse(raw) as Record<string, number>
    const val = map[`${track.source}:${track.id}`]
    return typeof val === 'number' && Number.isFinite(val) ? Math.max(-15, Math.min(15, val)) : 0
  } catch {
    return 0
  }
}

function saveTrackLyricOffset(track: Track | null, offsetSec: number): void {
  if (!track) return
  try {
    const raw = localStorage.getItem(LYRIC_OFFSET_STORAGE_KEY)
    const map: Record<string, number> = raw ? (JSON.parse(raw) as Record<string, number>) : {}
    const key = `${track.source}:${track.id}`
    if (Math.abs(offsetSec) < 0.005) {
      delete map[key]
    } else {
      map[key] = Math.round(offsetSec * 100) / 100
    }
    localStorage.setItem(LYRIC_OFFSET_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // ignore quota errors
  }
}

export function getAudioReactiveLevels(now: number): AudioReactiveLevels {
  if (!audioEngine) {
    return { bass: 0, mid: 0, treble: 0, beat: 0, energy: 0, active: false }
  }
  return audioEngine.getReactiveLevels(now)
}

/** Reads hardware-locked playback timestamp directly from HTMLAudioElement + preview/user lyric offset */
export function getExactLyricClock(fallbackTime: number): {
  time: number
  paused: boolean
  buffering: boolean
  live: boolean
} {
  const state = useAppStore.getState()
  if (state.clipPlaybackActive) {
    if (clipPlaybackController) {
      const clipTime = clipPlaybackController.getTime()
      if (Number.isFinite(clipTime)) {
        const clipSync = state.settings.lyricSyncOffsetSec || 0
        return {
          time: Math.max(0, clipTime + clipSync),
          paused: clipPlaybackController.isPaused(),
          buffering: clipPlaybackController.isBuffering(),
          live: true
        }
      }
    }
    return {
      time: Math.max(0, fallbackTime + (state.settings.lyricSyncOffsetSec || 0)),
      paused: !state.isPlaying,
      buffering: false,
      live: false
    }
  }
  const syncOffset = state.settings.lyricSyncOffsetSec || 0
  const totalOffset = syncOffset + (state.streamOffsetSec || 0) + (state.lyricOffsetSec || 0)
  if (!audioEngine || restoredAudioPending) {
    return {
      time: Math.max(0, fallbackTime + totalOffset),
      paused: !state.isPlaying,
      buffering: false,
      live: false
    }
  }
  const clk = audioEngine.getPreciseClock()
  if (clk.switching) {
    return {
      time: Math.max(0, totalOffset),
      paused: true,
      buffering: true,
      live: true
    }
  }
  return {
    time: Math.max(0, clk.time + totalOffset),
    paused: clk.paused,
    buffering: clk.buffering,
    live: true
  }
}
let lastSnapshotSync = 0

function sanitizeRestoredTrack(track: Track): Track {
  let next = track
  if (track.source === 'youtube') {
    const cleanArtist = String(track.artist ?? '').replace(/\s*[-–—]\s*topic\s*$/i, '').trim()
    if (cleanArtist && cleanArtist !== track.artist) next = { ...next, artist: cleanArtist }
    if (
      next.coverUrl &&
      /i9\.ytimg\.com\/s_p\/.*\/maxresdefault\.jpg/i.test(next.coverUrl) &&
      next.id
    ) {
      next = { ...next, coverUrl: `https://i.ytimg.com/vi/${next.id}/hqdefault.jpg` }
    }
  }
  return next
}

function syncMiniSnapshot(state: AppState, force = false): void {
  const now = Date.now()
  const minInterval = state.isMiniOpen ? 500 : 5000
  if (force || now - lastSnapshotSync >= minInterval) {
    lastSnapshotSync = now
    window.vinylAPI?.syncPlayerSnapshot({
      track: state.currentTrack,
      isPlaying: state.isPlaying,
      currentTime: state.currentTime,
      duration: state.duration,
      vinylMaterial: state.settings.vinylMaterial,
      palette: state.playerPalette
    })
  }
}

function syncDesktopLyricsSnapshot(state: AppState, force = false): void {
  if (!state.isDesktopLyricsOpen && !force) return
  const now = Date.now()
  if (!force && now - lastLyricsSnapshotSync < 360) return
  lastLyricsSnapshotSync = now
  let liveTime = state.currentTime
  if (state.clipPlaybackActive && clipPlaybackController) {
    const ct = clipPlaybackController.getTime()
    if (Number.isFinite(ct)) liveTime = ct
  } else if (audioEngine && !restoredAudioPending) {
    const clk = audioEngine.getPreciseClock()
    if (!clk.switching) liveTime = clk.time
  }
  window.vinylAPI?.syncDesktopLyricsSnapshot({
    track: state.currentTrack,
    isPlaying: state.isPlaying,
    currentTime: Math.max(0, liveTime),
    duration: state.duration,
    syncedAt: now,
    lines: state.lyrics,
    lyricOffsetSec: state.lyricOffsetSec,
    streamOffsetSec: state.streamOffsetSec,
    lyricSyncOffsetSec: state.settings.lyricSyncOffsetSec || 0,
    palette: state.playerPalette,
    settings: state.settings.desktopLyrics ?? DEFAULT_DESKTOP_LYRICS
  })
}

export interface ClipPlaybackController {
  play: (fadeSec?: number) => Promise<void> | void
  pause: () => void
  seek: (time: number) => void
  getTime: () => number
  isPaused: () => boolean
  isBuffering: () => boolean
}

let clipFadeOutTimer: ReturnType<typeof setTimeout> | null = null

function clearClipFadeOutTimer(): void {
  if (clipFadeOutTimer) {
    clearTimeout(clipFadeOutTimer)
    clipFadeOutTimer = null
  }
}

let clipPlaybackController: ClipPlaybackController | null = null

export function registerClipPlaybackController(controller: ClipPlaybackController): void {
  clipPlaybackController = controller
}

export function unregisterClipPlaybackController(controller: ClipPlaybackController): void {
  if (clipPlaybackController === controller) clipPlaybackController = null
}

async function ensureLibraryAudioReady(track: Track): Promise<boolean> {
  if (audioEngine?.hasActiveTrack(track.id)) return true
  if (!window.vinylAPI) return false
  const res = await window.vinylAPI.resolveStream(track, useAppStore.getState().settings.audioQuality)
  if (!res?.url || useAppStore.getState().currentTrack?.id !== track.id) return false
  await audioEngine?.loadAndPlay(track, res.url, { suppressPlayback: true })
  useAppStore.setState({
    actualQuality: res.actualQuality,
    streamNotice: res.notice ?? null,
    streamOffsetSec: res.previewStartSec ?? 0
  })
  return true
}

async function resumeLibraryAudioForTrack(
  track: Track,
  timeSec: number,
  shouldPlay: boolean,
  fadeSec = 0.38
): Promise<void> {
  try {
    const ready = await ensureLibraryAudioReady(track)
    if (!ready) return
    if (useAppStore.getState().currentTrack?.id === track.id && !useAppStore.getState().clipPlaybackActive) {
      await audioEngine?.resumeFromClip(timeSec, shouldPlay, fadeSec)
    }
  } catch {
    useAppStore.setState({ isPlaying: false })
    useAppStore.getState().showToast(__t("Track resume playback failed"))
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  activeSource: 'local',
  activeView: 'shelf',
  previousView: 'shelf',
  viewStack: [],
  instantUpperReveal: false,
  spaces: {
    all: createEmptySpace('all'),
    local: createEmptySpace('local'),
    yandex: createEmptySpace('yandex'),
    youtube: createEmptySpace('youtube'),
    spotify: createEmptySpace('spotify'),
    soundcloud: createEmptySpace('soundcloud'),
    vk: createEmptySpace('vk'),
    custom: createEmptySpace('custom')
  },
  authStatuses: {
    yandex: { source: 'yandex', loggedIn: false },
    youtube: { source: 'youtube', loggedIn: false },
    spotify: { source: 'spotify', loggedIn: false },
    soundcloud: { source: 'soundcloud', loggedIn: false },
    vk: { source: 'vk', loggedIn: false },
    custom: { source: 'custom', loggedIn: false }
  },
  localFolders: [],
  scanProgress: null,

  selectedAlbum: null,
  selectedAlbumLoading: false,
  selectedPlaylist: null,
  selectedPlaylistTracks: [],
  selectedPlaylistLoading: false,
  selectedArtist: null,
  selectedArtistLoading: false,
  selectedArtistError: null,
  selectedArtistHintId: null,
  artistPalette: DEFAULT_PALETTE,
  detailPalette: DEFAULT_PALETTE,
  detailTransitionOrigin: null,
  playerTransitionOrigin: null,
  shelfReturnOrigin: null,
  detailOriginTab: null,
  collageMode: 'albums',
  canGoForward: false,
  shelfFocusTargetId: null,
  shelfFocusNonce: 0,
  shelfReturnFirstNonce: 0,
  hiddenItems: [],
  favoriteKeys: new Set<string>(),
  savedAlbumKeys: new Set<string>(),
  wallTracks: [],
  wallKeys: new Set<string>(),
  allTracksBySource: {},
  allTracksLoadingBySource: {},

  searchKeyword: '',
  searchResult: null,
  searchLoading: false,
  searchExcludedSources: [],

  queue: [],
  queueIndex: -1,
  currentTrack: null,
  playbackOriginTab: 'albums',
  isPlaying: false,
  playbackStatus: 'idle',
  playbackError: null,
  currentTime: 0,
  duration: 0,
  volume: 0.4,
  shuffle: false,
  repeatMode: 'all',
  crossAlbumHop: false,
  crossAlbumVisitedIds: [],
  guessRadioMode: false,
  guessRadioSource: null,
  guessMoreLoading: false,
  actualQuality: null,
  streamNotice: null,
  streamOffsetSec: 0,
  lyricOffsetSec: 0,
  lyrics: [],
  showLyrics: false,
  lyricsPanelOpen: false,
  showQueueDrawer: false,
  playerPalette: DEFAULT_PALETTE,
  currentMotionCoverUrl: null,
  currentMotionCoverAlbumKey: null,
  currentClip: null,
  clipPlaybackActive: false,
  clipFadingOut: false,
  toastMessage: null,
  toastAction: null,
  toastId: 0,
  trackMenu: null,

  settings: DEFAULT_APP_SETTINGS,
  showSettings: false,
  showSourceHub: false,
  playlistPickerTrack: null,
  playlistTracksTarget: null,
  showOnboarding: false,
  sourceHubTab: 'yandex',
  authModalSource: null,
  isMaximized: false,
  isFullscreen: false,
  isFullscreenTransitioning: false,
  isMiniOpen: false,
  isDesktopLyricsOpen: false,
  isDesktopLyricsLocked: false,
  sleepTimer: { mode: 'off', endsAt: null, remainingSec: 0, label: '' },
  isFlippingSide: false,
  flipTargetSide: null,
  audioOutputDevices: [{ deviceId: 'default', label: __t("System default audio output") }],

  showToast: (msg: string, action?: { label: string; onClick: () => void } | null) => {
    if (toastTimer) clearTimeout(toastTimer)
    set((s) => ({
      toastMessage: msg,
      toastAction: action ?? null,
      toastId: s.toastId + 1
    }))
    toastTimer = setTimeout(
      () => set({ toastMessage: null, toastAction: null }),
      action ? 8000 : 3200
    )
  },
  openTrackMenu: (track: Track, x: number, y: number, playNow?: () => void) => {
    set({ trackMenu: { track, x, y, playNow } })
  },
  closeTrackMenu: () => {
    if (get().trackMenu) set({ trackMenu: null })
  },

  bootstrap: async () => {
    if (!audioEngine) {
      audioEngine = new VinylAudioEngine({
        onTimeUpdate: (currentTime, duration) => {
          set({ currentTime, duration })
          const st = get()
          syncMiniSnapshot(st, false)
          persistPlaybackSession(st, false)
          maybePrefetchNearEnd(st)
        },
        onEnded: () => {
          const st = get()
          if (st.sleepTimer.mode === 'end_of_track') {
            audioEngine?.pause()
            st.cancelSleepTimer()
            st.showToast(__t("After playing this song, the sleep timer has automatically paused by gently raising the tone arm."))
            return
          }
          if (
            st.sleepTimer.mode === 'end_of_album' &&
            (st.queue.length === 0 || st.queueIndex >= st.queue.length - 1)
          ) {
            audioEngine?.pause()
            st.cancelSleepTimer()
            st.showToast(__t("This album has been played and the sleep timer has been paused for you."))
            return
          }
          if (st.repeatMode === 'one' && st.currentTrack) {
            audioEngine?.seek(0)
            void audioEngine?.play()
          } else {
            void st.playNext(false)
          }
        },
        onCrossfadeApproach: () => {
          const st = get()
          if (
            st.repeatMode === 'one' ||
            st.sleepTimer.mode === 'end_of_track' ||
            st.isFlippingSide
          ) {
            return
          }
          const dsp = st.settings.audioDsp ?? DEFAULT_AUDIO_DSP
          const isSeqAlbum =
            isUniformAlbumQueue(st.queue) && !st.shuffle && !st.crossAlbumHop && !st.guessRadioMode
          const fadeSec = resolveCrossfadeDurationSec({
            dsp,
            isSequentialAlbum: isSeqAlbum,
            isManualSkip: false
          })
          if (fadeSec <= 0) return

          // Never crossfade across Side A -> Side B flip boundary when ceremony is enabled
          const nextIdx = st.queueIndex + 1
          if (
            st.settings.abSideFlipEnabled !== false &&
            isSideAToSideBTransition(
              st.queue,
              st.queueIndex,
              nextIdx,
              st.playbackOriginTab,
              st.shuffle
            )
          ) {
            return
          }
          if (st.sleepTimer.mode === 'end_of_album' && nextIdx >= st.queue.length) {
            return
          }
          void st.playNext(false)
        },
        onPlayStateChange: (playing) => {
          if (bufferingDebounceTimer) {
            clearTimeout(bufferingDebounceTimer)
            bufferingDebounceTimer = null
          }
          if (playing) {
            set({ isPlaying: true, playbackStatus: 'playing', playbackError: null })
          } else {
            set((s) => ({
              isPlaying: false,
              playbackStatus:
                s.playbackStatus === 'playing' ? 'idle' : s.playbackStatus
            }))
          }
          const st = get()
          syncMiniSnapshot(st, true)
          if (!playing) persistPlaybackSession(st, true)
        },
        onBufferingChange: (buffering) => {
          const st = get()
          if (!st.currentTrack || st.clipPlaybackActive) return
          if (buffering) {
            // Chromium fires `waiting` for tiny gaps between range chunks. Only surface
            // a visible buffering state if playback really stays stalled.
            if (bufferingDebounceTimer) return
            bufferingDebounceTimer = setTimeout(() => {
              bufferingDebounceTimer = null
              const cur = get()
              if (!cur.currentTrack || cur.clipPlaybackActive) return
              if (cur.playbackStatus === 'playing') {
                set({ isPlaying: false, playbackStatus: 'stalled' })
              }
            }, 550)
          } else {
            if (bufferingDebounceTimer) {
              clearTimeout(bufferingDebounceTimer)
              bufferingDebounceTimer = null
            }
            if (st.playbackStatus === 'stalled') {
              set({ isPlaying: true, playbackStatus: 'playing', playbackError: null })
            }
          }
        },
        onError: (msg) => {
          const st = get()
          if (!st.currentTrack || st.clipPlaybackActive) return
          // Initial load errors are handled by the retry loop inside playTrackList;
          // only a failure after playback has started becomes a persistent error.
          if (
            st.playbackStatus === 'resolving' ||
            st.playbackStatus === 'buffering' ||
            st.playbackStatus === 'retrying'
          ) {
            return
          }
          set({
            isPlaying: false,
            playbackStatus: 'error',
            playbackError: msg || __t("Audio stream failed to load. Check the network and try again.")
          })
        },
        onRemotePlay: () => {
          const st = get()
          if (!st.isPlaying) {
            void st.togglePlayPause()
          }
        },
        onRemotePause: () => {
          const st = get()
          if (st.isPlaying) {
            audioEngine?.pause()
          }
        },
        onRemotePrev: () => {
          void get().playPrev()
        },
        onRemoteNext: () => {
          void get().playNext()
        },
        onPlayThresholdReached: (track) => {
          void window.vinylAPI?.recordPlay(track.source, track.id)
          const st = get()
          const targetSource = st.guessRadioMode && st.guessRadioSource ? st.guessRadioSource : st.activeSource
          const curFeed = st.spaces[targetSource]?.exploreFeed
          if (!curFeed || curFeed.guessYouLike.length >= 150) return
          guessAutoAppendPlayCount += 1
          const triggerEvery = st.guessRadioMode ? 2 : 3
          if (guessAutoAppendPlayCount >= triggerEvery) {
            guessAutoAppendPlayCount = 0
            void get().loadMoreGuessYouLike(st.guessRadioMode)
          }
        }
      })
    }

    if (!window.vinylAPI) return

    const [
      settings,
      isMaximized,
      isFullscreen,
      isMiniOpen,
      isDesktopLyricsOpen,
      isDesktopLyricsLocked
    ] = await Promise.all([
      window.vinylAPI.getSettings(),
      window.vinylAPI.isWindowMaximized(),
      window.vinylAPI.isWindowFullscreen(),
      window.vinylAPI.isMiniWidgetOpen(),
      window.vinylAPI.isDesktopLyricsOpen(),
      window.vinylAPI.isDesktopLyricsLocked()
    ])
    audioEngine.updateSfxSettings(settings.sfx)
    audioEngine.updateDspSettings(settings.audioDsp ?? DEFAULT_AUDIO_DSP)
    set({
      settings,
      isMaximized,
      isFullscreen,
      isMiniOpen,
      isDesktopLyricsOpen,
      isDesktopLyricsLocked
    })
    void get().refreshAudioOutputDevices()
    if (navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', () => {
        void get().refreshAudioOutputDevices()
      })
    }

    // Persist playback position cleanly right before window closes
    window.addEventListener('beforeunload', () => {
      persistPlaybackSession(get(), true)
    })

    // Restore last playback session (track, queue, position, volume, modes, palette & lyrics)
    let savedSession: LastPlaybackSession | null = settings.lastPlayback ?? null
    if (!savedSession) {
      try {
        const raw = localStorage.getItem(LAST_PLAYBACK_STORAGE_KEY)
        if (raw) savedSession = JSON.parse(raw) as LastPlaybackSession
      } catch {
        savedSession = null
      }
    }
    if (savedSession && Array.isArray(savedSession.queue) && savedSession.queue.length > 0) {
      const restoredQueue = savedSession.queue.map(sanitizeRestoredTrack)
      const safeIdx = Math.max(0, Math.min(restoredQueue.length - 1, savedSession.queueIndex || 0))
      const restoredTrack = restoredQueue[safeIdx]
      const savedVol =
        typeof savedSession.volume === 'number'
          ? Math.max(0, Math.min(1, savedSession.volume))
          : 0.4
      // Older builds always stored the 0.85 default even when the listener never touched
      // the volume. Migrate that legacy default to the soft 40% start; keep custom levels.
      let restoredVol = savedVol
      if (savedSession.volumeUserSet === true) {
        volumeUserSet = true
      } else if (savedSession.volumeUserSet === undefined && Math.abs(savedVol - 0.85) < 0.011) {
        restoredVol = 0.4
        volumeUserSet = false
      } else {
        volumeUserSet = savedSession.volumeUserSet ?? false
      }
      const restoredTime = Math.max(
        0,
        Math.min(restoredTrack.duration || 9999, savedSession.currentTime || 0)
      )
      audioEngine.setVolume(restoredVol)
      restoredAudioPending = true
      set({
        queue: restoredQueue,
        queueIndex: safeIdx,
        currentTrack: restoredTrack,
        currentTime: restoredTime,
        duration: restoredTrack.duration || 0,
        volume: restoredVol,
        shuffle: Boolean(savedSession.shuffle),
        repeatMode: savedSession.repeatMode === 'one' ? 'all' : (savedSession.repeatMode ?? 'all'),
        playbackOriginTab: savedSession.playbackOriginTab ?? 'albums',
        crossAlbumHop: Boolean(savedSession.crossAlbumHop),
        crossAlbumVisitedIds: savedSession.crossAlbumHop ? [restoredTrack.albumId] : [],
        isPlaying: false,
        currentClip: null
      })
      if (window.vinylAPI?.getLocalClip) {
        const restoredClipKey = `${restoredTrack.source}::${restoredTrack.id}`
        void window.vinylAPI
          .getLocalClip(restoredTrack.id)
          .then((clip) => {
            const cur = get().currentTrack
            if (cur && `${cur.source}::${cur.id}` === restoredClipKey) {
              set({ currentClip: clip })
            }
          })
          .catch(() => {})
      }
      void extractPaletteFromUrl(restoredTrack.coverUrl).then((palette) => {
        if (get().currentTrack?.id === restoredTrack.id) {
          set({ playerPalette: palette })
          syncMiniSnapshot(get(), true)
        }
      })
      void window.vinylAPI.getLyrics(restoredTrack).then((res) => {
        if (get().currentTrack?.id === restoredTrack.id) {
          set({ lyrics: res.lines })
        }
      })
      const restoredAlbumKey = `${restoredTrack.source}::${restoredTrack.albumId}`
      set({ currentMotionCoverAlbumKey: restoredAlbumKey, currentMotionCoverUrl: null })
      if (restoredTrack.albumTitle) {
        void window.vinylAPI
          .getMotionCover(restoredTrack.albumTitle, restoredTrack.artist, {
            source: restoredTrack.source,
            albumId: restoredTrack.albumId,
            trackId: restoredTrack.id,
            trackTitle: restoredTrack.title,
            coverUrl: restoredTrack.coverUrl
          })
          .then((motionUrl) => {
            const cur = get().currentTrack
            if (cur && `${cur.source}::${cur.albumId}` === restoredAlbumKey) {
              set({ currentMotionCoverUrl: motionUrl })
            }
          })
          .catch(() => {})
      }
    }

    window.vinylAPI.onMaximizedChanged((val) => set({ isMaximized: val }))
    window.vinylAPI.onFullscreenChanged((val) => set({ isFullscreen: val }))
    window.vinylAPI.onMiniVisibilityChanged((val) => set({ isMiniOpen: val }))
    window.vinylAPI.onRemoteSeek((sec) => {
      get().seekTo(sec)
    })
    window.vinylAPI.onDesktopLyricsVisibilityChanged((val) => {
      set({ isDesktopLyricsOpen: val })
      if (val) syncDesktopLyricsSnapshot(get(), true)
    })
    window.vinylAPI.onDesktopLyricsLockChanged((locked) => {
      set((s) => ({
        isDesktopLyricsLocked: locked,
        settings: {
          ...s.settings,
          desktopLyrics: {
            ...(s.settings.desktopLyrics ?? DEFAULT_DESKTOP_LYRICS),
            locked
          }
        }
      }))
    })
    window.vinylAPI.onDesktopLyricsSettingsUpdated((dlSettings) => {
      set((s) => ({
        isDesktopLyricsLocked: Boolean(dlSettings.locked),
        settings: {
          ...s.settings,
          desktopLyrics: dlSettings
        }
      }))
    })
    window.vinylAPI.onScanProgress((ev) => {
      set({ scanProgress: ev.done ? null : ev })
    })
    window.vinylAPI.onLibraryChanged((source) => {
      if (source === 'local') {
        void get().refreshLocalFolders()
      }
      void get().refreshAuthStatuses()
      void get().refreshSource(source, { force: true })
      if (source !== 'local' && get().spaces.all?.loaded) {
        void get().refreshSource('all', { force: false })
      }
      const tracksState = get().allTracksBySource
      if (tracksState[source] || tracksState.all) {
        void get().loadAllTracks(source, true)
        if (tracksState.all) void get().loadAllTracks('all', true)
      }
    })
    window.vinylAPI.onShelfUpdated(({ source, shelf }) => {
      if (source === 'all') return
      set((state) => ({
        spaces: {
          ...state.spaces,
          [source]: {
            ...state.spaces[source],
            shelf,
            loaded: true,
            loading: false
          }
        }
      }))
      if (get().spaces.all?.loaded) {
        void get().refreshSource('all', { force: false })
      }
    })
    window.vinylAPI.onAllTracksUpdated((source) => {
      void get().loadAllTracks(source, false)
      if (source !== 'all') void get().loadAllTracks('all', false)
    })
    window.vinylAPI.onRemoteCommand((cmd) => {
      if (cmd === 'toggle') void get().togglePlayPause()
      else if (cmd === 'play') {
        if (!get().isPlaying) void get().togglePlayPause()
      } else if (cmd === 'pause') {
        if (get().isPlaying) audioEngine?.pause()
      } else if (cmd === 'next') void get().playNext()
      else if (cmd === 'prev') void get().playPrev()
      else if (cmd === 'toggleLike') {
        const cur = get().currentTrack
        if (cur) void get().toggleLikeTrack(cur)
      } else if (cmd === 'openPlayer') {
        if (get().currentTrack) {
          set({
            instantUpperReveal: true,
            showSettings: false,
            showQueueDrawer: false,
            showSourceHub: false,
            playlistPickerTrack: null
          })
          get().openPlayerView()
          setTimeout(() => set({ instantUpperReveal: false }), 260)
        }
      } else if (cmd === 'openAlbum') {
        const cur = get().currentTrack
        if (cur) {
          set({
            instantUpperReveal: true,
            showSettings: false,
            showQueueDrawer: false,
            showSourceHub: false,
            playlistPickerTrack: null
          })
          const sp = get().spaces[cur.source]
          const existing = [
            ...(sp?.shelf?.visibleAlbums ?? []),
            ...(sp?.shelf?.hiddenAlbums ?? [])
          ].find((a) => a.id === cur.albumId)
          void get().openAlbum(
            existing ?? {
              id: cur.albumId,
              source: cur.source,
              title: cur.albumTitle,
              artist: cur.artist,
              coverUrl: cur.coverUrl,
              year: cur.year,
              trackCount: 0,
              totalPlayCount: 0,
              collectedTrackCount: 0
            }
          )
          setTimeout(() => set({ instantUpperReveal: false }), 260)
        }
      } else if (cmd === 'openArtist') {
        const cur = get().currentTrack
        if (cur) {
          set({
            instantUpperReveal: true,
            showSettings: false,
            showQueueDrawer: false,
            showSourceHub: false,
            playlistPickerTrack: null
          })
          const primaryArtist = cur.artist.split(/\s*(?:\/|&|,|、)\s*/)[0]?.trim() || cur.artist
          let hintMid: string | undefined = cur.extra?.artistId || undefined
          for (const pair of (cur.extra?.singerMids ?? '').split('|')) {
            const sep = pair.lastIndexOf(':')
            if (sep > 0) {
              const name = pair.slice(0, sep).trim().toLowerCase()
              if (name === primaryArtist.toLowerCase()) {
                hintMid = pair.slice(sep + 1).trim()
                break
              }
            }
          }
          void get().openArtist(cur.source, primaryArtist, hintMid, get().playerPalette)
          setTimeout(() => set({ instantUpperReveal: false }), 260)
        }
      }
    })

    await Promise.all([get().refreshLocalFolders(), get().refreshAuthStatuses()])

    // One-time migration: anonymous YouTube is search-only and no longer auto-connects
    // as a library source. It can be enabled manually in the source hub.
    let runtimeSettings = get().settings
    if (!runtimeSettings.sourceEnableMigrationDone && window.vinylAPI) {
      const stNow = get()
      const disabled = new Set<MusicSource>(runtimeSettings.disabledSources ?? [])
      if (stNow.authStatuses.youtube?.loggedIn && stNow.authStatuses.youtube.loginMethod === 'anonymous') {
        disabled.add('youtube')
      }
      await get().updateSettings({
        disabledSources: Array.from(disabled),
        sourceEnableMigrationDone: true
      })
      runtimeSettings = get().settings
    }

    if (window.vinylAPI) {
      const [favTracks, hidden, savedAlbums, wallTracks] = await Promise.all([
        window.vinylAPI.getVinylPlaylistTracks(FAVORITES_PLAYLIST_ID).catch(() => []),
        window.vinylAPI.getHiddenItems().catch(() => []),
        window.vinylAPI.listSavedAlbums().catch(() => []),
        window.vinylAPI.listWallTracks().catch(() => [])
      ])
      set({
        favoriteKeys: new Set(favTracks.map((t) => favoriteTrackKey(t))),
        hiddenItems: hidden,
        savedAlbumKeys: new Set(
          savedAlbums
            .filter((a) => a && a.source && a.id)
            .map((a) => albumRefKey(a.source, a.id))
        ),
        wallTracks,
        wallKeys: new Set(wallTracks.map((t) => favoriteTrackKey(t)))
      })
    }

    // Restore the last used space. A fresh profile with 2+ connected sources opens
    // the unified "All sources" library. The new onboarding is shown once for
    // every profile (versioned), including existing users after the update.
    const { localFolders, authStatuses } = get()
    const disabledSet = new Set<MusicSource>(runtimeSettings.disabledSources ?? [])
    const connectedRealSources: MusicSource[] = [
      ...ALL_ONLINE_SOURCES.filter((src) => Boolean(authStatuses[src]?.loggedIn) && !disabledSet.has(src)),
      ...(localFolders.length > 0 && !disabledSet.has('local') ? (['local'] as MusicSource[]) : [])
    ]
    const validLastSource: LibrarySource | null =
      runtimeSettings.lastSource === 'all' ||
      (runtimeSettings.lastSource &&
        !disabledSet.has(runtimeSettings.lastSource) &&
        (runtimeSettings.lastSource === 'local' ||
          ALL_ONLINE_SOURCES.includes(runtimeSettings.lastSource as OnlineSource)))
        ? runtimeSettings.lastSource
        : null
    let initialSource: LibrarySource =
      validLastSource ?? (connectedRealSources.length >= 2 ? 'all' : connectedRealSources[0] ?? 'local')
    if (initialSource === 'all' && connectedRealSources.length === 0) initialSource = 'local'
    if (initialSource !== 'all' && disabledSet.has(initialSource)) {
      initialSource = connectedRealSources[0] ?? 'local'
    }

    // While onboarding is open, preload the exact space that "Open the library" will
    // land on. The listener picks appearance/sources while the library loads behind
    // the overlay, so the shelf is ready without a loading screen at the end.
    const needsOnboarding = (runtimeSettings.onboardingVersion ?? 0) < 2
    const onboardingTarget: LibrarySource =
      connectedRealSources.length >= 2 ? 'all' : connectedRealSources[0] ?? 'local'
    const preloadSource: LibrarySource = needsOnboarding ? onboardingTarget : initialSource
    set({
      activeSource: preloadSource,
      showOnboarding: needsOnboarding
    })
    if (needsOnboarding) {
      void get().refreshSource(preloadSource, { force: false })
      return
    }
    await get().refreshSource(initialSource, { force: false })
  },

  refreshLocalFolders: async () => {
    if (!window.vinylAPI) return
    const folders = await window.vinylAPI.getLocalFolders()
    set({ localFolders: folders })
  },

  refreshAuthStatuses: async () => {
    if (!window.vinylAPI) return
    const results = await Promise.all(
      ALL_ONLINE_SOURCES.map((src) => window.vinylAPI.getAuthStatus(src))
    )
    const nextStatuses = {} as Record<OnlineSource, AuthStatus>
    ALL_ONLINE_SOURCES.forEach((src, i) => {
      nextStatuses[src] = results[i] ?? { source: src, loggedIn: false }
    })
    set({ authStatuses: nextStatuses })
  },

  refreshSource: async (source: LibrarySource, options?: { force?: boolean }) => {
    if (!window.vinylAPI) return
    const force = options?.force !== false
    set((s) => ({
      spaces: {
        ...s.spaces,
        [source]: { ...s.spaces[source], loading: true }
      }
    }))
    // Native Vinyl playlists live in SQLite: show them immediately without waiting
    // for any music service to respond.
    let nativePlaylists: Playlist[] | null = null
    try {
      nativePlaylists = await window.vinylAPI.listVinylPlaylists()
      if (nativePlaylists) {
        set((s) => ({
          spaces: {
            ...s.spaces,
            [source]: { ...s.spaces[source], playlists: nativePlaylists! }
          }
        }))
      }
    } catch {
      nativePlaylists = null
    }

    const [shelfRes, playlistsRes] = await Promise.allSettled([
      window.vinylAPI.getAlbumShelf(source, force),
      window.vinylAPI.getPlaylists(source, force)
    ])
    const shelfOk = shelfRes.status === 'fulfilled' ? shelfRes.value : null
    const playlistsOk =
      playlistsRes.status === 'fulfilled'
        ? playlistsRes.value
        : nativePlaylists ?? get().spaces[source]?.playlists ?? []

    set((s) => ({
      spaces: {
        ...s.spaces,
        [source]: {
          ...s.spaces[source],
          ...(shelfOk ? { shelf: shelfOk } : {}),
          playlists: playlistsOk,
          exploreFeed: s.spaces[source].exploreFeed ?? readCachedExploreFeed(source),
          loading: false,
          loaded: true
        }
      }
    }))

    if (shelfOk) {
      sourceTransientRetries.delete(source)
      // Silently pre-warm the Explore feed in the background.
      if (!exploreWarmedThisSession.has(source)) {
        exploreWarmedThisSession.add(source)
        void get().loadExploreFeed(source, true, { silent: true })
      } else if (get().spaces[source].shelfTab === 'explore' && !get().spaces[source].exploreFeed) {
        void get().loadExploreFeed(source, false)
      }
    } else {
      const err = shelfRes.status === 'rejected' ? shelfRes.reason : new Error('shelf failed')
      get().showToast(__tTpl("Failed to load audio source: {0}", [err instanceof Error ? err.message : __t("Network error")]))
      const retries = sourceTransientRetries.get(source) ?? 0
      if (source !== 'local' && retries < 2) {
        sourceTransientRetries.set(source, retries + 1)
        setTimeout(() => {
          const st = get()
          if (st.activeSource === source && !st.spaces[source]?.loading) {
            void get().refreshSource(source)
          }
        }, 1400 * (retries + 1))
      }
    }
  },

  loadAllTracks: async (source: LibrarySource, force = false) => {
    if (!window.vinylAPI) return
    const existing = get().allTracksBySource[source]
    if (existing && !force) {
      // Cached list is already visible; still ask main for a stale-while-revalidate touch.
      set((s) => ({
        allTracksLoadingBySource: { ...s.allTracksLoadingBySource, [source]: false }
      }))
    } else {
      set((s) => ({
        allTracksLoadingBySource: { ...s.allTracksLoadingBySource, [source]: true }
      }))
    }
    try {
      const tracks = await window.vinylAPI.getAllTracks(source, Boolean(force))
      set((s) => ({
        allTracksBySource: { ...s.allTracksBySource, [source]: tracks },
        allTracksLoadingBySource: { ...s.allTracksLoadingBySource, [source]: false }
      }))
    } catch {
      set((s) => ({
        allTracksLoadingBySource: { ...s.allTracksLoadingBySource, [source]: false }
      }))
    }
  },

  loadWallTracks: async () => {
    if (!window.vinylAPI) return
    const tracks = await window.vinylAPI.listWallTracks().catch(() => [] as Track[])
    set({
      wallTracks: tracks,
      wallKeys: new Set(tracks.map((t) => favoriteTrackKey(t)))
    })
  },

  setActiveSource: async (source: LibrarySource) => {
    const prev = get().activeSource
    if (prev === source && get().activeView === 'shelf') return
    if (!suppressForwardClear) {
      forwardHistory = []
      set({ canGoForward: false })
    }
    set({
      activeSource: source,
      activeView: 'shelf',
      selectedAlbum: null,
      selectedPlaylist: null,
      searchResult: null,
      searchKeyword: ''
    })
    void get().updateSettings({ lastSource: source })
    const space = get().spaces[source]
    if (!space.loaded) {
      await get().refreshSource(source, { force: false })
    }
  },

  setShelfTab: (tab: ShelfTab) => {
    const src = get().activeSource
    if (get().spaces[src]?.shelfTab === tab) return
    if (!suppressForwardClear) {
      forwardHistory = []
      set({ canGoForward: false })
    }
    set((s) => ({
      spaces: {
        ...s.spaces,
        [src]: { ...s.spaces[src], shelfTab: tab }
      }
    }))
    if (tab === 'explore') {
      const sp = get().spaces[src]
      if (!sp.exploreFeed && !sp.exploreLoading) {
        void get().loadExploreFeed(src, false)
      }
    }
  },

  loadExploreFeed: async (
    targetSource?: LibrarySource,
    forceRefresh = false,
    options?: { silent?: boolean }
  ) => {
    if (!window.vinylAPI) return
    const src = targetSource ?? get().activeSource
    const curSpace = get().spaces[src]
    const silent = Boolean(options?.silent)
    if (curSpace.exploreLoading) return

    const cachedFeed = curSpace.exploreFeed ?? readCachedExploreFeed(src)
    if (!curSpace.exploreFeed && cachedFeed) {
      set((s) => ({
        spaces: {
          ...s.spaces,
          [src]: { ...s.spaces[src], exploreFeed: cachedFeed }
        }
      }))
    }

    if (!forceRefresh && cachedFeed && exploreWarmedThisSession.has(src)) return
    const nextSeed = forceRefresh && !silent ? curSpace.exploreSeed + 1 : curSpace.exploreSeed

    // Never show full-screen loading spinner when we already have cached recommendations to display!
    const showSpinner = !silent && !cachedFeed
    set((s) => ({
      spaces: {
        ...s.spaces,
        [src]: {
          ...s.spaces[src],
          exploreLoading: showSpinner,
          exploreSeed: nextSeed
        }
      }
    }))
    try {
      const feed = await window.vinylAPI.getExploreFeed(src, nextSeed)
      exploreWarmedThisSession.add(src)
      writeCachedExploreFeed(src, feed)
      set((s) => ({
        spaces: {
          ...s.spaces,
          [src]: {
            ...s.spaces[src],
            exploreFeed: feed,
            exploreLoading: false
          }
        }
      }))
      try {
        void window.vinylAPI?.prefetchLyrics?.([
          ...feed.guessYouLike,
          ...feed.daily30,
          ...feed.similarTracks
        ])
      } catch {
        // ignore
      }
    } catch {
      set((s) => ({
        spaces: {
          ...s.spaces,
          [src]: { ...s.spaces[src], exploreLoading: false }
        }
      }))
      if (!silent && !cachedFeed) {
        get().showToast(__t("Failed to load personalized exploration recommendations, please try again later."))
      }
    }
  },

  loadMoreGuessYouLike: async (appendToQueue = false) => {
    if (!window.vinylAPI) return []
    const st = get()
    if (st.guessMoreLoading) return []
    const src: LibrarySource =
      (appendToQueue && st.guessRadioSource) ? st.guessRadioSource : st.activeSource
    const curFeed = st.spaces[src]?.exploreFeed
    const existingTracks = curFeed?.guessYouLike ?? []
    const excludeIds = Array.from(
      new Set([
        ...existingTracks.flatMap((t) => [t.id, t.extra?.songId].filter((x): x is string => Boolean(x))),
        ...(appendToQueue
          ? st.queue.flatMap((t) => [t.id, t.extra?.songId].filter((x): x is string => Boolean(x)))
          : [])
      ])
    )
    set({ guessMoreLoading: true })
    try {
      const fresh = await window.vinylAPI.getGuessYouLikeBatch(src, excludeIds)
      if (fresh.length === 0) {
        set({ guessMoreLoading: false })
        return []
      }
      try {
        void window.vinylAPI?.prefetchLyrics?.(fresh)
      } catch {
        // ignore
      }
      set((s) => {
        const sp = s.spaces[src]
        const prevGuess = sp?.exploreFeed?.guessYouLike ?? []
        const seen = new Set(prevGuess.map((t) => t.id))
        const uniqueForFeed = fresh.filter((t) => !seen.has(t.id))
        const nextFeed = sp?.exploreFeed
          ? {
              ...sp.exploreFeed,
              guessYouLike: [...prevGuess, ...uniqueForFeed]
            }
          : null
        if (nextFeed) {
          writeCachedExploreFeed(src, nextFeed)
        }
        const nextSpaces = nextFeed
          ? {
              ...s.spaces,
              [src]: {
                ...sp,
                exploreFeed: nextFeed
              }
            }
          : s.spaces

        let nextQueue = s.queue
        if (appendToQueue && s.guessRadioMode && s.guessRadioSource === src) {
          const qSeen = new Set(s.queue.map((t) => t.id))
          const uniqueForQ = fresh.filter((t) => !qSeen.has(t.id))
          if (uniqueForQ.length > 0) {
            nextQueue = [...s.queue, ...uniqueForQ]
          }
        }
        return {
          spaces: nextSpaces,
          queue: nextQueue,
          guessMoreLoading: false
        }
      })
      return fresh
    } catch {
      set({ guessMoreLoading: false })
      return []
    }
  },

  startGuessYouLikeRadio: async (startIndex = 0) => {
    const st = get()
    const src = st.activeSource
    const tracks = st.spaces[src]?.exploreFeed?.guessYouLike ?? []
    if (tracks.length === 0) return
    const safeIdx = Math.max(0, Math.min(tracks.length - 1, startIndex))
    guessAutoAppendPlayCount = 0
    guessRadioAdvanceCount = 0
    set({ guessRadioMode: true, guessRadioSource: src })
    await get().playTrackList(tracks, safeIdx, false, false)
    set({ guessRadioMode: true, guessRadioSource: src })
    if (safeIdx >= tracks.length - 3) {
      void get().loadMoreGuessYouLike(true)
    }
  },

  toggleExpandHiddenAlbums: () => {
    const src = get().activeSource
    set((s) => ({
      spaces: {
        ...s.spaces,
        [src]: {
          ...s.spaces[src],
          expandedHiddenAlbums: !s.spaces[src].expandedHiddenAlbums
        }
      }
    }))
  },

  pickAndAddLocalFolder: async () => {
    if (!window.vinylAPI) return false
    try {
      const folders = await window.vinylAPI.pickAndAddLocalFolder()
      if (!folders) return false
      set({ localFolders: folders })
      await get().refreshSource('local')
      return true
    } catch (error) {
      get().showToast(error instanceof Error ? error.message : __t("Failed to add music folder"))
      return false
    }
  },

  removeLocalFolder: async (folderPath: string) => {
    if (!window.vinylAPI) return
    const folders = await window.vinylAPI.removeLocalFolder(folderPath)
    set({ localFolders: folders })
    await get().refreshSource('local')
  },

  rescanLocalFolders: async () => {
    if (!window.vinylAPI) return
    get().showToast(__t("Incrementally scanning local music folders..."))
    const folders = await window.vinylAPI.rescanLocalFolders()
    set({ localFolders: folders })
    await get().refreshSource('local')
    get().showToast(__t("Local music library scan completed"))
  },

  createLocalPlaylist: async (title: string) => {
    if (!window.vinylAPI) return
    await window.vinylAPI.createLocalPlaylist(title)
    await get().refreshSource('local')
  },

  clearDetailTransitionOrigin: () => set({ detailTransitionOrigin: null }),
  clearPlayerTransitionOrigin: () => set({ playerTransitionOrigin: null }),
  clearShelfReturnOrigin: () => set({ shelfReturnOrigin: null }),
  setShelfScrollLeft: (scrollLeft: number) => {
    const src = get().activeSource
    set((s) => ({
      spaces: {
        ...s.spaces,
        [src]: { ...s.spaces[src], scrollLeft }
      }
    }))
  },

  openAlbum: async (album: Album, origin?: OpenDetailOrigin) => {
    if (!suppressForwardClear) {
      forwardHistory = []
      set({ canGoForward: false })
    }
    const requestId = ++albumRequestSeq
    const matchesCurrent = () => {
      const cur = get().selectedAlbum
      return requestId === albumRequestSeq && cur?.id === album.id && cur?.source === album.source
    }
    set((s) => {
      const nextStack = pushViewStack(s.viewStack, s.activeView, 'albumDetail')
      return {
        viewStack: nextStack,
        previousView: nextStack[nextStack.length - 1] ?? 'shelf',
        activeView: 'albumDetail',
        selectedAlbum: album,
        selectedAlbumLoading: !album.tracks || album.tracks.length === 0,
        detailPalette: origin?.palette ?? s.detailPalette,
        detailTransitionOrigin: origin?.rect ?? null,
        detailOriginTab: s.spaces[s.activeSource]?.shelfTab ?? 'albums'
      }
    })

    if (!origin?.palette) {
      void extractPaletteFromUrl(album.coverUrl).then((palette) => {
        if (matchesCurrent()) set({ detailPalette: palette })
      })
    }

    if (window.vinylAPI) {
      // Pre-warm motion cover cache
      if (album.title && album.artist) {
        void window.vinylAPI
          .getMotionCover(album.title, album.artist, {
            source: album.source,
            albumId: album.id,
            coverUrl: album.coverUrl
          })
          .catch(() => {})
      }
      // Merged albums already carry their complete cross-source track list.
      if (album.isMerged && album.tracks && album.tracks.length > 0) {
        set({ selectedAlbum: { ...album, tracklistComplete: true }, selectedAlbumLoading: false })
        return
      }
      try {
        const full = await window.vinylAPI.getAlbumDetail(album.source, album.id, album)
        if (!matchesCurrent()) return
        if (full) {
          const mergedFull: Album = {
            ...full,
            tracklistComplete: full.tracklistComplete ?? album.tracklistComplete,
            isSingle: full.isSingle ?? album.isSingle
          }
          set({ selectedAlbum: mergedFull, selectedAlbumLoading: false })
          void extractPaletteFromUrl(full.coverUrl).then((palette) => {
            if (matchesCurrent()) set({ detailPalette: palette })
          })
        } else {
          set({ selectedAlbumLoading: false })
        }
      } catch {
        if (matchesCurrent()) set({ selectedAlbumLoading: false })
        get().showToast(__t("Could not load album tracks"))
      }
    }
  },

  openPlaylist: async (playlist: Playlist, origin?: OpenDetailOrigin) => {
    if (!suppressForwardClear) {
      forwardHistory = []
      set({ canGoForward: false })
    }
    const requestId = ++playlistRequestSeq
    const matchesCurrent = () => {
      const cur = get().selectedPlaylist
      return requestId === playlistRequestSeq && cur?.id === playlist.id && cur?.source === playlist.source
    }
    set((s) => {
      const nextStack = pushViewStack(s.viewStack, s.activeView, 'playlistDetail')
      return {
        viewStack: nextStack,
        previousView: nextStack[nextStack.length - 1] ?? 'shelf',
        activeView: 'playlistDetail',
        selectedPlaylist: playlist,
        selectedPlaylistTracks: playlist.tracks ?? [],
        selectedPlaylistLoading: !playlist.tracks,
        detailPalette: origin?.palette ?? s.detailPalette,
        detailTransitionOrigin: origin?.rect ?? null,
        detailOriginTab: s.spaces[s.activeSource]?.shelfTab ?? 'playlists'
      }
    })

    if (!origin?.palette) {
      void extractPaletteFromUrl(playlist.coverUrl).then((palette) => {
        if (matchesCurrent()) set({ detailPalette: palette })
      })
    }

    if (window.vinylAPI) {
      try {
        const tracks = playlist.isVinylPlaylist
          ? await window.vinylAPI.getVinylPlaylistTracks(playlist.id)
          : await window.vinylAPI.getPlaylistTracks(playlist.source, playlist.id)
        if (!matchesCurrent()) return
        set({ selectedPlaylistTracks: tracks, selectedPlaylistLoading: false })
      } catch {
        if (matchesCurrent()) set({ selectedPlaylistTracks: [], selectedPlaylistLoading: false })
        get().showToast(__t("Could not load playlist tracks"))
      }
    }
  },

  openArtist: async (
    source: MusicSource,
    artistName: string,
    hintId?: string,
    initialPalette?: PaletteTheme,
    fromRefresh = false
  ) => {
    const cleanName = artistName.trim()
    if (!cleanName) return
    if (!fromRefresh && !suppressForwardClear) {
      forwardHistory = []
      set({ canGoForward: false })
    }
    const requestId = ++artistRequestSeq
    if (fromRefresh) {
      set({
        selectedArtistLoading: true,
        selectedArtistError: null,
        selectedArtistHintId: hintId ?? get().selectedArtistHintId
      })
    } else {
      set((s) => {
        const nextStack = pushViewStack(s.viewStack, s.activeView, 'artistDetail')
        const reuseSameArtist =
          s.selectedArtist &&
          s.selectedArtist.source === source &&
          s.selectedArtist.name === cleanName &&
          !s.selectedArtistError &&
          (s.selectedArtist.hotTracks.length > 0 || s.selectedArtist.albums.length > 0)
        return {
          viewStack: nextStack,
          previousView: nextStack[nextStack.length - 1] ?? 'shelf',
          activeView: 'artistDetail',
          showLyrics: false,
          selectedArtistError: null,
          selectedArtistHintId: hintId ?? null,
          selectedArtist: reuseSameArtist
            ? s.selectedArtist
            : {
                id: hintId || `loading-${cleanName}`,
                source,
                name: cleanName,
                bio: '',
                hotTracks: [],
                albums: []
              },
          selectedArtistLoading: !reuseSameArtist,
          artistPalette: reuseSameArtist ? s.artistPalette : (initialPalette ?? s.playerPalette)
        }
      })
    }

    if (!window.vinylAPI) {
      set({ selectedArtistLoading: false })
      return
    }

    const buildLibraryFallback = (): ArtistDetail | null => {
      const norm = (value: string) =>
        value
          .toLowerCase()
          .replace(/ё/g, 'е')
          .replace(/[^\p{L}\p{N}]+/gu, ' ')
          .trim()
      const target = norm(cleanName)
      if (!target) return null
      const artistMatches = (artist: string) =>
        String(artist ?? '')
          .split(/\s*(?:\/|,|&|;|\bfeat\.?\b|\bft\.?\b)\s*/i)
          .map((part) => norm(part))
          .filter(Boolean)
          .some((part) => part === target || part.includes(target) || target.includes(part))
      const st = get()
      const seenAlbums = new Set<string>()
      const seenTracks = new Set<string>()
      const albums: Album[] = []
      const tracks: Track[] = []
      const addAlbum = (album: Album) => {
        const key = `${album.source}::${album.id}`
        if (seenAlbums.has(key)) return
        seenAlbums.add(key)
        albums.push(album)
        for (const t of album.tracks ?? []) addTrack(t)
      }
      const addTrack = (t: Track) => {
        const key = `${t.source}::${t.id}`
        if (seenTracks.has(key)) return
        seenTracks.add(key)
        tracks.push(t)
      }
      for (const sp of Object.values(st.spaces)) {
        const shelf = sp?.shelf
        if (!shelf) continue
        for (const alb of [...shelf.visibleAlbums, ...shelf.hiddenAlbums, ...(shelf.singles ?? [])]) {
          if (artistMatches(alb.artist)) {
            addAlbum(alb)
          } else {
            for (const t of alb.tracks ?? []) {
              if (artistMatches(t.artist)) addTrack(t)
            }
          }
        }
        const feed = sp.exploreFeed
        if (feed) {
          for (const t of [...feed.guessYouLike, ...feed.daily30, ...feed.similarTracks]) {
            if (artistMatches(t.artist)) addTrack(t)
          }
        }
      }
      if (albums.length === 0 && tracks.length === 0) return null
      albums.sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
      tracks.sort((a, b) => (b.playCount ?? 0) - (a.playCount ?? 0))
      return {
        id: hintId || `library-artist-${target}`,
        source,
        name: cleanName,
        avatarUrl: albums[0]?.coverUrl ?? tracks[0]?.coverUrl,
        bio: __tTpl("From your library: {0} releases and {1} tracks by {2}.", [
          albums.length,
          tracks.length,
          cleanName
        ]),
        hotTracks: tracks.slice(0, 60),
        albums
      }
    }

    try {
      let detail = await window.vinylAPI
        .getArtistDetailUnified(source, cleanName, hintId)
        .catch(() => null)
      const isEmpty = !detail || (detail.hotTracks.length === 0 && detail.albums.length === 0)
      if (isEmpty) {
        const fallback = buildLibraryFallback()
        if (fallback) {
          detail = detail
            ? {
                ...fallback,
                id: detail.id || fallback.id,
                name: detail.name || fallback.name,
                avatarUrl: detail.avatarUrl || fallback.avatarUrl,
                bio: detail.bio || fallback.bio
              }
            : fallback
        }
      }
      const latest = requestId === artistRequestSeq
      const samePage = latest && get().activeView === 'artistDetail' && get().selectedArtist?.name === cleanName
      if (latest) {
        if (!samePage) return
        if (detail) {
          set({
            selectedArtist: detail,
            selectedArtistLoading: false,
            selectedArtistError: null
          })
          if (detail.avatarUrl) {
            void extractPaletteFromUrl(detail.avatarUrl).then((palette) => {
              if (get().selectedArtist?.id === detail.id) {
                set({ artistPalette: palette })
              }
            })
          }
        } else {
          set({
            selectedArtistLoading: false,
            selectedArtistError: __t(
              "Could not load the artist profile. Check the connection and try again."
            )
          })
        }
      }
    } catch {
      if (requestId === artistRequestSeq) {
        set({
          selectedArtistLoading: false,
          selectedArtistError: __t(
            "Could not load the artist profile. Check the connection and try again."
          )
        })
      }
    }
  },

  refreshSelectedArtist: async () => {
    const artist = get().selectedArtist
    if (!artist) return
    await get().openArtist(
      artist.source,
      artist.name,
      get().selectedArtistHintId ?? undefined,
      get().artistPalette,
      true
    )
  },

  openPlayerView: () => {
    const currentTrack = get().currentTrack
    if (!currentTrack) {
      get().showToast(__t("First select an album or track to start playing"))
      return
    }
    if (!suppressForwardClear) {
      forwardHistory = []
      set({ canGoForward: false })
    }
    const { activeView, selectedAlbum, detailPalette } = get()
    const detailEl =
      activeView === 'albumDetail' || activeView === 'playlistDetail'
        ? document.querySelector('.detail-sleeve')
        : null
    const rect = detailEl?.getBoundingClientRect()
    const sameAlbumAsPlaying =
      activeView === 'albumDetail' && selectedAlbum?.id === currentTrack.albumId
    set((s) => {
      const nextStack = pushViewStack(s.viewStack, s.activeView, 'player')
      return {
        viewStack: nextStack,
        previousView: nextStack[nextStack.length - 1] ?? 'shelf',
        activeView: 'player',
        // Only reuse detailPalette when viewing the SAME album as the currently playing track!
        playerPalette: sameAlbumAsPlaying && detailEl ? detailPalette : s.playerPalette,
        playerTransitionOrigin:
          sameAlbumAsPlaying && rect
            ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height, mode: 'flat' }
            : activeView === 'shelf' || activeView === 'collage'
              ? { left: 0, top: 0, width: 0, height: 0, mode: 'shelf' }
              : null
      }
    })
  },

  openSearchView: (initialKeyword?: string) => {
    if (!suppressForwardClear) {
      forwardHistory = []
      set({ canGoForward: false })
    }
    set((s) => {
      const nextStack = pushViewStack(s.viewStack, s.activeView, 'search')
      return {
        viewStack: nextStack,
        previousView: nextStack[nextStack.length - 1] ?? 'shelf',
        activeView: 'search',
        ...(typeof initialKeyword === 'string' ? { searchKeyword: initialKeyword } : {})
      }
    })
    if (typeof initialKeyword === 'string' && initialKeyword.trim()) {
      void get().runSearch(initialKeyword.trim())
    }
  },

  openCollageView: (mode?: CollageMode) => {
    if (!suppressForwardClear) {
      forwardHistory = []
      set({ canGoForward: false })
    }
    set((s) => {
      const nextStack = pushViewStack(s.viewStack, s.activeView, 'collage')
      return {
        viewStack: nextStack,
        previousView: nextStack[nextStack.length - 1] ?? 'shelf',
        activeView: 'collage',
        ...(mode ? { collageMode: mode } : {})
      }
    })
  },

  setCollageMode: (mode: CollageMode) => {
    set({ collageMode: mode })
  },

  goBack: () => {
    const stateBefore = get()
    const canNavigateBack =
      stateBefore.activeView !== 'shelf' || stateBefore.viewStack.length > 0
    if (!canNavigateBack) return
    forwardHistory = [...forwardHistory.slice(-29), captureNavSnapshot(stateBefore)]
    if (!stateBefore.canGoForward) set({ canGoForward: true })
    const {
      activeView,
      viewStack,
      activeSource,
      selectedAlbum,
      selectedPlaylist,
      currentTrack,
      playbackOriginTab,
      detailPalette,
      playerPalette
    } = get()
    const targetFromStack: ActiveView =
      viewStack.length > 0 ? viewStack[viewStack.length - 1] : 'shelf'
    const nextStack = viewStack.slice(0, -1)
    const nextPrev: ActiveView =
      nextStack.length > 0 ? nextStack[nextStack.length - 1] : 'shelf'

    if (activeView === 'player') {
      const targetView = targetFromStack === 'player' ? 'shelf' : targetFromStack
      const playerSleeve = document.querySelector('.sleeve-flip-scene')
      const rect = playerSleeve?.getBoundingClientRect()
      if (targetView === 'albumDetail' || targetView === 'playlistDetail') {
        const sameAlbum =
          targetView === 'albumDetail' && selectedAlbum?.id === currentTrack?.albumId
        set({
          activeView: targetView,
          viewStack: nextStack,
          previousView: nextPrev,
          showLyrics: false,
          // Only sync detailPalette when returning to the SAME album that is playing!
          ...(sameAlbum ? { detailPalette: playerPalette } : {}),
          detailTransitionOrigin:
            sameAlbum && rect
              ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height, mode: 'flat' }
              : null
        })
      } else if (
        targetView === 'collage' ||
        targetView === 'artistDetail' ||
        targetView === 'search'
      ) {
        set({ activeView: targetView, viewStack: nextStack, previousView: nextPrev, showLyrics: false })
      } else {
        // Returning from Player to Home: preserve exact pre-player shelf position, source, and tab!
        set({
          activeView: 'shelf',
          viewStack: [],
          previousView: 'shelf',
          showLyrics: false,
          shelfReturnOrigin: rect
            ? {
                itemId: '',
                rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
                palette: playerPalette
              }
            : null
        })
      }
    } else if (activeView === 'albumDetail' || activeView === 'playlistDetail') {
      if (
        targetFromStack === 'collage' ||
        targetFromStack === 'search' ||
        targetFromStack === 'artistDetail' ||
        targetFromStack === 'player'
      ) {
        set({ activeView: targetFromStack, viewStack: nextStack, previousView: nextPrev })
        return
      }
      const isPl = activeView === 'playlistDetail'
      const itemId = isPl ? selectedPlaylist?.id : selectedAlbum?.id
      const el = document.querySelector('.detail-sleeve')
      const rect = el?.getBoundingClientRect()
      set((s) => {
        const curTab = s.spaces[activeSource].shelfTab
        const originTab = s.detailOriginTab
        // Preserve the originating tab, including Singles. Returning from an album
        // opened from Singles must never jump to the start of Albums.
        const nextTab: ShelfTab = isPl
          ? originTab === 'explore' || originTab === 'colorwheel'
            ? originTab
            : 'playlists'
          : originTab === 'singles'
            ? 'singles'
            : originTab === 'explore' || originTab === 'colorwheel'
              ? originTab
              : 'albums'
        return {
          activeView: 'shelf',
          viewStack: [],
          previousView: 'shelf',
          detailOriginTab: null,
          shelfFocusNonce: s.shelfFocusNonce + 1,
          spaces: {
            ...s.spaces,
            [activeSource]: {
              ...s.spaces[activeSource],
              shelfTab: nextTab
            }
          },
          shelfReturnOrigin:
            nextTab !== 'explore' &&
            nextTab !== 'colorwheel' &&
            itemId &&
            rect
              ? {
                  itemId,
                  rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
                  palette: detailPalette
                }
              : null
        }
      })
    } else if (activeView === 'artistDetail') {
      const targetView = targetFromStack === 'artistDetail' ? 'shelf' : targetFromStack
      set({
        activeView: targetView,
        viewStack: nextStack,
        previousView: nextPrev
      })
    } else if (activeView === 'search' || activeView === 'collage') {
      set({ activeView: 'shelf', viewStack: [], previousView: 'shelf' })
    }
  },

  goForward: async () => {
    const snapshot = forwardHistory[forwardHistory.length - 1]
    if (!snapshot) return
    forwardHistory = forwardHistory.slice(0, -1)
    set({ canGoForward: forwardHistory.length > 0 })
    suppressForwardClear = true
    try {
      const state = get()
      if (state.activeSource !== snapshot.activeSource) {
        set({
          activeSource: snapshot.activeSource,
          selectedAlbum: null,
          selectedPlaylist: null,
          detailOriginTab: null
        })
      }
      set((s) => ({
        spaces: {
          ...s.spaces,
          [snapshot.activeSource]: {
            ...s.spaces[snapshot.activeSource],
            shelfTab: snapshot.shelfTab
          }
        },
        collageMode: snapshot.collageMode
      }))
      if (snapshot.activeView === 'shelf') {
        set({
          activeView: 'shelf',
          previousView: 'shelf',
          viewStack: [],
          showLyrics: false,
          detailOriginTab: null
        })
      } else if (snapshot.activeView === 'albumDetail' && snapshot.album) {
        await get().openAlbum(snapshot.album)
      } else if (snapshot.activeView === 'playlistDetail' && snapshot.playlist) {
        await get().openPlaylist(snapshot.playlist)
      } else if (snapshot.activeView === 'artistDetail' && snapshot.artist) {
        await get().openArtist(
          snapshot.artist.source,
          snapshot.artist.name,
          snapshot.artist.hintId,
          undefined
        )
      } else if (snapshot.activeView === 'player') {
        if (get().currentTrack) get().openPlayerView()
        else set({ activeView: 'shelf', viewStack: [], previousView: 'shelf' })
      } else if (snapshot.activeView === 'search') {
        get().openSearchView(snapshot.searchKeyword || undefined)
        if (snapshot.searchKeyword?.trim()) await get().runSearch(snapshot.searchKeyword)
      } else if (snapshot.activeView === 'collage') {
        get().openCollageView(snapshot.collageMode)
      } else {
        set({ activeView: 'shelf', previousView: 'shelf', viewStack: [] })
      }
    } finally {
      suppressForwardClear = false
    }
  },

  goToShelf: () => {
    if (!suppressForwardClear) {
      forwardHistory = []
      set({ canGoForward: false })
    }
    const {
      activeView,
      activeSource,
      selectedAlbum,
      selectedPlaylist,
      detailPalette,
      playerPalette
    } = get()
    if (activeView === 'player') {
      // Returning from Player to Home: keep the exact shelf scroll position & tab from before entering Player!
      const playerSleeve = document.querySelector('.sleeve-flip-scene')
      const rect = playerSleeve?.getBoundingClientRect()
      set({
        activeView: 'shelf',
        previousView: 'shelf',
        viewStack: [],
        showLyrics: false,
        shelfReturnOrigin: rect
          ? {
              itemId: '',
              rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
              palette: playerPalette
            }
          : null
      })
      return
    }
    if (activeView === 'albumDetail' || activeView === 'playlistDetail') {
      const isPl = activeView === 'playlistDetail'
      const itemId = isPl ? selectedPlaylist?.id : selectedAlbum?.id
      const el = document.querySelector('.detail-sleeve')
      const rect = el?.getBoundingClientRect()
      set((s) => {
        const originTab = s.detailOriginTab
        const nextTab: ShelfTab = isPl
          ? originTab === 'explore' || originTab === 'colorwheel'
            ? originTab
            : 'playlists'
          : originTab === 'singles'
            ? 'singles'
            : originTab === 'explore' || originTab === 'colorwheel'
              ? originTab
              : 'albums'
        return {
          activeView: 'shelf',
          previousView: 'shelf',
          viewStack: [],
          showLyrics: false,
          detailOriginTab: null,
          shelfFocusNonce: s.shelfFocusNonce + 1,
          spaces: {
            ...s.spaces,
            [activeSource]: {
              ...s.spaces[activeSource],
              shelfTab: nextTab
            }
          },
          shelfReturnOrigin:
            nextTab !== 'explore' &&
            nextTab !== 'colorwheel' &&
            itemId &&
            rect
              ? {
                  itemId,
                  rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
                  palette: detailPalette
                }
              : null
        }
      })
      return
    }
    set({ activeView: 'shelf', previousView: 'shelf', viewStack: [], showLyrics: false })
  },

  focusFirstAlbumOnShelf: () => {
    set((s) => {
      const curSource = s.activeSource
      return {
        activeView: 'shelf' as ActiveView,
        previousView: 'shelf' as ActiveView,
        viewStack: [],
        showLyrics: false,
        shelfFocusTargetId: null,
        shelfReturnFirstNonce: s.shelfReturnFirstNonce + 1,
        spaces: {
          ...s.spaces,
          [curSource]: {
            ...s.spaces[curSource],
            shelfTab: 'albums' as ShelfTab,
            scrollLeft: 0
          }
        }
      }
    })
  },

  focusPlayingAlbumOnShelf: () => {
    const { currentTrack } = get()
    if (!currentTrack) {
      get().showToast(__t("There are no albums currently playing"))
      return
    }
    set((s) => {
      const targetSource = currentTrack.source
      const targetSpace = s.spaces[targetSource]
      const allSpaceAlbums = targetSpace?.shelf
        ? [...targetSpace.shelf.visibleAlbums, ...targetSpace.shelf.hiddenAlbums]
        : []
      const normKey = (str?: string) =>
        (str ?? '')
          .toLowerCase()
          .replace(/[\s\-_·・()（）[\]【】'’"`~!@#$%^&*+=,.;:?/\\|]+/g, '')
      const matchedAlbum =
        allSpaceAlbums.find((a) => a.id === currentTrack.albumId) ??
        allSpaceAlbums.find(
          (a) => normKey(a.title) && normKey(a.title) === normKey(currentTrack.albumTitle)
        ) ??
        null
      const matchedIdx = matchedAlbum
        ? allSpaceAlbums.findIndex((a) => a.id === matchedAlbum.id)
        : -1
      const maxDef = targetSpace?.shelf?.maxDefaultCount ?? 30
      const needsExpand = matchedIdx >= maxDef
      const targetId = matchedAlbum?.id ?? currentTrack.albumId

      return {
        activeSource: targetSource,
        activeView: 'shelf' as ActiveView,
        previousView: 'shelf' as ActiveView,
        viewStack: [],
        showLyrics: false,
        shelfFocusTargetId: targetId,
        shelfFocusNonce: s.shelfFocusNonce + 1,
        spaces: {
          ...s.spaces,
          [targetSource]: {
            ...targetSpace,
            shelfTab: 'albums' as ShelfTab,
            expandedHiddenAlbums: needsExpand ? true : targetSpace.expandedHiddenAlbums,
            scrollLeft: matchedIdx >= 0 ? matchedIdx : targetSpace.scrollLeft
          }
        }
      }
    })
  },

  runSearch: async (keyword: string) => {
    const q = keyword.trim()
    const requestId = ++searchRequestSeq
    set({ searchKeyword: keyword })
    if (!q || !window.vinylAPI) {
      set({ searchResult: null, searchLoading: false })
      return
    }
    set({ searchLoading: true, searchResult: { source: 'all', keyword: keyword, tracks: [], albums: [], playlists: [], artists: [] } })
    try {
      // Search is always hybrid across every enabled connected source, regardless
      // of which library tab is currently open. The search-only source filter is
      // kept in memory and never changes library/account settings.
      const st = get()
      const connected = getConnectedSearchSources({
        authStatuses: st.authStatuses,
        localFolders: st.localFolders,
        disabledSources: st.settings.disabledSources
      })
      const excluded = new Set(st.searchExcludedSources)
      const allowed = connected.filter((src) => !excluded.has(src))
      const res = await window.vinylAPI.search('all', q, allowed)
      if (requestId !== searchRequestSeq) return
      set({ searchResult: res, searchLoading: false })
    } catch {
      if (requestId !== searchRequestSeq) return
      set({ searchResult: null, searchLoading: false })
      get().showToast(__t("Search failed, please try again later"))
    }
  },

  setSearchSourceEnabled: (source: MusicSource, enabled: boolean) => {
    const excluded = new Set(get().searchExcludedSources)
    if (enabled) excluded.delete(source)
    else excluded.add(source)
    set({ searchExcludedSources: Array.from(excluded) })
    const kw = get().searchKeyword.trim()
    if (kw) void get().runSearch(get().searchKeyword)
  },

  resetSearchSources: () => {
    if (get().searchExcludedSources.length === 0) return
    set({ searchExcludedSources: [] })
    const kw = get().searchKeyword.trim()
    if (kw) void get().runSearch(get().searchKeyword)
  },

  playInsertedTrack: async (track: Track) => {
    const { queue, queueIndex, playTrackList } = get()
    if (queue.length === 0) {
      await playTrackList([track], 0, false, true)
      return
    }
    const existingIdx = queue.findIndex((t) => t.id === track.id && t.source === track.source)
    if (existingIdx >= 0) {
      await playTrackList(queue, existingIdx, false, true)
      return
    }
    const insertAt = Math.min(queue.length, Math.max(0, queueIndex + 1))
    const nextQueue = [...queue.slice(0, insertAt), track, ...queue.slice(insertAt)]
    await playTrackList(nextQueue, insertAt, false, true)
  },

  playTrackNext: (track: Track) => {
    const { queue, queueIndex, currentTrack, playTrackList, showToast } = get()
    if (queue.length === 0 || !currentTrack) {
      void playTrackList([track], 0, false)
      showToast(__tTpl("Start playing \"{0}\"", [track.title]))
      return
    }
    if (currentTrack.id === track.id && currentTrack.source === track.source) {
      showToast(__tTpl("Now playing \"{0}\"", [track.title]))
      return
    }
    const existingIdx = queue.findIndex((t) => t.id === track.id && t.source === track.source)
    let nextQueue = [...queue]
    let nextCurrentIdx = queueIndex
    if (existingIdx >= 0) {
      nextQueue.splice(existingIdx, 1)
      if (existingIdx < nextCurrentIdx) {
        nextCurrentIdx = Math.max(0, nextCurrentIdx - 1)
      }
    }
    const insertAt = Math.min(nextQueue.length, Math.max(0, nextCurrentIdx + 1))
    nextQueue.splice(insertAt, 0, track)
    set({ queue: nextQueue, queueIndex: nextCurrentIdx })
    persistPlaybackSession(get(), false)
    showToast(__tTpl("Set to play next: \"{0}\"", [track.title]))
  },

  addTrackToQueue: (track: Track) => {
    const { queue, currentTrack, playTrackList, showToast } = get()
    if (queue.length === 0 || !currentTrack) {
      void playTrackList([track], 0, false)
      showToast(__tTpl("Added to play queue and started playing: \"{0}\"", [track.title]))
      return
    }
    const exists = queue.some((t) => t.id === track.id && t.source === track.source)
    if (exists) {
      showToast(__tTpl("\"{0}\" is already in the play queue", [track.title]))
      return
    }
    const nextQueue = [...queue, track]
    set({ queue: nextQueue })
    persistPlaybackSession(get(), false)
    showToast(__tTpl("Added to play queue: \"{0}\"", [track.title]))
  },

  playTrackList: async (
    tracks: Track[],
    startIndex = 0,
    openPlayer = true,
    preserveCrossAlbumHop = false,
    transitionOpts?: { crossfadeSec?: number; suppressNeedleSfx?: boolean }
  ) => {
    if (tracks.length === 0) return
    if (autoSkipTimer) {
      clearTimeout(autoSkipTimer)
      autoSkipTimer = null
    }
    restoredAudioPending = false
    nearEndPrefetchKey = ''
    const requestId = ++playSequence
    const stillCurrent = () =>
      requestId === playSequence &&
      get().currentTrack?.id === track.id &&
      get().currentTrack?.source === track.source
    const idx = Math.max(0, Math.min(tracks.length - 1, startIndex))
    const track = tracks[idx]

    const curView = get().activeView
    const fromDetail = openPlayer && (curView === 'albumDetail' || curView === 'playlistDetail')
    const detailEl = fromDetail ? document.querySelector('.detail-sleeve') : null
    const detailRect = detailEl?.getBoundingClientRect()

    const nextOriginTab: ShelfTab | null =
      curView === 'playlistDetail'
        ? 'playlists'
        : curView === 'albumDetail' || curView === 'collage'
          ? 'albums'
          : null

    const cachedLyrics = rendererLyricsCache.get(lyricsCacheKey(track))
    const savedLyricOffset = loadTrackLyricOffset(track)
    const previousCoverUrl = get().currentTrack?.coverUrl
    const crossfadeSec = transitionOpts?.crossfadeSec ?? 0
    const prevQueue = get().queue
    const sameQueue =
      prevQueue.length === tracks.length &&
      prevQueue.every((t, i) => t.id === tracks[i].id && t.source === tracks[i].source)
    const explicitNewContext = openPlayer || !sameQueue
    // Keep the current deck audible while the incoming stream resolves; the audio
    // engine fades it out only once the next track is actually ready to play.
    audioEngine?.prepareTrackSwitch()

    set((s) => {
      const nextStack = openPlayer
        ? pushViewStack(s.viewStack, s.activeView, 'player')
        : s.viewStack
      return {
        queue: tracks,
        queueIndex: idx,
        currentTrack: track,
        repeatMode:
          explicitNewContext && s.repeatMode === 'one' ? ('all' as RepeatMode) : s.repeatMode,
        isPlaying: false,
        playbackStatus: 'resolving',
        playbackError: null,
        crossAlbumHop: preserveCrossAlbumHop ? s.crossAlbumHop : false,
        crossAlbumVisitedIds: preserveCrossAlbumHop ? s.crossAlbumVisitedIds : [],
        guessRadioMode: preserveCrossAlbumHop ? s.guessRadioMode : false,
        guessRadioSource: preserveCrossAlbumHop ? s.guessRadioSource : null,
        playbackOriginTab: nextOriginTab ?? s.playbackOriginTab,
        currentTime: 0,
        duration: track.duration || 0,
        streamOffsetSec: 0,
        lyricOffsetSec: savedLyricOffset,
        lyrics: cachedLyrics ?? [],
        streamNotice: null,
        showLyrics: false,
        currentClip: null,
        clipPlaybackActive: false,
        clipFadingOut: false,
        // Keep the current album palette while the next track starts. Resetting to
        // DEFAULT_PALETTE here made the vinyl disc and backdrop flash light for a frame.
        playerPalette: fromDetail ? s.detailPalette : s.playerPalette,
        playerTransitionOrigin: detailRect
          ? {
              left: detailRect.left,
              top: detailRect.top,
              width: detailRect.width,
              height: detailRect.height,
              mode: 'flat'
            }
          : null,
        viewStack: nextStack,
        previousView: nextStack[nextStack.length - 1] ?? 'shelf',
        activeView: openPlayer ? 'player' : s.activeView
      }
    })

    // Resolve the full-screen clip up-front so a clip-enabled playback can start on the
    // movie's own timeline (including intros, skits and video-only cues).
    let resolvedClip: LocalClipInfo | null = null
    if (window.vinylAPI?.getLocalClip && track.source === 'local') {
      try {
        resolvedClip = await window.vinylAPI.getLocalClip(track.id)
      } catch {
        resolvedClip = null
      }
      if (!stillCurrent()) return
      set({ currentClip: resolvedClip })
    }

    // Extract dynamic palette only when the artwork actually changed. Tracks from the
    // same album keep the exact palette/backdrop with zero visual flicker.
    if (track.coverUrl !== previousCoverUrl) {
      void extractPaletteFromUrl(track.coverUrl).then((palette) => {
        if (!stillCurrent()) return
        set({ playerPalette: palette })
        syncMiniSnapshot(get(), true)
      })
    }

    // Resolve motion cover for the currently playing album
    const nextAlbumKey = `${track.source}::${track.albumId}`
    if (get().currentMotionCoverAlbumKey !== nextAlbumKey) {
      set({ currentMotionCoverAlbumKey: nextAlbumKey, currentMotionCoverUrl: null })
      if (window.vinylAPI && track.albumTitle) {
        void window.vinylAPI
          .getMotionCover(track.albumTitle, track.artist, {
            source: track.source,
            albumId: track.albumId,
            trackId: track.id,
            trackTitle: track.title,
            coverUrl: track.coverUrl
          })
          .then((motionUrl) => {
            const cur = get().currentTrack
            if (cur && `${cur.source}::${cur.albumId}` === nextAlbumKey) {
              set({ currentMotionCoverUrl: motionUrl })
            }
          })
          .catch(() => {})

        // Silently pre-warm the next track's album (if different) so track-to-track transitions start in <30ms
        const q = get().queue
        const qIdx = get().queueIndex
        const nextTrack = q[qIdx + 1]
        if (
          nextTrack &&
          nextTrack.albumTitle &&
          `${nextTrack.source}::${nextTrack.albumId}` !== nextAlbumKey
        ) {
          void window.vinylAPI
            .getMotionCover(nextTrack.albumTitle, nextTrack.artist, {
              source: nextTrack.source,
              albumId: nextTrack.albumId,
              trackId: nextTrack.id,
              trackTitle: nextTrack.title,
              coverUrl: nextTrack.coverUrl
            })
            .catch(() => {})
        }
      }
    }

    // 2-stage instant lyrics: show base/cached lyrics immediately, enrich online translation in background, & prefetch neighbors!
    if (window.vinylAPI) {
      const lyricsStillCurrent = () => {
        const cur = get().currentTrack
        return cur?.id === track.id && cur?.source === track.source
      }
      const applyLyrics = (lines: LyricLine[]) => {
        if (!lyricsStillCurrent() || lines.length === 0) return
        putLyricsCache(track, lines)
        set({ lyrics: lines })
        syncDesktopLyricsSnapshot(get(), true)
      }
      const loadFullLyrics = () => {
        void window.vinylAPI!
          .getLyrics(track, false)
          .then((fullRes) => {
            if (fullRes?.lines?.length) applyLyrics(fullRes.lines)
          })
          .catch(() => {})
      }
      if (!cachedLyrics) {
        void window.vinylAPI
          .getLyrics(track, true)
          .then((fastRes) => {
            if (fastRes?.lines && fastRes.lines.length > 0) {
              applyLyrics(fastRes.lines)
              const hasTranslations = fastRes.lines.some((l) => Boolean(l.translation?.trim()))
              if (!hasTranslations && lyricsStillCurrent()) loadFullLyrics()
            } else if (lyricsStillCurrent()) {
              // Fast cache is empty (first play or cache reset): actually fetch lyrics.
              // Previously the network request was only started when fast cache was hit.
              loadFullLyrics()
            }
          })
          .catch(() => {
            if (lyricsStillCurrent()) loadFullLyrics()
          })
      }
      prefetchNeighborLyrics(tracks, idx)
    }

    const clipMode =
      Boolean(resolvedClip) &&
      get().settings.clipBackgroundEnabled !== false &&
      get().activeView === 'player'
    const requestedQuality = get().settings.audioQuality
    const candidates: Track[] = [track]
    for (const alt of track.availability ?? []) {
      if (!alt?.track) continue
      if (candidates.some((c) => c.source === alt.track.source && c.id === alt.track.id)) continue
      candidates.push(alt.track)
    }
    const attemptErrors: string[] = []
    let started = false
    let finalNotice: string | undefined
    const previewFallback: Array<{
      candidate: Track
      resolution: Awaited<ReturnType<NonNullable<typeof window.vinylAPI>['resolveStream']>>
    }> = []
    const blockedPreview: Array<{
      notice: string
      action: { label: string; onClick: () => void } | null
    }> = []

    const tryLoad = async (candidate: Track, q: AudioQuality): Promise<boolean> => {
      if (!stillCurrent()) return false
      let resolution: Awaited<ReturnType<NonNullable<typeof window.vinylAPI>['resolveStream']>>
      try {
        resolution = await withTimeout(
          window.vinylAPI!.resolveStream(candidate, q),
          18000,
          'resolveStream'
        )
      } catch (err) {
        attemptErrors.push(cleanErrorMessage(err instanceof Error ? err.message : __t("Play failed")))
        return false
      }
      if (!stillCurrent()) return false
      if (resolution?.unplayablePreview) {
        const notice =
          resolution.notice ||
          __t("The audio stream of this track is temporarily unavailable")
        if (!blockedPreview.some((item) => item.notice === notice)) {
          blockedPreview.push({
            notice,
            action:
              resolution.unplayablePreview === 'login'
                ? {
                    label: __t("Sign in"),
                    onClick: () => {
                      get().openSourceHub('soundcloud')
                    }
                  }
                : null
          })
        }
        return false
      }
      if (!resolution?.url) {
        attemptErrors.push(resolution?.notice || __t("The audio stream of this track is temporarily unavailable"))
        return false
      }
      if (resolution.isPreviewOnly) {
        // Keep every preview as a last resort; try other availability sources first
        // so a full stream wins, and if the first preview fails we still have backups.
        if (
          !previewFallback.some(
            (item) =>
              item.candidate.source === candidate.source &&
              item.candidate.id === candidate.id &&
              item.resolution.url === resolution.url
          )
        ) {
          previewFallback.push({ candidate, resolution })
        }
        return false
      }
      set({
        actualQuality: resolution.actualQuality,
        streamNotice: resolution.notice ?? null,
        streamOffsetSec: resolution.previewStartSec ?? 0,
        playbackStatus: 'buffering',
        playbackError: null,
        isPlaying: false
      })
      try {
        if (audioEngine) {
          await withTimeout(
            audioEngine.loadAndPlay(candidate, resolution.url, {
              ...transitionOpts,
              suppressPlayback: clipMode
            }),
            32000,
            'loadAndPlay'
          )
        }
        if (!stillCurrent()) return false
        finalNotice = resolution.notice
        return true
      } catch (err) {
        attemptErrors.push(cleanErrorMessage(err instanceof Error ? err.message : __t("Play failed")))
        return false
      }
    }

    for (let ci = 0; ci < candidates.length && !started; ci++) {
      if (!stillCurrent()) return
      const candidate = candidates[ci]
      const maxAttempts = ci === 0 ? 3 : 2
      const qualities: AudioQuality[] = [requestedQuality]
      if (candidate.source !== 'local' && requestedQuality !== 'standard') qualities.push('standard')
      for (let attempt = 0; attempt < maxAttempts && !started; attempt++) {
        if (!stillCurrent()) return
        const isRetry = ci > 0 || attempt > 0
        if (isRetry) {
          set({
            playbackStatus: 'retrying',
            playbackError: null,
            isPlaying: false
          })
          await new Promise((resolve) => setTimeout(resolve, 650 * attempt + 450 * ci))
          if (!stillCurrent()) return
        }
        for (const q of qualities) {
          if (!stillCurrent()) return
          if (await tryLoad(candidate, q)) {
            started = true
            break
          }
          if (!stillCurrent()) return
        }
      }
    }

    if (!stillCurrent()) return
    if (!started && previewFallback.length > 0) {
      for (const pf of previewFallback) {
        if (!stillCurrent()) return
        set({
          actualQuality: pf.resolution.actualQuality,
          streamNotice: pf.resolution.notice ?? null,
          streamOffsetSec: pf.resolution.previewStartSec ?? 0,
          playbackStatus: 'buffering',
          playbackError: null,
          isPlaying: false
        })
        try {
          if (audioEngine) {
            await withTimeout(
              audioEngine.loadAndPlay(pf.candidate, pf.resolution.url, {
                ...transitionOpts,
                suppressPlayback: clipMode
              }),
              32000,
              'loadAndPlay'
            )
          }
          if (!stillCurrent()) return
          finalNotice = pf.resolution.notice
          started = true
          break
        } catch (err) {
          attemptErrors.push(
            cleanErrorMessage(err instanceof Error ? err.message : __t("Play failed"))
          )
        }
      }
    }
    if (!started && blockedPreview.length > 0) {
      const blocked = blockedPreview[0]
      pendingResumeSec = null
      audioEngine?.stopForTrackSwitch(false)
      set({
        isPlaying: false,
        playbackStatus: 'error',
        playbackError: blocked.notice
      })
      get().showToast(blocked.notice, blocked.action)
      return
    }
    if (!stillCurrent()) return
    if (!started) {
      pendingResumeSec = null
      const rawMsg = attemptErrors[attemptErrors.length - 1] ?? ''
      const lower = rawMsg.toLowerCase()
      const friendly = lower.includes('ffmpeg')
        ? __t("FFmpeg was not found on this computer. Reinstall Vinyl or install FFmpeg to play this track.")
        : lower.includes('no supported source') || lower.includes('not found') || lower.includes('unavailable')
          ? __t("The audio stream of this track is temporarily unavailable or restricted by platform permissions")
          : __t("Could not load the audio stream. Check your connection and try again.")
      audioEngine?.stopForTrackSwitch(false)
      set({
        isPlaying: false,
        playbackStatus: 'error',
        playbackError: friendly
      })
      return
    }

    // Playback succeeded — reset auto-skip guard & persist session immediately
    consecutiveAutoSkips = 0
    lastSkipDirection = 1
    if (pendingResumeSec !== null && pendingResumeSec > 0 && !clipMode) {
      const target = pendingResumeSec
      pendingResumeSec = null
      const maxDur = get().duration || track.duration || 0
      const safe = maxDur > 1 ? Math.min(target, maxDur - 0.5) : target
      window.setTimeout(() => {
        if (!stillCurrent()) return
        audioEngine?.seek(safe)
        set({ currentTime: safe })
      }, 60)
    }
    if (clipMode && resolvedClip) {
      clearClipFadeOutTimer()
      set({
        clipPlaybackActive: true,
        clipFadingOut: false,
        currentTime: 0,
        duration: resolvedClip.video_duration_sec || track.duration || 0,
        isPlaying: true,
        playbackStatus: 'playing',
        playbackError: null
      })
    } else if (get().clipPlaybackActive) {
      set({ clipPlaybackActive: false, clipFadingOut: false })
    }
    if (finalNotice) get().showToast(finalNotice)
    syncMiniSnapshot(get(), true)
    persistPlaybackSession(get(), true)
    nearEndPrefetchKey = ''
    prefetchedNextPlan = null
    if (!clipMode) {
      void prefetchUpcomingTrack()
    }
  },

  togglePlayPause: async () => {
    const {
      currentTrack,
      isPlaying,
      currentTime,
      queue,
      queueIndex,
      crossAlbumHop,
      clipPlaybackActive,
      currentClip
    } = get()
    if (!currentTrack) return
    const playbackStatus = get().playbackStatus
    if (playbackStatus === 'error') {
      await get().retryCurrentTrack()
      return
    }
    if (
      playbackStatus === 'resolving' ||
      playbackStatus === 'buffering' ||
      playbackStatus === 'retrying'
    ) {
      return
    }
    if (clipPlaybackActive && currentClip) {
      if (isPlaying) {
        clipPlaybackController?.pause()
        set({ isPlaying: false })
        persistPlaybackSession(get(), true)
      } else {
        const clipDuration = currentClip.video_duration_sec || get().duration || 0
        if (clipDuration > 0 && currentTime >= clipDuration - 0.15) {
          clipPlaybackController?.seek(0)
          set({ currentTime: 0 })
        }
        set({ isPlaying: true })
        persistPlaybackSession(get(), true)
      }
      return
    }
    if (isPlaying) {
      audioEngine?.pause()
      persistPlaybackSession(get(), true)
    } else if (restoredAudioPending) {
      const resumeAt = currentTime
      restoredAudioPending = false
      await get().playTrackList(queue, queueIndex, false, crossAlbumHop)
      if (resumeAt > 1 && get().currentTrack?.id === currentTrack.id) {
        audioEngine?.seek(resumeAt)
        set({ currentTime: resumeAt })
      }
    } else {
      try {
        await audioEngine?.play()
      } catch {
        const resumeAt = currentTime
        await get().playTrackList(queue, queueIndex, false, crossAlbumHop)
        if (resumeAt > 1 && get().currentTrack?.id === currentTrack.id) {
          audioEngine?.seek(resumeAt)
          set({ currentTime: resumeAt })
        }
      }
    }
  },

  startCrossAlbumHop: async (album: Album, providedTracks?: Track[], openPlayer?: boolean) => {
    let albumTracks = providedTracks && providedTracks.length > 0 ? providedTracks : album.tracks ?? []
    if (albumTracks.length === 0 && window.vinylAPI) {
      const full = await window.vinylAPI.getAlbumDetail(album.source, album.id, album)
      albumTracks = full?.tracks ?? []
    }
    if (albumTracks.length === 0) {
      get().showToast(__t("There are currently no tracks to play in this album"))
      return
    }
    const chosen = albumTracks[Math.floor(Math.random() * albumTracks.length)]
    set({
      crossAlbumHop: true,
      crossAlbumVisitedIds: [album.id],
      shuffle: false
    })
    get().showToast(__t("Cross-album random roaming is enabled: each album automatically changes discs after playing 1 song"))
    const shouldOpenPlayer = openPlayer ?? (get().settings.detailPlayAutoOpenPlayer !== false)
    await get().playTrackList([chosen], 0, shouldOpenPlayer, true)
  },

  playNextRandomAlbumTrack: async (openPlayer = false) => {
    const state = get()
    const shelf = state.spaces[state.activeSource]?.shelf
    const allAlbums = shelf ? [...shelf.visibleAlbums, ...shelf.hiddenAlbums] : []
    if (allAlbums.length === 0) {
      set({ crossAlbumHop: false })
      return
    }

    const currentAlbumId = state.currentTrack?.albumId
    let visited = new Set(state.crossAlbumVisitedIds)
    let candidates = allAlbums.filter((a) => !visited.has(a.id))
    if (candidates.length === 0) {
      visited = new Set(currentAlbumId ? [currentAlbumId] : [])
      candidates = allAlbums.filter((a) => !visited.has(a.id))
      if (candidates.length === 0) candidates = allAlbums
    }

    const tried = new Set<string>()
    const maxAttempts = Math.min(8, candidates.length)
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const remaining = candidates.filter((a) => !tried.has(a.id))
      if (remaining.length === 0) break
      const nextAlbum = remaining[Math.floor(Math.random() * remaining.length)]
      tried.add(nextAlbum.id)

      let albumTracks = nextAlbum.tracks ?? []
      if (albumTracks.length === 0 && window.vinylAPI) {
        try {
          const full = await window.vinylAPI.getAlbumDetail(nextAlbum.source, nextAlbum.id, nextAlbum)
          albumTracks = full?.tracks ?? []
        } catch {
          albumTracks = []
        }
      }
      if (albumTracks.length === 0) continue

      const chosen = albumTracks[Math.floor(Math.random() * albumTracks.length)]
      visited.add(nextAlbum.id)
      set({ crossAlbumVisitedIds: Array.from(visited) })
      await get().playTrackList([chosen], 0, openPlayer, true)
      return
    }

    get().showToast(__t("The next random album to play has not been found yet"))
  },

  playNext: async (isManualSkip = true) => {
    const {
      queue,
      queueIndex,
      shuffle,
      repeatMode,
      crossAlbumHop,
      guessRadioMode,
      playbackOriginTab,
      settings
    } = get()
    if (crossAlbumHop && repeatMode !== 'one') {
      lastSkipDirection = 1
      await get().playNextRandomAlbumTrack(false)
      return
    }
    if (queue.length === 0) return
    let activeQueue = queue
    let nextIdx: number
    if (shuffle && activeQueue.length > 1) {
      const planned = prefetchedNextPlan
      if (
        planned &&
        planned.queueIndex === queueIndex &&
        planned.queueLength === activeQueue.length &&
        planned.index >= 0 &&
        planned.index < activeQueue.length &&
        planned.index !== queueIndex &&
        trackKey(activeQueue[planned.index]) === planned.trackKey
      ) {
        nextIdx = planned.index
      } else {
        do {
          nextIdx = Math.floor(Math.random() * activeQueue.length)
        } while (nextIdx === queueIndex)
      }
      prefetchedNextPlan = null
    } else {
      nextIdx = queueIndex + 1
      if (nextIdx >= activeQueue.length) {
        if (guessRadioMode) {
          await get().loadMoreGuessYouLike(true)
          activeQueue = get().queue
        }
        if (nextIdx >= activeQueue.length) {
          if (repeatMode === 'all' || (isManualSkip && repeatMode === 'one' && activeQueue.length > 1)) {
            nextIdx = 0
          } else {
            audioEngine?.pause()
            return
          }
        }
      }
    }
    lastSkipDirection = 1

    // Side A -> Side B Vinyl Flip Ceremony when advancing naturally or manually across midpoint of an LP
    if (
      settings.abSideFlipEnabled !== false &&
      isSideAToSideBTransition(activeQueue, queueIndex, nextIdx, playbackOriginTab, shuffle)
    ) {
      if (sideFlipTimer) clearTimeout(sideFlipTimer)
      audioEngine?.pause()
      audioEngine?.playVinylFlipSfx()
      set({ isFlippingSide: true, flipTargetSide: 'B' })
      get().showToast(__t("Side A has finished playing · Flip vinyl to Side B"))
      await new Promise<void>((resolve) => {
        sideFlipTimer = setTimeout(() => {
          sideFlipTimer = null
          resolve()
        }, 900)
      })
      set({ isFlippingSide: false, flipTargetSide: null })
      await get().playTrackList(activeQueue, nextIdx, false, guessRadioMode, {
        crossfadeSec: 0
      })
      return
    }

    const dsp = settings.audioDsp ?? DEFAULT_AUDIO_DSP
    const isSeqAlbum =
      isUniformAlbumQueue(activeQueue) && !shuffle && !crossAlbumHop && !guessRadioMode
    const crossfadeSec = resolveCrossfadeDurationSec({
      dsp,
      isSequentialAlbum: isSeqAlbum,
      isManualSkip
    })

    await get().playTrackList(activeQueue, nextIdx, false, guessRadioMode, {
      crossfadeSec
    })
    if (guessRadioMode) {
      guessRadioAdvanceCount += 1
      if (guessRadioAdvanceCount >= 3 || nextIdx >= activeQueue.length - 4) {
        guessRadioAdvanceCount = 0
        void get().loadMoreGuessYouLike(true)
      }
    }
  },

  playPrev: async () => {
    const { queue, queueIndex, currentTime, guessRadioMode } = get()
    if (queue.length === 0) return
    if (currentTime > 4) {
      get().seekTo(0)
      return
    }
    const { repeatMode } = get()
    let prevIdx = queueIndex - 1
    if (prevIdx < 0) {
      if (repeatMode === 'all' || queue.length === 1) prevIdx = queue.length - 1
      else {
        get().seekTo(0)
        return
      }
    }
    prefetchedNextPlan = null
    nearEndPrefetchKey = ''
    lastSkipDirection = -1
    await get().playTrackList(queue, prevIdx, false, guessRadioMode)
  },

  seekTo: (timeSec: number) => {
    const stateNow = get()
    if (stateNow.clipPlaybackActive && stateNow.currentClip) {
      const dur = stateNow.currentClip.video_duration_sec || stateNow.duration || 0
      const clamped = Math.max(0, Math.min(dur > 0 ? dur - 0.05 : timeSec, timeSec))
      clipPlaybackController?.seek(clamped)
      set({ currentTime: clamped })
      const st = get()
      syncMiniSnapshot(st, true)
      persistPlaybackSession(st, true)
      return
    }
    if (!restoredAudioPending) {
      audioEngine?.seek(timeSec)
    }
    set({ currentTime: timeSec })
    const st = get()
    syncMiniSnapshot(st, true)
    persistPlaybackSession(st, true)
  },

  syncClipPlaybackTime: (time: number, duration: number) => {
    const st = get()
    if (!st.clipPlaybackActive) return
    const t = Math.max(0, time)
    const d = duration > 0 ? duration : st.duration
    if (Math.abs(st.currentTime - t) < 0.008 && Math.abs(st.duration - d) < 0.008) return
    set({ currentTime: t, duration: d })
    syncMiniSnapshot(get(), false)
    persistPlaybackSession(get(), false)
  },

  handleClipEnded: () => {
    const st = get()
    if (!st.clipPlaybackActive) return
    if (st.sleepTimer.mode === 'end_of_track') {
      clipPlaybackController?.pause()
      set({ isPlaying: false })
      st.cancelSleepTimer()
      st.showToast(__t("After playing this song, the sleep timer has automatically paused by gently raising the tone arm."))
      return
    }
    if (
      st.sleepTimer.mode === 'end_of_album' &&
      (st.queue.length === 0 || st.queueIndex >= st.queue.length - 1)
    ) {
      clipPlaybackController?.pause()
      set({ isPlaying: false })
      st.cancelSleepTimer()
      st.showToast(__t("This album has been played and the sleep timer has been paused for you."))
      return
    }
    if (st.repeatMode === 'one' && st.currentClip) {
      clipPlaybackController?.seek(0)
      set({ currentTime: 0, isPlaying: true })
      void clipPlaybackController?.play()
      return
    }
    void st.playNext(false)
  },

  enterClipPlaybackIfAvailable: () => {
    const state = get()
    const clip = state.currentClip
    const track = state.currentTrack
    if (!track || !clip || state.clipPlaybackActive) return
    if (state.settings.clipBackgroundEnabled === false) return
    const clock = getExactLyricClock(state.currentTime)
    const rawAudioTime = Math.max(
      0,
      clock.time -
        (state.settings.lyricSyncOffsetSec || 0) -
        (state.streamOffsetSec || 0) -
        (state.lyricOffsetSec || 0)
    )
    // If no album playback has meaningfully begun, start the music video from its
    // very first frame/sound (intros and skits included) instead of skipping ahead.
    const clipTime = rawAudioTime < 0.5 ? 0 : audioTimeToClipTime(clip, rawAudioTime)
    clearClipFadeOutTimer()
    audioEngine?.fadeOutForClip(0.38)
    restoredAudioPending = false
    set({
      clipPlaybackActive: true,
      clipFadingOut: false,
      currentTime: clipTime,
      duration: clip.video_duration_sec || clip.audio_duration_sec || state.duration,
      streamOffsetSec: 0,
      streamNotice: null
    })
    if (!audioEngine?.hasActiveTrack(track.id)) {
      void ensureLibraryAudioReady(track).catch(() => {})
    }
    persistPlaybackSession(get(), true)
  },

  leaveClipPlayback: () => {
    const state = get()
    const clip = state.currentClip
    const track = state.currentTrack
    if (!state.clipPlaybackActive || !clip) return
    const mappedAudioTime = clipTimeToAudioTime(clip, state.currentTime)
    const shouldPlay = state.isPlaying
    restoredAudioPending = false
    const keepVisualFade = state.activeView === 'player'
    clearClipFadeOutTimer()
    set({
      clipPlaybackActive: false,
      clipFadingOut: keepVisualFade,
      currentTime: mappedAudioTime,
      duration: track?.duration || mappedAudioTime
    })
    if (keepVisualFade) {
      clipFadeOutTimer = setTimeout(() => {
        clipFadeOutTimer = null
        useAppStore.setState({ clipFadingOut: false })
      }, 430)
    }
    persistPlaybackSession(get(), true)
    if (track) {
      void resumeLibraryAudioForTrack(track, mappedAudioTime, shouldPlay, 0.38)
    }
  },

  fallbackFromClipError: () => {
    const state = get()
    const clip = state.currentClip
    const track = state.currentTrack
    if (!state.clipPlaybackActive || !clip || !track) return
    const mappedAudioTime = clipTimeToAudioTime(clip, state.currentTime)
    const shouldPlay = state.isPlaying
    clearClipFadeOutTimer()
    set({
      clipPlaybackActive: false,
      clipFadingOut: false,
      currentClip: null,
      currentTime: mappedAudioTime,
      duration: track.duration || mappedAudioTime
    })
    state.showToast(__t("Video cannot be decoded, audio track playback has been resumed"))
    void resumeLibraryAudioForTrack(track, mappedAudioTime, shouldPlay, 0.2)
  },

  setVolume: (vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol))
    volumeUserSet = true
    audioEngine?.setVolume(clamped)
    set({ volume: clamped })
    persistPlaybackSession(get(), true)
  },

  reorderQueue: (fromIndex: number, toIndex: number) => {
    const st = get()
    const moved = reorderQueueList(st.queue, st.queueIndex, fromIndex, toIndex)
    if (!moved) return
    set({ queue: moved.queue, queueIndex: moved.queueIndex })
    persistPlaybackSession(get(), true)
  },

  removeFromQueue: (index) => {
    const st = get()
    const { queue, queueIndex, currentTrack } = st
    if (index < 0 || index >= queue.length) return null
    const removed = queue[index]
    const nextQueue = queue.filter((_, i) => i !== index)
    const wasCurrent =
      queueIndex === index ||
      Boolean(
        currentTrack &&
          currentTrack.id === removed.id &&
          currentTrack.source === removed.source
      )

    if (nextQueue.length === 0) {
      if (autoSkipTimer) {
        clearTimeout(autoSkipTimer)
        autoSkipTimer = null
      }
      clearClipFadeOutTimer()
      if (bufferingDebounceTimer) {
        clearTimeout(bufferingDebounceTimer)
        bufferingDebounceTimer = null
      }
      prefetchedNextPlan = null
      nearEndPrefetchKey = ''
      try {
        audioEngine?.stopForTrackSwitch(false)
      } catch {
        // ignore
      }
      audioEngine?.pause()
      restoredAudioPending = false
      set({
        queue: [],
        queueIndex: -1,
        currentTrack: null,
        lyricsPanelOpen: false,
        isPlaying: false,
        isFlippingSide: false,
        flipTargetSide: null,
        playbackStatus: 'idle',
        playbackError: null,
        currentTime: 0,
        duration: 0,
        clipPlaybackActive: false,
        clipFadingOut: false,
        currentClip: null
      })
      persistPlaybackSession(get(), true)
      syncMiniSnapshot(get(), true)
      return removed
    }

    if (wasCurrent) {
      const nextIndex = Math.min(index, nextQueue.length - 1)
      set({ queue: nextQueue, queueIndex: nextIndex })
      void get().playTrackList(
        nextQueue,
        nextIndex,
        false,
        get().crossAlbumHop || get().guessRadioMode
      )
      return removed
    }

    let nextIndex = queueIndex
    if (queueIndex < 0) nextIndex = -1
    else if (index < queueIndex) nextIndex = queueIndex - 1
    set({ queue: nextQueue, queueIndex: nextIndex })
    persistPlaybackSession(get(), true)
    return removed
  },

  removeQueueTrackAt: (index) => {
    const st = get()
    const wasCurrent =
      st.queueIndex === index ||
      Boolean(
        st.currentTrack &&
          st.queue[index] &&
          st.currentTrack.id === st.queue[index].id &&
          st.currentTrack.source === st.queue[index].source
      )
    const removed = get().removeFromQueue(index)
    if (!removed) return
    const nextTrack = get().currentTrack
    const text =
      wasCurrent && nextTrack && !(nextTrack.id === removed.id && nextTrack.source === removed.source)
        ? __tTpl("Removed \"{0}\". Now playing \"{1}\"", [removed.title, nextTrack.title])
        : __tTpl("Removed \"{0}\" from the queue", [removed.title])
    get().showToast(text, {
      label: __t("Undo"),
      onClick: () => get().restoreQueueTrack(removed, index)
    })
  },

  restoreQueueTrack: (track, index) => {
    const st = get()
    if (st.queue.some((t) => t.id === track.id && t.source === track.source)) return
    const nextQueue = [...st.queue]
    const insertAt = Math.max(0, Math.min(nextQueue.length, index))
    nextQueue.splice(insertAt, 0, track)
    let nextIndex = st.queueIndex
    if (st.queue.length === 0 || nextIndex < 0) {
      nextIndex = insertAt
    } else if (insertAt <= nextIndex) {
      nextIndex = nextIndex + 1
    }
    set({ queue: nextQueue, queueIndex: nextIndex })
    persistPlaybackSession(get(), true)
  },

  retryCurrentTrack: async () => {
    const st = get()
    const track = st.currentTrack
    if (!track) return
    const resumeAt = st.currentTime
    const queue = st.queue.length > 0 ? st.queue : [track]
    const idx = Math.max(0, Math.min(queue.length - 1, st.queueIndex >= 0 ? st.queueIndex : 0))
    pendingResumeSec = resumeAt > 1 ? resumeAt : null
    await st.playTrackList(queue, idx, false, st.crossAlbumHop || st.guessRadioMode)
    if (pendingResumeSec !== null) pendingResumeSec = null
  },

  toggleShuffle: () => {
    set((s) => ({ shuffle: !s.shuffle }))
    persistPlaybackSession(get(), true)
  },

  cycleRepeatMode: () => {
    const order: RepeatMode[] = ['all', 'one', 'off']
    set((s) => ({ repeatMode: order[(order.indexOf(s.repeatMode) + 1) % order.length] }))
    persistPlaybackSession(get(), true)
  },

  adjustLyricOffset: (deltaSec: number) => {
    const { currentTrack, lyricOffsetSec } = get()
    const next = Math.max(-15, Math.min(15, Math.round((lyricOffsetSec + deltaSec) * 100) / 100))
    set({ lyricOffsetSec: next })
    saveTrackLyricOffset(currentTrack, next)
    syncDesktopLyricsSnapshot(get(), true)
  },

  resetLyricOffset: () => {
    const { currentTrack } = get()
    set({ lyricOffsetSec: 0 })
    saveTrackLyricOffset(currentTrack, 0)
    syncDesktopLyricsSnapshot(get(), true)
  },

  cyclePlaybackMode: () => {
    set((s) => {
      if (s.shuffle) {
        return { shuffle: false, repeatMode: 'all' }
      }
      if (s.repeatMode === 'all') {
        return { shuffle: false, repeatMode: 'one' }
      }
      if (s.repeatMode === 'one') {
        return { shuffle: true, repeatMode: 'all' }
      }
      return { shuffle: false, repeatMode: 'all' }
    })
    persistPlaybackSession(get(), true)
  },

  toggleLikeTrack: async (track: Track) => {
    if (!window.vinylAPI) return
    const key = favoriteTrackKey(track)
    const targetFavorite = !get().favoriteKeys.has(key)

    const applyFavorite = (favorite: boolean) => {
      set((s) => {
        const favoriteKeys = new Set(s.favoriteKeys)
        if (favorite) favoriteKeys.add(key)
        else favoriteKeys.delete(key)
        const delta = favorite ? 1 : -1
        const spaces = { ...s.spaces }
        for (const spaceKey of Object.keys(spaces) as LibrarySource[]) {
          const sp = spaces[spaceKey]
          if (!sp) continue
          spaces[spaceKey] = {
            ...sp,
            playlists: sp.playlists.map((p) =>
              p.id === FAVORITES_PLAYLIST_ID
                ? { ...p, trackCount: Math.max(0, p.trackCount + delta) }
                : p
            )
          }
        }
        let selectedPlaylistTracks = s.selectedPlaylistTracks
        let selectedPlaylist = s.selectedPlaylist
        if (s.selectedPlaylist?.isFavoritesPlaylist) {
          if (favorite) {
            const exists = selectedPlaylistTracks.some(
              (t) => t.source === track.source && t.id === track.id
            )
            selectedPlaylistTracks = exists ? selectedPlaylistTracks : [...selectedPlaylistTracks, track]
          } else {
            selectedPlaylistTracks = selectedPlaylistTracks.filter(
              (t) => !(t.source === track.source && t.id === track.id)
            )
          }
          selectedPlaylist = { ...s.selectedPlaylist, trackCount: selectedPlaylistTracks.length }
        }
        return {
          favoriteKeys,
          spaces,
          selectedPlaylistTracks,
          selectedPlaylist
        }
      })
    }

    applyFavorite(targetFavorite)
    try {
      if (targetFavorite) {
        const res = await window.vinylAPI.addTrackToVinylPlaylist(FAVORITES_PLAYLIST_ID, track)
        if (!res.ok) {
          applyFavorite(false)
          get().showToast(res.message || __t("Failed to add to Favorites"))
          return
        }
        get().showToast(res.alreadyExists ? __t("Already in Favorites") : __t("Added to Favorites"))
      } else {
        const res = await window.vinylAPI.removeTrackFromVinylPlaylist(
          FAVORITES_PLAYLIST_ID,
          track.source,
          track.id
        )
        if (!res.ok) {
          applyFavorite(true)
          get().showToast(res.message || __t("Failed to update Favorites"))
          return
        }
        get().showToast(__t("Removed from Favorites"))
      }
      await get().refreshNativePlaylistsLocal()
    } catch {
      applyFavorite(!targetFavorite)
      get().showToast(__t("Failed to update Favorites"))
    }
  },

  addToWall: async (track: Track) => {
    if (!window.vinylAPI) return
    const key = favoriteTrackKey(track)
    if (get().wallKeys.has(key)) return
    const res = await window.vinylAPI.addWallTrack(track).catch(() => ({ ok: false, added: false }))
    if (!res.ok) return
    set((s) => {
      const wallKeys = new Set(s.wallKeys)
      wallKeys.add(key)
      const exists = s.wallTracks.some((t) => favoriteTrackKey(t) === key)
      return {
        wallKeys,
        wallTracks: exists ? s.wallTracks : [...s.wallTracks, track]
      }
    })
    if (res.added) get().showToast(__tTpl("Added to wall: \"{0}\"", [track.title]))
  },

  removeFromWall: async (track: Track) => {
    if (!window.vinylAPI) return
    const key = favoriteTrackKey(track)
    if (!get().wallKeys.has(key)) return
    await window.vinylAPI.removeWallTrack(track.source, track.id).catch(() => null)
    set((s) => {
      const wallKeys = new Set(s.wallKeys)
      wallKeys.delete(key)
      return {
        wallKeys,
        wallTracks: s.wallTracks.filter((t) => favoriteTrackKey(t) !== key)
      }
    })
    get().showToast(__tTpl("Removed from wall: \"{0}\"", [track.title]))
  },

  toggleWallTrack: async (track: Track) => {
    if (get().wallKeys.has(favoriteTrackKey(track))) await get().removeFromWall(track)
    else await get().addToWall(track)
  },

  toggleCollectAlbum: async (album: Album) => {
    if (!window.vinylAPI) return
    const key = albumRefKey(album.source, album.id)
    if (albumCollectBusy.has(key)) return
    const prevSaved = get().savedAlbumKeys.has(key)
    const targetSaved = !prevSaved
    albumCollectBusy.add(key)

    const applySaved = (saved: boolean, hydrated?: Album | null) => {
      set((s) => {
        const savedAlbumKeys = new Set(s.savedAlbumKeys)
        if (saved) savedAlbumKeys.add(key)
        else savedAlbumKeys.delete(key)

        const selectedAlbum =
          s.selectedAlbum && albumRefKey(s.selectedAlbum.source, s.selectedAlbum.id) === key
            ? {
                ...s.selectedAlbum,
                isExplicitlyCollected: saved,
                ...(saved && hydrated?.tracks?.length
                  ? {
                      tracks: hydrated.tracks,
                      tracklistComplete: hydrated.tracklistComplete,
                      trackCount: hydrated.trackCount,
                      isSingle: hydrated.isSingle ?? s.selectedAlbum.isSingle,
                      coverUrl: hydrated.coverUrl ?? s.selectedAlbum.coverUrl,
                      year: hydrated.year ?? s.selectedAlbum.year
                    }
                  : {})
              }
            : s.selectedAlbum

        const searchResult = s.searchResult
          ? {
              ...s.searchResult,
              albums: s.searchResult.albums.map((a) =>
                albumRefKey(a.source, a.id) === key
                  ? { ...a, isExplicitlyCollected: saved }
                  : a
              )
            }
          : null

        return { savedAlbumKeys, selectedAlbum, searchResult }
      })
    }

    applySaved(targetSaved)
    try {
      const res = await window.vinylAPI.toggleCollectAlbum(album, targetSaved)
      if (!res.ok) {
        applySaved(prevSaved)
        get().showToast(
          res.message ||
            __t(targetSaved ? "Failed to add album to library" : "Failed to update library")
        )
        return
      }
      applySaved(res.collected, res.album ?? null)
      get().showToast(res.message || __t(res.collected ? "Added to library" : "Removed from library"))
      // Refresh loaded album shelves so Albums/Singles counts and order update.
      const st = get()
      const targets = new Set<LibrarySource>()
      if (st.spaces[album.source]?.loaded) targets.add(album.source)
      if (st.spaces.all?.loaded) targets.add('all')
      if (targets.size === 0 && st.spaces[st.activeSource]?.loaded) targets.add(st.activeSource)
      if (targets.size > 0) {
        void Promise.all(Array.from(targets).map((src) => get().refreshSource(src)))
      }
    } catch {
      applySaved(prevSaved)
      get().showToast(__t("Failed to update library"))
    } finally {
      albumCollectBusy.delete(key)
    }
  },

  openPlaylistPicker: (track: Track) => {
    set({ playlistPickerTrack: track })
    if (!window.vinylAPI) return
    const sp = get().spaces[track.source]
    // Always refresh so Vinyl-owned and newly edited provider playlists are current.
    if (!sp || sp.playlists.length === 0 || get().activeSource === 'all') {
      void window.vinylAPI
        .getPlaylists(track.source)
        .then((playlists) => {
          set((s) => ({
            spaces: {
              ...s.spaces,
              [track.source]: {
                ...s.spaces[track.source],
                playlists
              }
            }
          }))
        })
        .catch(() => {})
    }
  },

  closePlaylistPicker: () => {
    set({ playlistPickerTrack: null })
  },

  syncNativePlaylistsToSpaces: (native: Playlist[]) => {
    const fav = native.find((p) => p.isFavoritesPlaylist) ?? null
    set((s) => {
      const next = { ...s.spaces }
      for (const key of Object.keys(next) as LibrarySource[]) {
        const sp = next[key]
        if (!sp) continue
        const providerOnly = (sp.playlists ?? []).filter((p) => !p.isVinylPlaylist && !p.isFavoritesPlaylist)
        // Preserve favorites first; keep provider order as returned by the source.
        const merged = [...native, ...providerOnly]
        next[key] = { ...sp, playlists: merged }
      }
      const sel = s.selectedPlaylist
      const updatedSel =
        sel?.isVinylPlaylist
          ? native.find((p) => p.id === sel.id) ?? sel
          : sel
      const favoriteKeys = fav ? s.favoriteKeys : s.favoriteKeys
      return {
        spaces: next,
        selectedPlaylist: updatedSel,
        favoriteKeys
      }
    })
  },

  refreshNativePlaylistsLocal: async () => {
    if (!window.vinylAPI) return
    const native = await window.vinylAPI.listVinylPlaylists().catch(() => null)
    if (native) get().syncNativePlaylistsToSpaces(native)
  },

  refreshPlaylistCaches: async () => {
    if (!window.vinylAPI) return
    // Native playlists are local and immediate. Provider lists refresh independently.
    await get().refreshNativePlaylistsLocal()
    const st = get()
    const keys = (Object.keys(st.spaces) as LibrarySource[]).filter(
      (k) => st.spaces[k].loaded || k === st.activeSource
    )
    const results = await Promise.all(
      keys.map(async (k) => ({ key: k, playlists: await window.vinylAPI!.getPlaylists(k, true).catch(() => null) }))
    )
    set((s) => {
      const next = { ...s.spaces }
      for (const r of results) {
        if (r.playlists) next[r.key] = { ...next[r.key], playlists: r.playlists }
      }
      return { spaces: next }
    })
  },

  addTrackToPlaylist: async (playlist: Playlist, track: Track): Promise<PlaylistMutationResult> => {
    if (!window.vinylAPI) {
      return { ok: false, synced: false, message: __t("Interface not ready") }
    }
    try {
      const res = await window.vinylAPI.addTrackToPlaylist(playlist, track)
      if (!res.ok) {
        get().showToast(res.message || __t("Failed to add to playlist"))
        return res
      }
      if (!res.alreadyExists) {
        if (playlist.isVinylPlaylist) {
          set((s) => {
            const next = { ...s.spaces }
            for (const key of Object.keys(next) as LibrarySource[]) {
              const sp = next[key]
              if (!sp) continue
              next[key] = {
                ...sp,
                playlists: sp.playlists.map((p) =>
                  p.id === playlist.id ? { ...p, trackCount: p.trackCount + 1 } : p
                )
              }
            }
            const fav = playlist.isFavoritesPlaylist
              ? new Set([...s.favoriteKeys, favoriteTrackKey(track)])
              : s.favoriteKeys
            return {
              spaces: next,
              favoriteKeys: fav,
              selectedPlaylist:
                s.selectedPlaylist?.id === playlist.id && s.selectedPlaylist.source === playlist.source
                  ? { ...s.selectedPlaylist, trackCount: s.selectedPlaylist.trackCount + 1 }
                  : s.selectedPlaylist
            }
          })
        } else {
          await get().refreshPlaylistCaches()
        }
      } else if (playlist.isFavoritesPlaylist) {
        set((s) => ({ favoriteKeys: new Set([...s.favoriteKeys, favoriteTrackKey(track)]) }))
      }
      // If added to the "Liked" playlist, also reflect liked state immediately on UI
      if (playlist.isLikedPlaylist) {
        set((s) => ({
          currentTrack:
            s.currentTrack?.id === track.id && s.currentTrack?.source === track.source
              ? { ...s.currentTrack, liked: true }
              : s.currentTrack,
          queue: s.queue.map((t) =>
            t.id === track.id && t.source === track.source ? { ...t, liked: true } : t
          )
        }))
      }
      if (res.message) get().showToast(res.message)
      return res
    } catch {
      const errRes: PlaylistMutationResult = {
        ok: false,
        synced: false,
        message: __t("Failed to add to playlist, please try again later")
      }
      get().showToast(errRes.message!)
      return errRes
    }
  },

  createVinylPlaylist: async (title: string, trackToAdd?: Track | null): Promise<Playlist | null> => {
    if (!window.vinylAPI) return null
    try {
      const created = await window.vinylAPI.createVinylPlaylist(title, trackToAdd ?? null)
      await get().refreshNativePlaylistsLocal()
      return created
    } catch {
      get().showToast(__t("Failed to create playlist, please try again later"))
      return null
    }
  },

  openPlaylistTracksPicker: (playlist: Playlist) => {
    set({ playlistTracksTarget: playlist })
  },

  closePlaylistTracksPicker: () => {
    set({ playlistTracksTarget: null })
  },

  addTrackToSelectedPlaylist: async (track: Track): Promise<boolean> => {
    const playlist = get().selectedPlaylist
    if (!playlist) return false
    const res = await get().addTrackToPlaylist(playlist, track)
    if (!res.ok) return false
    if (window.vinylAPI) {
      const fresh = playlist.isVinylPlaylist
        ? await window.vinylAPI.getVinylPlaylistTracks(playlist.id).catch(() => null)
        : await window.vinylAPI
            .getPlaylistTracks(playlist.source, playlist.id)
            .catch(() => null)
      if (fresh) {
        set((s) => ({
          selectedPlaylistTracks: fresh,
          selectedPlaylist: { ...playlist, trackCount: fresh.length },
          selectedPlaylistLoading: false,
          favoriteKeys: playlist.isFavoritesPlaylist
            ? new Set([...s.favoriteKeys, favoriteTrackKey(track)])
            : s.favoriteKeys
        }))
      }
    }
    if (playlist.isVinylPlaylist) await get().refreshNativePlaylistsLocal()
    return true
  },

  removeTrackFromSelectedPlaylist: async (track: Track): Promise<boolean> => {
    const playlist = get().selectedPlaylist
    if (!playlist || !window.vinylAPI) return false
    const res = await window.vinylAPI.removeTrackFromPlaylist(playlist, track)
    if (!res.ok) {
      get().showToast(res.message || __t("Failed to update playlist"))
      return false
    }
    const fresh = playlist.isVinylPlaylist
      ? await window.vinylAPI.getVinylPlaylistTracks(playlist.id).catch(() => null)
      : await window.vinylAPI.getPlaylistTracks(playlist.source, playlist.id).catch(() => null)
    if (fresh) {
      set((s) => ({
        selectedPlaylistTracks: fresh,
        selectedPlaylist: { ...playlist, trackCount: fresh.length },
        selectedPlaylistLoading: false,
        favoriteKeys: playlist.isFavoritesPlaylist
          ? new Set(fresh.map((t) => favoriteTrackKey(t)))
          : s.favoriteKeys
      }))
    }
    if (playlist.isVinylPlaylist) {
      await get().refreshNativePlaylistsLocal()
    } else {
      await get().refreshPlaylistCaches()
    }
    return true
  },

  moveTrackInSelectedPlaylist: async (track: Track, direction: -1 | 1): Promise<boolean> => {
    const playlist = get().selectedPlaylist
    if (!playlist || !window.vinylAPI) return false
    const res = await window.vinylAPI.moveTrackInPlaylist(playlist, track, direction)
    if (!res.ok) {
      get().showToast(res.message || __t("Failed to update playlist"))
      return false
    }
    const fresh = playlist.isVinylPlaylist
      ? await window.vinylAPI.getVinylPlaylistTracks(playlist.id).catch(() => null)
      : await window.vinylAPI.getPlaylistTracks(playlist.source, playlist.id).catch(() => null)
    if (fresh) set({ selectedPlaylistTracks: fresh })
    return true
  },

  renameSelectedPlaylist: async (title: string): Promise<boolean> => {
    const playlist = get().selectedPlaylist
    if (!playlist || !window.vinylAPI) return false
    const res = await window.vinylAPI.renamePlaylist(playlist, title)
    if (!res.ok) {
      get().showToast(res.message || __t("Failed to rename playlist"))
      return false
    }
    const clean = title.trim()
    set({ selectedPlaylist: { ...playlist, title: clean } })
    if (playlist.isVinylPlaylist) await get().refreshNativePlaylistsLocal()
    else await get().refreshPlaylistCaches()
    return true
  },

  deleteSelectedPlaylist: async (): Promise<boolean> => {
    const playlist = get().selectedPlaylist
    if (!playlist || !window.vinylAPI) return false
    if (playlist.isFavoritesPlaylist) {
      get().showToast(__t("Favorites cannot be deleted"))
      return false
    }
    const res = await window.vinylAPI.deletePlaylist(playlist)
    if (!res.ok) {
      get().showToast(res.message || __t("Failed to delete playlist"))
      return false
    }
    if (playlist.isVinylPlaylist) await get().refreshNativePlaylistsLocal()
    else await get().refreshPlaylistCaches()
    set({ selectedPlaylist: null, selectedPlaylistTracks: [], selectedPlaylistLoading: false })
    get().goToShelf()
    return true
  },

  setSelectedPlaylistCover: async (): Promise<boolean> => {
    const playlist = get().selectedPlaylist
    if (!playlist || !playlist.isVinylPlaylist || !window.vinylAPI?.setVinylPlaylistCover) return false
    const updated = await window.vinylAPI.setVinylPlaylistCover(playlist.id).catch(() => null)
    if (!updated) return false
    set({ selectedPlaylist: { ...playlist, ...updated } })
    await get().refreshNativePlaylistsLocal()
    return true
  },

  removeSelectedPlaylistCover: async (): Promise<boolean> => {
    const playlist = get().selectedPlaylist
    if (!playlist || !playlist.isVinylPlaylist || !window.vinylAPI?.removeVinylPlaylistCover) return false
    const updated = await window.vinylAPI.removeVinylPlaylistCover(playlist.id).catch(() => null)
    if (!updated) return false
    set({ selectedPlaylist: { ...playlist, ...updated } })
    await get().refreshNativePlaylistsLocal()
    return true
  },

  setSelectedPlaylistDescription: async (description: string): Promise<boolean> => {
    const playlist = get().selectedPlaylist
    if (!playlist || !playlist.isVinylPlaylist || !window.vinylAPI?.setVinylPlaylistDescription) return false
    const updated = await window.vinylAPI
      .setVinylPlaylistDescription(playlist.id, description)
      .catch(() => null)
    if (!updated) return false
    set({ selectedPlaylist: { ...playlist, ...updated } })
    await get().refreshNativePlaylistsLocal()
    return true
  },

  copySelectedPlaylistToVinyl: async (): Promise<boolean> => {
    const playlist = get().selectedPlaylist
    if (!playlist || !window.vinylAPI) return false
    const copy = await window.vinylAPI
      .copyPlaylistToVinyl(playlist, get().selectedPlaylistTracks)
      .catch(() => null)
    if (!copy) {
      get().showToast(__t("Failed to copy playlist"))
      return false
    }
    await get().refreshNativePlaylistsLocal()
    get().showToast(__tTpl("Playlist copied to Vinyl: {0}", [copy.title]))
    return true
  },

  refreshHiddenItems: async () => {
    if (!window.vinylAPI) return
    const items = await window.vinylAPI.getHiddenItems().catch(() => [])
    set({ hiddenItems: items })
  },

  hideAlbumFromLibrary: async (album: Album) => {
    if (!window.vinylAPI) return
    try {
      const savedKey = albumRefKey(album.source, album.id)
      if (get().savedAlbumKeys.has(savedKey)) {
        await window.vinylAPI.toggleCollectAlbum(album, false).catch(() => null)
        set((s) => {
          if (!s.savedAlbumKeys.has(savedKey)) return {}
          const savedAlbumKeys = new Set(s.savedAlbumKeys)
          savedAlbumKeys.delete(savedKey)
          return { savedAlbumKeys }
        })
      }
      const res = await window.vinylAPI.hideAlbum(album)
      const norm = (v: string) => v.toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
      const key = `${norm(album.artist)}::${norm(album.title)}`
      const sameRelease = (a: Album) =>
        a.id === album.id && a.source === album.source ? true : `${norm(a.artist)}::${norm(a.title)}` === key
      set((s) => {
        const spaces = { ...s.spaces }
        for (const k of Object.keys(spaces) as LibrarySource[]) {
          const sp = spaces[k]
          if (!sp.shelf) continue
          const visibleAlbums = sp.shelf.visibleAlbums.filter((a) => !sameRelease(a))
          const hiddenAlbums = sp.shelf.hiddenAlbums.filter((a) => !sameRelease(a))
          const singles = (sp.shelf.singles ?? []).filter((a) => !sameRelease(a))
          if (
            visibleAlbums.length === sp.shelf.visibleAlbums.length &&
            singles.length === (sp.shelf.singles ?? []).length &&
            hiddenAlbums.length === sp.shelf.hiddenAlbums.length
          ) {
            continue
          }
          spaces[k] = {
            ...sp,
            shelf: {
              ...sp.shelf,
              visibleAlbums,
              hiddenAlbums,
              singles,
              totalCount: visibleAlbums.length + hiddenAlbums.length,
              maxDefaultCount: visibleAlbums.length + hiddenAlbums.length
            }
          }
        }
        const closing = Boolean(
          s.activeView === 'albumDetail' && s.selectedAlbum && sameRelease(s.selectedAlbum)
        )
        return {
          spaces,
          selectedAlbum: s.selectedAlbum && sameRelease(s.selectedAlbum) ? null : s.selectedAlbum,
          ...(closing
            ? { activeView: 'shelf' as ActiveView, viewStack: [], previousView: 'shelf' as ActiveView }
            : {})
        }
      })
      await get().refreshHiddenItems()
      get().showToast(__t("Album removed from library"), {
        label: __t("Undo"),
        onClick: () => void get().restoreHiddenItem(res.key)
      })
    } catch {
      get().showToast(__t("Failed to remove album from library"))
    }
  },

  hidePlaylistFromLibrary: async (playlist: Playlist) => {
    if (!window.vinylAPI || playlist.isVinylPlaylist) return
    try {
      const res = await window.vinylAPI.hidePlaylist(playlist)
      set((s) => {
        const spaces = { ...s.spaces }
        for (const k of Object.keys(spaces) as LibrarySource[]) {
          const sp = spaces[k]
          if (!sp.playlists.some((p) => p.source === playlist.source && p.id === playlist.id)) continue
          spaces[k] = {
            ...sp,
            playlists: sp.playlists.filter(
              (p) => !(p.source === playlist.source && p.id === playlist.id)
            )
          }
        }
        const closingPlaylist = Boolean(
          s.activeView === 'playlistDetail' &&
            s.selectedPlaylist?.source === playlist.source &&
            s.selectedPlaylist?.id === playlist.id
        )
        return {
          spaces,
          selectedPlaylist:
            s.selectedPlaylist?.source === playlist.source && s.selectedPlaylist?.id === playlist.id
              ? null
              : s.selectedPlaylist,
          ...(closingPlaylist
            ? { activeView: 'shelf' as ActiveView, viewStack: [], previousView: 'shelf' as ActiveView }
            : {})
        }
      })
      await get().refreshHiddenItems()
      get().showToast(__t("Playlist hidden from library"), {
        label: __t("Undo"),
        onClick: () => void get().restoreHiddenItem(res.key)
      })
    } catch {
      get().showToast(__t("Failed to hide playlist"))
    }
  },

  restoreHiddenItem: async (key: string) => {
    if (!window.vinylAPI) return
    await window.vinylAPI.restoreHiddenItem(key).catch(() => null)
    await get().refreshHiddenItems()
    const st = get()
    const targets = new Set<LibrarySource>([st.activeSource])
    for (const src of ['all', 'local', 'yandex', 'youtube', 'spotify', 'soundcloud', 'vk', 'custom'] as LibrarySource[]) {
      if (st.spaces[src]?.loaded) targets.add(src)
    }
    await Promise.all(Array.from(targets).map((src) => get().refreshSource(src)))
  },

  setSourceEnabled: async (source: MusicSource, enabled: boolean): Promise<boolean> => {
    if (!window.vinylAPI) return false
    const st = get()
    const disabled = new Set<MusicSource>(st.settings.disabledSources ?? [])
    const profileSources: MusicSource[] = ['yandex', 'youtube', 'spotify', 'soundcloud', 'vk']
    if (enabled) {
      if (profileSources.includes(source)) {
        const slots = await window.vinylAPI.getProfileSlots().catch(() => null)
        if (slots && slots.used >= slots.max && disabled.has(source) === false) {
          // already enabled; nothing to do
        } else if (slots && slots.used >= slots.max) {
          get().showToast(__t("All 5 online profile slots are already connected"))
          return false
        }
      }
      disabled.delete(source)
    } else {
      disabled.add(source)
    }
    await get().updateSettings({ disabledSources: Array.from(disabled) })
    const after = get()
    const disabledAfter = new Set<MusicSource>(after.settings.disabledSources ?? [])
    // Determine a valid fallback if the active space was just disabled.
    const remaining: MusicSource[] = [
      ...ALL_ONLINE_SOURCES.filter(
        (src) => Boolean(after.authStatuses[src]?.loggedIn) && !disabledAfter.has(src)
      ),
      ...(after.localFolders.length > 0 && !disabledAfter.has('local') ? (['local'] as MusicSource[]) : [])
    ]
    const fallback: LibrarySource =
      remaining.length >= 2 ? 'all' : remaining[0] ?? 'local'
    if (!enabled && after.activeSource === source) {
      await get().updateSettings({ lastSource: fallback })
      set({ activeSource: fallback, activeView: 'shelf', selectedAlbum: null, selectedPlaylist: null })
      await get().refreshSource(fallback)
    } else {
      const target = after.activeSource === 'all' ? 'all' : enabled ? 'all' : after.activeSource
      const targets = new Set<LibrarySource>([target])
      if (after.spaces.all?.loaded) targets.add('all')
      if (enabled && after.spaces[source]?.loaded) targets.add(source)
      await Promise.all(Array.from(targets).map((src) => get().refreshSource(src)))
    }
    void get().refreshAuthStatuses()
    return true
  },

  setShowOnboarding: (open: boolean) => {
    set({ showOnboarding: open })
  },

  finishOnboarding: async () => {
    const st = get()
    const disabled = new Set(st.settings.disabledSources ?? [])
    const connected: MusicSource[] = [
      ...ALL_ONLINE_SOURCES.filter((src) => Boolean(st.authStatuses[src]?.loggedIn) && !disabled.has(src)),
      ...(st.localFolders.length > 0 && !disabled.has('local') ? (['local'] as MusicSource[]) : [])
    ]
    const target: LibrarySource = connected.length >= 2 ? 'all' : connected[0] ?? 'local'
    await get().updateSettings({
      onboardingVersion: 2,
      onboardingStep: 0,
      hasCompletedOnboarding: true,
      lastSource: target
    })
    set({ showOnboarding: false, activeSource: target, activeView: 'shelf' })
    const space = get().spaces[target]
    if (!space?.loaded) {
      await get().refreshSource(target)
    } else {
      // Everything was already preloaded behind onboarding; refresh silently.
      void get().refreshSource(target)
    }
  },

  replayOnboarding: async () => {
    await get().updateSettings({
      onboardingVersion: 0,
      onboardingStep: 0,
      hasCompletedOnboarding: false
    })
    set({ showOnboarding: true, showSettings: false })
  },

  createPlaylistForSource: async (
    source: MusicSource,
    title: string,
    trackToAdd?: Track | null
  ): Promise<CreatePlaylistResult> => {
    if (!window.vinylAPI) {
      return { ok: false, message: __t("Interface not ready") }
    }
    try {
      const res = await window.vinylAPI.createPlaylist(source, title)
      if (!res.ok) {
        get().showToast(res.message || __t("Failed to create playlist"))
        return res
      }
      let created = res.playlist
      // Refresh source playlists so new playlist is persisted in store
      const refreshed = await window.vinylAPI.getPlaylists(source, true).catch(() => null)
      if (refreshed && refreshed.length > 0) {
        set((s) => ({
          spaces: {
            ...s.spaces,
            [source]: {
              ...s.spaces[source],
              playlists: refreshed
            }
          }
        }))
        if (!created) {
          created = refreshed.find((p) => p.title === title.trim() && !p.isLikedPlaylist)
        }
      } else if (created) {
        set((s) => {
          const sp = s.spaces[source]
          return {
            spaces: {
              ...s.spaces,
              [source]: {
                ...sp,
                playlists: [created!, ...sp.playlists.filter((p) => p.id !== created!.id)]
              }
            }
          }
        })
      }

      if (trackToAdd && created) {
        const addRes = await get().addTrackToPlaylist(created, trackToAdd)
        if (addRes.ok) {
          return {
            ok: true,
            playlist: created,
            message: __tTpl("Playlist \"{0}\" has been created and songs added", [created.title])
          }
        }
      } else if (res.message) {
        get().showToast(res.message)
      }
      return { ok: true, playlist: created, message: res.message }
    } catch {
      const errRes: CreatePlaylistResult = { ok: false, message: __t("Failed to create playlist, please try again later") }
      get().showToast(errRes.message!)
      return errRes
    }
  },

  setVinylMaterial: async (vinylMaterial: VinylMaterial) => {
    await get().updateSettings({ vinylMaterial })
    syncMiniSnapshot(get(), true)
  },

  setDeckStyle: async (deckStyle: TurntableDeckStyle) => {
    await get().updateSettings({ deckStyle })
  },

  setAbSideFlipEnabled: async (abSideFlipEnabled: boolean) => {
    await get().updateSettings({ abSideFlipEnabled })
  },

  triggerManualSideFlip: async () => {
    const { queue, queueIndex, playbackOriginTab, shuffle, isFlippingSide } = get()
    if (isFlippingSide) return
    const sideInfo = computeVinylSideInfo(queue, queueIndex, playbackOriginTab, shuffle)
    if (!sideInfo.eligible) {
      get().showToast(__t("The current queue must contain more than 6 sequential albums to support A/B side flipping."))
      return
    }
    const targetSide: 'A' | 'B' = sideInfo.side === 'A' ? 'B' : 'A'
    const targetIdx = targetSide === 'B' ? sideInfo.splitIndex : 0
    if (sideFlipTimer) clearTimeout(sideFlipTimer)
    audioEngine?.pause()
    audioEngine?.playVinylFlipSfx()
    set({ isFlippingSide: true, flipTargetSide: targetSide })
    get().showToast(__tTpl("Flip vinyl record to Side {0}", [targetSide]))
    await new Promise<void>((resolve) => {
      sideFlipTimer = setTimeout(() => {
        sideFlipTimer = null
        resolve()
      }, 900)
    })
    set({ isFlippingSide: false, flipTargetSide: null })
    await get().playTrackList(queue, targetIdx, false, false, { crossfadeSec: 0 })
  },

  updateAudioDsp: async (partial: Partial<AudioDspSettings>) => {
    const current = get().settings.audioDsp ?? DEFAULT_AUDIO_DSP
    const next: AudioDspSettings = {
      ...current,
      ...partial,
      eqBands: partial.eqBands ? normalizeEqBands(partial.eqBands) : normalizeEqBands(current.eqBands),
      customEqPresets: partial.customEqPresets ?? current.customEqPresets ?? []
    }
    audioEngine?.updateDspSettings(next)
    await get().updateSettings({ audioDsp: next })
  },

  selectEqPreset: async (presetId: string) => {
    const current = get().settings.audioDsp ?? DEFAULT_AUDIO_DSP
    const builtin = getBuiltinPresetGains(presetId)
    const custom = (current.customEqPresets ?? []).find((p) => p.id === presetId)
    const gains = builtin ?? custom?.gains ?? current.eqBands
    await get().updateAudioDsp({
      eqEnabled: presetId !== 'flat' ? true : current.eqEnabled,
      eqPresetId: presetId,
      eqBands: normalizeEqBands(gains)
    })
  },

  setEqBandGain: async (bandIndex: number, db: number) => {
    const current = get().settings.audioDsp ?? DEFAULT_AUDIO_DSP
    const nextBands = normalizeEqBands(current.eqBands)
    if (bandIndex < 0 || bandIndex >= nextBands.length) return
    nextBands[bandIndex] = clampEqGain(db)
    await get().updateAudioDsp({
      eqEnabled: true,
      eqPresetId: 'custom',
      eqBands: nextBands
    })
  },

  saveCustomEqPreset: async (name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return
    const current = get().settings.audioDsp ?? DEFAULT_AUDIO_DSP
    const id = `custom_${Date.now()}`
    const nextPresets = [
      ...(current.customEqPresets ?? []),
      { id, name: trimmed, gains: normalizeEqBands(current.eqBands) }
    ]
    await get().updateAudioDsp({
      customEqPresets: nextPresets,
      eqPresetId: id
    })
    get().showToast(__tTpl("Custom equalizer preset '{0}' saved", [trimmed]))
  },

  deleteCustomEqPreset: async (id: string) => {
    const current = get().settings.audioDsp ?? DEFAULT_AUDIO_DSP
    const nextPresets = (current.customEqPresets ?? []).filter((p) => p.id !== id)
    await get().updateAudioDsp({
      customEqPresets: nextPresets,
      eqPresetId: current.eqPresetId === id ? 'custom' : current.eqPresetId
    })
  },

  refreshAudioOutputDevices: async () => {
    const devices = await VinylAudioEngine.listOutputDevices()
    set({ audioOutputDevices: devices })
  },

  setAudioOutputDevice: async (deviceId: string) => {
    const ok = await audioEngine?.setOutputDevice(deviceId)
    await get().updateAudioDsp({ outputDeviceId: deviceId })
    const label =
      get().audioOutputDevices.find((d) => d.deviceId === deviceId)?.label || __t("System default audio output")
    get().showToast(ok === false ? __t("Failed to switch output device, system default has been retained") : __tTpl("Output device switched: {0}", [label]))
  },

  setSleepTimer: (mode: SleepTimerMode, minutes = 30) => {
    if (sleepTimerInterval) {
      clearInterval(sleepTimerInterval)
      sleepTimerInterval = null
    }
    audioEngine?.setSleepFadeMultiplier(1)

    if (mode === 'off') {
      set({ sleepTimer: { mode: 'off', endsAt: null, remainingSec: 0, label: '' } })
      return
    }
    if (mode === 'end_of_track') {
      set({
        sleepTimer: { mode: 'end_of_track', endsAt: null, remainingSec: 0, label: __t("Stop playing this song") }
      })
      get().showToast(__t("The sleep timer has been set: automatically raise the needle to pause after the current track is played."))
      return
    }
    if (mode === 'end_of_album') {
      set({
        sleepTimer: { mode: 'end_of_album', endsAt: null, remainingSec: 0, label: __t("Stop after finishing this article") }
      })
      get().showToast(__t("The sleep timer has been set: automatically raise the needle to pause after the album is played."))
      return
    }

    const totalSec = Math.max(60, Math.round(minutes * 60))
    const endsAt = Date.now() + totalSec * 1000
    set({
      sleepTimer: {
        mode: 'minutes',
        endsAt,
        remainingSec: totalSec,
        label: __tTpl("{0} minutes", [minutes])
      }
    })
    get().showToast(__tTpl("The sleep timer has been started: it will fade out smoothly after {0} minutes and raise the hand to pause.", [minutes]))

    sleepTimerInterval = setInterval(() => {
      const st = get()
      if (st.sleepTimer.mode !== 'minutes' || !st.sleepTimer.endsAt) {
        if (sleepTimerInterval) clearInterval(sleepTimerInterval)
        sleepTimerInterval = null
        return
      }
      const rem = Math.max(0, Math.ceil((st.sleepTimer.endsAt - Date.now()) / 1000))
      const factor = computeSleepFadeFactor(rem, 15)
      audioEngine?.setSleepFadeMultiplier(factor)

      if (rem <= 0) {
        if (sleepTimerInterval) clearInterval(sleepTimerInterval)
        sleepTimerInterval = null
        audioEngine?.pause()
        audioEngine?.setSleepFadeMultiplier(1)
        set({ sleepTimer: { mode: 'off', endsAt: null, remainingSec: 0, label: '' } })
        get().showToast(__t("The sleep timer has ended and the tone arm has been gently raised for you to pause."))
        return
      }

      set({
        sleepTimer: {
          ...st.sleepTimer,
          remainingSec: rem
        }
      })
    }, 1000)
  },

  cancelSleepTimer: () => {
    if (sleepTimerInterval) {
      clearInterval(sleepTimerInterval)
      sleepTimerInterval = null
    }
    audioEngine?.setSleepFadeMultiplier(1)
    set({ sleepTimer: { mode: 'off', endsAt: null, remainingSec: 0, label: '' } })
  },

  toggleDesktopLyrics: async () => {
    if (!window.vinylAPI) return
    const open = await window.vinylAPI.toggleDesktopLyrics()
    set({ isDesktopLyricsOpen: open })
    if (open) {
      syncDesktopLyricsSnapshot(get(), true)
    }
  },

  setDesktopLyricsLocked: async (locked: boolean) => {
    if (!window.vinylAPI) return
    const next = await window.vinylAPI.setDesktopLyricsLocked(locked)
    set({ isDesktopLyricsLocked: next })
    get().showToast(next ? (window.vinylAPI.isMac ? __t("Desktop lyrics are locked and can be unlocked from the menu bar") : __t("Desktop lyrics have locked mouse penetration (can be unlocked from the top bar or tray)")) : __t("Unlocked desktop lyrics"))
  },

  updateDesktopLyricsSettings: async (partial: Partial<DesktopLyricsSettings>) => {
    if (!window.vinylAPI) return
    const saved = await window.vinylAPI.updateDesktopLyricsSettings(partial)
    set((s) => ({
      isDesktopLyricsLocked: Boolean(saved.locked),
      settings: {
        ...s.settings,
        desktopLyrics: saved
      }
    }))
    syncDesktopLyricsSnapshot(get(), true)
  },

  setAudioQuality: async (audioQuality: AudioQuality) => {
    await get().updateSettings({ audioQuality })
    const labels: Record<AudioQuality, string> = {
      standard: __t("Standard sound quality (128k)"),
      high: __t("Extremely high sound quality (320k)"),
      lossless: __t("Lossless audio quality (FLAC)"),
      hires: __t("Hi-Res high resolution")
    }
    get().showToast(__tTpl("Preferred sound quality switched: {0}", [labels[audioQuality]]))
  },

  previewSettings: (partial: Partial<AppSettings>) => {
    set((s) => ({
      settings: {
        ...s.settings,
        ...partial,
        sfx: { ...s.settings.sfx, ...(partial.sfx ?? {}) },
        hotkeys: { ...s.settings.hotkeys, ...(partial.hotkeys ?? {}) }
      }
    }))
  },

  updateSettings: async (partial: Partial<AppSettings>) => {
    const merged: AppSettings = {
      ...get().settings,
      ...partial,
      sfx: { ...get().settings.sfx, ...(partial.sfx ?? {}) },
      audioDsp: {
        ...(get().settings.audioDsp ?? DEFAULT_AUDIO_DSP),
        ...(partial.audioDsp ?? {})
      },
      desktopLyrics: {
        ...(get().settings.desktopLyrics ?? DEFAULT_DESKTOP_LYRICS),
        ...(partial.desktopLyrics ?? {})
      },
      hotkeys: { ...get().settings.hotkeys, ...(partial.hotkeys ?? {}) }
    }
    audioEngine?.updateSfxSettings(merged.sfx)
    if (merged.audioDsp) {
      audioEngine?.updateDspSettings(merged.audioDsp)
    }
    set({ settings: merged })
    if (partial.clipBackgroundEnabled !== undefined) {
      if (merged.clipBackgroundEnabled !== false) {
        get().enterClipPlaybackIfAvailable()
      } else {
        get().leaveClipPlayback()
      }
    }
    if (!window.vinylAPI) return
    const saved = await window.vinylAPI.saveSettings(partial)
    audioEngine?.updateSfxSettings(saved.sfx)
    if (saved.audioDsp) {
      audioEngine?.updateDspSettings(saved.audioDsp)
    }
    set((s) => ({
      settings: {
        ...saved,
        // Preserve any newer in-flight live slider/color value so async disk write never snaps UI backwards
        buttonMaterialLevel: s.settings.buttonMaterialLevel ?? saved.buttonMaterialLevel,
        buttonMaterial: s.settings.buttonMaterial ?? saved.buttonMaterial,
        glassColorMode: s.settings.glassColorMode ?? saved.glassColorMode,
        glassTintColor: s.settings.glassTintColor ?? saved.glassTintColor,
        themeMode: s.settings.themeMode ?? saved.themeMode
      }
    }))
  },

  toggleLyrics: () => set((s) => ({ showLyrics: !s.showLyrics })),
  toggleLyricsPanel: () => {
    if (!get().currentTrack) return
    set((s) => ({ lyricsPanelOpen: !s.lyricsPanelOpen }))
  },
  openLyricsPanel: () => {
    if (get().currentTrack) set({ lyricsPanelOpen: true })
  },
  closeLyricsPanel: () => set({ lyricsPanelOpen: false }),
  openTrackLyrics: async (track: Track) => {
    const state = get()
    const same =
      state.currentTrack?.id === track.id && state.currentTrack?.source === track.source
    if (same) {
      if (state.activeView !== 'player') state.openPlayerView()
      set({ lyricsPanelOpen: true })
      return
    }
    await state.playTrackList([track], 0, true)
    set({ lyricsPanelOpen: true })
  },
  toggleLyricTranslation: async () => {
    const next = !get().settings.showLyricTranslation
    await get().updateSettings({ showLyricTranslation: next })
  },
  setShowQueueDrawer: (open: boolean) => set({ showQueueDrawer: open }),
  setShowSettings: (open: boolean) => set({ showSettings: open }),
  openSourceHub: (tab?: LibrarySource) =>
    set((s) => ({
      showSourceHub: true,
      sourceHubTab: tab ?? s.activeSource,
      trackMenu: null
    })),
  closeSourceHub: () => {
    set({ showSourceHub: false, authModalSource: null })
  },
  setSourceHubTab: (tab: LibrarySource) => set({ sourceHubTab: tab }),
  setAuthModalSource: (source: OnlineSource | null) =>
    set(
      source
        ? { authModalSource: source, showSourceHub: true, sourceHubTab: source }
        : { authModalSource: null, showSourceHub: false }
    ),
  toggleFullscreen: async () => {
    if (!window.vinylAPI || get().isFullscreenTransitioning) return
    set({ isFullscreenTransitioning: true })
    await new Promise((r) => setTimeout(r, 130))
    const next = await window.vinylAPI.toggleFullscreen()
    set({ isFullscreen: next })
    await new Promise((r) => setTimeout(r, 75))
    set({ isFullscreenTransitioning: false })
  }
}))

// The movie clip only owns playback while the full player view is on screen.
// Entering the player switches to the clip's own soundtrack; leaving it maps the
// clip timestamp back to the album track and hands playback back to the library deck.
useAppStore.subscribe((state, previous) => {
  if (state.activeView === previous.activeView) return
  if (state.activeView === 'player') {
    useAppStore.getState().enterClipPlaybackIfAvailable()
  } else if (previous.activeView === 'player') {
    useAppStore.getState().leaveClipPlayback()
  }
})

function trackKey(t: Pick<Track, 'source' | 'id'>): string {
  return `${t.source}::${t.id}`
}

function getNextTrackCandidate(
  st: AppState
): { index: number; track: Track; shuffle: boolean } | null {
  const { queue, queueIndex, shuffle, repeatMode, crossAlbumHop, guessRadioMode } = st
  if (!queue.length || queueIndex < 0 || queueIndex >= queue.length) return null
  if (crossAlbumHop || repeatMode === 'one') return null
  if (shuffle && queue.length > 1) {
    const planned = prefetchedNextPlan
    if (
      planned &&
      planned.queueIndex === queueIndex &&
      planned.queueLength === queue.length &&
      planned.index >= 0 &&
      planned.index < queue.length &&
      planned.index !== queueIndex &&
      trackKey(queue[planned.index]) === planned.trackKey
    ) {
      return { index: planned.index, track: queue[planned.index], shuffle: true }
    }
    let idx = Math.floor(Math.random() * queue.length)
    if (idx === queueIndex) idx = (idx + 1) % queue.length
    if (idx === queueIndex || !queue[idx]) return null
    return { index: idx, track: queue[idx], shuffle: true }
  }
  let idx = queueIndex + 1
  if (idx >= queue.length) {
    if (guessRadioMode) return null
    if (repeatMode === 'all') idx = 0
    else return null
  }
  if (idx === queueIndex || !queue[idx]) return null
  return { index: idx, track: queue[idx], shuffle: false }
}

async function prefetchUpcomingTrack(): Promise<void> {
  if (!window.vinylAPI || !audioEngine) return
  const st = useAppStore.getState()
  if (!st.currentTrack || st.clipPlaybackActive) return
  const currentKey = trackKey(st.currentTrack)
  const candidate = getNextTrackCandidate(st)
  if (!candidate) return
  if (candidate.shuffle) {
    prefetchedNextPlan = {
      queueIndex: st.queueIndex,
      queueLength: st.queue.length,
      index: candidate.index,
      trackKey: trackKey(candidate.track)
    }
  }
  try {
    const res = await window.vinylAPI.prefetchStream(candidate.track, st.settings.audioQuality)
    if (!res?.url) return
    const now = useAppStore.getState()
    if (!now.currentTrack || trackKey(now.currentTrack) !== currentKey) return
    if (now.clipPlaybackActive) return
    const candidateNow = getNextTrackCandidate(now)
    if (!candidateNow || trackKey(candidateNow.track) !== trackKey(candidate.track)) return
    if (candidateNow.shuffle) {
      prefetchedNextPlan = {
        queueIndex: now.queueIndex,
        queueLength: now.queue.length,
        index: candidateNow.index,
        trackKey: trackKey(candidateNow.track)
      }
    }
    audioEngine?.preloadNext(candidate.track, res.url)
  } catch {
    // Prefetching is best-effort; normal playback still resolves on demand.
  }
}

function maybePrefetchNearEnd(st: AppState): void {
  if (!st.currentTrack || !st.isPlaying || st.clipPlaybackActive) return
  if (st.playbackStatus !== 'playing') return
  if (!(st.duration > 0)) return
  const remaining = st.duration - st.currentTime
  if (remaining <= 0 || remaining > 18) return
  const candidate = getNextTrackCandidate(st)
  if (!candidate) return
  const key = `${trackKey(st.currentTrack)}::${st.queueIndex}::${candidate.index}::${trackKey(candidate.track)}`
  if (nearEndPrefetchKey === key) return
  nearEndPrefetchKey = key
  void prefetchUpcomingTrack()
}
