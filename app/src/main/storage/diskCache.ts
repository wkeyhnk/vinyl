import { createHash } from 'crypto'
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
import { join } from 'path'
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

  getAudioPath(key: string): { filePath: string; fileName: string; mimeType: string; ext: string } | null {
    const hash = DiskCache.hashKey(key)
    for (const ext of AUDIO_CACHE_EXTS) {
      const fileName = `${hash}.${ext}`
      const filePath = join(this.audioDir, fileName)
      if (existsSync(filePath)) {
        this.touch(filePath)
        return { filePath, fileName, mimeType: AUDIO_MIME_BY_EXT[ext] ?? 'audio/mpeg', ext }
      }
    }
    return null
  }

  getAudioFileByName(fileName: string): { filePath: string; mimeType: string } | null {
    const safe = fileName.replace(/[\\/]/g, '')
    if (!/^[a-f0-9]{16,64}\.(?:mp3|m4a|webm|flac|ogg|wav)$/i.test(safe)) return null
    const filePath = join(this.audioDir, safe)
    if (!existsSync(filePath)) return null
    this.touch(filePath)
    const ext = safe.split('.').pop()?.toLowerCase() || 'mp3'
    return { filePath, mimeType: AUDIO_MIME_BY_EXT[ext] ?? 'audio/mpeg' }
  }

  putAudioBuffer(key: string, data: Buffer, ext = 'mp3'): string {
    const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp3'
    const hash = DiskCache.hashKey(key)
    const fileName = `${hash}.${safeExt}`
    const fullPath = join(this.audioDir, fileName)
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
    const tmp = `${fullPath}.tmp-${process.pid}-${Date.now()}`
    writeFileSync(tmp, data)
    try {
      renameSync(tmp, fullPath)
    } catch {
      try {
        unlinkSync(tmp)
      } catch {
        // ignore
      }
      writeFileSync(fullPath, data)
    }
    this.evictAudioIfNeeded()
    return fileName
  }

  static hashKey(input: string): string {
    return createHash('sha256').update(input).digest('hex').slice(0, 24)
  }

  putCover(key: string, data: Buffer, ext = 'jpg'): string {
    const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg'
    const fileName = `${key}.${safeExt}`
    const fullPath = join(this.coversDir, fileName)
    if (!existsSync(fullPath)) {
      writeFileSync(fullPath, data)
      this.evictIfNeeded()
    } else {
      this.touch(fullPath)
    }
    return fileName
  }

  getCoverPath(fileName: string): string | null {
    const safeName = fileName.replace(/[\\/]/g, '')
    const fullPath = join(this.coversDir, safeName)
    if (existsSync(fullPath)) {
      this.touch(fullPath)
      return fullPath
    }
    return null
  }

  putLyric(key: string, content: string): void {
    const filePath = join(this.lyricsDir, `${DiskCache.hashKey(key)}.lrc`)
    writeFileSync(filePath, content, 'utf-8')
    this.evictIfNeeded()
  }

  getLyric(key: string): string | null {
    const filePath = join(this.lyricsDir, `${DiskCache.hashKey(key)}.lrc`)
    if (!existsSync(filePath)) return null
    this.touch(filePath)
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

  clear(): CacheStats {
    for (const f of [
      ...this.listFiles(this.coversDir),
      ...this.listFiles(this.lyricsDir),
      ...this.listFiles(this.audioDir)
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

  private listFiles(dir: string): Array<{ path: string; size: number; mtimeMs: number }> {
    if (!existsSync(dir)) return []
    const out: Array<{ path: string; size: number; mtimeMs: number }> = []
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      try {
        const st = statSync(full)
        if (st.isFile()) {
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
    const target = Math.floor(this.maxBytes * 0.8)
    for (const file of all) {
      if (total <= target) break
      try {
        unlinkSync(file.path)
        total -= file.size
      } catch {
        // ignore
      }
    }
  }

  private evictAudioIfNeeded(): void {
    const all = this.listFiles(this.audioDir).filter((f) => !f.path.endsWith('.part') && !f.path.includes('.tmp-'))
    let total = all.reduce((sum, f) => sum + f.size, 0)
    if (total <= this.audioMaxBytes) return
    all.sort((a, b) => a.mtimeMs - b.mtimeMs)
    const target = Math.floor(this.audioMaxBytes * 0.8)
    for (const file of all) {
      if (total <= target) break
      try {
        unlinkSync(file.path)
        total -= file.size
      } catch {
        // ignore
      }
    }
  }
}
