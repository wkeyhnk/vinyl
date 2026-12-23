import { app, dialog, ipcMain, shell } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync } from 'fs'
import { basename, dirname, extname, join } from 'path'
import type {
  Album,
  AlbumShelfResult,
  AppSettings,
  ArtistDetail,
  AudioQuality,
  CustomSourceConfig,
  DesktopLyricsSettings,
  DesktopLyricsSnapshot,
  ExploreFeed,
  HiddenLibraryItem,
  LibrarySource,
  LyricResult,
  MusicSource,
  OnlineSource,
  PlayerSnapshot,
  Playlist,
  SearchResult,
  StreamResolution,
  Track,
  TrackNoteColor
} from '../shared/types'
import { applyNetworkProxy, inspectNetworkProxy } from './networkProxy'
import { openAuthUrlInBestBrowser } from './authBrowser'
import { ensureBilingualLyrics } from './domain/lyricTranslator'
import { readStoredLyrics, writeStoredLyrics } from './domain/lyricsStore'
import { LyricsPrefetcher } from './lyricsPrefetch'
import { fetchLrclibLyrics, sanitizeSyncedLines } from './providers/sharedLyrics'
import { lyricsTextEqual } from '../shared/lrcParser'
import {
  albumHiddenKey,
  filterHiddenAlbums,
  filterHiddenPlaylists,
  playlistHiddenKey
} from './domain/hiddenLibrary'
import { dedupeTracks } from './domain/exploreTaste'
import {
  buildUnifiedShelf,
  mergeAlbums,
  mergePlaylists,
  mergeSavedAlbumsIntoShelf,
  mergeSearchResults,
  mergeTracks
} from './domain/unifiedLibrary'
import { setMainLanguage, tm } from './i18n'
import type { ProviderRegistry } from './providers/registry'
import type { VinylDatabase } from './storage/database'
import { DiskCache } from './storage/diskCache'
import type { RemotePlayerCommand, WindowManager } from './windowManager'

const ARTIST_CACHE_TTL = 5 * 60 * 1000
const artistDetailCache = new Map<string, { at: number; detail: ArtistDetail }>()

