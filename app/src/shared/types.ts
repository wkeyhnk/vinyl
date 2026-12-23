export type MusicSource =
  | 'local'
  | 'yandex'
  | 'youtube'
  | 'spotify'
  | 'soundcloud'
  | 'vk'
  | 'custom'

/** A library space can be a concrete source or the unified "all sources" view. */
export type LibrarySource = MusicSource | 'all'

export type OnlineSource = Exclude<MusicSource, 'local'>

export const ALL_ONLINE_SOURCES: OnlineSource[] = [
  'yandex',
  'youtube',
  'spotify',
  'soundcloud',
  'vk',
  'custom'
]

export type CustomSourceProtocol = 'subsonic' | 'custom-json'

export interface CustomSourceConfig {
  name: string
  protocol: CustomSourceProtocol
  baseUrl: string
  username?: string
  password?: string
  apiKey?: string
  headersJson?: string
}

export type ClockScreensaverVinylMode = 'both' | 'cover' | 'hidden'

export type AudioQuality = 'standard' | 'high' | 'lossless' | 'hires'

export type VinylMaterial =
  | 'tinted'
  | 'splatter'
  | 'classic'
  | 'frosted'
  | 'picture'
  | 'holographic'

export type TurntableDeckStyle = 'none' | 'walnut' | 'aluminum' | 'acrylic'

export type PlayerHardwareMode = 'vinyl' | 'cassette' | 'cd' | 'cinema'

export type SleeveFinish = 'original' | 'foil' | 'vintage' | 'glossy'

export type BackdropStyle =
  | 'liquid'
  | 'prism'
  | 'ripple'
  | 'bokeh'
  | 'louver'
  | 'vinyl_rings'
  | 'ink_gold'
  | 'caustics'
  | 'aurora_veil'
  | 'eclipse_halo'

export type ClockScreensaverStyle =
  | 'frosted'
  | 'hollow'
  | 'double-hollow'
  | 'editorial'
  | 'neon'
  | 'monolith'
  | 'liquid-chrome'
  | 'brushed-gold'
  | 'aurora-prism'
  | 'frosted-crystal'
  | 'porcelain'
  | 'dot-matrix'

export type EqPresetId = 'flat' | 'vinyl_warm' | 'tube' | 'late_night' | 'vocal' | 'live' | 'custom'

export interface CustomEqPreset {
  id: string
  name: string
  gains: number[]
}

export interface AudioDspSettings {
  eqEnabled: boolean
  eqPresetId: string
  eqBands: number[]
  customEqPresets: CustomEqPreset[]
  loudnessNormalization: boolean
  crossfadeEnabled: boolean
  crossfadeDurationSec: number
  crossfadeAlbums: boolean
  outputDeviceId: string
}

export type DesktopLyricsTheme = 'ambient' | 'contrast' | 'warm_gold'

export interface DesktopLyricsSettings {
  fontSize: number
  theme: DesktopLyricsTheme
  showTranslation: boolean
  locked: boolean
}

export type SleepTimerMode = 'off' | 'minutes' | 'end_of_track' | 'end_of_album'

export interface SleepTimerState {
  mode: SleepTimerMode
  endsAt: number | null
  remainingSec: number
  label: string
}

export type ButtonMaterial = 'solid' | 'ceramic' | 'matte' | 'frosted' | 'liquid'
export type ThemeMode = 'dark' | 'light' | 'system'
export type GlassColorMode = 'clear' | 'ambient' | 'tinted'
export type CollageDriftDirection = 'horizontal' | 'vertical'

export type ShelfTab = 'albums' | 'singles' | 'playlists' | 'colorwheel' | 'explore'

export type CollageMode = 'albums' | 'tracks'

export type TrackNoteColor = 'parchment' | 'amber' | 'sky' | 'rose'

export interface TrackNote {
  id: string
  source: MusicSource
  trackId: string
  content: string
  /** Optional playback timestamp in seconds; null means a general whole-track note */
  timestampSec: number | null
  color: TrackNoteColor
  createdAt: number
}

export interface ExploreTasteProfile {
  topArtists: string[]
  topGenres: string[]
  similarArtists: string[]
  summary: string
}

export interface ExploreFeed {
  source: LibrarySource
  generatedAt: number
  dateLabel: string
  /** Guess you like */
  guessYouLike: Track[]
  /** Daily 30 tracks */
  daily30: Track[]
  /** Most played in the last 30 days */
  top30Days: Track[]
  /** Similar-style tracks based on listening taste */
  similarTracks: Track[]
  /** Similar-style playlists based on listening taste */
  similarPlaylists: Playlist[]
  /** Account taste profile */
  tasteProfile: ExploreTasteProfile
}

