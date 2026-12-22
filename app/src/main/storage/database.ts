import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_AUDIO_DSP,
  DEFAULT_DESKTOP_LYRICS,
  type Album,
  type AppSettings,
  type HiddenLibraryItem,
  type LocalFolderInfo,
  type MusicSource,
  type Playlist,
  type Track,
  type TrackNote,
  type TrackNoteColor
} from '../../shared/types'

let sqlJsPromise: Promise<SqlJsStatic> | null = null
export const FAVORITES_PLAYLIST_ID = 'vinyl-favorites'

function locateSqlWasm(customWasmPath?: string): string | undefined {
  if (customWasmPath && existsSync(customWasmPath)) return customWasmPath
  const candidates = [
    join(__dirname, 'sql-wasm.wasm'),
    join(__dirname, '../main/sql-wasm.wasm'),
    join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm'),
    join(process.resourcesPath ?? '', 'app.asar.unpacked/out/main/sql-wasm.wasm'),
    join(process.resourcesPath ?? '', 'app.asar.unpacked/node_modules/sql.js/dist/sql-wasm.wasm')
  ]
  for (const p of candidates) {
    if (p && existsSync(p)) return p
  }
  return undefined
}

async function getSqlJs(customWasmPath?: string): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    const wasmFile = locateSqlWasm(customWasmPath)
    sqlJsPromise = initSqlJs(wasmFile ? { locateFile: () => wasmFile } : undefined)
  }
  return sqlJsPromise
}

export interface LocalTrackRow {
  id: string
  filePath: string
  folderPath: string
  mtimeMs: number
  title: string
  artist: string
  albumId: string
  albumTitle: string
  year?: number
  genre?: string
  trackNo?: number
  duration: number
  coverKey?: string
  lrcPath?: string
  liked: boolean
}

export interface LocalPlaylistRow {
  id: string
  title: string
  createdAt: number
  trackIds: string[]
}

export class VinylDatabase {
  private db!: Database
  private readonly dbPath: string
  private readonly wasmPath?: string
  private persistTimer: NodeJS.Timeout | null = null
  private dirty = false
  private recoveredFromBackup = false

  constructor(dbPath: string, wasmPath?: string) {
    this.dbPath = dbPath
    this.wasmPath = wasmPath
  }

  async init(): Promise<void> {
    const SQL = await getSqlJs(this.wasmPath)
    mkdirSync(dirname(this.dbPath), { recursive: true })
    this.db = this.openDatabaseWithRecovery(SQL)
    this.migrate()
    this.ensureFavoritesPlaylist()
    this.flushSync()
  }

  ensureFavoritesPlaylist(): void {
    const now = Date.now()
    this.db.run(
      `INSERT OR IGNORE INTO vinyl_playlists (id, title, created_at, updated_at) VALUES ('vinyl-favorites', ?, ?, ?)`,
      ['Favorites', now, now]
    )
  }

  private openDatabaseWithRecovery(SQL: SqlJsStatic): Database {
    const candidates = [this.dbPath, `${this.dbPath}.bak`]
    for (const candidate of candidates) {
      if (!existsSync(candidate)) continue
      try {
        const buf = readFileSync(candidate)
        if (buf.length === 0) continue
        if (candidate.endsWith('.bak')) this.recoveredFromBackup = true
        return new SQL.Database(buf)
      } catch {
        // Try the next recovery copy.
      }
    }
    return new SQL.Database()
  }

