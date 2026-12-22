import { existsSync } from 'fs'
import { join } from 'path'

interface FfmpegResolveOptions {
  resourcesPath?: string
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  cwd?: string
}

function pathExists(candidate: string): boolean {
  try {
    return Boolean(candidate) && existsSync(candidate)
  } catch {
    return false
  }
}

/**
 * Resolves the FFmpeg executable used for SoundCloud HLS streams.
 * Priority: explicit VINYL_FFMPEG_PATH override → bundled resource → PATH.
 */
export function resolveFfmpegPath(options: FfmpegResolveOptions = {}): string {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const override = env.VINYL_FFMPEG_PATH?.trim()
  if (override) return override

  const resourcesPath =
    options.resourcesPath ??
    (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ??
    ''
  const exeName = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  const candidates: string[] = []
  if (resourcesPath) {
    candidates.push(join(resourcesPath, 'ffmpeg', exeName))
    candidates.push(join(resourcesPath, exeName))
  }
  if (platform === 'win32') {
    const cwd = options.cwd ?? process.cwd()
    // Development / unpackaged fallback after `npm run package:win` pre-step.
    candidates.push(join(cwd, 'build', 'ffmpeg', 'win32-x64', exeName))
  }
  for (const candidate of candidates) {
    if (pathExists(candidate)) return candidate
  }
  return exeName
}