export type RepeatMode = 'off' | 'all' | 'one'

export interface TrackAvailability {
  source: MusicSource
  track: Track
}

export interface Track {
  id: string
  source: MusicSource
  title: string
  artist: string
  albumId: string
  albumTitle: string
  duration: number // seconds
  trackNo?: number
  year?: number
  genre?: string
  language?: string
  coverUrl?: string
  filePath?: string
  lrcPath?: string
  liked?: boolean
  playCount?: number
  availableQualities?: AudioQuality[]
  /** When merged across sources: every service that has this recording. */
  availability?: TrackAvailability[]
  /** Platform-specific extra metadata */
  extra?: Record<string, string>
}

export interface Album {
  id: string
  source: MusicSource
  title: string
  artist: string
  coverUrl?: string
  year?: number
  releaseDate?: string
  genre?: string
  trackCount: number
  /** Sum of play counts of collected/liked tracks in this album */
  totalPlayCount: number
  /** Number of liked/collected tracks in this album */
  collectedTrackCount: number
  /** Whether explicitly collected by user (not given artificial sort priority) */
  isExplicitlyCollected?: boolean
  /** Release marked as a single by the platform or containing exactly one track. */
  isSingle?: boolean
  /** Merged release from several connected sources. */
  isMerged?: boolean
  /** Sources that contain this release. */
  sources?: MusicSource[]
  /** True when the track list is the complete release rather than a liked/library subset. */
  tracklistComplete?: boolean
  /** Optional pre-loaded tracks (e.g. local or aggregated from liked songs) */
  tracks?: Track[]
  extra?: Record<string, string>
}

export interface Playlist {
  id: string
  source: MusicSource
  title: string
  creator?: string
  description?: string
  coverUrl?: string
  trackCount: number
  isLikedPlaylist?: boolean
  canEdit?: boolean
  /** Independent playlist owned by Vinyl and stored locally (accepts tracks from every source). */
  isVinylPlaylist?: boolean
  /** Built-in Vinyl Favorites playlist: cannot be renamed or deleted. */
  isFavoritesPlaylist?: boolean
  /** `source` is only a placeholder for Vinyl-owned playlists; never call the provider for them. */
  origin?: 'vinyl' | 'provider'
  tracks?: Track[]
  extra?: Record<string, string>
}

export interface PlaylistMutationResult {
  ok: boolean
  synced: boolean
  alreadyExists?: boolean
  message?: string
}

export interface CreatePlaylistResult {
  ok: boolean
  playlist?: Playlist
  message?: string
}

export interface ArtistDetail {
  id: string
  source: MusicSource
  name: string
  avatarUrl?: string
  bio: string
  hotTracks: Track[]
  albums: Album[]
}

export interface AlbumShelfResult {
  source: LibrarySource
  visibleAlbums: Album[]
  hiddenAlbums: Album[]
  totalCount: number
  maxDefaultCount: number
  /** Release-type singles kept separate from full albums. */
  singles?: Album[]
}

export interface ArtistSummary {
  id: string
  source: MusicSource
  name: string
  avatarUrl?: string
  albumCount?: number
  trackCount?: number
}

export interface SearchResult {
  source: LibrarySource
  keyword: string
  albums: Album[]
  tracks: Track[]
  artists?: ArtistSummary[]
  playlists?: Playlist[]
  /** Connected sources that failed during a unified search. */
  failedSources?: MusicSource[]
  unified?: boolean
}

export interface StreamResolution {
  url: string
  actualQuality: AudioQuality
  requestedQuality: AudioQuality
  format?: string
  bitrate?: number
  isPreviewOnly?: boolean
  /** Start offset (seconds) into the full song when the stream is a VIP preview clip */
  previewStartSec?: number
  /** When set, a preview-only stream should not be played: offer SoundCloud login or show limitation. */
  unplayablePreview?: 'login' | 'limited'
  notice?: string
}

export interface LyricWord {
  time: number // start timestamp in seconds
  duration: number // duration in seconds
  text: string
}

export interface LyricLine {
  time: number // seconds
  /** Explicit end timestamp (seconds) from verbatim YRC or blank LRC stop marker */
  endTime?: number
  text: string
  translation?: string
  /** Optional verbatim word/syllable timings */
  words?: LyricWord[]
}

