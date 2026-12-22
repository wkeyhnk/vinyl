import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { chmodSync, createReadStream, createWriteStream, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = join(APP_DIR, 'build', 'ffmpeg', 'win32-x64')
const CACHE_DIR = join(APP_DIR, 'build', 'ffmpeg', '.cache')
const OUT_EXE = join(OUT_DIR, 'ffmpeg.exe')
const MARKER = join(OUT_DIR, '.source-sha256')

// Pinned FFmpeg-Builds LGPL static release (Windows x64, n9.1).
const FFMPEG_URL =
  'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-22-12-44/ffmpeg-n9.1-55-g7b14643730-win64-lgpl-9.1.zip'
const FFMPEG_SHA256 = '18a6af3b7733a2a1bfa4bc51c38486cdadb2d9cb7be4798c84bde405e5c1fba3'
const ZIP_NAME = 'ffmpeg-n9.1-55-g7b14643730-win64-lgpl-9.1.zip'
const ZIP_PATH = join(CACHE_DIR, ZIP_NAME)

async function sha256File(filePath) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(filePath), hash)
  return hash.digest('hex')
}

async function downloadTo(filePath) {
  console.log(`[ffmpeg] downloading ${FFMPEG_URL}`)
  const res = await fetch(FFMPEG_URL, { redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`FFmpeg download failed: HTTP ${res.status}`)
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.part`
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp))
  const got = await sha256File(tmp)
  if (got !== FFMPEG_SHA256) {
    rmSync(tmp, { force: true })
    throw new Error(`FFmpeg archive checksum mismatch: expected ${FFMPEG_SHA256}, got ${got}`)
  }
  copyFileSync(tmp, filePath)
  rmSync(tmp, { force: true })
}

function run(cmd, args) {
  const result = spawnSync(cmd, args, { stdio: 'inherit' })
  return result.status === 0
}

function extractZip(zipPath, destDir) {
  mkdirSync(destDir, { recursive: true })
  if (process.platform === 'win32') {
    const escapedZip = zipPath.replace(/'/g, "''")
    const escapedDest = destDir.replace(/'/g, "''")
    if (
      run('powershell', [
        '-NoProfile',
        '-Command',
        `Expand-Archive -LiteralPath '${escapedZip}' -DestinationPath '${escapedDest}' -Force`
      ])
    ) {
      return
    }
  }
  for (const [cmd, args] of [
    ['unzip', ['-o', '-q', zipPath, '-d', destDir]],
    ['7z', ['x', '-y', `-o${destDir}`, zipPath]],
    ['tar', ['-xf', zipPath, '-C', destDir]]
  ]) {
    const probe = spawnSync(cmd, ['--help'], { stdio: 'ignore' })
    if (probe.error) continue
    if (run(cmd, args)) return
  }
  throw new Error('Could not extract FFmpeg archive (need unzip, 7z or tar)')
}

function findAll(dir, wantedName) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...findAll(full, wantedName))
    else if (entry.name.toLowerCase() === wantedName.toLowerCase()) out.push(full)
  }
  return out
}

function findDocs(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...findDocs(full))
    else if (/^(license|copying|readme)/i.test(entry.name)) out.push(full)
  }
  return out
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true })
  if (existsSync(OUT_EXE) && existsSync(MARKER)) {
    try {
      if (readFileSync(MARKER, 'utf8').trim() === FFMPEG_SHA256 && statSync(OUT_EXE).size > 10_000_000) {
        console.log(`[ffmpeg] bundled binary up to date: ${OUT_EXE}`)
        return
      }
    } catch {
      // re-extract below
    }
  }

  if (!existsSync(ZIP_PATH) || (await sha256File(ZIP_PATH)) !== FFMPEG_SHA256) {
    await downloadTo(ZIP_PATH)
  }

  const tempDir = join(tmpdir(), `vinyl-ffmpeg-${Date.now()}`)
  try {
    extractZip(ZIP_PATH, tempDir)
    const exePaths = findAll(tempDir, 'ffmpeg.exe')
    if (exePaths.length === 0) throw new Error('ffmpeg.exe was not found inside the archive')
    copyFileSync(exePaths[0], OUT_EXE)
    const docs = findDocs(tempDir)
    for (const doc of docs) {
      const base = doc.split(/[\\/]/).pop()
      if (!base) continue
      copyFileSync(doc, join(OUT_DIR, base))
    }
    // Allow the executable bit if the build runs on a POSIX host.
    try {
      chmodSync(OUT_EXE, 0o755)
    } catch {
      // ignore on Windows
    }
    const sizeMb = (statSync(OUT_EXE).size / (1024 * 1024)).toFixed(1)
    console.log(`[ffmpeg] bundled Windows ffmpeg.exe (${sizeMb} MB) -> ${OUT_EXE}`)
    console.log(`[ffmpeg] documents: ${docs.map((d) => d.split(/[\\/]/).pop()).join(', ') || 'none'}`)
    writeFileSync(MARKER, `${FFMPEG_SHA256}\n`)
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error(`[ffmpeg] ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
