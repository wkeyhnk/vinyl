import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveFfmpegPath } from '../src/main/utils/ffmpeg'

const dirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vinyl-ffmpeg-test-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('resolveFfmpegPath', () => {
  it('prefers the explicit VINYL_FFMPEG_PATH override', () => {
    expect(
      resolveFfmpegPath({
        platform: 'win32',
        env: { VINYL_FFMPEG_PATH: 'C:\\tools\\ffmpeg.exe' },
        resourcesPath: tempDir()
      })
    ).toBe('C:\\tools\\ffmpeg.exe')
  })

  it('uses bundled resources/ffmpeg/ffmpeg.exe on Windows', () => {
    const resources = tempDir()
    mkdirSync(join(resources, 'ffmpeg'), { recursive: true })
    const bundled = join(resources, 'ffmpeg', 'ffmpeg.exe')
    writeFileSync(bundled, 'fake')
    expect(
      resolveFfmpegPath({
        platform: 'win32',
        env: {},
        resourcesPath: resources,
        cwd: resources
      })
    ).toBe(bundled)
  })

  it('falls back to PATH command when bundled binary is absent', () => {
    const resources = tempDir()
    expect(
      resolveFfmpegPath({
        platform: 'win32',
        env: {},
        resourcesPath: resources,
        cwd: resources
      })
    ).toBe('ffmpeg.exe')
    expect(
      resolveFfmpegPath({
        platform: 'linux',
        env: {},
        resourcesPath: resources,
        cwd: resources
      })
    ).toBe('ffmpeg')
  })

  it('finds the development Windows binary under build/ffmpeg', () => {
    const cwd = tempDir()
    mkdirSync(join(cwd, 'build', 'ffmpeg', 'win32-x64'), { recursive: true })
    const devBinary = join(cwd, 'build', 'ffmpeg', 'win32-x64', 'ffmpeg.exe')
    writeFileSync(devBinary, 'fake')
    expect(
      resolveFfmpegPath({
        platform: 'win32',
        env: {},
        resourcesPath: tempDir(),
        cwd
      })
    ).toBe(devBinary)
  })
})