export interface LyricResult {
  lines: LyricLine[]
  raw?: string
  source: 'local' | 'online' | 'cache' | 'none'
}

export interface AuthUserProfile {
  userId: string
  nickname: string
  avatarUrl?: string
  vipLabel?: string
}

export interface AuthStatus {
  source: OnlineSource
  loggedIn: boolean
  profile?: AuthUserProfile
  loginMethod?: 'qr' | 'web-fallback' | 'token' | 'anonymous'
  updatedAt?: number
}

export interface UpdateProgress {
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
}

export interface UpdateState {
  status:
    | 'idle'
    | 'checking'
    | 'available'
    | 'downloading'
    | 'ready'
    | 'not-available'
    | 'error'
    | 'unsupported'
  currentVersion: string
  version?: string
  releaseNotes?: string
  releaseDate?: string
  progress?: UpdateProgress
  message?: string
}

export interface DeviceLoginSession {
  loginId: string
  userCode: string
  verificationUrl: string
  interval: number
  expiresIn: number
}

export interface DeviceLoginPollResult {
  status: 'pending' | 'ok' | 'expired' | 'error'
  auth?: AuthStatus
  message?: string
}

export interface QrLoginSession {
  source: OnlineSource
  sessionId: string
  qrDataUrl: string
  expiresAt: number
  message?: string
}

export interface QrPollResult {
  status: 'waiting' | 'scanned' | 'confirmed' | 'expired' | 'error'
  message: string
  profile?: AuthUserProfile
}

export interface VinylSfxSettings {
  crackleEnabled: boolean
  crackleVolume: number // 0..1
  needleDropEnabled: boolean
  needleDropVolume: number // 0..1
}

export interface HotkeySettings {
  playPause: string
  nextTrack: string
  prevTrack: string
  toggleMini: string
  toggleDesktopLyrics?: string
}

export interface LastPlaybackSession {
  queue: Track[]
  queueIndex: number
  currentTime: number
  volume: number
  /** True once the listener moved the volume control. Missing on sessions from older builds. */
  volumeUserSet?: boolean
  shuffle: boolean
  repeatMode: RepeatMode
  playbackOriginTab: ShelfTab
  crossAlbumHop?: boolean
}

export type LibraryMenuAction = 'settings' | 'search' | 'import'

export type NetworkProxyMode = 'system' | 'direct' | 'manual'

export interface HiddenLibraryItem {
  key: string
  kind: 'album' | 'playlist'
  title: string
  artist?: string
  coverUrl?: string
  source?: MusicSource
  itemId?: string
  createdAt: number
}

