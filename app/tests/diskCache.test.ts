import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve, sep } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { DiskCache } from '../src/main/storage/diskCache'

const dirs: string[] = []

afterEach(() => {
  while (dirs.length > 0) {
    rmSync(dirs.pop()!, { recursive: true, force: true })
  }
})

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vinyl-cache-test-'))
  dirs.push(dir)
  return dir
}

describe('DiskCache', () => {
  it('stores covers/lyrics, reports stats, and evicts oldest files above maxBytes', () => {
    const dir = makeDir()
    const cache = new DiskCache(dir, 1024)

    const coverFile = cache.putCover('c1', Buffer.alloc(400, 1), 'jpg')
    expect(cache.getCoverPath(coverFile)).not.toBeNull()
    cache.putLyric('song-1', '[00:01.00]Hello')
    expect(cache.getLyric('song-1')).toBe('[00:01.00]Hello')
    expect(cache.getLyricPath('song-1')).toContain(`${sep}lyrics${sep}`)

    // Trigger eviction
    cache.putCover('c2', Buffer.alloc(700, 2), 'jpg')
    const stats = cache.getStats()
    expect(stats.totalBytes).toBeLessThanOrEqual(1024)

    const cleared = cache.clear()
    expect(cleared.totalBytes).toBe(0)
  })

  it('hashes/sanitizes cover and lyric keys and blocks path traversal', () => {
    const dir = makeDir()
    const cache = new DiskCache(dir)

    const coverName = cache.putCover('../../evil', Buffer.from('cover'), 'jpg')
    expect(coverName).not.toContain('/')
    expect(coverName).not.toContain('\\')
    expect(coverName).not.toContain('..')
    const coverPath = cache.getCoverPath(coverName)
    expect(coverPath).not.toBeNull()
    expect(resolve(coverPath!).startsWith(resolve(dir, 'covers') + sep)).toBe(true)

    expect(cache.getCoverPath('../evil.jpg')).toBeNull()
    expect(cache.getCoverPath('..\\evil.jpg')).toBeNull()
    expect(cache.getCoverPath('/etc/passwd')).toBeNull()
    expect(cache.getCoverPath('sub/dir.jpg')).toBeNull()
    expect(cache.getCoverPath('..')).toBeNull()

    cache.putLyric('../../lyric', 'safe lyric')
    expect(cache.getLyric('../../lyric')).toBe('safe lyric')
    const lyricPath = cache.getLyricPath('../../lyric')
    expect(lyricPath).not.toBeNull()
    expect(resolve(lyricPath!).startsWith(resolve(dir, 'lyrics') + sep)).toBe(true)
    expect(cache.getLyricPath('missing')).toBeNull()
  })

  it('stores audio caches atomically, supports async writes, and excludes temp files from stats', async () => {
    const dir = makeDir()
    const cache = new DiskCache(dir, 1024 * 1024, 1024 * 1024)

    const data = Buffer.from('audio-payload')
    const fileName = cache.putAudioBuffer('audio::track::1', data, 'flac')
    expect(fileName).toMatch(/^[a-f0-9]{24}\.flac$/)
    const hit = cache.getAudioPath('audio::track::1')
    expect(hit?.fileName).toBe(fileName)
    expect(hit?.mimeType).toBe('audio/flac')
    expect(readFileSync(hit!.filePath)).toEqual(data)
    expect(cache.getAudioFileByName(fileName)?.filePath).toBe(hit?.filePath)
    expect(cache.getAudioFileByName('../evil.mp3')).toBeNull()

    const asyncName = await cache.putAudioBufferAsync('audio::track::2', Buffer.from('async-data'), 'mp3')
    expect(asyncName).toMatch(/^[a-f0-9]{24}\.mp3$/)
    expect(readFileSync(cache.getAudioPath('audio::track::2')!.filePath)).toEqual(Buffer.from('async-data'))

    // Unexpected extension is normalized to a known audio cache extension.
    const weirdName = cache.putAudioBuffer('audio::track::3', Buffer.from('x'), '../../evil')
    expect(weirdName).toMatch(/^[a-f0-9]{24}\.mp3$/)

    const audioDir = join(dir, 'audio')
    writeFileSync(join(audioDir, 'partial.tmp-1'), Buffer.alloc(500))
    writeFileSync(join(audioDir, 'partial.part'), Buffer.alloc(500))
    const stats = cache.getStats()
    expect(stats.audioCount).toBe(3)
    expect(stats.audioBytes).toBe(data.length + Buffer.from('async-data').length + 1)
  })
})