  private migrate(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS local_folders (
        path TEXT PRIMARY KEY,
        added_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS local_tracks (
        id TEXT PRIMARY KEY,
        file_path TEXT UNIQUE NOT NULL,
        folder_path TEXT NOT NULL,
        mtime_ms REAL NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        album_id TEXT NOT NULL,
        album_title TEXT NOT NULL,
        year INTEGER,
        genre TEXT,
        track_no INTEGER,
        duration REAL NOT NULL DEFAULT 0,
        cover_key TEXT,
        lrc_path TEXT,
        liked INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_local_tracks_folder ON local_tracks(folder_path);
      CREATE INDEX IF NOT EXISTS idx_local_tracks_album ON local_tracks(album_id);

      CREATE TABLE IF NOT EXISTS local_playlists (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS local_playlist_tracks (
        playlist_id TEXT NOT NULL,
        track_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        PRIMARY KEY (playlist_id, track_id)
      );

      CREATE TABLE IF NOT EXISTS play_counts (
        source TEXT NOT NULL,
        track_id TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        last_played_at INTEGER NOT NULL,
        PRIMARY KEY (source, track_id)
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS track_notes (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        track_id TEXT NOT NULL,
        content TEXT NOT NULL,
        timestamp_sec REAL,
        color TEXT NOT NULL DEFAULT 'parchment',
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_track_notes_lookup ON track_notes(source, track_id);

      CREATE TABLE IF NOT EXISTS track_genres (
        source TEXT NOT NULL,
        track_id TEXT NOT NULL,
        genre_name TEXT NOT NULL,
        language TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (source, track_id)
      );

      CREATE TABLE IF NOT EXISTS json_cache (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vinyl_playlists (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vinyl_playlist_tracks (
        playlist_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        source TEXT NOT NULL,
        track_id TEXT NOT NULL,
        track_json TEXT NOT NULL,
        PRIMARY KEY (playlist_id, source, track_id)
      );

      CREATE INDEX IF NOT EXISTS idx_vinyl_playlist_tracks_playlist
        ON vinyl_playlist_tracks(playlist_id, position);

      CREATE TABLE IF NOT EXISTS hidden_library_items (
        key TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        artist TEXT,
        cover_url TEXT,
        source TEXT,
        item_id TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS saved_albums (
        source TEXT NOT NULL,
        album_id TEXT NOT NULL,
        album_json TEXT NOT NULL,
        added_at INTEGER NOT NULL,
        PRIMARY KEY (source, album_id)
      );

      CREATE TABLE IF NOT EXISTS wall_tracks (
        source TEXT NOT NULL,
        track_id TEXT NOT NULL,
        track_json TEXT NOT NULL,
        added_at INTEGER NOT NULL,
        PRIMARY KEY (source, track_id)
      );

      CREATE TABLE IF NOT EXISTS blocked_tracks (
        key TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        track_id TEXT NOT NULL,
        sig TEXT NOT NULL,
        title TEXT,
        artist TEXT,
        cover_url TEXT,
        added_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_blocked_tracks_sig ON blocked_tracks(sig);
    `)
    // Lightweight forward-only column migrations for existing profiles.
    const playlistColumns = new Set<string>()
    const colStmt = this.db.prepare("PRAGMA table_info('vinyl_playlists')")
    while (colStmt.step()) {
      playlistColumns.add(String(colStmt.getAsObject().name ?? ''))
    }
    colStmt.free()
    if (!playlistColumns.has('description')) {
      try {
        this.db.run('ALTER TABLE vinyl_playlists ADD COLUMN description TEXT')
      } catch {
        // ignore if another instance migrated it first
      }
    }
    if (!playlistColumns.has('cover_file')) {
      try {
        this.db.run('ALTER TABLE vinyl_playlists ADD COLUMN cover_file TEXT')
      } catch {
        // ignore
      }
    }
  }

  private schedulePersist(): void {
    this.dirty = true
    if (this.persistTimer) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      try {
        this.flushSync()
      } catch (err) {
        console.error('[vinyl/database] deferred flush failed', err)
      }
    }, 300)
  }

  /** Durable synchronous write used for user-visible library/playlist edits. */
  private persistNow(): void {
    this.dirty = true
    this.flushSync()
  }

  flushSync(): void {
    if (!this.db) return
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    mkdirSync(dirname(this.dbPath), { recursive: true })
    const data = Buffer.from(this.db.export())
    const tmpPath = `${this.dbPath}.tmp`
    writeFileSync(tmpPath, data)
    try {
      if (existsSync(this.dbPath) && !this.recoveredFromBackup) {
        try {
          copyFileSync(this.dbPath, `${this.dbPath}.bak`)
        } catch {
          // Backup is best-effort; the primary write still proceeds.
        }
      }
      try {
        renameSync(tmpPath, this.dbPath)
      } catch {
        // Windows antivirus/indexers can briefly lock the database file. Fall back to
        // copying the fully written temp file over the target before deleting it.
        copyFileSync(tmpPath, this.dbPath)
        try {
          unlinkSync(tmpPath)
        } catch {
          // ignore
        }
      }
    } catch (err) {
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath)
      } catch {
        // ignore
      }
      throw err
    }
    this.dirty = false
    this.recoveredFromBackup = false
  }

  close(): void {
    if (this.dirty) {
      this.flushSync()
    }
    if (this.db) {
      this.db.close()
    }
  }

  // ---- Local Folders ----

  addLocalFolder(folderPath: string): void {
    this.db.run(
      'INSERT OR IGNORE INTO local_folders (path, added_at) VALUES (?, ?)',
      [folderPath, Date.now()]
    )
    this.schedulePersist()
  }

  removeLocalFolder(folderPath: string): void {
    this.db.run('DELETE FROM local_folders WHERE path = ?', [folderPath])
    this.db.run('DELETE FROM local_tracks WHERE folder_path = ?', [folderPath])
    this.schedulePersist()
  }

  getLocalFolders(): LocalFolderInfo[] {
    const stmt = this.db.prepare(`
      SELECT f.path, f.added_at, COUNT(t.id) AS track_count
      FROM local_folders f
      LEFT JOIN local_tracks t ON t.folder_path = f.path
      GROUP BY f.path
      ORDER BY f.added_at ASC
    `)
    const out: LocalFolderInfo[] = []
    while (stmt.step()) {
      const row = stmt.getAsObject()
      out.push({
        path: String(row.path),
        addedAt: Number(row.added_at),
        trackCount: Number(row.track_count ?? 0)
      })
    }
    stmt.free()
    return out
  }

  // ---- Local Tracks ----

  getTrackMtimeMap(folderPath: string): Map<string, number> {
    const stmt = this.db.prepare(
      'SELECT file_path, mtime_ms FROM local_tracks WHERE folder_path = ?'
    )
    stmt.bind([folderPath])
    const map = new Map<string, number>()
    while (stmt.step()) {
      const row = stmt.getAsObject()
      map.set(String(row.file_path), Number(row.mtime_ms))
    }
    stmt.free()
    return map
  }

  upsertLocalTracks(tracks: LocalTrackRow[]): void {
    if (tracks.length === 0) return
    this.db.run('BEGIN TRANSACTION')
    try {
      const stmt = this.db.prepare(`
        INSERT INTO local_tracks (
          id, file_path, folder_path, mtime_ms, title, artist, album_id, album_title,
          year, genre, track_no, duration, cover_key, lrc_path, liked
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(file_path) DO UPDATE SET
          folder_path = excluded.folder_path,
          mtime_ms = excluded.mtime_ms,
          title = excluded.title,
          artist = excluded.artist,
          album_id = excluded.album_id,
          album_title = excluded.album_title,
          year = excluded.year,
          genre = excluded.genre,
          track_no = excluded.track_no,
          duration = excluded.duration,
          cover_key = excluded.cover_key,
          lrc_path = excluded.lrc_path
      `)
      for (const t of tracks) {
        stmt.run([
          t.id,
          t.filePath,
          t.folderPath,
          t.mtimeMs,
          t.title,
          t.artist,
          t.albumId,
          t.albumTitle,
          t.year ?? null,
          t.genre ?? null,
          t.trackNo ?? null,
          t.duration,
          t.coverKey ?? null,
          t.lrcPath ?? null,
          t.liked ? 1 : 0
        ])
      }
      stmt.free()
      this.db.run('COMMIT')
    } catch (err) {
      this.db.run('ROLLBACK')
      throw err
    }
    this.schedulePersist()
  }

  deleteMissingFolderTracks(folderPath: string, existingFilePaths: Set<string>): void {
    const current = this.getTrackMtimeMap(folderPath)
    const toDelete: string[] = []
    for (const fp of current.keys()) {
      if (!existingFilePaths.has(fp)) {
        toDelete.push(fp)
      }
    }
    if (toDelete.length === 0) return
    this.db.run('BEGIN TRANSACTION')
    try {
      const stmt = this.db.prepare('DELETE FROM local_tracks WHERE file_path = ?')
      for (const fp of toDelete) {
        stmt.run([fp])
      }
      stmt.free()
      this.db.run('COMMIT')
    } catch (err) {
      this.db.run('ROLLBACK')
      throw err
    }
    this.schedulePersist()
  }

  getAllLocalTracks(): Track[] {
    const playCounts = this.getPlayCountMap('local')
    const stmt = this.db.prepare(`
      SELECT * FROM local_tracks
      ORDER BY album_title COLLATE NOCASE ASC, track_no ASC, title COLLATE NOCASE ASC
    `)
    const tracks: Track[] = []
    while (stmt.step()) {
      const row = stmt.getAsObject()
      const id = String(row.id)
      tracks.push({
        id,
        source: 'local',
        title: String(row.title),
        artist: String(row.artist),
        albumId: String(row.album_id),
        albumTitle: String(row.album_title),
        duration: Number(row.duration ?? 0),
        trackNo: row.track_no != null ? Number(row.track_no) : undefined,
        year: row.year != null ? Number(row.year) : undefined,
        genre: row.genre != null ? String(row.genre) : undefined,
        coverUrl: row.cover_key ? `vinyl-local://cover/${encodeURIComponent(String(row.cover_key))}` : undefined,
        filePath: String(row.file_path),
        lrcPath: row.lrc_path ? String(row.lrc_path) : undefined,
        liked: Number(row.liked ?? 0) === 1,
        playCount: playCounts.get(id) ?? 0
      })
    }
    stmt.free()
    return tracks
  }

  getLocalTrackById(id: string): Track | null {
    const stmt = this.db.prepare('SELECT * FROM local_tracks WHERE id = ? LIMIT 1')
    stmt.bind([id])
    let track: Track | null = null
    if (stmt.step()) {
      const row = stmt.getAsObject()
      track = {
        id: String(row.id),
        source: 'local',
        title: String(row.title),
        artist: String(row.artist),
        albumId: String(row.album_id),
        albumTitle: String(row.album_title),
        duration: Number(row.duration ?? 0),
        trackNo: row.track_no != null ? Number(row.track_no) : undefined,
        year: row.year != null ? Number(row.year) : undefined,
        genre: row.genre != null ? String(row.genre) : undefined,
        coverUrl: row.cover_key ? `vinyl-local://cover/${encodeURIComponent(String(row.cover_key))}` : undefined,
        filePath: String(row.file_path),
        lrcPath: row.lrc_path ? String(row.lrc_path) : undefined,
        liked: Number(row.liked ?? 0) === 1,
        playCount: this.getPlayCount('local', String(row.id))
      }
    }
    stmt.free()
    return track
  }

  toggleLocalTrackLike(trackId: string): boolean {
    const stmt = this.db.prepare('SELECT liked FROM local_tracks WHERE id = ? LIMIT 1')
    stmt.bind([trackId])
    let next = false
    if (stmt.step()) {
      const current = Number(stmt.getAsObject().liked ?? 0) === 1
      next = !current
    }
    stmt.free()
    this.db.run('UPDATE local_tracks SET liked = ? WHERE id = ?', [next ? 1 : 0, trackId])
    this.schedulePersist()
    return next
  }

  // ---- Local Playlists ----

  createLocalPlaylist(id: string, title: string): void {
    this.db.run(
      'INSERT INTO local_playlists (id, title, created_at) VALUES (?, ?, ?)',
      [id, title, Date.now()]
    )
    this.schedulePersist()
  }

  deleteLocalPlaylist(id: string): void {
    this.db.run('DELETE FROM local_playlist_tracks WHERE playlist_id = ?', [id])
    this.db.run('DELETE FROM local_playlists WHERE id = ?', [id])
    this.schedulePersist()
  }

  addTrackToLocalPlaylist(playlistId: string, trackId: string): void {
    const stmt = this.db.prepare(
      'SELECT COALESCE(MAX(position), -1) AS max_pos FROM local_playlist_tracks WHERE playlist_id = ?'
    )
    stmt.bind([playlistId])
    let pos = 0
    if (stmt.step()) {
      pos = Number(stmt.getAsObject().max_pos ?? -1) + 1
    }
    stmt.free()
    this.db.run(
      'INSERT OR IGNORE INTO local_playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)',
      [playlistId, trackId, pos]
    )
    this.schedulePersist()
  }

  renameLocalPlaylist(id: string, title: string): boolean {
    const clean = title.trim().slice(0, 120)
    if (!clean) return false
    this.db.run('UPDATE local_playlists SET title = ? WHERE id = ?', [clean, id])
    this.schedulePersist()
    return true
  }

  private rewriteLocalPlaylistPositions(playlistId: string): void {
    const stmt = this.db.prepare(
      'SELECT track_id FROM local_playlist_tracks WHERE playlist_id = ? ORDER BY position ASC'
    )
    stmt.bind([playlistId])
    const ids: string[] = []
    while (stmt.step()) ids.push(String(stmt.getAsObject().track_id))
    stmt.free()
    this.db.run('DELETE FROM local_playlist_tracks WHERE playlist_id = ?', [playlistId])
    ids.forEach((trackId, idx) => {
      this.db.run(
        'INSERT INTO local_playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)',
        [playlistId, trackId, idx]
      )
    })
  }

  removeTrackFromLocalPlaylist(playlistId: string, trackId: string): void {
    this.db.run('DELETE FROM local_playlist_tracks WHERE playlist_id = ? AND track_id = ?', [
      playlistId,
      trackId
    ])
    this.rewriteLocalPlaylistPositions(playlistId)
    this.schedulePersist()
  }

  moveTrackInLocalPlaylist(playlistId: string, fromIndex: number, toIndex: number): boolean {
    const stmt = this.db.prepare(
      'SELECT track_id FROM local_playlist_tracks WHERE playlist_id = ? ORDER BY position ASC'
    )
    stmt.bind([playlistId])
    const ids: string[] = []
    while (stmt.step()) ids.push(String(stmt.getAsObject().track_id))
    stmt.free()
    if (fromIndex < 0 || fromIndex >= ids.length) return false
    const target = Math.max(0, Math.min(ids.length - 1, toIndex))
    if (fromIndex === target) return true
    const [moved] = ids.splice(fromIndex, 1)
    ids.splice(target, 0, moved)
    this.db.run('DELETE FROM local_playlist_tracks WHERE playlist_id = ?', [playlistId])
    ids.forEach((trackId, idx) => {
      this.db.run(
        'INSERT INTO local_playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)',
        [playlistId, trackId, idx]
      )
    })
    this.schedulePersist()
    return true
  }

  getLocalPlaylists(): LocalPlaylistRow[] {
    const stmt = this.db.prepare('SELECT * FROM local_playlists ORDER BY created_at DESC')
    const list: LocalPlaylistRow[] = []
    while (stmt.step()) {
      const row = stmt.getAsObject()
      const id = String(row.id)
      const trackStmt = this.db.prepare(
        'SELECT track_id FROM local_playlist_tracks WHERE playlist_id = ? ORDER BY position ASC'
      )
      trackStmt.bind([id])
      const trackIds: string[] = []
      while (trackStmt.step()) {
        trackIds.push(String(trackStmt.getAsObject().track_id))
      }
      trackStmt.free()
      list.push({
        id,
        title: String(row.title),
        createdAt: Number(row.created_at),
        trackIds
      })
    }
    stmt.free()
    return list
  }

  // ---- Play Counts ----

  incrementPlayCount(source: MusicSource, trackId: string): number {
    const now = Date.now()
    this.db.run(
      `
        INSERT INTO play_counts (source, track_id, count, last_played_at)
        VALUES (?, ?, 1, ?)
        ON CONFLICT(source, track_id) DO UPDATE SET
          count = count + 1,
          last_played_at = excluded.last_played_at
      `,
      [source, trackId, now]
    )
    this.schedulePersist()
    return this.getPlayCount(source, trackId)
  }

  getPlayCount(source: MusicSource, trackId: string): number {
    const stmt = this.db.prepare(
      'SELECT count FROM play_counts WHERE source = ? AND track_id = ? LIMIT 1'
    )
    stmt.bind([source, trackId])
    let count = 0
    if (stmt.step()) {
      count = Number(stmt.getAsObject().count ?? 0)
    }
    stmt.free()
    return count
  }

  getPlayCountMap(source: MusicSource): Map<string, number> {
    const stmt = this.db.prepare(
      'SELECT track_id, count FROM play_counts WHERE source = ?'
    )
    stmt.bind([source])
    const map = new Map<string, number>()
    while (stmt.step()) {
      const row = stmt.getAsObject()
      map.set(String(row.track_id), Number(row.count ?? 0))
    }
    stmt.free()
    return map
  }

  getRecentPlayCounts(
    source: MusicSource,
    days = 30
  ): Array<{ trackId: string; count: number; lastPlayedAt: number }> {
    const cutoff = Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000
    const stmt = this.db.prepare(
      `SELECT track_id, count, last_played_at
       FROM play_counts
       WHERE source = ? AND last_played_at >= ?
       ORDER BY count DESC, last_played_at DESC
       LIMIT 60`
    )
    stmt.bind([source, cutoff])
    const rows: Array<{ trackId: string; count: number; lastPlayedAt: number }> = []
    while (stmt.step()) {
      const row = stmt.getAsObject()
      rows.push({
        trackId: String(row.track_id),
        count: Number(row.count ?? 0),
        lastPlayedAt: Number(row.last_played_at ?? 0)
      })
    }
    stmt.free()
    return rows
  }

  // ---- Persistent JSON cache (provider album/track-list cache) ----

  getJsonCache<T>(key: string): { value: T; updatedAt: number } | null {
    const stmt = this.db.prepare('SELECT value_json, updated_at FROM json_cache WHERE key = ? LIMIT 1')
    stmt.bind([key])
    let out: { value: T; updatedAt: number } | null = null
    if (stmt.step()) {
      const row = stmt.getAsObject()
      try {
        out = { value: JSON.parse(String(row.value_json)) as T, updatedAt: Number(row.updated_at ?? 0) }
      } catch {
        out = null
      }
    }
    stmt.free()
    return out
  }

  setJsonCache(key: string, value: unknown): void {
    this.db.run(
      `INSERT INTO json_cache (key, value_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      [key, JSON.stringify(value), Date.now()]
    )
    this.schedulePersist()
  }

  deleteJsonCacheMatching(keyPattern: string, valuePattern: string): void {
    this.db.run('DELETE FROM json_cache WHERE key LIKE ? AND value_json LIKE ?', [
      keyPattern,
      valuePattern
    ])
    this.schedulePersist()
  }

  // ---- Vinyl-owned cross-source playlists ----

  private vinylTrackKey(track: Pick<Track, 'title' | 'artist' | 'duration'>): string {
    const norm = (v: string) =>
      v
        .toLowerCase()
        .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
    return `${norm(track.artist)}::${norm(track.title)}::${Math.round((track.duration || 0) / 3)}`
  }

  listVinylPlaylists(): Playlist[] {
    const stmt = this.db.prepare('SELECT * FROM vinyl_playlists ORDER BY updated_at DESC, created_at DESC')
    const out: Playlist[] = []
    while (stmt.step()) {
      const row = stmt.getAsObject()
      const id = String(row.id)
      const trackStmt = this.db.prepare(
        'SELECT track_json FROM vinyl_playlist_tracks WHERE playlist_id = ? ORDER BY position ASC'
      )
      trackStmt.bind([id])
      let count = 0
      let coverUrl: string | undefined
      while (trackStmt.step()) {
        try {
          const t = JSON.parse(String(trackStmt.getAsObject().track_json)) as Track
          if (!coverUrl && t.coverUrl) coverUrl = t.coverUrl
        } catch {
          // ignore corrupt row
        }
        count += 1
      }
      trackStmt.free()
      const customCover = row.cover_file ? String(row.cover_file) : ''
      const description = row.description != null ? String(row.description) : undefined
      if (customCover) {
        coverUrl = `vinyl-local://playlist-cover/${encodeURIComponent(customCover)}`
      }
      out.push({
        id,
        source: 'local',
        origin: 'vinyl',
        isVinylPlaylist: true,
        isFavoritesPlaylist: id === FAVORITES_PLAYLIST_ID,
        canEdit: true,
        title: id === FAVORITES_PLAYLIST_ID ? 'Favorites' : String(row.title),
        creator: 'Vinyl',
        description: description?.trim() ? description : undefined,
        coverUrl,
        trackCount: count,
        extra: {
          vinylPlaylist: '1',
          ...(customCover ? { customCover: '1' } : {})
        }
      })
    }
    stmt.free()
    out.sort((a, b) => {
      if (a.isFavoritesPlaylist) return -1
      if (b.isFavoritesPlaylist) return 1
      return 0
    })
    return out
  }

  getVinylPlaylist(id: string): Playlist | null {
    return this.listVinylPlaylists().find((p) => p.id === id) ?? null
  }

  createVinylPlaylist(id: string, title: string): Playlist {
    const now = Date.now()
    const clean = title.trim().slice(0, 120) || 'New playlist'
    this.db.run('INSERT INTO vinyl_playlists (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)', [
      id,
      clean,
      now,
      now
    ])
    this.persistNow()
    return {
      id,
      source: 'local',
      origin: 'vinyl',
      isVinylPlaylist: true,
      canEdit: true,
      title: clean,
      creator: 'Vinyl',
      trackCount: 0,
      extra: { vinylPlaylist: '1' }
    }
  }

  renameVinylPlaylist(id: string, title: string): Playlist | null {
    if (id === FAVORITES_PLAYLIST_ID) return this.getVinylPlaylist(id)
    const clean = title.trim().slice(0, 120)
    if (!clean) return null
    this.db.run('UPDATE vinyl_playlists SET title = ?, updated_at = ? WHERE id = ?', [clean, Date.now(), id])
    this.persistNow()
    return this.getVinylPlaylist(id)
  }

  setVinylPlaylistDescription(id: string, description: string): Playlist | null {
    const clean = String(description ?? '').trim().slice(0, 600)
    this.db.run('UPDATE vinyl_playlists SET description = ?, updated_at = ? WHERE id = ?', [
      clean || null,
      Date.now(),
      id
    ])
    this.persistNow()
    return this.getVinylPlaylist(id)
  }

  setVinylPlaylistCover(id: string, coverFile: string | null): Playlist | null {
    if (id === FAVORITES_PLAYLIST_ID) return this.getVinylPlaylist(id)
    this.db.run('UPDATE vinyl_playlists SET cover_file = ?, updated_at = ? WHERE id = ?', [
      coverFile || null,
      Date.now(),
      id
    ])
    this.persistNow()
    return this.getVinylPlaylist(id)
  }

  getVinylPlaylistCoverFile(id: string): string | null {
    const stmt = this.db.prepare('SELECT cover_file FROM vinyl_playlists WHERE id = ? LIMIT 1')
    stmt.bind([id])
    let value: string | null = null
    if (stmt.step()) {
      const row = stmt.getAsObject()
      value = row.cover_file ? String(row.cover_file) : null
    }
    stmt.free()
    return value
  }

  deleteVinylPlaylist(id: string): void {
    if (id === FAVORITES_PLAYLIST_ID) return
    this.db.run('DELETE FROM vinyl_playlist_tracks WHERE playlist_id = ?', [id])
    this.db.run('DELETE FROM vinyl_playlists WHERE id = ?', [id])
    this.persistNow()
  }

  getVinylPlaylistTracks(id: string): Track[] {
    const stmt = this.db.prepare(
      'SELECT track_json FROM vinyl_playlist_tracks WHERE playlist_id = ? ORDER BY position ASC'
    )
    stmt.bind([id])
    const tracks: Track[] = []
    while (stmt.step()) {
      try {
        const t = JSON.parse(String(stmt.getAsObject().track_json)) as Track
        if (t && t.id) tracks.push(t)
      } catch {
        // ignore corrupt row
      }
    }
    stmt.free()
    return tracks
  }

  addTrackToVinylPlaylist(
    playlistId: string,
    track: Track
  ): { ok: boolean; alreadyExists?: boolean; playlist?: Playlist | null } {
    const existing = this.getVinylPlaylistTracks(playlistId)
    const targetKey = this.vinylTrackKey(track)
    const duplicate = existing.some(
      (t) => (t.source === track.source && t.id === track.id) || this.vinylTrackKey(t) === targetKey
    )
    if (duplicate) return { ok: true, alreadyExists: true, playlist: this.getVinylPlaylist(playlistId) }
    const posStmt = this.db.prepare(
      'SELECT COALESCE(MAX(position), -1) AS max_pos FROM vinyl_playlist_tracks WHERE playlist_id = ?'
    )
    posStmt.bind([playlistId])
    let pos = 0
    if (posStmt.step()) pos = Number(posStmt.getAsObject().max_pos ?? -1) + 1
    posStmt.free()
    this.db.run(
      'INSERT INTO vinyl_playlist_tracks (playlist_id, position, source, track_id, track_json) VALUES (?, ?, ?, ?, ?)',
      [playlistId, pos, track.source, track.id, JSON.stringify(track)]
    )
    this.db.run('UPDATE vinyl_playlists SET updated_at = ? WHERE id = ?', [Date.now(), playlistId])
    this.persistNow()
    return { ok: true, playlist: this.getVinylPlaylist(playlistId) }
  }

  removeTrackFromVinylPlaylist(playlistId: string, source: MusicSource, trackId: string): Playlist | null {
    this.db.run('DELETE FROM vinyl_playlist_tracks WHERE playlist_id = ? AND source = ? AND track_id = ?', [
      playlistId,
      source,
      trackId
    ])
    this.rewriteVinylTrackPositions(playlistId)
    this.db.run('UPDATE vinyl_playlists SET updated_at = ? WHERE id = ?', [Date.now(), playlistId])
    this.persistNow()
    return this.getVinylPlaylist(playlistId)
  }

  moveTrackInVinylPlaylist(playlistId: string, fromIndex: number, toIndex: number): boolean {
    const rows = this.getVinylPlaylistRows(playlistId)
    if (fromIndex < 0 || fromIndex >= rows.length) return false
    const target = Math.max(0, Math.min(rows.length - 1, toIndex))
    if (fromIndex === target) return true
    const [moved] = rows.splice(fromIndex, 1)
    rows.splice(target, 0, moved)
    this.writeVinylPlaylistRows(playlistId, rows)
    this.db.run('UPDATE vinyl_playlists SET updated_at = ? WHERE id = ?', [Date.now(), playlistId])
    this.persistNow()
    return true
  }

  private getVinylPlaylistRows(playlistId: string): Array<{ source: MusicSource; trackId: string; json: string }> {
    const stmt = this.db.prepare(
      'SELECT source, track_id, track_json FROM vinyl_playlist_tracks WHERE playlist_id = ? ORDER BY position ASC'
    )
    stmt.bind([playlistId])
    const rows: Array<{ source: MusicSource; trackId: string; json: string }> = []
    while (stmt.step()) {
      const r = stmt.getAsObject()
      rows.push({
        source: String(r.source) as MusicSource,
        trackId: String(r.track_id),
        json: String(r.track_json)
      })
    }
    stmt.free()
    return rows
  }

  private writeVinylPlaylistRows(
    playlistId: string,
    rows: Array<{ source: MusicSource; trackId: string; json: string }>
  ): void {
    this.db.run('DELETE FROM vinyl_playlist_tracks WHERE playlist_id = ?', [playlistId])
    rows.forEach((row, index) => {
      this.db.run(
        'INSERT INTO vinyl_playlist_tracks (playlist_id, position, source, track_id, track_json) VALUES (?, ?, ?, ?, ?)',
        [playlistId, index, row.source, row.trackId, row.json]
      )
    })
  }

  private rewriteVinylTrackPositions(playlistId: string): void {
    const rows = this.getVinylPlaylistRows(playlistId)
    this.writeVinylPlaylistRows(playlistId, rows)
  }

  // ---- Hidden library items (albums/playlists removed from shelves) ----

  listHiddenLibraryItems(): HiddenLibraryItem[] {
    const stmt = this.db.prepare('SELECT * FROM hidden_library_items ORDER BY created_at DESC')
    const out: HiddenLibraryItem[] = []
    while (stmt.step()) {
      const r = stmt.getAsObject()
      out.push({
        key: String(r.key),
        kind: String(r.kind) === 'playlist' ? 'playlist' : 'album',
        title: String(r.title),
        artist: r.artist != null ? String(r.artist) : undefined,
        coverUrl: r.cover_url != null ? String(r.cover_url) : undefined,
        source: r.source != null ? (String(r.source) as MusicSource) : undefined,
        itemId: r.item_id != null ? String(r.item_id) : undefined,
        createdAt: Number(r.created_at ?? 0)
      })
    }
    stmt.free()
    return out
  }

  getHiddenLibraryKeys(): Set<string> {
    return new Set(this.listHiddenLibraryItems().map((i) => i.key))
  }

  hideLibraryItem(item: HiddenLibraryItem): void {
    this.db.run(
      `INSERT INTO hidden_library_items (key, kind, title, artist, cover_url, source, item_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         kind = excluded.kind, title = excluded.title, artist = excluded.artist,
         cover_url = excluded.cover_url, source = excluded.source, item_id = excluded.item_id,
         created_at = excluded.created_at`,
      [
        item.key,
        item.kind,
        item.title,
        item.artist ?? null,
        item.coverUrl ?? null,
        item.source ?? null,
        item.itemId ?? null,
        item.createdAt || Date.now()
      ]
    )
    this.persistNow()
  }

  unhideLibraryItem(key: string): void {
    this.db.run('DELETE FROM hidden_library_items WHERE key = ?', [key])
    this.persistNow()
  }

  // ---- Saved (collected) external albums & singles ----

  private normalizeSavedAlbum(album: Album): Album {
    const tracks = Array.isArray(album.tracks) ? album.tracks : []
    const complete = album.tracklistComplete !== false && tracks.length > 0
    const isSingle =
      typeof album.isSingle === 'boolean' ? album.isSingle : complete && tracks.length === 1
    return {
      ...album,
      tracks,
      tracklistComplete: complete,
      isSingle,
      trackCount: complete ? Math.max(album.trackCount || 0, tracks.length) : 0,
      isExplicitlyCollected: true
    }
  }

  private parseSavedAlbumRow(row: Record<string, unknown>): Album | null {
    try {
      const parsed = JSON.parse(String(row.album_json)) as Album
      if (!parsed || !parsed.id) return null
      const fallbackSource = row.source != null ? (String(row.source) as MusicSource) : parsed.source
      const fallbackId = row.album_id != null ? String(row.album_id) : parsed.id
      return this.normalizeSavedAlbum({
        ...parsed,
        id: fallbackId,
        source: parsed.source ?? fallbackSource
      })
    } catch {
      return null
    }
  }

  listSavedAlbums(): Album[] {
    const stmt = this.db.prepare('SELECT source, album_id, album_json FROM saved_albums ORDER BY added_at DESC')
    const out: Album[] = []
    while (stmt.step()) {
      const row = stmt.getAsObject()
      const album = this.parseSavedAlbumRow(row)
      if (album) out.push(album)
    }
    stmt.free()
    return out
  }

  getSavedAlbum(source: MusicSource, albumId: string): Album | null {
    const stmt = this.db.prepare(
      'SELECT source, album_id, album_json FROM saved_albums WHERE source = ? AND album_id = ? LIMIT 1'
    )
    stmt.bind([source, albumId])
    let album: Album | null = null
    if (stmt.step()) album = this.parseSavedAlbumRow(stmt.getAsObject())
    stmt.free()
    return album
  }

  saveAlbum(album: Album): void {
    if (!album || !album.id || !album.source) return
    const normalized = this.normalizeSavedAlbum(album)
    const existingStmt = this.db.prepare(
      'SELECT added_at FROM saved_albums WHERE source = ? AND album_id = ? LIMIT 1'
    )
    existingStmt.bind([normalized.source, normalized.id])
    let addedAt = Date.now()
    if (existingStmt.step()) addedAt = Number(existingStmt.getAsObject().added_at ?? addedAt)
    existingStmt.free()
    this.db.run(
      `INSERT INTO saved_albums (source, album_id, album_json, added_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(source, album_id) DO UPDATE SET album_json = excluded.album_json`,
      [normalized.source, normalized.id, JSON.stringify(normalized), addedAt]
    )
    this.persistNow()
  }

  removeSavedAlbum(source: MusicSource, albumId: string): void {
    this.db.run('DELETE FROM saved_albums WHERE source = ? AND album_id = ?', [source, albumId])
    this.persistNow()
  }

  // ---- Experimental track wall pins ----

  listWallTracks(): Track[] {
    const stmt = this.db.prepare('SELECT track_json FROM wall_tracks ORDER BY added_at ASC')
    const out: Track[] = []
    while (stmt.step()) {
      try {
        const parsed = JSON.parse(String(stmt.getAsObject().track_json)) as Track
        if (parsed && parsed.id && parsed.source) out.push(parsed)
      } catch {
        // ignore corrupted row
      }
    }
    stmt.free()
    return out
  }

  addWallTrack(track: Track): boolean {
    if (!track || !track.id || !track.source) return false
    const exists = this.db.prepare(
      'SELECT added_at FROM wall_tracks WHERE source = ? AND track_id = ? LIMIT 1'
    )
    exists.bind([track.source, track.id])
    let addedAt = Date.now()
    let isNew = true
    if (exists.step()) {
      isNew = false
      addedAt = Number(exists.getAsObject().added_at ?? addedAt)
    }
    exists.free()
    this.db.run(
      `INSERT INTO wall_tracks (source, track_id, track_json, added_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(source, track_id) DO UPDATE SET track_json = excluded.track_json`,
      [track.source, track.id, JSON.stringify(track), addedAt]
    )
    this.persistNow()
    return isNew
  }

  removeWallTrack(source: MusicSource, trackId: string): void {
    this.db.run('DELETE FROM wall_tracks WHERE source = ? AND track_id = ?', [source, trackId])
    this.persistNow()
  }

  // ---- Personal local blocklist (hide unwanted tracks only for this profile) ----

  listBlockedTracks(): Array<{ key: string; source: MusicSource; trackId: string; sig: string; title?: string; artist?: string; coverUrl?: string; addedAt: number }> {
    const stmt = this.db.prepare('SELECT * FROM blocked_tracks ORDER BY added_at DESC')
    const out: Array<{ key: string; source: MusicSource; trackId: string; sig: string; title?: string; artist?: string; coverUrl?: string; addedAt: number }> = []
    while (stmt.step()) {
      const r = stmt.getAsObject()
      out.push({
        key: String(r.key),
        source: String(r.source) as MusicSource,
        trackId: String(r.track_id),
        sig: String(r.sig),
        title: r.title != null ? String(r.title) : undefined,
        artist: r.artist != null ? String(r.artist) : undefined,
        coverUrl: r.cover_url != null ? String(r.cover_url) : undefined,
        addedAt: Number(r.added_at ?? 0)
      })
    }
    stmt.free()
    return out
  }

  blockTrack(track: Track, sig: string): void {
    if (!track || !track.id || !track.source) return
    const key = `${track.source}::${track.id}`
    this.db.run(
      `INSERT INTO blocked_tracks (key, source, track_id, sig, title, artist, cover_url, added_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET sig = excluded.sig, title = excluded.title, artist = excluded.artist, cover_url = excluded.cover_url`,
      [key, track.source, track.id, sig, track.title, track.artist, track.coverUrl ?? null, Date.now()]
    )
    this.persistNow()
  }

  unblockTrack(source: MusicSource, trackId: string): void {
    this.db.run('DELETE FROM blocked_tracks WHERE source = ? AND track_id = ?', [source, trackId])
    this.persistNow()
  }

  // ---- Settings ----

  getSettings(): AppSettings {
    const stmt = this.db.prepare('SELECT value_json FROM app_settings WHERE key = ? LIMIT 1')
    stmt.bind(['app_settings'])
    let parsed: Partial<AppSettings> = {}
    if (stmt.step()) {
      try {
        parsed = JSON.parse(String(stmt.getAsObject().value_json))
      } catch {
        parsed = {}
      }
    }
    stmt.free()
    return {
      ...DEFAULT_APP_SETTINGS,
      ...parsed,
      sfx: {
        ...DEFAULT_APP_SETTINGS.sfx,
        ...(parsed.sfx ?? {})
      },
      audioDsp: {
        ...DEFAULT_AUDIO_DSP,
        ...(parsed.audioDsp ?? {})
      },
      desktopLyrics: {
        ...DEFAULT_DESKTOP_LYRICS,
        ...(parsed.desktopLyrics ?? {})
      },
      hotkeys: {
        ...DEFAULT_APP_SETTINGS.hotkeys,
        // Avoid taking Finder's Spotlight shortcut and the browser's tab shortcuts.
        ...(process.platform === 'darwin' ? {
          playPause: 'Control+Command+P',
          nextTrack: 'Control+Command+Right',
          prevTrack: 'Control+Command+Left'
        } : {}),
        ...(parsed.hotkeys ?? {})
      }
    }
  }

  saveSettings(partial: Partial<AppSettings>): AppSettings {
    const current = this.getSettings()
    const merged: AppSettings = {
      ...current,
      ...partial,
      sfx: {
        ...current.sfx,
        ...(partial.sfx ?? {})
      },
      audioDsp: {
        ...(current.audioDsp ?? DEFAULT_AUDIO_DSP),
        ...(partial.audioDsp ?? {})
      },
      desktopLyrics: {
        ...(current.desktopLyrics ?? DEFAULT_DESKTOP_LYRICS),
        ...(partial.desktopLyrics ?? {})
      },
      hotkeys: {
        ...current.hotkeys,
        ...(partial.hotkeys ?? {})
      }
    }
    this.db.run(
      `
        INSERT INTO app_settings (key, value_json) VALUES ('app_settings', ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
      `,
      [JSON.stringify(merged)]
    )
    this.schedulePersist()
    return merged
  }

  // ---- Vinyl Track Notes (Persistent Sticky Notes & Timestamps) ----

  getTrackNotes(source: MusicSource, trackId: string): TrackNote[] {
    const stmt = this.db.prepare(
      'SELECT * FROM track_notes WHERE source = ? AND track_id = ? ORDER BY COALESCE(timestamp_sec, -1) ASC, created_at DESC'
    )
    stmt.bind([source, trackId])
    const rows: TrackNote[] = []
    while (stmt.step()) {
      const r = stmt.getAsObject()
      rows.push({
        id: String(r.id),
        source: String(r.source) as MusicSource,
        trackId: String(r.track_id),
        content: String(r.content),
        timestampSec:
          r.timestamp_sec === null || r.timestamp_sec === undefined ? null : Number(r.timestamp_sec),
        color: (String(r.color || 'parchment') as TrackNoteColor) || 'parchment',
        createdAt: Number(r.created_at ?? 0)
      })
    }
    stmt.free()
    return rows
  }

  addTrackNote(input: {
    source: MusicSource
    trackId: string
    content: string
    timestampSec: number | null
    color: TrackNoteColor
  }): TrackNote {
    const id = `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const createdAt = Date.now()
    const cleanContent = input.content.trim().slice(0, 280)
    const ts =
      typeof input.timestampSec === 'number' && Number.isFinite(input.timestampSec) && input.timestampSec >= 0
        ? Math.round(input.timestampSec * 10) / 10
        : null
    const color: TrackNoteColor = input.color || 'parchment'
    this.db.run(
      'INSERT INTO track_notes (id, source, track_id, content, timestamp_sec, color, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, input.source, input.trackId, cleanContent, ts, color, createdAt]
    )
    this.schedulePersist()
    return {
      id,
      source: input.source,
      trackId: input.trackId,
      content: cleanContent,
      timestampSec: ts,
      color,
      createdAt
    }
  }

  deleteTrackNote(noteId: string): void {
    this.db.run('DELETE FROM track_notes WHERE id = ?', [noteId])
    this.schedulePersist()
  }
}