export interface AppSettings {
  /** Sources disabled by the listener. Tokens and local files stay intact. */
  disabledSources?: MusicSource[]
  /** One-time migration flag for disabling anonymous YouTube by default. */
  sourceEnableMigrationDone?: boolean
  /** Network proxy for providers and media requests. */
  networkProxyMode?: NetworkProxyMode
  networkProxyUrl?: string
  networkProxyBypass?: string
  lastSource?: LibrarySource
  audioQuality: AudioQuality
  vinylMaterial: VinylMaterial
  deckStyle?: TurntableDeckStyle
  /** Active physical player deck form factor on the Player stage */
  playerHardwareMode?: PlayerHardwareMode
  /** Whether subtle 3D pointer-tilt parallax is active on the album sleeve */
  sleeveParallaxEnabled?: boolean
  /** Tactile surface finish overlay applied to the album sleeve */
  sleeveFinish?: SleeveFinish
  /** GPU beat-reactive optical backdrop shader style on the Player stage */
  backdropStyle?: BackdropStyle
  /** Optional idle seconds before entering Depth Clock Screensaver on Player (0 = manual only) */
  clockScreensaverIdleSec?: number
  /** Clock Screensaver typography & visual treatment */
  clockScreensaverStyle?: ClockScreensaverStyle
  /** Clock Screensaver numeral size percentage (60..160, default 100) */
  clockScreensaverScale?: number
  /** Clock Screensaver text & lyrics font size percentage (70..160, default 100) */
  clockScreensaverFontScale?: number
  /** Clock Screensaver foreground record display ('both' = vinyl+cover, 'cover' = cover only, 'hidden' = clock only) */
  clockScreensaverVinylMode?: ClockScreensaverVinylMode
  /** Whether to show live karaoke lyrics at the bottom of Clock Screensaver (default true) */
  clockScreensaverShowLyrics?: boolean
  /** Optional custom music source server configuration (Subsonic/Navidrome or Custom JSON API) */
  customSourceConfig?: CustomSourceConfig
  abSideFlipEnabled?: boolean
  buttonMaterial: ButtonMaterial
  buttonMaterialLevel?: number // 0 (100% opaque solid) .. 100 (high-clarity liquid glass)
  themeMode?: ThemeMode // 'dark' | 'light' | 'system'
  glassColorMode?: GlassColorMode // 'clear' (colorless) | 'ambient' (refract bg colors) | 'tinted' (custom tint)
  glassTintColor?: string // hex color used when glassColorMode === 'tinted'
  /** Whether clicking Play / a track on Album or Playlist Detail automatically jumps to the Player view (default true) */
  detailPlayAutoOpenPlayer?: boolean
  showLyricTranslation: boolean
  showStageLyrics: boolean
  pinPlayerDockExpanded: boolean
  /** Whether a full-screen synchronized movie clip replaces the hardware stage when available (default true) */
  clipBackgroundEnabled?: boolean
  /** Whether large synchronized lyrics are displayed over the movie clip background (default true) */
  clipLyricsVisible?: boolean
  /** Clip subtitle language: original words or Russian translation */
  clipLyricsLanguage?: 'original' | 'ru'
  /** Interface language (Russian default, English available) */
  appLanguage?: 'ru' | 'en'
  sfx: VinylSfxSettings
  audioDsp?: AudioDspSettings
  desktopLyrics?: DesktopLyricsSettings
  hotkeys: HotkeySettings
  localOnlineLookup?: boolean
  minimizeToTray: boolean
  zenAutoFadeSec: number
  /** Whether to auto-hide the top track pill & bottom player dock in Widescreen Cinema mode */
  cinemaBarsAutoHide?: boolean
  /** Idle seconds before hiding top & bottom bars in Widescreen Cinema mode (1..5s, default 3s) */
  cinemaBarsHideSec?: number
  miniWidgetSize: number
  /** Album Wall background auto-scroll speed level (0..100, 0 = paused) */
  collageDriftSpeed?: number
  /** Album Wall background auto-scroll direction: horizontal (left-to-right) or vertical (bottom-to-top) */
  collageDriftDirection?: CollageDriftDirection
  /** Auto-hide mouse cursor after idle period on the Album Wall (default true) */
  collageCursorAutoHide?: boolean
  /** Idle seconds before hiding mouse cursor on the Album Wall (1..15s, default 3s) */
  collageCursorHideSec?: number
  /** Lyric font weight (300..700, default 600) for Player stage lyrics */
  lyricFontWeight?: number
  /** Global lyric sync offset in seconds (positive shifts lyrics earlier) */
  lyricSyncOffsetSec?: number
  /** Whether Daily Vinyl Unbox shrink-wrap modal auto-opens once per day (default true) */
  dailyUnboxEnabled?: boolean
  /** Whether the user has completed first-run audio source login/onboarding */
  hasCompletedOnboarding?: boolean
  /** Version of the guided onboarding flow the user has completed (current: 2). */
  onboardingVersion?: number
  /** Last visible step inside the onboarding flow, used to resume after a restart. */
  onboardingStep?: number
  lastPlayback?: LastPlaybackSession | null
}

export interface LocalClipSegment {
  /** Audio timeline timestamp (seconds) at which this alignment offset becomes active */
  from: number
  /** Video timeline position (seconds) corresponding to audio time 0 of this segment */
  offset: number
}

export interface LocalClipInfo {
  index: number
  title: string
  artists: string
  album?: string
  audio_duration_sec: number
  file: string
  mime: string
  video_duration_sec: number
  segments: LocalClipSegment[]
  offset_sec: number
  crop_bottom?: number
  width?: number
  height?: number
  vcodec?: string
  source?: {
    videoId?: string
    title?: string
    channel?: string
  }
  /** vinyl-local:// clip URL (filled by the clip:getForTrack IPC handler) */
  url: string
  /** Clip-timeline captions (words/dialogue as heard in the music video), when available */
  lyrics?: LyricLine[]
}

export interface LocalFolderInfo {
  path: string
  addedAt: number
  trackCount: number
}

export interface CacheStats {
  coverCount: number
  lyricCount: number
  audioCount?: number
  audioBytes?: number
  totalBytes: number
}

export interface PaletteTheme {
  bgPrimary: string
  bgSecondary: string
  bgTertiary: string
  meshColors: [string, string, string, string, string]
  spineBg: string
  spineBgEnd: string
  spineText: string
  vinylTint: string
  vinylLabelBg: string
  vinylLabelText: string
  accent: string
  isDarkText: boolean
}