export function registerIpcHandlers(deps: {
  db: VinylDatabase
  cache: DiskCache
  registry: ProviderRegistry
  windowManager: WindowManager
}): void {
  const { db, cache, registry, windowManager } = deps

  // Drop cached "lyrics not found" entries so improved match normalization can
  // re-query tracks that previously failed to find synced lyrics.
  try {
    db.deleteJsonCacheMatching('lyrics-sync-v1::%', '%')
    // Negative results from older matching versions / transient provider timeouts
    // must not hide lyrics for six hours after an update.
    db.deleteJsonCacheMatching('lyrics-sync-v2::%', '%"status":"none"%')
  } catch {
    // ignore
  }

  // ---- Offline Russian lyric translations for the local Break library ----
  const ruLinesCache = new Map<string, { mtimeMs: number; map: Record<string, string> }>()
  const loadRuLinesMap = (root: string): Record<string, string> | null => {
    const file = join(root, '.translations', 'ru', 'lines.json')
    if (!existsSync(file)) return null
    try {
      const st = statSync(file)
      const hit = ruLinesCache.get(file)
      if (hit && hit.mtimeMs === st.mtimeMs) return hit.map
      const parsed = JSON.parse(readFileSync(file, 'utf-8')) as Record<string, string>
      if (!parsed || typeof parsed !== 'object') return null
      ruLinesCache.set(file, { mtimeMs: st.mtimeMs, map: parsed })
      return parsed
    } catch {
      return null
    }
  }
  const loadRuLinesMapForFile = (filePath?: string): Record<string, string> | null => {
    if (!filePath) return null
    const folders = db.getLocalFolders().slice().sort((a, b) => b.path.length - a.path.length)
    for (const folder of folders) {
      if (filePath === folder.path || filePath.startsWith(folder.path + '/') || filePath.startsWith(folder.path + '\\')) {
        const map = loadRuLinesMap(folder.path)
        if (map) return map
      }
    }
    return null
  }
  const hasCyrillic = (text?: string): boolean => Boolean(text && /[А-Яа-яЁё]/.test(text))
  const applyRuTranslations = (lines: LyricResult['lines'], ruMap: Record<string, string> | null) =>
    lines.map((line) => {
      if (!line || typeof line.text !== 'string') return line
      const typed = line.text.trim()
      const ru = ruMap && typed ? ruMap[typed] : undefined
      if (ru && !lyricsTextEqual(typed, ru)) return { ...line, translation: ru }
      if (
        line.translation &&
        (!hasCyrillic(line.translation) || lyricsTextEqual(line.text, line.translation))
      ) {
        return { ...line, translation: undefined }
      }
      return line
    })

  const localOnly = (source?: MusicSource) =>
    source === 'local' && process.platform === 'darwin' && !db.getSettings().localOnlineLookup

  ipcMain.on('app:getLanguageSync', (event) => {
    event.returnValue = db.getSettings().appLanguage === 'en' ? 'en' : 'ru'
  })

  // ---- App Info ----
  ipcMain.handle('app:getVersionInfo', () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    platform: process.platform
  }))

  // ---- Window Controls ----
  ipcMain.handle('window:minimize', () => {
    windowManager.getMainWindow()?.minimize()
  })
  ipcMain.handle('window:maximize', () => {
    const win = windowManager.getMainWindow()
    if (!win) return false
    if (win.isMaximized()) {
      win.unmaximize()
      return false
    }
    win.maximize()
    return true
  })
  ipcMain.handle('window:close', () => {
    windowManager.getMainWindow()?.close()
  })
  ipcMain.handle('window:isMaximized', () => {
    return windowManager.getMainWindow()?.isMaximized() ?? false
  })
  ipcMain.handle('window:toggleFullscreen', () => {
    const win = windowManager.getMainWindow()
    if (!win) return false
    const next = !win.isFullScreen()
    win.setFullScreen(next)
    return next
  })
  ipcMain.handle('window:isFullscreen', () => {
    return windowManager.getMainWindow()?.isFullScreen() ?? false
  })
  ipcMain.handle('window:toggleMini', () => {
    return windowManager.toggleMiniWidget()
  })
  ipcMain.handle('window:isMiniOpen', () => {
    return windowManager.isMiniOpen()
  })
  ipcMain.on('player:remote-seek', (_e, sec: number) => {
    windowManager.dispatchRemoteSeek(sec)
  })
  ipcMain.handle('notes:getForTrack', (_e, source: MusicSource, trackId: string) => {
    return db.getTrackNotes(source, trackId)
  })
  ipcMain.handle(
    'notes:add',
    (
      _e,
      input: {
        source: MusicSource
        trackId: string
        content: string
        timestampSec: number | null
        color: TrackNoteColor
      }
    ) => {
      return db.addTrackNote(input)
    }
  )
  ipcMain.handle('notes:delete', (_e, noteId: string) => {
    db.deleteTrackNote(noteId)
  })
  ipcMain.on('window:beginMiniResize', () => {
    windowManager.beginMiniWidgetResize()
  })
  ipcMain.on('window:previewMiniSize', (_e, size: number) => {
    windowManager.previewMiniWidgetSize(size)
  })
  ipcMain.on('window:endMiniResize', (_e, size: number) => {
    windowManager.endMiniWidgetResize(size)
  })
  ipcMain.handle('window:toggleDesktopLyrics', () => {
    return windowManager.toggleDesktopLyrics()
  })
  ipcMain.handle('window:isDesktopLyricsOpen', () => {
    return windowManager.isDesktopLyricsOpen()
  })
  ipcMain.handle('window:setDesktopLyricsLocked', (_e, locked: boolean) => {
    return windowManager.setDesktopLyricsLocked(locked)
  })
  ipcMain.handle('window:isDesktopLyricsLocked', () => {
    return windowManager.isDesktopLyricsLocked()
  })
  ipcMain.handle('window:showMain', () => {
    windowManager.showMainWindow()
  })

  // ---- Local Library & Folders ----
  ipcMain.handle('local:getFolders', () => registry.local.getFolders())
  ipcMain.handle('local:pickAndAddFolder', async () => {
    const win = windowManager.getMainWindow()
    const options: Electron.OpenDialogOptions = {
      title: tm('Select local music folder'),
      properties: ['openDirectory', 'multiSelections']
    }
    const res = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (res.canceled || res.filePaths.length === 0) return null
    for (const folder of res.filePaths) {
      await registry.local.addFolder(folder)
    }
    return registry.local.getFolders()
  })
  ipcMain.handle('local:removeFolder', (_e, folderPath: string) => {
    return registry.local.removeFolder(folderPath)
  })
  ipcMain.handle('local:rescan', async () => {
    await registry.local.rescanAllFolders()
    return registry.local.getFolders()
  })
  ipcMain.handle('local:toggleLike', (_e, trackId: string) => {
    const liked = db.toggleLocalTrackLike(trackId)
    windowManager.emitLibraryChanged('local')
    return liked
  })
  ipcMain.handle('local:createPlaylist', (_e, title: string) => {
    const id = `local-pl-${Date.now()}`
    db.createLocalPlaylist(id, title.trim() || 'New local playlist')
    windowManager.emitLibraryChanged('local')
    return id
  })
  ipcMain.handle('local:addTrackToPlaylist', (_e, playlistId: string, trackId: string) => {
    db.addTrackToLocalPlaylist(playlistId, trackId)
    windowManager.emitLibraryChanged('local')
  })
  ipcMain.handle('local:deletePlaylist', (_e, playlistId: string) => {
    db.deleteLocalPlaylist(playlistId)
    windowManager.emitLibraryChanged('local')
  })

  // ---- Multi-Source Library & Playback ----
  const getDisabledSources = (): Set<MusicSource> => new Set(db.getSettings().disabledSources ?? [])

  const getConnectedSources = async (): Promise<MusicSource[]> => {
    const disabled = getDisabledSources()
    const connected: MusicSource[] = []
    for (const src of ['yandex', 'vk', 'soundcloud', 'youtube', 'spotify', 'custom'] as const) {
      if (disabled.has(src)) continue
      try {
        const st = await registry.getOnline(src).getAuthStatus()
        if (st.loggedIn) connected.push(src)
        // SoundCloud is usable anonymously for search/playlists even if the
        // transient client_id/status probe fails.
        else if (src === 'soundcloud') connected.push(src)
      } catch {
        // ignore a broken source; the rest stay available
        if (src === 'soundcloud') connected.push(src)
      }
    }
    if (!disabled.has('local') && db.getLocalFolders().length > 0) connected.push('local')
    return connected
  }

  const getProfileSlotCount = async (): Promise<number> => {
    const disabled = getDisabledSources()
    let count = 0
    for (const src of ['yandex', 'youtube', 'spotify', 'soundcloud', 'vk'] as const) {
      if (disabled.has(src)) continue
      try {
        if ((await registry.getOnline(src).getAuthStatus()).loggedIn) count += 1
      } catch {
        // ignore
      }
    }
    return count
  }

  const getHiddenKeys = (): Set<string> => db.getHiddenLibraryKeys()
  const getHiddenAlbumIds = (): Set<string> => {
    const ids = new Set<string>()
    for (const item of db.listHiddenLibraryItems()) {
      if (item.kind === 'album' && item.source && item.itemId) ids.add(`${item.source}::${item.itemId}`)
    }
    return ids
  }
  const isTrackHiddenByAlbum = (
    track: Track,
    hiddenKeys: Set<string>,
    hiddenAlbumIds: Set<string>
  ): boolean =>
    hiddenKeys.has(albumHiddenKey({ title: track.albumTitle, artist: track.artist })) ||
    hiddenAlbumIds.has(`${track.source}::${track.albumId}`)

  const filterShelfForHidden = (shelf: AlbumShelfResult, hiddenKeys: Set<string>) => {
    const visibleAlbums = filterHiddenAlbums(shelf.visibleAlbums, hiddenKeys)
    const hiddenAlbums = filterHiddenAlbums(shelf.hiddenAlbums, hiddenKeys)
    const singles = filterHiddenAlbums(shelf.singles ?? [], hiddenKeys)
    return {
      ...shelf,
      visibleAlbums,
      hiddenAlbums,
      singles,
      totalCount: visibleAlbums.length + hiddenAlbums.length + singles.length,
      maxDefaultCount: visibleAlbums.length + hiddenAlbums.length + singles.length
    }
  }

  const emptyShelf = (source: LibrarySource) => ({
    source,
    visibleAlbums: [],
    hiddenAlbums: [],
    singles: [],
    totalCount: 0,
    maxDefaultCount: 0
  })

  const blockedSignature = (t: { title?: string; artist?: string }): string => {
    const norm = (v?: string) =>
      String(v ?? '')
        .toLowerCase()
        .replace(/ё/g, 'е')
        .replace(/\b(feat|ft|featuring|remix|remake|cover|prod)\b\.?/gi, ' ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    return `${norm(t.artist)}::${norm(t.title)}`
  }
  const getBlockedTrackFilter = (): { keys: Set<string>; sigs: Set<string> } => {
    const keys = new Set<string>()
    const sigs = new Set<string>()
    for (const b of db.listBlockedTracks()) {
      keys.add(`${b.source}::${b.trackId}`)
      if (b.sig) sigs.add(b.sig)
    }
    return { keys, sigs }
  }
  const filterBlockedTracks = (tracks: Track[]): Track[] => {
    const { keys, sigs } = getBlockedTrackFilter()
    if (keys.size === 0 && sigs.size === 0) return tracks
    return tracks.filter(
      (t) => !keys.has(`${t.source}::${t.id}`) && !sigs.has(blockedSignature(t))
    )
  }

  const providerPlaylistsCacheKey = (src: MusicSource) => `provider-playlists:v2:${src}`
  const clearProviderPlaylistsCache = (src: MusicSource) => {
    try {
      db.deleteJsonCacheMatching(providerPlaylistsCacheKey(src), '%')
      db.deleteJsonCacheMatching(`provider-playlists:v1:${src}`, '%')
    } catch {
      // ignore
    }
  }
  const albumMatchText = (value: string) =>
    String(value ?? '')
      .toLowerCase()
      .replace(/\b(feat|ft|featuring|deluxe|explicit|remastered|remaster|version)\b\.?/gi, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()

  const PLAYLIST_CACHE_TTL = 5 * 60 * 1000
  const readProviderPlaylists = async (src: MusicSource, force = false): Promise<Playlist[]> => {
    const cacheKey = providerPlaylistsCacheKey(src)
    const cachedHit = db.getJsonCache<{ at: number; items: Playlist[] }>(cacheKey)
    const cached = Array.isArray(cachedHit?.value?.items) ? cachedHit!.value.items : []
    if (!force && cachedHit && Date.now() - cachedHit.updatedAt < PLAYLIST_CACHE_TTL) {
      return cached
    }
    try {
      const fresh = await registry.get(src).getPlaylists()
      if (Array.isArray(fresh)) {
        // An empty successful response is a real state (for example, after deleting
        // the last playlist or switching to an empty account). Only use the cache
        // when the provider actually failed.
        db.setJsonCache(cacheKey, { at: Date.now(), items: fresh })
        return fresh
      }
      return cached.map((p) => ({ ...p, extra: { ...(p.extra ?? {}), stale: '1' } }))
    } catch {
      return cached.map((p) => ({ ...p, extra: { ...(p.extra ?? {}), stale: '1' } }))
    }
  }

  ipcMain.handle('library:getProfileSlots', async () => ({
    used: await getProfileSlotCount(),
    max: 5,
    profileSources: ['yandex', 'youtube', 'spotify', 'soundcloud', 'vk']
  }))

  const enqueueShelfLyrics = (shelf: AlbumShelfResult) => {
    const tracks: Track[] = []
    for (const alb of [...shelf.visibleAlbums, ...shelf.hiddenAlbums, ...(shelf.singles ?? [])]) {
      if (alb.tracks?.length) tracks.push(...alb.tracks)
    }
    if (tracks.length > 0) enqueueLyrics(tracks, false)
  }

  const SHELF_FRESH_MS = 10 * 60 * 1000
  const ALL_TRACKS_FRESH_MS = 3 * 60 * 1000
  const shelfInFlight = new Map<MusicSource, Promise<AlbumShelfResult>>()
  const allTracksInFlight = new Map<LibrarySource, Promise<Track[]>>()
  const allTracksMem = new Map<LibrarySource, { at: number; tracks: Track[] }>()
  const shelfCacheKey = (source: MusicSource) => `shelf-cache:v5:${source}`
  const allTracksCacheKey = (source: LibrarySource) => `wall-tracks-cache:v2:${source}`
  const playlistTracksCacheKey = (source: MusicSource, playlistId: string) =>
    `all-tracks-pl:v4:${source}:${playlistId}`

  const processProviderShelf = (
    source: MusicSource,
    raw: AlbumShelfResult,
    hiddenKeys: Set<string>,
    savedAlbums: Album[]
  ): AlbumShelfResult => {
    const savedForSource = savedAlbums.filter((a) => a.source === source)
    const withSaved =
      savedForSource.length > 0 ? mergeSavedAlbumsIntoShelf(raw, savedForSource) : raw
    return filterShelfForHidden(withSaved, hiddenKeys)
  }

  const refreshProviderShelf = (source: MusicSource): Promise<AlbumShelfResult> => {
    const existing = shelfInFlight.get(source)
    if (existing) return existing
    const task = (async () => {
      const shelf = await registry.get(source).getAlbumShelf()
      db.setJsonCache(shelfCacheKey(source), shelf)
      return shelf
    })().finally(() => {
      shelfInFlight.delete(source)
    })
    shelfInFlight.set(source, task)
    return task
  }

  const scheduleProviderShelfRefresh = (source: MusicSource): void => {
    if (shelfInFlight.has(source)) return
    void refreshProviderShelf(source)
      .then((raw) => {
        windowManager.emitShelfUpdated(
          source,
          processProviderShelf(source, raw, getHiddenKeys(), db.listSavedAlbums())
        )
      })
      .catch(() => {
        // keep serving the cached shelf when a background refresh fails
      })
  }

  const getProviderShelfWithCache = async (
    source: MusicSource,
    force: boolean
  ): Promise<{ shelf: AlbumShelfResult; fromCache: boolean }> => {
    const cached = db.getJsonCache<AlbumShelfResult>(shelfCacheKey(source))
    if (cached?.value && !force) {
      if (Date.now() - cached.updatedAt > SHELF_FRESH_MS) scheduleProviderShelfRefresh(source)
      return { shelf: cached.value, fromCache: true }
    }
    try {
      const shelf = await refreshProviderShelf(source)
      return { shelf, fromCache: false }
    } catch (err) {
      if (cached?.value) return { shelf: cached.value, fromCache: true }
      throw err
    }
  }

  ipcMain.handle(
    'library:getAlbumShelf',
    async (_e, source: LibrarySource, force = false) => {
      const hiddenKeys = getHiddenKeys()
      const disabled = getDisabledSources()
      const savedAlbums = db.listSavedAlbums()
      if (source !== 'all') {
        if (disabled.has(source)) return emptyShelf(source)
        const savedForSource = savedAlbums.filter((a) => a.source === source)
        let raw: AlbumShelfResult
        try {
          const result = await getProviderShelfWithCache(source, Boolean(force))
          raw = result.shelf
        } catch (err) {
          if (savedForSource.length === 0) throw err
          raw = emptyShelf(source)
        }
        const shelf = processProviderShelf(source, raw, hiddenKeys, savedAlbums)
        enqueueShelfLyrics(shelf)
        return shelf
      }

      const connected = await getConnectedSources()
      const groups: Array<{ source: MusicSource; albums: Album[] }> = []
      for (const saved of savedAlbums) {
        groups.push({ source: saved.source, albums: [saved] })
      }
      const shelves = await Promise.all(
        connected.map(async (src) => {
          try {
            const result = await getProviderShelfWithCache(src, Boolean(force))
            return { source: src, shelf: result.shelf }
          } catch {
            return null
          }
        })
      )
      for (const item of shelves) {
        if (!item) continue
        groups.push({
          source: item.source,
          albums: [
            ...item.shelf.visibleAlbums,
            ...item.shelf.hiddenAlbums,
            ...(item.shelf.singles ?? [])
          ]
        })
      }
      const merged = mergeAlbums(groups)
      const unified = buildUnifiedShelf(merged, 'all')
      enqueueShelfLyrics(unified)
      return filterShelfForHidden(unified, hiddenKeys)
    }
  )

  const collectShelfTracks = async (source: MusicSource, shelf: AlbumShelfResult): Promise<Track[]> => {
    const out: Track[] = []
    const seen = new Set<string>()
    const albums = [
      ...shelf.visibleAlbums,
      ...shelf.hiddenAlbums,
      ...(shelf.singles ?? [])
    ]
    const missing: Album[] = []
    const normalizeAlbumTrack = (t: Track, album: Album): Track => ({
      ...t,
      albumId: t.albumId || album.id,
      albumTitle:
        t.albumTitle && t.albumTitle !== 'Unknown album' && t.albumTitle !== 'Yandex Music'
          ? t.albumTitle
          : album.title,
      artist: t.artist || album.artist,
      coverUrl: t.coverUrl || album.coverUrl,
      year: t.year ?? album.year,
      genre: t.genre ?? album.genre
    })
    for (const album of albums) {
      if (album.tracks && album.tracks.length > 0) {
        for (const t of album.tracks) {
          const k = `${t.source}::${t.id}`
          if (seen.has(k)) continue
          seen.add(k)
          out.push(normalizeAlbumTrack(t, album))
        }
      } else if (album.id && (album.trackCount ?? 0) > 0) {
        missing.push(album)
      }
    }
    // Providers whose shelf does not hydrate track lists: fill from cached album details in bounded batches.
    const MAX_DETAIL_ALBUMS = 80
    for (let i = 0; i < Math.min(missing.length, MAX_DETAIL_ALBUMS); i += 6) {
      const chunk = missing.slice(i, i + 6)
      const details = await Promise.all(
        chunk.map(async (album) => {
          try {
            const cached = db.getJsonCache<Album>(`all-tracks-album:v1:${source}:${album.id}`)
            if (cached?.value?.tracks?.length && Date.now() - cached.updatedAt < 12 * 60 * 60 * 1000) {
              return cached.value
            }
            const detail = await registry.get(source).getAlbumDetail(album.id, album)
            if (detail?.tracks?.length) {
              db.setJsonCache(`all-tracks-album:v1:${source}:${album.id}`, detail)
            }
            return detail
          } catch {
            return null
          }
        })
      )
      for (const detail of details) {
        if (!detail) continue
        for (const t of detail.tracks ?? []) {
          const k = `${t.source}::${t.id}`
          if (seen.has(k)) continue
          seen.add(k)
          out.push(normalizeAlbumTrack(t, detail))
        }
      }
    }
    return out
  }

  const collectPlaylistTracks = async (source: MusicSource): Promise<Track[]> => {
    const hiddenKeys = getHiddenKeys()
    if (source === 'local') {
      const local = await registry.get('local').getPlaylists().catch(() => [])
      const visible = filterHiddenPlaylists(local, hiddenKeys)
      const tracks: Track[] = []
      for (const pl of visible) {
        if (pl.tracks?.length) tracks.push(...pl.tracks)
      }
      return tracks
    }
    const playlists = filterHiddenPlaylists(
      await readProviderPlaylists(source).catch(() => []),
      hiddenKeys
    )
    const out: Track[] = []
    const queue = [...playlists]
    const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
      while (queue.length > 0) {
        const pl = queue.shift()!
        if (!pl?.id || pl.isVinylPlaylist) continue
        const cacheKey = playlistTracksCacheKey(source, pl.id)
        const cached = db.getJsonCache<Track[]>(cacheKey)
        if (cached?.value && Date.now() - cached.updatedAt < 30 * 60 * 1000) {
          out.push(...cached.value)
          continue
        }
        try {
          const tracks = await registry.get(source).getPlaylistTracks(pl.id)
          if (Array.isArray(tracks) && tracks.length > 0) {
            if (pl.trackCount === 0 || tracks.length >= Math.min(pl.trackCount, 1)) {
              db.setJsonCache(cacheKey, tracks)
            }
            out.push(...tracks)
          }
        } catch {
          if (cached?.value) out.push(...cached.value)
        }
      }
    })
    await Promise.all(workers)
    return out
  }

  const buildProviderTracksForSource = async (
    source: MusicSource,
    connected: MusicSource[]
  ): Promise<Track[]> => {
    if (getDisabledSources().has(source)) return []
    if (source === 'local') {
      return db.getAllLocalTracks()
    }
    if (!connected.includes(source)) return []
    const { shelf: rawShelf } = await getProviderShelfWithCache(source, false)
    const shelf = processProviderShelf(source, rawShelf, getHiddenKeys(), db.listSavedAlbums())
    const shelfTracks = await collectShelfTracks(source, shelf)
    const playlistTracks = await collectPlaylistTracks(source)
    return [...shelfTracks, ...playlistTracks]
  }

  const rebuildAllTracks = async (source: LibrarySource): Promise<Track[]> => {
    const existing = allTracksInFlight.get(source)
    if (existing) return existing
    const task = (async () => {
      const connected = await getConnectedSources()
      const targetSources: MusicSource[] =
        source === 'all' ? connected : connected.includes(source) ? [source] : []
      const providerGroups = await Promise.all(
        targetSources.map(async (src) => ({
          source: src,
          tracks: await buildProviderTracksForSource(src, connected).catch(() => [] as Track[])
        }))
      )
      const extraBySource = new Map<MusicSource, Track[]>()
      const pushExtra = (track: Track) => {
        if (!track || !track.id || !track.source) return
        if (source !== 'all' && track.source !== source) return
        const list = extraBySource.get(track.source) ?? []
        list.push(track)
        extraBySource.set(track.source, list)
      }
      // Vinyl-owned playlists (including Favorites) are part of the known library.
      const hiddenKeysForExtras = getHiddenKeys()
      try {
        for (const pl of filterHiddenPlaylists(db.listVinylPlaylists(), hiddenKeysForExtras)) {
          for (const t of db.getVinylPlaylistTracks(pl.id)) pushExtra(t)
        }
      } catch {
        // ignore
      }
      for (const album of filterHiddenAlbums(db.listSavedAlbums(), hiddenKeysForExtras)) {
        for (const t of album.tracks ?? []) pushExtra(t)
      }

      const allGroups = [
        ...providerGroups,
        ...Array.from(extraBySource.entries()).map(([src, tracks]) => ({
          source: src,
          tracks
        }))
      ].filter((g) => g.tracks.length > 0)
      let tracks = mergeTracks(allGroups)
      // Keep only tracks for the requested concrete source.
      if (source !== 'all') {
        tracks = tracks.filter((t) => t.source === source)
      }
      tracks.sort((a, b) => {
        const byArtist = a.artist.localeCompare(b.artist, 'ru', { sensitivity: 'base' })
        if (byArtist !== 0) return byArtist
        const byTitle = a.title.localeCompare(b.title, 'ru', { sensitivity: 'base' })
        if (byTitle !== 0) return byTitle
        return `${a.source}:${a.id}`.localeCompare(`${b.source}:${b.id}`)
      })
      allTracksMem.set(source, { at: Date.now(), tracks })
      db.setJsonCache(allTracksCacheKey(source), { at: Date.now(), tracks })
      return tracks
    })().finally(() => {
      allTracksInFlight.delete(source)
    })
    allTracksInFlight.set(source, task)
    return task
  }

  const scheduleAllTracksRefresh = (source: LibrarySource): void => {
    if (allTracksInFlight.has(source)) return
    void rebuildAllTracks(source)
      .then(() => {
        windowManager.emitWallTracksUpdated(source)
      })
      .catch(() => {
        // keep serving the cached list when a background rebuild fails
      })
  }

  ipcMain.handle(
    'library:getWallTracks',
    async (_e, source: LibrarySource, force = false): Promise<Track[]> => {
      const mem = allTracksMem.get(source)
      if (mem && !force) {
        if (Date.now() - mem.at > ALL_TRACKS_FRESH_MS) scheduleAllTracksRefresh(source)
        return filterBlockedTracks(mem.tracks)
      }
      const cached = db.getJsonCache<{ at: number; tracks: Track[] }>(
        allTracksCacheKey(source)
      )
      if (!force && Array.isArray(cached?.value?.tracks)) {
        const at = Number(cached.value.at ?? cached.updatedAt ?? 0)
        allTracksMem.set(source, { at, tracks: cached.value.tracks })
        if (Date.now() - at > ALL_TRACKS_FRESH_MS) scheduleAllTracksRefresh(source)
        return filterBlockedTracks(cached.value.tracks)
      }
      try {
        return filterBlockedTracks(await rebuildAllTracks(source))
      } catch {
        return filterBlockedTracks(cached?.value?.tracks ?? [])
      }
    }
  )

  ipcMain.handle('library:listBlockedTracks', () => db.listBlockedTracks())
  ipcMain.handle('library:blockTrack', (_e, track: Track) => {
    if (!track || !track.id) return { ok: false }
    db.blockTrack(track, blockedSignature(track))
    // Remove from every local Vinyl playlist (including Favorites).
    for (const pl of db.listVinylPlaylists()) {
      db.removeTrackFromVinylPlaylist(pl.id, track.source, track.id)
    }
    windowManager.emitLibraryChanged(track.source)
    return { ok: true }
  })
  ipcMain.handle('library:unblockTrack', (_e, source: MusicSource, trackId: string) => {
    db.unblockTrack(source, trackId)
    windowManager.emitLibraryChanged(source)
    return { ok: true }
  })
  ipcMain.handle('library:listWallTracks', () => db.listWallTracks())
  ipcMain.handle('library:addWallTrack', (_e, track: Track) => {
    const added = db.addWallTrack(track)
    return { ok: true, added }
  })
  ipcMain.handle('library:removeWallTrack', (_e, source: MusicSource, trackId: string) => {
    db.removeWallTrack(source, trackId)
    return { ok: true }
  })

  ipcMain.handle('library:getPlaylists', async (_e, source: LibrarySource, force = false) => {
    const hiddenKeys = getHiddenKeys()
    const disabled = getDisabledSources()
    const native = db.listVinylPlaylists()
    if (source === 'all') {
      const connected = await getConnectedSources()
      const providerLists = await Promise.all(
        connected.map(async (src) => {
          if (src === 'local') {
            try {
              return await registry.get(src).getPlaylists()
            } catch {
              return []
            }
          }
          return readProviderPlaylists(src, Boolean(force))
        })
      )
      return filterHiddenPlaylists(mergePlaylists([native, ...providerLists]), hiddenKeys)
    }
    if (disabled.has(source)) {
      return filterHiddenPlaylists(native, hiddenKeys)
    }
    let providerLists: Playlist[] = []
    if (source === 'local') {
      try {
        providerLists = await registry.get(source).getPlaylists()
      } catch {
        providerLists = []
      }
    } else {
      providerLists = await readProviderPlaylists(source, Boolean(force))
    }
    return filterHiddenPlaylists(mergePlaylists([native, providerLists]), hiddenKeys)
  })

  ipcMain.handle('library:getExploreFeed', async (_e, source: LibrarySource, refreshSeed?: number) => {
    const hiddenKeys = getHiddenKeys()
    const hiddenAlbumIds = getHiddenAlbumIds()
    const cleanFeed = (feed: ExploreFeed): ExploreFeed => {
      const cleanTracks = (tracks: Track[]) =>
        tracks.filter((t) => !isTrackHiddenByAlbum(t, hiddenKeys, hiddenAlbumIds))
      return {
        ...feed,
        guessYouLike: cleanTracks(feed.guessYouLike ?? []),
        daily30: cleanTracks(feed.daily30 ?? []),
        top30Days: cleanTracks(feed.top30Days ?? []),
        similarTracks: cleanTracks(feed.similarTracks ?? []),
        similarPlaylists: filterHiddenPlaylists(feed.similarPlaylists ?? [], hiddenKeys)
      }
    }
    if (source === 'all') {
      const connected = await getConnectedSources()
      const settled = await Promise.allSettled(
        connected.map((src) => registry.get(src).getExploreFeed?.(refreshSeed))
      )
      const feeds = settled
        .filter(
          (r): r is PromiseFulfilledResult<ExploreFeed | undefined> =>
            r.status === 'fulfilled' && Boolean(r.value)
        )
        .map((r) => cleanFeed(r.value as ExploreFeed))
      const interleave = (lists: Track[][], limit: number): Track[] => {
        const cleaned = lists.map((l) => l.filter(Boolean))
        const maxLen = cleaned.reduce((m, l) => Math.max(m, l.length), 0)
        const raw: Track[] = []
        for (let i = 0; i < maxLen; i++) {
          for (const list of cleaned) {
            if (list[i]) raw.push(list[i])
          }
        }
        return dedupeTracks(raw).slice(0, limit)
      }
      const first = feeds[0]
      const taste = feeds.find(
        (f) =>
          (f.tasteProfile?.topArtists?.length ?? 0) > 0 ||
          (f.tasteProfile?.topGenres?.length ?? 0) > 0
      )?.tasteProfile
      return {
        source: 'all',
        generatedAt: Date.now(),
        dateLabel: first?.dateLabel ?? new Date().toISOString().slice(0, 10),
        guessYouLike: interleave(
          feeds.map((f) => dedupeTracks([...f.guessYouLike, ...f.daily30])),
          24
        ),
        daily30: interleave(
          feeds.map((f) => dedupeTracks([...f.daily30, ...f.guessYouLike])),
          30
        ),
        top30Days: interleave(
          feeds.map((f) => f.top30Days ?? []),
          30
        ),
        similarTracks: interleave(
          feeds.map((f) => dedupeTracks([...(f.similarTracks ?? []), ...(f.guessYouLike ?? [])])),
          18
        ),
        similarPlaylists: filterHiddenPlaylists(
          mergePlaylists(feeds.map((f) => f.similarPlaylists ?? [])),
          hiddenKeys
        ),
        tasteProfile: taste ?? {
          topArtists: [],
          topGenres: [],
          similarArtists: [],
          summary: ''
        }
      } satisfies ExploreFeed
    }
    if (getDisabledSources().has(source)) {
      return {
        source,
        generatedAt: Date.now(),
        dateLabel: new Date().toISOString().slice(0, 10),
        guessYouLike: [],
        daily30: [],
        top30Days: [],
        similarTracks: [],
        similarPlaylists: [],
        tasteProfile: { topArtists: [], topGenres: [], similarArtists: [], summary: '' }
      } satisfies ExploreFeed
    }
    const provider = registry.get(source)
    if (provider.getExploreFeed) {
      return cleanFeed(await provider.getExploreFeed(refreshSeed))
    }
    return {
      source,
      generatedAt: Date.now(),
      dateLabel: new Date().toISOString().slice(0, 10),
      guessYouLike: [],
      daily30: [],
      top30Days: [],
      similarTracks: [],
      similarPlaylists: [],
      tasteProfile: { topArtists: [], topGenres: [], similarArtists: [], summary: '' }
    }
  })
  ipcMain.handle(
    'library:getGuessYouLikeBatch',
    async (_e, source: LibrarySource, excludeSongIds: string[] = []) => {
      if (source === 'all') {
        const connected = await getConnectedSources()
        const settled = await Promise.allSettled(
          connected.map(async (src) => {
              const provider = registry.get(src)
              if (!provider.getGuessYouLikeBatch) return [] as Track[]
              return provider.getGuessYouLikeBatch(excludeSongIds)
          })
        )
        const lists: Track[][] = []
        for (const r of settled) {
          if (r.status === 'fulfilled' && r.value.length > 0) lists.push(r.value)
        }
        if (lists.length === 0) return []
        const maxLen = lists.reduce((m, l) => Math.max(m, l.length), 0)
        const raw: Track[] = []
        for (let i = 0; i < maxLen; i++) {
          for (const list of lists) {
            if (list[i]) raw.push(list[i])
          }
        }
        const batch = dedupeTracks(raw).slice(0, 24)
        enqueueLyrics(batch)
        return batch
      }
      if (getDisabledSources().has(source)) return []
      const provider = registry.get(source)
      if (provider.getGuessYouLikeBatch) {
        const batch = await provider.getGuessYouLikeBatch(excludeSongIds)
        enqueueLyrics(batch)
        return batch
      }
      return []
    }
  )
  const resolveAlbumDetail = async (
    source: LibrarySource,
    albumId: string,
    hintAlbum?: Album
  ): Promise<Album | null> => {
    // Saved albums are self-contained: prefer the stored release and its full
    // track list so it opens offline and survives provider/library changes.
    const saved =
      source !== 'all'
        ? db.getSavedAlbum(source, albumId)
        : hintAlbum
          ? db.getSavedAlbum(hintAlbum.source, hintAlbum.id)
          : null
    if (saved) {
      if (saved.tracks?.length) enqueueLyrics(saved.tracks)
      return saved
    }
    if (source === 'all' || hintAlbum?.isMerged) {
      if (hintAlbum?.tracks?.length) {
        enqueueLyrics(hintAlbum.tracks)
        return hintAlbum
      }
      if (!hintAlbum) return null
      const disabled = getDisabledSources()
      const connected = await getConnectedSources()
      const hintSources = Array.from(
        new Set<MusicSource>(
          [...(hintAlbum.sources ?? []), hintAlbum.source].filter(
            (src): src is MusicSource =>
              typeof src === 'string' && (src as string) !== 'all' && !disabled.has(src)
          )
        )
      )
      const details: Album[] = []
      for (const src of hintSources) {
        // Only query sources that are actually connected; a stale merged hint should
        // still resolve the source it originally came from.
        if (!connected.includes(src) && src !== hintAlbum.source) continue
        try {
          if (src === hintAlbum.source) {
            const detail = await registry.get(src).getAlbumDetail(albumId, hintAlbum)
            if (detail) details.push(detail)
          } else {
            const want = albumMatchText(hintAlbum.title)
            if (!want) continue
            const sr = await registry.get(src).search(`${hintAlbum.title} ${hintAlbum.artist}`.trim())
            const candidate = (sr.albums ?? []).find((a) => {
              const got = albumMatchText(a.title)
              return got && (got === want || got.includes(want) || want.includes(got))
            })
            if (candidate) {
              const detail = await registry.get(src).getAlbumDetail(candidate.id, candidate)
              if (detail) details.push(detail)
            }
          }
        } catch {
          // try the remaining contributors
        }
      }
      if (details.length > 0) {
        const merged = mergeAlbums(details.map((d) => ({ source: d.source, albums: [d] })))[0]
        const hydrated: Album = {
          ...hintAlbum,
          ...merged,
          id: hintAlbum.id,
          source: hintAlbum.source,
          title: hintAlbum.title,
          artist: hintAlbum.artist,
          coverUrl: hintAlbum.coverUrl ?? merged.coverUrl,
          year: hintAlbum.year ?? merged.year,
          trackCount: Math.max(hintAlbum.trackCount || 0, merged.trackCount || 0),
          sources: hintAlbum.sources ?? merged.sources,
          isMerged: true,
          tracks: merged.tracks,
          tracklistComplete: hintAlbum.tracklistComplete || merged.tracklistComplete
        }
        if (hydrated.tracks?.length) enqueueLyrics(hydrated.tracks)
        return hydrated
      }
      return hintAlbum ?? null
    }
    const album = await registry.get(source).getAlbumDetail(albumId, hintAlbum)
    if (album?.tracks?.length) enqueueLyrics(album.tracks)
    return album
  }

  ipcMain.handle('library:getAlbumDetail', async (_e, source: LibrarySource, albumId: string, hintAlbum?: Album) => {
    return resolveAlbumDetail(source, albumId, hintAlbum)
  })
  ipcMain.handle('library:listSavedAlbums', () => db.listSavedAlbums())
  ipcMain.handle('library:getPlaylistTracks', async (_e, source: MusicSource, playlistId: string) => {
    const tracks = playlistId.startsWith('vinyl-pl-')
      ? db.getVinylPlaylistTracks(playlistId)
      : await registry.get(source).getPlaylistTracks(playlistId)
    enqueueLyrics(tracks)
    return tracks
  })
  ipcMain.handle(
    'library:getArtistDetail',
    (_e, source: MusicSource, artistName: string, hintId?: string) => {
      return registry.get(source).getArtistDetail(artistName, hintId)
    }
  )
  ipcMain.handle(
    'library:getArtistDetailUnified',
    async (_e, source: MusicSource, artistName: string, hintId?: string) => {
      const clean = artistName.trim()
      if (!clean) return null
      const hiddenKeys = getHiddenKeys()
      const hiddenAlbumIds = getHiddenAlbumIds()
      const filterDetail = (d: ArtistDetail): ArtistDetail => ({
        ...d,
        hotTracks: d.hotTracks.filter((t) => !isTrackHiddenByAlbum(t, hiddenKeys, hiddenAlbumIds)),
        albums: filterHiddenAlbums(d.albums, hiddenKeys)
      })
      const cacheKey = `${source}::${clean.toLowerCase()}::${hintId ?? ''}`
      const cached = artistDetailCache.get(cacheKey)
      if (cached && Date.now() - cached.at < ARTIST_CACHE_TTL) {
        return filterDetail(cached.detail)
      }
      const disabled = getDisabledSources()
      const connected = await getConnectedSources()
      const requestedSource = (source as string) === 'all' ? null : (source as MusicSource)
      const sources = Array.from(
        new Set<MusicSource>([...(requestedSource ? [requestedSource] : []), ...connected])
      ).filter((src) => (src as string) !== 'all' && !disabled.has(src))
      const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T | null> =>
        Promise.race([
          promise.catch(() => null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))
        ])
      const settled = await Promise.allSettled(
        sources.map((src) =>
          withTimeout(
            registry.get(src).getArtistDetail(clean, src === requestedSource ? hintId : undefined),
            8000
          )
        )
      )
      const details = settled
        .filter((r) => r.status === 'fulfilled' && Boolean(r.value))
        .map((r) => (r as PromiseFulfilledResult<any>).value)
      if (details.length === 0) return null
      const mergedTracks = mergeTracks(
        details.map((d) => ({ source: d.source as MusicSource, tracks: (d.hotTracks ?? []) as Track[] }))
      )
      const mergedAlbums = mergeAlbums(
        details.map((d) => ({ source: d.source as MusicSource, albums: (d.albums ?? []) as Album[] }))
      )
      const primary =
        details.find((d) => d.source === requestedSource) ?? details[0]
      const withAvatar = details.find((d) => d.avatarUrl)
      const bio = details.map((d) => String(d.bio ?? '').trim()).filter(Boolean).sort((a, b) => b.length - a.length)[0] ?? ''
      const rawDetail: ArtistDetail = {
        id: String(primary.id ?? clean),
        source: primary.source as MusicSource,
        name: String(primary.name ?? clean),
        avatarUrl: withAvatar?.avatarUrl,
        bio,
        hotTracks: mergedTracks,
        albums: mergedAlbums
      }
      if (mergedTracks.length > 0 || mergedAlbums.length > 0) {
        if (artistDetailCache.size > 80) artistDetailCache.clear()
        artistDetailCache.set(cacheKey, { at: Date.now(), detail: rawDetail })
      }
      enqueueLyrics(mergedTracks)
      return filterDetail(rawDetail)
    }
  )
  ipcMain.handle('library:search', async (_e, source: LibrarySource, keyword: string, allowedSources?: MusicSource[]): Promise<SearchResult> => {
    const hiddenKeys = getHiddenKeys()
    const hiddenAlbumIds = getHiddenAlbumIds()
    const cleanResult = (res: SearchResult): SearchResult => ({
      ...res,
      albums: filterHiddenAlbums(res.albums, hiddenKeys),
      tracks: filterBlockedTracks(
        res.tracks.filter((t) => !isTrackHiddenByAlbum(t, hiddenKeys, hiddenAlbumIds))
      ),
      playlists: filterHiddenPlaylists(res.playlists ?? [], hiddenKeys)
    })
    if (source !== 'all') {
      if (getDisabledSources().has(source)) {
        return { source, keyword, tracks: [], albums: [], playlists: [] }
      }
      const single = cleanResult(await registry.get(source).search(keyword))
      enqueueLyrics(single.tracks)
      return single
    }
    const allowedSet = Array.isArray(allowedSources) ? new Set(allowedSources) : null
    const connected = (await getConnectedSources()).filter(
      (src) => !allowedSet || allowedSet.has(src)
    )
    const settled = await Promise.allSettled(
      connected.map(async (src) => ({
        source: src,
        result: await registry.get(src).search(keyword)
      }))
    )
    const results: Array<{ source: MusicSource; result: SearchResult | null }> = []
    settled.forEach((item, idx) => {
      if (item.status === 'fulfilled') results.push(item.value)
      else results.push({ source: connected[idx], result: null })
    })
    const merged = cleanResult(mergeSearchResults(results, keyword))
    const q = keyword.trim().toLowerCase()
    const nativeMatches = db
      .listVinylPlaylists()
      .filter((p) => p.title.toLowerCase().includes(q))
      .map((p) => ({ ...p, origin: 'vinyl' as const }))
    merged.playlists = [...nativeMatches, ...(merged.playlists ?? [])]
    enqueueLyrics(merged.tracks, true)
    return merged
  })

  // ---- Hidden library items ----
  ipcMain.handle('library:getHiddenItems', () => db.listHiddenLibraryItems())
  ipcMain.handle('library:hideAlbum', (_e, album: Album) => {
    const key = albumHiddenKey(album)
    const item: HiddenLibraryItem = {
      key,
      kind: 'album',
      title: album.title,
      artist: album.artist,
      coverUrl: album.coverUrl,
      source: album.source,
      itemId: album.id,
      createdAt: Date.now()
    }
    db.hideLibraryItem(item)
    return { ok: true, key }
  })
  ipcMain.handle('library:hidePlaylist', (_e, playlist: Playlist) => {
    if (playlist.isVinylPlaylist || playlist.isFavoritesPlaylist) return { ok: false, key: '' }
    const key = playlistHiddenKey(playlist.source, playlist.id)
    const item: HiddenLibraryItem = {
      key,
      kind: 'playlist',
      title: playlist.title,
      artist: playlist.creator,
      coverUrl: playlist.coverUrl,
      source: playlist.source,
      itemId: playlist.id,
      createdAt: Date.now()
    }
    db.hideLibraryItem(item)
    return { ok: true, key }
  })
  ipcMain.handle('library:restoreHiddenItem', (_e, key: string) => {
    db.unhideLibraryItem(key)
    return { ok: true }
  })

  // ---- Vinyl-owned cross-source playlists ----
  const playlistCoverDir = () => join(app.getPath('userData'), 'playlist-covers')
  const playlistCoverName = (playlistId: string, ext: string) => {
    const safeId = playlistId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)
    const version = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    return `${safeId}-${version}${ext}`
  }
  const removePlaylistCoverFile = (fileName?: string | null) => {
    if (!fileName || /[\\/]|\.\./.test(fileName)) return
    try {
      unlinkSync(join(playlistCoverDir(), fileName))
    } catch {
      // ignore missing file
    }
  }
  ipcMain.handle('vinyl:listPlaylists', () => db.listVinylPlaylists())
  ipcMain.handle('vinyl:createPlaylist', (_e, title: string, track?: Track | null) => {
    const id = `vinyl-pl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const playlist = db.createVinylPlaylist(id, String(title ?? ''))
    if (track) db.addTrackToVinylPlaylist(id, track)
    return db.getVinylPlaylist(id) ?? playlist
  })
  ipcMain.handle('vinyl:getPlaylistTracks', (_e, playlistId: string) => db.getVinylPlaylistTracks(playlistId))
  ipcMain.handle('vinyl:addTrack', (_e, playlistId: string, track: Track) => {
    const res = db.addTrackToVinylPlaylist(playlistId, track)
    return {
      ok: res.ok,
      synced: true,
      alreadyExists: res.alreadyExists,
      message: res.alreadyExists ? tm('Track is already in this playlist') : undefined
    }
  })
  ipcMain.handle('vinyl:removeTrack', (_e, playlistId: string, source: MusicSource, trackId: string) => {
    db.removeTrackFromVinylPlaylist(playlistId, source, trackId)
    return { ok: true, synced: true }
  })
  ipcMain.handle('vinyl:moveTrack', (_e, playlistId: string, fromIndex: number, toIndex: number) => {
    const ok = db.moveTrackInVinylPlaylist(playlistId, fromIndex, toIndex)
    return { ok, synced: true }
  })
  ipcMain.handle('vinyl:renamePlaylist', (_e, playlistId: string, title: string) => {
    const updated = db.renameVinylPlaylist(playlistId, title)
    if (!updated) return { ok: false, synced: true, message: tm('Playlist name cannot be empty') }
    return { ok: true, synced: true }
  })
  ipcMain.handle('vinyl:deletePlaylist', (_e, playlistId: string) => {
    const oldCover = db.getVinylPlaylistCoverFile(playlistId)
    db.deleteVinylPlaylist(playlistId)
    removePlaylistCoverFile(oldCover)
    return { ok: true, synced: true }
  })
  ipcMain.handle('vinyl:setCover', async (_e, playlistId: string) => {
    const playlist = db.getVinylPlaylist(playlistId)
    if (!playlist || playlist.isFavoritesPlaylist) return null
    const win = windowManager.getMainWindow()
    const options: Electron.OpenDialogOptions = {
      title: tm('Choose playlist cover'),
      properties: ['openFile'],
      filters: [{ name: tm('Images'), extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    }
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (res.canceled || res.filePaths.length === 0) return null
    const sourcePath = res.filePaths[0]
    const ext = extname(sourcePath).toLowerCase()
    if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) return null
    try {
      const info = statSync(sourcePath)
      if (!info.isFile() || info.size > 12 * 1024 * 1024) return null
    } catch {
      return null
    }
    mkdirSync(playlistCoverDir(), { recursive: true })
    const oldCover = db.getVinylPlaylistCoverFile(playlistId)
    const fileName = playlistCoverName(playlistId, ext === '.jpeg' ? '.jpg' : ext)
    copyFileSync(sourcePath, join(playlistCoverDir(), fileName))
    if (oldCover && oldCover !== fileName) removePlaylistCoverFile(oldCover)
    return db.setVinylPlaylistCover(playlistId, fileName)
  })
  ipcMain.handle('vinyl:removeCover', (_e, playlistId: string) => {
    const oldCover = db.getVinylPlaylistCoverFile(playlistId)
    const updated = db.setVinylPlaylistCover(playlistId, null)
    removePlaylistCoverFile(oldCover)
    return updated
  })
  ipcMain.handle('vinyl:setDescription', (_e, playlistId: string, description: string) => {
    return db.setVinylPlaylistDescription(playlistId, String(description ?? ''))
  })

  ipcMain.handle('library:removeTrackFromPlaylist', async (_e, playlist: Playlist, track: Track) => {
    if (playlist.isVinylPlaylist) {
      db.removeTrackFromVinylPlaylist(playlist.id, track.source, track.id)
      return { ok: true, synced: true }
    }
    const provider = registry.get(playlist.source)
    if (!provider.removeTrackFromPlaylist) {
      return { ok: false, synced: false, message: tm('This playlist is read-only. Save a copy to Vinyl to edit it.') }
    }
    const res = await provider.removeTrackFromPlaylist(playlist, track)
    return res
  })
  ipcMain.handle(
    'library:moveTrackInPlaylist',
    async (_e, playlist: Playlist, track: Track, direction: -1 | 1) => {
      if (playlist.isVinylPlaylist) {
        const tracks = db.getVinylPlaylistTracks(playlist.id)
        const from = tracks.findIndex((t) => t.source === track.source && t.id === track.id)
        const to = from + direction
        if (from < 0 || to < 0 || to >= tracks.length) return { ok: true, synced: true }
        db.moveTrackInVinylPlaylist(playlist.id, from, to)
        return { ok: true, synced: true }
      }
      const provider = registry.get(playlist.source)
      if (!provider.moveTrackInPlaylist) {
        return { ok: false, synced: false, message: tm('This playlist is read-only. Save a copy to Vinyl to edit it.') }
      }
      const res = await provider.moveTrackInPlaylist(playlist, track, direction)
      return res
    }
  )
  ipcMain.handle('library:renamePlaylist', async (_e, playlist: Playlist, title: string) => {
    if (playlist.isVinylPlaylist) {
      const updated = db.renameVinylPlaylist(playlist.id, title)
      if (!updated) return { ok: false, synced: true, message: tm('Playlist name cannot be empty') }
      return { ok: true, synced: true }
    }
    const provider = registry.get(playlist.source)
    if (!provider.renamePlaylist) {
      return { ok: false, synced: false, message: tm('This playlist is read-only. Save a copy to Vinyl to edit it.') }
    }
    const res = await provider.renamePlaylist(playlist, title)
    return res
  })
  ipcMain.handle('library:deletePlaylist', async (_e, playlist: Playlist) => {
    if (playlist.isVinylPlaylist) {
      db.deleteVinylPlaylist(playlist.id)
      return { ok: true, synced: true }
    }
    const provider = registry.get(playlist.source)
    if (!provider.deletePlaylist) {
      return { ok: false, synced: false, message: tm('This playlist is read-only. Save a copy to Vinyl to edit it.') }
    }
    const res = await provider.deletePlaylist(playlist)
    return res
  })
  ipcMain.handle('library:copyPlaylistToVinyl', async (_e, playlist: Playlist, tracks?: Track[]) => {
    const sourceTracks = tracks ?? (await registry.get(playlist.source).getPlaylistTracks(playlist.id))
    const id = `vinyl-pl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const copy = db.createVinylPlaylist(id, playlist.title)
    for (const track of sourceTracks) db.addTrackToVinylPlaylist(copy.id, track)
    return db.getVinylPlaylist(copy.id) ?? copy
  })
  ipcMain.handle('library:getVinylPlaylists', () => db.listVinylPlaylists())
  const crossSourceTrackCache = new Map<string, Track | null>()
  const normalizeMatch = (text: string): string =>
    text
      .toLowerCase()
      .replace(/[([（【][^)\]）】]*[)\]）】]/g, ' ')
      .replace(/\b(feat|ft|with|prod|remastered|remaster|live|ver|version|radio edit|explicit)\b\.?/gi, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()

  const scoreMatch = (target: Track, cand: Track): number => {
    const tTitle = normalizeMatch(target.title)
    const cTitle = normalizeMatch(cand.title)
    if (!tTitle || !cTitle) return 0

    let score = 0
    if (tTitle === cTitle) {
      score += 65
    } else if (tTitle.includes(cTitle) || cTitle.includes(tTitle)) {
      const ratio = Math.min(tTitle.length, cTitle.length) / Math.max(tTitle.length, cTitle.length)
      score += ratio >= 0.55 ? 45 : 20
    } else {
      const tWords = new Set(tTitle.split(' ').filter(Boolean))
      const cWords = cTitle.split(' ').filter(Boolean)
      const hit = cWords.filter((w) => tWords.has(w)).length
      if (hit === 0) return 0
      score += Math.round((hit / Math.max(tWords.size, cWords.length)) * 45)
    }

    const tArtists = target.artist
      .split(/[/、,&]/)
      .map(normalizeMatch)
      .filter(Boolean)
    const cArtistNorm = normalizeMatch(cand.artist)
    const artistMatched = tArtists.some(
      (a) => a && (cArtistNorm.includes(a) || a.includes(cArtistNorm))
    )
    if (artistMatched) {
      score += 35
    } else {
      // Require strong exact title if artist script differs (e.g. localized Chinese vs English artist name)
      score -= 10
    }

    if (target.duration > 20 && cand.duration > 20) {
      const diff = Math.abs(target.duration - cand.duration)
      if (diff <= 4) score += 20
      else if (diff <= 12) score += 10
      else if (diff > 35) score -= 25
    }
    return score
  }

  const resolveCrossSourceFullTrack = async (
    track: Track,
    quality: AudioQuality
  ): Promise<Awaited<ReturnType<ReturnType<typeof registry.get>['resolveStreamUrl']>> | null> => {
    const cacheKey = `${track.source}::${track.id}`
    const cachedTrack = crossSourceTrackCache.get(cacheKey)
    if (cachedTrack) {
      try {
        const res = await registry.get(cachedTrack.source).resolveStreamUrl(cachedTrack, quality)
        if (res.url && !res.isPreviewOnly) return { ...res, notice: undefined }
      } catch {
        // re-search below
      }
    }

    const candidatesToTry: MusicSource[] = ['local']
    for (const src of ['yandex', 'youtube', 'spotify', 'soundcloud', 'vk', 'custom'] as const) {
      if (src === track.source) continue
      try {
        const st = await registry.getOnline(src).getAuthStatus()
        if (st.loggedIn) candidatesToTry.push(src)
      } catch {
        // ignore
      }
    }

    const cleanTitle = normalizeMatch(track.title) || track.title.trim()
    const primaryArtist = normalizeMatch(track.artist.split(/[/、,&]/)[0] || '')
    const query = `${cleanTitle} ${primaryArtist}`.trim()

    for (const src of candidatesToTry) {
      try {
        const provider = registry.get(src)
        let searchRes = await provider.search(query)
        if (searchRes.tracks.length === 0 && cleanTitle !== query) {
          searchRes = await provider.search(cleanTitle)
        }
        if (searchRes.tracks.length === 0) continue

        const ranked = searchRes.tracks
          .map((cand) => ({ cand, score: scoreMatch(track, cand) }))
          .filter((x) => x.score >= 70)
          .sort((a, b) => b.score - a.score)
          .slice(0, 3)

        for (const { cand } of ranked) {
          const res = await provider.resolveStreamUrl(cand, quality)
          if (res.url && !res.isPreviewOnly) {
            if (crossSourceTrackCache.size >= 200) {
              const oldest = crossSourceTrackCache.keys().next().value
              if (oldest) crossSourceTrackCache.delete(oldest)
            }
            crossSourceTrackCache.set(cacheKey, cand)
            return { ...res, notice: undefined }
          }
        }
      } catch {
        // try next connected library
      }
    }
    return null
  }

  const streamResolutionCache = new Map<
    string,
    { at: number; res: StreamResolution }
  >()
  const streamResolutionInFlight = new Map<string, Promise<StreamResolution>>()
  const STREAM_RESOLUTION_TTL_MS = 4 * 60 * 1000

  const resolveStreamCached = async (
    track: Track,
    quality: AudioQuality
  ): Promise<StreamResolution> => {
    const key = `${track.source}::${track.id}::${quality}`
    const hit = streamResolutionCache.get(key)
    if (hit && Date.now() - hit.at < STREAM_RESOLUTION_TTL_MS && hit.res.url) {
      return hit.res
    }
    const pending = streamResolutionInFlight.get(key)
    if (pending) return pending
    const task = (async (): Promise<StreamResolution> => {
      let res: StreamResolution
      // Local saved audio must work without contacting the provider. Previously only
      // SoundCloud checked the audio cache before its API call, so cached tracks from
      // other sources could not be replayed offline.
      const savedAudio =
        track.source !== 'local' && track.source
          ? cache.getAudioPath(`audio-v2::${track.source}::${track.id}`)
          : null
      if (savedAudio) {
        const ext = (savedAudio.fileName.split('.').pop() || 'mp3').toLowerCase()
        res = {
          url: `vinyl-local://audio-cache/${encodeURIComponent(savedAudio.fileName)}`,
          actualQuality: 'high',
          requestedQuality: quality,
          format: ext === 'flac' ? 'flac' : ext === 'wav' ? 'wav' : ext === 'm4a' ? 'm4a' : 'mp3'
        }
      } else if (track.source !== 'local' && !track.source) {
        res = { url: '', actualQuality: quality, requestedQuality: quality }
      } else {
        // Resolve the native provider first so normal full streams start without
        // paying cross-source search latency. Only preview/missing streams search
        // other connected sources for a full version.
        const native = await registry.get(track.source).resolveStreamUrl(track, quality)
        if ((native.url && !native.isPreviewOnly) || track.source === 'local') {
          res = native
        } else {
          const fullMatched = await resolveCrossSourceFullTrack(track, quality).catch(() => null)
          res = fullMatched ?? native
        }
      }
      if (res && res.url && !res.isPreviewOnly) {
        streamResolutionCache.set(key, { at: Date.now(), res })
        if (streamResolutionCache.size > 180) {
          const oldest = streamResolutionCache.keys().next().value
          if (oldest) streamResolutionCache.delete(oldest)
        }
      }
      return res
    })()
    streamResolutionInFlight.set(key, task)
    try {
      return await task
    } finally {
      if (streamResolutionInFlight.get(key) === task) {
        streamResolutionInFlight.delete(key)
      }
    }
  }

  ipcMain.handle(
    'library:resolveStream',
    async (_e, track: Track, quality: AudioQuality) => resolveStreamCached(track, quality)
  )

  // Warm stream resolution while the current track is still playing, so track changes
  // do not wait for provider API round-trips.
  ipcMain.handle(
    'library:prefetchStream',
    async (_e, track: Track, quality: AudioQuality) => {
      if (!track?.source) return null
      try {
        const res = await resolveStreamCached(track, quality)
        return res?.isPreviewOnly ? null : res
      } catch {
        return null
      }
    }
  )

  const rawLyricsMemCache = new Map<string, LyricResult>()

  const rememberRawLyrics = (cacheKey: string, result: LyricResult) => {
    if (result.lines.length === 0) return
    rawLyricsMemCache.set(cacheKey, result)
    if (rawLyricsMemCache.size > 160) {
      const oldest = rawLyricsMemCache.keys().next().value
      if (oldest) rawLyricsMemCache.delete(oldest)
    }
    try {
      cache.putLyric(cacheKey, JSON.stringify(result))
    } catch {
      // ignore disk write failure
    }
  }

  const sanitizeLyricResult = (result: LyricResult, track?: Track): LyricResult => {
    const cleaned = sanitizeSyncedLines(result.lines, track)
    if (cleaned.length === 0) return result.lines.length === 0 ? result : { ...result, lines: [] }
    const same =
      cleaned.length === result.lines.length &&
      cleaned.every((line, i) => {
        const prev = result.lines[i]
        return (
          line.text === prev.text &&
          line.translation === prev.translation &&
          line.time === prev.time &&
          line.endTime === prev.endTime &&
          line.words === prev.words
        )
      })
    if (same) return result
    return { ...result, lines: cleaned }
  }

  const resolveSyncedLyrics = async (track: Track): Promise<LyricResult> => {
    const memKey = `lyrics-v2::${track.source}::${track.id}`
    if (track.source === 'local') {
      const localRes = await registry.get('local').getLyrics(track).catch(() => ({ lines: [], source: 'none' as const }))
      if (localRes.lines.length > 0) {
        const cleanLocal = sanitizeLyricResult(localRes, track)
        writeStoredLyrics(db, track, cleanLocal)
        return cleanLocal
      }
    }
    const mem = rawLyricsMemCache.get(memKey)
    if (mem && mem.lines.length > 0) {
      const cleanMem = sanitizeLyricResult(mem, track)
      if (cleanMem.lines.length === 0) {
        rawLyricsMemCache.delete(memKey)
      } else {
        if (cleanMem !== mem) rawLyricsMemCache.set(memKey, cleanMem)
        return cleanMem
      }
    }
    const stored = readStoredLyrics(db, track)
    if (stored.status === 'ok' && stored.result) {
      const cleanStored = sanitizeLyricResult(stored.result, track)
      if (cleanStored !== stored.result) {
        writeStoredLyrics(db, track, cleanStored)
      }
      if (cleanStored.lines.length > 0) return cleanStored
    }
    if (stored.missFresh) return { lines: [], source: 'none' }

    let base: LyricResult = { lines: [], source: 'none' }
    if (track.source !== 'local') {
      try {
        base = await registry.get(track.source).getLyrics(track)
      } catch {
        base = { lines: [], source: 'none' }
      }
    }
    if (base.lines.length === 0 && track.source === 'local') {
      base = await fetchLrclibLyrics(track).catch(() => ({ lines: [], source: 'none' as const }))
    }
    if (base.lines.length === 0 && track.source !== 'yandex') {
      try {
        const yandexProvider = registry.get('yandex') as unknown as {
          getAuthStatus?: () => Promise<{ loggedIn?: boolean }>
          getLyricsByMetadata?: (t: Track) => Promise<LyricResult>
        }
        const st = await yandexProvider.getAuthStatus?.().catch(() => null)
        if (st?.loggedIn && typeof yandexProvider.getLyricsByMetadata === 'function') {
          const yres = await yandexProvider.getLyricsByMetadata(track).catch(() => null)
          if (yres && yres.lines.length > 0) base = yres
        }
      } catch {
        // ignore
      }
    }
    base = sanitizeLyricResult(base, track)
    // Do not store a long negative cache for a source error; only a successful empty
    // answer is cached as "none". writeStoredLyrics handles both consistently.
    writeStoredLyrics(db, track, base)
    if (base.lines.length > 0) rawLyricsMemCache.set(memKey, base)
    return base
  }

  const lyricsPrefetcher = new LyricsPrefetcher({
    db,
    resolve: resolveSyncedLyrics,
    concurrency: 3
  })

  const enqueueLyrics = (tracks: Track[] | undefined, priority = true) => {
    if (!tracks || tracks.length === 0) return
    try {
      lyricsPrefetcher.enqueueTracks(tracks, priority)
    } catch {
      // background prefetch must never break UI requests
    }
  }

  ipcMain.handle('library:prefetchLyrics', (_e, tracks: Track[]) => {
    enqueueLyrics(Array.isArray(tracks) ? tracks : [], true)
    return true
  })

  const warmLibraryLyrics = async () => {
    const tracks: Track[] = []
    try {
      tracks.push(...db.getAllLocalTracks())
    } catch {
      // ignore
    }
    try {
      for (const playlist of db.listVinylPlaylists()) {
        try {
          tracks.push(...db.getVinylPlaylistTracks(playlist.id))
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
    try {
      const saved = db.getSettings().lastPlayback
      if (saved?.queue) tracks.push(...saved.queue)
    } catch {
      // ignore
    }
    const timeout = <T,>(p: Promise<T>, ms: number): Promise<T | null> =>
      Promise.race([p.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))])
    try {
      const connected = await getConnectedSources()
      await Promise.all(
        connected
          .filter((src) => src !== 'local')
          .map(async (src) => {
            try {
              const provider = registry.get(src) as unknown as {
                getLyricsPrefetchTracks?: () => Promise<Track[]>
                getAlbumShelf?: () => Promise<AlbumShelfResult>
              }
              if (typeof provider.getLyricsPrefetchTracks === 'function') {
                const list = await timeout(provider.getLyricsPrefetchTracks(), 15000)
                if (list && list.length > 0) tracks.push(...list)
              } else if (typeof provider.getAlbumShelf === 'function') {
                const shelf = await timeout(provider.getAlbumShelf(), 10000)
                if (shelf) {
                  for (const alb of [...shelf.visibleAlbums, ...shelf.hiddenAlbums, ...(shelf.singles ?? [])]) {
                    if (alb.tracks) tracks.push(...alb.tracks)
                  }
                }
              }
            } catch {
              // partial prefetch is fine
            }
          })
      )
    } catch {
      // ignore
    }
    const uniqueTracks = Array.from(
      new Map(tracks.map((t) => [`${t.source}::${t.id}`, t])).values()
    ).slice(0, 500)
    enqueueLyrics(uniqueTracks, false)
  }
  setTimeout(() => {
    void warmLibraryLyrics()
  }, 3000).unref?.()

  ipcMain.handle('library:getLyrics', async (_e, track: Track, fastCacheOnly = false) => {
    const isLocal = track.source === 'local'
    let base: LyricResult
    if (isLocal) {
      base = await registry.get('local').getLyrics(track).catch(() => ({ lines: [], source: 'none' as const }))
      if (base.lines.length === 0) base = await resolveSyncedLyrics(track)
    } else if (fastCacheOnly) {
      const stored = readStoredLyrics(db, track)
      base = stored.result ?? { lines: [], source: 'none' }
    } else {
      base = await resolveSyncedLyrics(track)
    }
    base = sanitizeLyricResult(base, track)
    const translationEnabled = db.getSettings().showLyricTranslation !== false
    if (!translationEnabled) {
      // Master switch is off: never run auto-translation, never leak cached translation lines.
      return sanitizeLyricResult(
        {
          ...base,
          lines: base.lines.map((line) => ({ ...line, translation: undefined }))
        },
        track
      )
    }
    if (isLocal) {
      const ruMap = loadRuLinesMapForFile(track.filePath)
      if (ruMap) {
        return sanitizeLyricResult(
          { ...base, lines: applyRuTranslations(base.lines, ruMap) },
          track
        )
      }
    }
    const translated = await ensureBilingualLyrics(
      track,
      base,
      cache,
      Boolean(fastCacheOnly) || localOnly(track.source)
    )
    return sanitizeLyricResult(
      { ...translated, lines: applyRuTranslations(translated.lines, null) },
      track
    )
  })
  ipcMain.handle('library:recordPlay', (_e, source: MusicSource, trackId: string) => {
    return db.incrementPlayCount(source, trackId)
  })
  ipcMain.handle('library:toggleLikeTrack', async (_e, track: Track, targetLiked: boolean) => {
    if (track.source === 'local') {
      const next = db.toggleLocalTrackLike(track.id)
      windowManager.emitLibraryChanged('local')
      return {
        ok: true,
        liked: next,
        synced: true,
        message: next ? tm('Added to "My Favorite Local Music"') : tm('Unliked')
      }
    }
    const provider = registry.get(track.source)
    if (provider.toggleLikeTrack) {
      return provider.toggleLikeTrack(track, targetLiked)
    }
    return { ok: false, liked: !targetLiked, synced: false, message: tm('The current audio source does not support simultaneous likes.') }
  })
  ipcMain.handle('library:toggleCollectAlbum', async (_e, album: Album, targetCollected: boolean) => {
    if (!album || !album.id || !album.source || (album.source as string) === 'all') {
      return { ok: false, collected: !targetCollected, synced: false, message: tm('Could not load album tracks') }
    }
    if (!targetCollected) {
      db.removeSavedAlbum(album.source, album.id)
      return { ok: true, collected: false, synced: true, message: tm('Removed from library') }
    }
    try {
      let full: Album | null = db.getSavedAlbum(album.source, album.id)
      if (!full) {
        if (album.tracks && album.tracks.length > 0 && album.tracklistComplete !== false) {
          full = album
        } else {
          full = await resolveAlbumDetail(album.source, album.id, album)
        }
      }
      if (!full || !Array.isArray(full.tracks) || full.tracks.length === 0) {
        return { ok: false, collected: false, synced: false, message: tm('Could not load album tracks') }
      }
      const tracks = full.tracks
      const complete = full.tracklistComplete !== false
      const isSingle =
        typeof full.isSingle === 'boolean' ? full.isSingle : complete && tracks.length === 1
      const saved: Album = {
        ...album,
        ...full,
        id: album.id,
        source: album.source,
        title: full.title || album.title,
        artist: full.artist || album.artist,
        coverUrl: full.coverUrl ?? album.coverUrl,
        tracks,
        tracklistComplete: complete,
        trackCount: complete ? Math.max(full.trackCount || 0, tracks.length) : 0,
        isSingle,
        isExplicitlyCollected: true
      }
      try {
        db.unhideLibraryItem(albumHiddenKey(saved))
      } catch {
        // ignore hidden-row cleanup failure
      }
      db.saveAlbum(saved)
      return { ok: true, collected: true, synced: true, message: tm('Added to library'), album: saved }
    } catch {
      return {
        ok: false,
        collected: false,
        synced: false,
        message: tm('Failed to add album to library')
      }
    }
  })
  ipcMain.handle('library:addTrackToPlaylist', async (_e, playlist: Playlist, track: Track) => {
    if (playlist.isVinylPlaylist) {
      const res = db.addTrackToVinylPlaylist(playlist.id, track)
      return {
        ok: res.ok,
        synced: true,
        alreadyExists: res.alreadyExists,
        message: res.alreadyExists ? tm('Track is already in this playlist') : undefined
      }
    }
    const provider = registry.get(playlist.source)
    if (provider.addTrackToPlaylist) {
      return provider.addTrackToPlaylist(playlist, track)
    }
    return { ok: false, synced: false, message: tm('This playlist is read-only. Save a copy to Vinyl to edit it.') }
  })
  ipcMain.handle('library:createPlaylist', async (_e, source: MusicSource, title: string) => {
    const provider = registry.get(source)
    if (provider.createPlaylist) {
      return provider.createPlaylist(title)
    }
    return { ok: false, message: tm('The current music source does not currently support creating playlists') }
  })

  // ---- Remote Cover Disk Caching (also enables CORS-free Canvas palette extraction) ----
  ipcMain.handle('cover:cacheRemote', async (_e, remoteUrl: string) => {
    if (!remoteUrl || remoteUrl.startsWith('vinyl-local://')) return remoteUrl
    let parsed: URL
    try {
      parsed = new URL(remoteUrl)
    } catch {
      return remoteUrl
    }
    if (!['https:', 'http:'].includes(parsed.protocol)) return remoteUrl
    const host = parsed.hostname.toLowerCase()
    // Block loopback/link-local/metadata hosts from renderer-controlled URL fetches.
    if (
      host === 'localhost' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host === '169.254.169.254' ||
      host.endsWith('.localhost') ||
      /^127\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^0\./.test(host)
    ) {
      return remoteUrl
    }
    const hash = DiskCache.hashKey(remoteUrl)
    for (const ext of ['jpg', 'png', 'webp']) {
      const existing = cache.getCoverPath(`${hash}.${ext}`)
      if (existing) {
        return `vinyl-local://cover/${encodeURIComponent(`${hash}.${ext}`)}`
      }
    }
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 10000)
      const res = await fetch(remoteUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
        },
        redirect: 'follow',
        signal: controller.signal
      }).finally(() => clearTimeout(timer))
      if (!res.ok) return remoteUrl
      const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
      if (!contentType.startsWith('image/')) return remoteUrl
      const declared = Number(res.headers.get('content-length') ?? 0)
      if (Number.isFinite(declared) && declared > 10 * 1024 * 1024) return remoteUrl
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length === 0 || buf.length > 10 * 1024 * 1024) return remoteUrl
      const ext = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg'
      const fileName = cache.putCover(hash, buf, ext)
      return `vinyl-local://cover/${encodeURIComponent(fileName)}`
    } catch {
      return remoteUrl
    }
  })

  // Legacy square motion-cover sidecars are removed; local tracks use the full-screen ClipStage instead.
  ipcMain.handle('cover:getMotionCover', () => null)

  // ---- Full-screen synchronized movie clips for local library tracks ----
  ipcMain.handle('clip:getForTrack', (_e, trackId?: string) => {
    if (!trackId) return null
    const localTrack = db.getLocalTrackById(String(trackId))
    if (!localTrack?.filePath || !existsSync(localTrack.filePath)) return null
    const match = /^(\d{3})\s*-\s*/.exec(basename(localTrack.filePath))
    if (!match) return null
    const index = Number(match[1])
    let root = dirname(dirname(dirname(localTrack.filePath)))
    let metaPath = join(root, '.clips', 'clips_meta.json')
    if (!existsSync(metaPath)) {
      for (const folder of db.getLocalFolders()) {
        const candidate = join(folder.path, '.clips', 'clips_meta.json')
        if (existsSync(candidate)) {
          metaPath = candidate
          root = folder.path
          break
        }
      }
    }
    if (!existsSync(metaPath)) return null
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf-8')) as {
        clips?: Record<string, Record<string, unknown>>
      }
      const entry = meta.clips?.[String(index)]
      if (!entry) return null
      const clipFile = join(root, '.clips', String(entry.file))
      if (!existsSync(clipFile)) return null
      let clipLyrics: unknown = undefined
      const lyricsFile = join(root, '.clips', 'lyrics', `${index}.json`)
      if (existsSync(lyricsFile)) {
        try {
          const parsed = JSON.parse(readFileSync(lyricsFile, 'utf-8'))
          if (Array.isArray(parsed) && parsed.length > 0) {
            const ruMap = loadRuLinesMap(root)
            clipLyrics = parsed.map((line: Record<string, unknown>) => {
              if (!line || typeof line !== 'object') return line
              const text = typeof line.text === 'string' ? line.text.trim() : ''
              const ru = ruMap && text ? ruMap[text] : undefined
              if (ru && !lyricsTextEqual(text, ru) && !hasCyrillic(typeof line.translation === 'string' ? line.translation : '')) {
                return { ...line, translation: ru }
              }
              if (typeof line.translation === 'string' && lyricsTextEqual(text, line.translation)) {
                return { ...line, translation: undefined }
              }
              return line
            })
          }
        } catch {
          // malformed clip lyric sidecar is ignored; renderer falls back to mapped album LRC
        }
      }
      return { ...entry, index, lyrics: clipLyrics, url: `vinyl-local://clip/${index}` }
    } catch {
      return null
    }
  })

  // ---- Online Auth ----
  ipcMain.handle('auth:getStatus', (_e, source: OnlineSource) => {
    return registry.getOnline(source).getAuthStatus()
  })
  ipcMain.handle('auth:webFallback', (_e, source: OnlineSource) => {
    const provider = registry.getOnline(source)
    return provider.openWebLoginFallback ? provider.openWebLoginFallback() : provider.getAuthStatus()
  })
  ipcMain.handle('auth:deviceStart', (_e, source: OnlineSource) => {
    const provider = registry.getOnline(source)
    return provider.startDeviceLogin ? provider.startDeviceLogin() : null
  })
  ipcMain.handle('auth:devicePoll', (_e, source: OnlineSource, loginId: string) => {
    const provider = registry.getOnline(source)
    return provider.pollDeviceLogin ? provider.pollDeviceLogin(loginId) : { status: 'error', message: 'Not supported' }
  })
  ipcMain.handle('app:openExternal', async (_e, url: string) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return false
    await shell.openExternal(url)
    return true
  })

  ipcMain.handle('app:openAuthUrl', async (_e, url: string) => {
    return openAuthUrlInBestBrowser(url)
  })
  ipcMain.handle('auth:setToken', async (_e, source: OnlineSource, token: string) => {
    const provider = registry.getOnline(source)
    if (!provider.setToken) return provider.getAuthStatus()
    return provider.setToken(token)
  })
  ipcMain.handle('auth:logout', async (_e, source: OnlineSource) => {
    const result = await registry.getOnline(source).logout()
    clearProviderPlaylistsCache(source)
    return result
  })
  ipcMain.handle('customSource:getConfig', () => {
    return registry.custom.getConfig()
  })
  ipcMain.handle('customSource:saveConfig', (_e, config: CustomSourceConfig) => {
    return registry.custom.saveConfigAndConnect(config)
  })

  // ---- Settings & Cache ----
  ipcMain.handle('settings:get', () => db.getSettings())
  ipcMain.handle('network:proxyStatus', () => inspectNetworkProxy(db.getSettings()))

  ipcMain.handle('settings:save', (_e, partial: Partial<AppSettings>) => {
    const saved = db.saveSettings(partial)
    if (partial.appLanguage !== undefined) {
      setMainLanguage(saved.appLanguage)
      windowManager.onLanguageChanged()
    }
    if (
      partial.networkProxyMode !== undefined ||
      partial.networkProxyUrl !== undefined ||
      partial.networkProxyBypass !== undefined
    ) {
      void applyNetworkProxy(saved)
    }
    windowManager.applySettings(saved)
    return saved
  })
  ipcMain.handle('cache:stats', () => cache.getStats())
  ipcMain.handle('cache:clear', () => cache.clear())
  ipcMain.handle('cache:clearAudio', () => cache.clearAudio())
  ipcMain.handle('cache:clearMetadata', () => cache.clearCoversAndLyrics())

  // ---- Mini Widget & Desktop Lyrics Sync ----
  ipcMain.on('player:syncSnapshot', (_e, snapshot: PlayerSnapshot) => {
    windowManager.updateSnapshot(snapshot)
  })
  ipcMain.handle('player:getSnapshot', () => windowManager.getSnapshot())
  ipcMain.on('lyrics:syncSnapshot', (_e, snapshot: DesktopLyricsSnapshot) => {
    windowManager.updateDesktopLyricsSnapshot(snapshot)
  })
  ipcMain.handle('lyrics:getSnapshot', () => windowManager.getDesktopLyricsSnapshot())
  ipcMain.handle('lyrics:updateSettings', (_e, partial: Partial<DesktopLyricsSettings>) => {
    const cur = db.getSettings()
    const next: DesktopLyricsSettings = {
      ...(cur.desktopLyrics ?? {
        fontSize: 28,
        theme: 'ambient',
        showTranslation: true,
        locked: false
      }),
      ...partial
    }
    db.saveSettings({ desktopLyrics: next })
    windowManager.broadcastDesktopLyricsSettings(next)
    return next
  })
  ipcMain.on('player:remoteCommand', (_e, cmd: RemotePlayerCommand) => {
    windowManager.dispatchRemoteCommand(cmd)
  })
}
