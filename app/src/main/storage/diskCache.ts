import { createHash, randomBytes } from 'crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync
} from 'fs'
import { rename, unlink, writeFile } from 'fs/promises'
import { join, resolve, sep } from 'path'
import type { CacheStats } from '../../shared/types'

const AUDIO_CACHE_EXTS = ['mp3', 'm4a', 'webm', 'flac', 'ogg', 'wav'] as const
const AUDIO_MIME_BY_EXT: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  webm: 'audio/webm',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  wav: 'audio/wav'
}

function isTempFileName(name: string): boolean {
  return name.endsWith('.part') || name.includes('.tmp-')
}

function safeExtension(ext: string, fallback: string, allowed?: readonly string[]): string {
  const normalized = ext.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 8)
  if (!normalized) return fallback
  if (allowed && !allowed.includes(normalized)) return fallback
  return normalized
}

export class DiskCache {
  private readonly coversDir: string
  private readonly lyricsDir: string
  private readonly audioDir: string
  private readonly maxBytes: number
  private readonly audioMaxBytes: number

  constructor(
    baseDir: string,
    maxBytes = 250 * 1024 * 1024,
    audioMaxBytes = 1024 * 1024 * 1024
  ) {
    this.coversDir = join(baseDir, 'covers')
    this.lyricsDir = join(baseDir, 'lyrics')
    this.audioDir = join(baseDir, 'audio')
    this.maxBytes = maxBytes
    this.audioMaxBytes = audioMaxBytes
    mkdirSync(this.coversDir, { recursive: true })
    mkdirSync(this.lyricsDir, { recursive: true })
    mkdirSync(this.audioDir, { recursive: true })
  }