export interface PlayerSnapshot {
  track: Track | null
  isPlaying: boolean
  currentTime: number
  duration: number
  vinylMaterial: VinylMaterial
  palette: PaletteTheme
}

export interface DesktopLyricsSnapshot {
  track: Track | null
  isPlaying: boolean
  currentTime: number
  duration: number
  syncedAt: number
  lines: LyricLine[]
  lyricOffsetSec: number
  streamOffsetSec: number
  palette: PaletteTheme
  settings: DesktopLyricsSettings
  masterShowTranslation?: boolean
  lyricSyncOffsetSec?: number
}

export interface ScanProgressEvent {
  folder: string
  scanned: number
  total: number
  done: boolean
}

export const DEFAULT_AUDIO_DSP: AudioDspSettings = {
  eqEnabled: false,
  eqPresetId: 'flat',
  eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  customEqPresets: [],
  loudnessNormalization: false,
  crossfadeEnabled: true,
  crossfadeDurationSec: 3.5,
  crossfadeAlbums: false,
  outputDeviceId: 'default'
}

export const DEFAULT_DESKTOP_LYRICS: DesktopLyricsSettings = {
  fontSize: 28,
  theme: 'ambient',
  showTranslation: true,
  locked: false
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  disabledSources: [],
  sourceEnableMigrationDone: false,
  networkProxyMode: 'system',
  networkProxyUrl: '',
  networkProxyBypass: 'localhost, 127.0.0.1, ::1',
  audioQuality: 'lossless',
  vinylMaterial: 'tinted',
  deckStyle: 'none',
  playerHardwareMode: 'vinyl',
  sleeveParallaxEnabled: true,
  sleeveFinish: 'original',
  backdropStyle: 'liquid',
  clockScreensaverIdleSec: 0,
  clockScreensaverStyle: 'frosted',
  clockScreensaverScale: 100,
  clockScreensaverFontScale: 100,
  clockScreensaverVinylMode: 'both',
  clockScreensaverShowLyrics: true,
  abSideFlipEnabled: true,
  buttonMaterial: 'matte',
  buttonMaterialLevel: 50,
  themeMode: 'dark',
  glassColorMode: 'ambient',
  glassTintColor: '#4f9cf9',
  detailPlayAutoOpenPlayer: true,
  showLyricTranslation: true,
  showStageLyrics: true,
  pinPlayerDockExpanded: false,
  clipBackgroundEnabled: true,
  clipLyricsVisible: true,
  clipLyricsLanguage: 'original',
  appLanguage: 'ru',
  sfx: {
    crackleEnabled: false,
    crackleVolume: 0.25,
    needleDropEnabled: true,
    needleDropVolume: 0.45
  },
  audioDsp: DEFAULT_AUDIO_DSP,
  desktopLyrics: DEFAULT_DESKTOP_LYRICS,
  hotkeys: {
    playPause: 'CommandOrControl+Alt+Space',
    nextTrack: 'CommandOrControl+Alt+Right',
    prevTrack: 'CommandOrControl+Alt+Left',
    toggleMini: 'CommandOrControl+Alt+M',
    toggleDesktopLyrics: 'CommandOrControl+Alt+L'
  },
  minimizeToTray: true,
  zenAutoFadeSec: 3.5,
  cinemaBarsAutoHide: false,
  cinemaBarsHideSec: 3,
  miniWidgetSize: 220,
  collageDriftSpeed: 50,
  collageDriftDirection: 'horizontal',
  collageCursorAutoHide: true,
  collageCursorHideSec: 3,
  lyricFontWeight: 600,
  lyricSyncOffsetSec: 0,
  dailyUnboxEnabled: true,
  hasCompletedOnboarding: false,
  onboardingVersion: 0,
  onboardingStep: 0
}

export const DEFAULT_PALETTE: PaletteTheme = {
  bgPrimary: '#52606e',
  bgSecondary: '#2d353e',
  bgTertiary: '#1b2026',
  meshColors: ['#4a6b8c', '#1e2c3e', '#7fa6c9', '#2b3b4e', '#a8c4de'],
  spineBg: '#363f4d',
  spineBgEnd: '#232933',
  spineText: 'rgba(255, 255, 255, 0.92)',
  vinylTint: '#8da8c7',
  vinylLabelBg: '#4f739a',
  vinylLabelText: '#f4f8fc',
  accent: '#9cc0e7',
  isDarkText: false
}
