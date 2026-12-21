import { app, dialog, ipcMain, shell } from 'electron'
import { existsSync, readFileSync, statSync } from 'fs'
import { basename, dirname, join } from 'path'
import type {
  Album,
  AppSettings,
  AudioQuality,
  CustomSourceConfig,
  DesktopLyricsSettings,
  DesktopLyricsSnapshot,
  ExploreFeed,
  LibrarySource,
  LyricResult,
  MusicSource,
  OnlineSource,
  PlayerSnapshot,
  Playlist,
  SearchResult,
  Track,
  TrackNoteColor
} from '../shared/types'
import { ensureBilingualLyrics } from './domain/lyricTranslator'
import {
  buildUnifiedShelf,
  mergeAlbums,
  mergePlaylists,
  mergeSearchResults,
  mergeTracks
} from './domain/unifiedLibrary'
import { setMainLanguage, tm } from './i18n'
import type { ProviderRegistry } from './providers/registry'
import type { VinylDatabase } from './storage/database'
import { DiskCache } from './storage/diskCache'
import type { RemotePlayerCommand, WindowManager } from './windowManager'

export function registerIpcHandlers(deps: {
  db: VinylDatabase
  cache: DiskCache
  registry: ProviderRegistry
  windowManager: WindowManager
}): void {
  const { db, cache, registry, windowManager } = deps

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
      if (ru && ru !== typed) return { ...line, translation: ru }
      if (line.translation && !hasCyrillic(line.translation)) return { ...line, translation: undefined }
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
  const isOnlineProfileSource = (source: MusicSource): boolean =>
    source === 'yandex' || source === 'youtube' || source === 'spotify' || source === 'soundcloud' || source === 'vk'

  const getConnectedSources = async (): Promise<MusicSource[]> => {
    const connected: MusicSource[] = []
    for (const src of ['yandex', 'vk', 'soundcloud', 'youtube', 'spotify', 'custom'] as const) {
      try {
        const st = await registry.getOnline(src).getAuthStatus()
        if (st.loggedIn) connected.push(src)
      } catch {
        // ignore a broken source; the rest stay available
      }
    }
    if (db.getLocalFolders().length > 0) connected.push('local')
    return connected
  }

  const getProfileSlotCount = async (): Promise<number> => {
    let count = 0
    for (const src of ['yandex', 'youtube', 'spotify', 'soundcloud', 'vk'] as const) {
      try {
        if ((await registry.getOnline(src).getAuthStatus()).loggedIn) count += 1
      } catch {
        // ignore
      }
    }
    return count
  }

  ipcMain.handle('library:getProfileSlots', async () => ({
    used: await getProfileSlotCount(),
    max: 5,
    profileSources: ['yandex', 'youtube', 'spotify', 'soundcloud', 'vk']
  }))

  ipcMain.handle('library:getAlbumShelf', async (_e, source: LibrarySource) => {
    if (source !== 'all') return registry.get(source).getAlbumShelf()
    const connected = await getConnectedSources()
    const settled = await Promise.allSettled(
      connected.map(async (src) => ({ source: src, shelf: await registry.get(src).getAlbumShelf() }))
    )
    const groups: Array<{ source: MusicSource; albums: Album[] }> = []
    for (const item of settled) {
      if (item.status !== 'fulfilled') continue
      const { source: src, shelf } = item.value
      groups.push({
        source: src,
        albums: [...shelf.visibleAlbums, ...shelf.hiddenAlbums, ...(shelf.singles ?? [])]
      })
    }
    const merged = mergeAlbums(groups)
    return buildUnifiedShelf(merged, 'all')
  })

  ipcMain.handle('library:getPlaylists', async (_e, source: LibrarySource) => {
    const native = db.listVinylPlaylists()
    if (source === 'all') {
      const connected = await getConnectedSources()
      const settled = await Promise.allSettled(
        connected
          .filter((src): src is Exclude<MusicSource, 'local'> => src !== 'local')
          .map((src) => registry.get(src).getPlaylists())
      )
      const providerLists = settled
        .filter((r): r is PromiseFulfilledResult<Playlist[]> => r.status === 'fulfilled')
        .map((r) => r.value)
      return mergePlaylists([native, ...providerLists])
    }
    const providerLists = await registry.get(source).getPlaylists()
    return mergePlaylists([native, providerLists])
  })

  ipcMain.handle('library:getExploreFeed', async (_e, source: LibrarySource, refreshSeed?: number) => {
    if (source === 'all') {
      const connected = await getConnectedSources()
      const settled = await Promise.allSettled(
        connected
          .filter((src): src is MusicSource => src !== 'local')
          .map((src) => registry.get(src).getExploreFeed?.(refreshSeed))
      )
      const feeds = settled
        .filter(
          (r): r is PromiseFulfilledResult<ExploreFeed | undefined> =>
            r.status === 'fulfilled' && Boolean(r.value)
        )
        .map((r) => r.value as ExploreFeed)
      const tracks = mergeTracks(
        feeds.map((f) => ({ source: f.source as MusicSource, tracks: [...f.guessYouLike, ...f.daily30] }))
      )
      const first = feeds[0]
      return {
        source: 'all',
        generatedAt: Date.now(),
        dateLabel: first?.dateLabel ?? new Date().toISOString().slice(0, 10),
        guessYouLike: tracks.slice(0, 24),
        daily30: tracks.slice(0, 30),
        top30Days: [],
        similarTracks: tracks.slice(0, 12),
        similarPlaylists: mergePlaylists(feeds.map((f) => f.similarPlaylists ?? [])),
        tasteProfile: {
          topArtists: [],
          topGenres: [],
          similarArtists: [],
          summary: ''
        }
      } satisfies ExploreFeed
    }
    const provider = registry.get(source)
    if (provider.getExploreFeed) {
      return provider.getExploreFeed(refreshSeed)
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
      if (source === 'all') return []
      const provider = registry.get(source)
      if (provider.getGuessYouLikeBatch) {
        return provider.getGuessYouLikeBatch(excludeSongIds)
      }
      return []
    }
  )
  ipcMain.handle('library:getAlbumDetail', (_e, source: LibrarySource, albumId: string, hintAlbum?: Album) => {
    if (source === 'all' || hintAlbum?.isMerged) return hintAlbum ?? null
    return registry.get(source).getAlbumDetail(albumId, hintAlbum)
  })
  ipcMain.handle('library:getPlaylistTracks', (_e, source: MusicSource, playlistId: string) => {
    if (playlistId.startsWith('vinyl-pl-')) return db.getVinylPlaylistTracks(playlistId)
    return registry.get(source).getPlaylistTracks(playlistId)
  })
  ipcMain.handle(
    'library:getArtistDetail',
    (_e, source: MusicSource, artistName: string, hintId?: string) => {
      return registry.get(source).getArtistDetail(artistName, hintId)
    }
  )
  ipcMain.handle('library:search', async (_e, source: LibrarySource, keyword: string): Promise<SearchResult> => {
    if (source !== 'all') return registry.get(source).search(keyword)
    const connected = await getConnectedSources()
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
    const merged = mergeSearchResults(results, keyword)
    const q = keyword.trim().toLowerCase()
    const nativeMatches = db
      .listVinylPlaylists()
      .filter((p) => p.title.toLowerCase().includes(q))
      .map((p) => ({ ...p, origin: 'vinyl' as const }))
    merged.playlists = [...nativeMatches, ...(merged.playlists ?? [])]
    return merged
  })

  // ---- Vinyl-owned cross-source playlists ----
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
    db.deleteVinylPlaylist(playlistId)
    return { ok: true, synced: true }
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

  ipcMain.handle(
    'library:resolveStream',
    async (_e, track: Track, quality: AudioQuality) => {
      if (track.source !== 'local' && !track.source) {
        return { url: '', actualQuality: quality, requestedQuality: quality }
      }
      if (track.source === 'spotify' || track.source === 'soundcloud') {
        const fullMatched = await resolveCrossSourceFullTrack(track, quality)
        if (fullMatched) return fullMatched
      }
      return registry.get(track.source).resolveStreamUrl(track, quality)
    }
  )

  const rawLyricsMemCache = new Map<string, LyricResult>()
  ipcMain.handle('library:getLyrics', async (_e, track: Track, fastCacheOnly = false) => {
    const cacheKey = `raw-lrc-v4::${track.source}::${track.id}`
    const isLocal = track.source === 'local'
    // Local lyrics are read from disk on demand so freshly generated word-timing
    // sidecars (*.words.json) and translation updates appear without stale-cache delays.
    let base = isLocal ? undefined : rawLyricsMemCache.get(cacheKey)
    if (!base && !isLocal) {
      const diskJson = cache.getLyric(cacheKey)
      if (diskJson) {
        try {
          const parsed = JSON.parse(diskJson) as LyricResult
          if (Array.isArray(parsed?.lines) && parsed.lines.length > 0) {
            base = parsed
            rawLyricsMemCache.set(cacheKey, base)
          }
        } catch {
          // ignore corrupted cache
        }
      }
    }
    if (!base) {
      base = await registry.get(track.source).getLyrics(track)
      if (!isLocal && base.lines.length > 0) {
        rawLyricsMemCache.set(cacheKey, base)
        if (rawLyricsMemCache.size > 160) {
          const oldest = rawLyricsMemCache.keys().next().value
          if (oldest) rawLyricsMemCache.delete(oldest)
        }
        try {
          cache.putLyric(cacheKey, JSON.stringify(base))
        } catch {
          // ignore disk write failure
        }
      }
    }
    if (track.source === 'local') {
      const ruMap = loadRuLinesMapForFile(track.filePath)
      if (ruMap) {
        return { ...base, lines: applyRuTranslations(base.lines, ruMap) }
      }
    }
    const translated = await ensureBilingualLyrics(
      track,
      base,
      cache,
      Boolean(fastCacheOnly) || localOnly(track.source)
    )
    return { ...translated, lines: applyRuTranslations(translated.lines, null) }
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
    const provider = registry.get(album.source)
    if (provider.toggleCollectAlbum) {
      return provider.toggleCollectAlbum(album, targetCollected)
    }
    return { ok: false, collected: !targetCollected, synced: false, message: tm('The current audio source does not currently support collection album synchronization.') }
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
    const hash = DiskCache.hashKey(remoteUrl)
    for (const ext of ['jpg', 'png', 'webp']) {
      const existing = cache.getCoverPath(`${hash}.${ext}`)
      if (existing) {
        return `vinyl-local://cover/${encodeURIComponent(`${hash}.${ext}`)}`
      }
    }
    try {
      const res = await fetch(remoteUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
        }
      })
      if (!res.ok) return remoteUrl
      const contentType = res.headers.get('content-type') ?? ''
      const ext = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg'
      const buf = Buffer.from(await res.arrayBuffer())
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
              if (ru && ru !== text && !hasCyrillic(typeof line.translation === 'string' ? line.translation : '')) {
                return { ...line, translation: ru }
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
  ipcMain.handle('auth:setToken', async (_e, source: OnlineSource, token: string) => {
    const provider = registry.getOnline(source)
    if (!provider.setToken) return provider.getAuthStatus()
    return provider.setToken(token)
  })
  ipcMain.handle('auth:logout', async (_e, source: OnlineSource) => {
    return registry.getOnline(source).logout()
  })
  ipcMain.handle('customSource:getConfig', () => {
    return registry.custom.getConfig()
  })
  ipcMain.handle('customSource:saveConfig', (_e, config: CustomSourceConfig) => {
    return registry.custom.saveConfigAndConnect(config)
  })

  // ---- Settings & Cache ----
  ipcMain.handle('settings:get', () => db.getSettings())
  ipcMain.handle('settings:save', (_e, partial: Partial<AppSettings>) => {
    const saved = db.saveSettings(partial)
    if (partial.appLanguage !== undefined) {
      setMainLanguage(saved.appLanguage)
      windowManager.onLanguageChanged()
    }
    windowManager.applySettings(saved)
    return saved
  })
  ipcMain.handle('cache:stats', () => cache.getStats())
  ipcMain.handle('cache:clear', () => cache.clear())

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