  /**
   * Keep plain hashes and simple identifiers (e.g. "c1") stable for existing
   * cache entries, but hash anything containing separators, traversal
   * sequences, or unexpected characters before using it as a filename stem.
   */
  private static safeStem(key: string): string {
    if (
      /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,126}[A-Za-z0-9])?$/.test(key) &&
      !key.includes('..')
    ) {
      return key
    }
    return DiskCache.hashKey(key)
  }

  private containedPath(dir: string, fileName: string): string | null {
    if (!fileName || fileName.includes('\0')) return null
    if (fileName.includes('/') || fileName.includes('\\')) return null
    if (fileName === '.' || fileName === '..' || fileName.includes('..')) return null
    const root = resolve(dir)
    const fullPath = resolve(root, fileName)
    if (!fullPath.startsWith(root + sep)) return null
    return fullPath
  }

  private coverFilePath(fileName: string): string | null {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.[A-Za-z0-9]{1,8}$/.test(fileName)) return null
    return this.containedPath(this.coversDir, fileName)
  }

  getAudioPath(key: string): { filePath: string; fileName: string; mimeType: string; ext: string } | null {
    const hash = DiskCache.hashKey(key)
    for (const ext of AUDIO_CACHE_EXTS) {
      const fileName = `${hash}.${ext}`
      const filePath = this.containedPath(this.audioDir, fileName)
      if (filePath && existsSync(filePath)) {
        this.touch(filePath)
        return { filePath, fileName, mimeType: AUDIO_MIME_BY_EXT[ext] ?? 'audio/mpeg', ext }
      }
    }
    return null
  }

  getAudioFileByName(fileName: string): { filePath: string; mimeType: string } | null {
    if (fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) return null
    if (!/^[a-f0-9]{16,64}\.(?:mp3|m4a|webm|flac|ogg|wav)$/i.test(fileName)) return null
    const filePath = this.containedPath(this.audioDir, fileName)
    if (!filePath || !existsSync(filePath)) return null
    this.touch(filePath)
    const ext = fileName.split('.').pop()?.toLowerCase() || 'mp3'
    return { filePath, mimeType: AUDIO_MIME_BY_EXT[ext] ?? 'audio/mpeg' }
  }

  private prepareAudioWrite(
    key: string,
    ext: string
  ): { hash: string; safeExt: string; fileName: string; fullPath: string; tmp: string } {
    const safeExt = safeExtension(ext, 'mp3', AUDIO_CACHE_EXTS)
    const hash = DiskCache.hashKey(key)
    const fileName = `${hash}.${safeExt}`
    const fullPath = this.containedPath(this.audioDir, fileName)
    if (!fullPath) throw new Error('Invalid audio cache file name')
    const tmp = `${fullPath}.tmp-${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}`
    return { hash, safeExt, fileName, fullPath, tmp }
  }

  private cleanupOldAudioExts(hash: string, safeExt: string): void {
    for (const oldExt of AUDIO_CACHE_EXTS) {
      if (oldExt === safeExt) continue
      const oldPath = join(this.audioDir, `${hash}.${oldExt}`)
      if (existsSync(oldPath)) {
        try {
          unlinkSync(oldPath)
        } catch {
          // ignore
        }
      }
    }
  }

  putAudioBuffer(key: string, data: Buffer, ext = 'mp3'): string {
    const { hash, safeExt, fileName, fullPath, tmp } = this.prepareAudioWrite(key, ext)
    this.cleanupOldAudioExts(hash, safeExt)
    writeFileSync(tmp, data)
    try {
      try {
        renameSync(tmp, fullPath)
      } catch (err) {
        // Windows may refuse to overwrite an existing destination.
        const code = (err as NodeJS.ErrnoException).code
        if (code === 'EEXIST' || code === 'EPERM' || code === 'EACCES') {
          try {
            unlinkSync(fullPath)
          } catch {
            // ignore missing destination
          }
          renameSync(tmp, fullPath)
        } else {
          throw err
        }
      }
    } catch (err) {
      try {
        unlinkSync(tmp)
      } catch {
        // ignore cleanup errors
      }
      throw err
    }
    this.evictAudioIfNeeded()
    return fileName
  }

  async putAudioBufferAsync(key: string, data: Buffer, ext = 'mp3'): Promise<string> {
    const { hash, safeExt, fileName, fullPath, tmp } = this.prepareAudioWrite(key, ext)
    this.cleanupOldAudioExts(hash, safeExt)
    try {
      await writeFile(tmp, data)
      try {
        await rename(tmp, fullPath)
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        if (code === 'EEXIST' || code === 'EPERM' || code === 'EACCES') {
          await unlink(fullPath).catch(() => undefined)
          await rename(tmp, fullPath)
        } else {
          throw err
        }
      }
    } catch (err) {
      await unlink(tmp).catch(() => undefined)
      throw err
    }
    this.evictAudioIfNeeded()
    return fileName
  }

  static hashKey(input: string): string {
    return createHash('sha256').update(input).digest('hex').slice(0, 24)
  }

  putCover(key: string, data: Buffer, ext = 'jpg'): string {
    const safeExt = safeExtension(ext, 'jpg')
    const fileName = `${DiskCache.safeStem(key)}.${safeExt}`
    const fullPath = this.coverFilePath(fileName)
    if (!fullPath) throw new Error('Invalid cover cache file name')
    if (!existsSync(fullPath)) {
      const tmp = `${fullPath}.tmp-${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}`
      try {
        writeFileSync(tmp, data)
        try {
          renameSync(tmp, fullPath)
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code
          if (code === 'EEXIST' || code === 'EPERM' || code === 'EACCES') {
            try {
              unlinkSync(fullPath)
            } catch {
              // ignore
            }
            renameSync(tmp, fullPath)
          } else {
            throw err
          }
        }
      } catch (err) {
        try {
          unlinkSync(tmp)
        } catch {
          // ignore
        }
        throw err
      }
      this.evictIfNeeded()
    } else {
      this.touch(fullPath)
    }
    return fileName
  }

  getCoverPath(fileName: string): string | null {
    const fullPath = this.coverFilePath(fileName)
    if (fullPath && existsSync(fullPath)) {
      this.touch(fullPath)
      return fullPath
    }
    return null
  }

  putLyric(key: string, content: string): void {
    const filePath = this.getLyricFilePath(key)
    writeFileSync(filePath, content, 'utf-8')
    this.evictIfNeeded()
  }

  private getLyricFilePath(key: string): string {
    const fileName = `${DiskCache.hashKey(key)}.lrc`
    const filePath = this.containedPath(this.lyricsDir, fileName)
    if (!filePath) throw new Error('Invalid lyric cache file name')
    return filePath
  }

  getLyricPath(key: string): string | null {
    const filePath = this.getLyricFilePath(key)
    if (!existsSync(filePath)) return null
    this.touch(filePath)
    return filePath
  }

  getLyric(key: string): string | null {
    const filePath = this.getLyricPath(key)
    if (!filePath) return null
    return readFileSync(filePath, 'utf-8')
  }

  getStats(): CacheStats {
    const coverFiles = this.listFiles(this.coversDir)
    const lyricFiles = this.listFiles(this.lyricsDir)
    const audioFiles = this.listFiles(this.audioDir)
    const audioBytes = audioFiles.reduce((acc, f) => acc + f.size, 0)
    const totalBytes =
      coverFiles.reduce((acc, f) => acc + f.size, 0) +
      lyricFiles.reduce((acc, f) => acc + f.size, 0) +
      audioBytes
    return {
      coverCount: coverFiles.length,
      lyricCount: lyricFiles.length,
      audioCount: audioFiles.length,
      audioBytes,
      totalBytes
    }
  }

  clearCoversAndLyrics(): CacheStats {
    for (const f of [
      ...this.listFiles(this.coversDir, true),
      ...this.listFiles(this.lyricsDir, true)
    ]) {
      try {
        unlinkSync(f.path)
      } catch {
        // ignore locked files
      }
    }
    return this.getStats()
  }

  clearAudio(): CacheStats {
    for (const f of this.listFiles(this.audioDir, true)) {
      try {
        unlinkSync(f.path)
      } catch {
        // ignore locked files
      }
    }
    return this.getStats()
  }

  clear(): CacheStats {
    for (const f of [
      ...this.listFiles(this.coversDir, true),
      ...this.listFiles(this.lyricsDir, true),
      ...this.listFiles(this.audioDir, true)
    ]) {
      try {
        unlinkSync(f.path)
      } catch {
        // ignore locked files
      }
    }
    return this.getStats()
  }

  private touch(filePath: string): void {
    try {
      const now = new Date()
      utimesSync(filePath, now, now)
    } catch {
      // ignore
    }
  }

  private listFiles(
    dir: string,
    includeTemp = false
  ): Array<{ path: string; size: number; mtimeMs: number }> {
    if (!existsSync(dir)) return []
    const out: Array<{ path: string; size: number; mtimeMs: number }> = []
    for (const name of readdirSync(dir)) {
      if (!includeTemp && isTempFileName(name)) continue
      const full = join(dir, name)
      try {
        const st = statSync(full)
        if (st.isFile() && Number.isFinite(st.size) && st.size >= 0) {
          out.push({ path: full, size: st.size, mtimeMs: st.mtimeMs })
        }
      } catch {
        // ignore
      }
    }
    return out
  }

  private evictIfNeeded(): void {
    const all = [...this.listFiles(this.coversDir), ...this.listFiles(this.lyricsDir)]
    let total = all.reduce((sum, f) => sum + f.size, 0)
    if (total <= this.maxBytes) return

    all.sort((a, b) => a.mtimeMs - b.mtimeMs)
    const target = Math.max(0, Math.floor(this.maxBytes * 0.8))
    for (const file of all) {
      if (total <= target) break
      try {
        unlinkSync(file.path)
        total = Math.max(0, total - file.size)
      } catch {
        // ignore
      }
    }
  }

  private evictAudioIfNeeded(): void {
    const all = this.listFiles(this.audioDir)
    let total = all.reduce((sum, f) => sum + f.size, 0)
    if (total <= this.audioMaxBytes) return
    all.sort((a, b) => a.mtimeMs - b.mtimeMs)
    const target = Math.max(0, Math.floor(this.audioMaxBytes * 0.8))
    for (const file of all) {
      if (total <= target) break
      try {
        unlinkSync(file.path)
        total = Math.max(0, total - file.size)
      } catch {
        // ignore
      }
    }
  }
}
