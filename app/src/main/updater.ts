import { app, ipcMain, type BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateProgress, UpdateState } from '../shared/types'

let getWindow: (() => BrowserWindow | null) | null = null
let started = false
let checkTimer: NodeJS.Timeout | null = null
let supported = false

let state: UpdateState = {
  status: 'idle',
  currentVersion: app.getVersion()
}

function emit(patch: Partial<UpdateState>): void {
  state = { ...state, ...patch, currentVersion: app.getVersion() }
  try {
    const win = getWindow?.()
    if (win && !win.isDestroyed()) win.webContents.send('update:status', state)
  } catch {
    // ignore
  }
}

function normalizeNotes(info: any): string {
  const raw = info?.releaseNotes
  if (!raw) return ''
  if (Array.isArray(raw)) {
    return raw
      .map((entry: any) => String(entry?.note ?? '').trim())
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 6000)
  }
  return String(raw)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 6000)
}

function isPortableWindows(): boolean {
  return process.platform === 'win32' && Boolean(process.env.PORTABLE_EXECUTABLE_DIR || process.env.PORTABLE_EXECUTABLE_FILE)
}

function isLinuxAppImage(): boolean {
  return process.platform === 'linux' && Boolean(process.env.APPIMAGE)
}

function updaterSupported(): boolean {
  if (!app.isPackaged) return false
  if (process.platform === 'linux') return isLinuxAppImage()
  if (process.platform === 'win32') return !isPortableWindows()
  return process.platform === 'darwin'
}

async function check(manual = false): Promise<UpdateState> {
  if (!supported) return state
  if (state.status === 'downloading' || state.status === 'ready') return state
  if (state.status === 'available' && !manual) return state
  try {
    if (manual) emit({ status: 'checking', message: undefined })
    await autoUpdater.checkForUpdates()
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (manual) emit({ status: 'error', message })
    else emit({ status: 'idle', message })
  }
  return state
}

export function initAutoUpdater(resolveWindow: () => BrowserWindow | null): void {
  if (started) return
  started = true
  getWindow = resolveWindow
  supported = updaterSupported()
  if (!supported) {
    state = { status: 'unsupported', currentVersion: app.getVersion() }
    return
  }

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false

  autoUpdater.on('checking-for-update', () => {
    if (state.status === 'idle' || state.status === 'not-available' || state.status === 'checking') {
      emit({ status: 'checking', message: undefined })
    }
  })

  autoUpdater.on('update-available', (info) => {
    emit({
      status: 'available',
      version: info?.version,
      releaseNotes: normalizeNotes(info),
      releaseDate: info?.releaseDate,
      progress: undefined,
      message: undefined
    })
  })

  autoUpdater.on('update-not-available', () => {
    if (state.status === 'available' || state.status === 'downloading' || state.status === 'ready') return
    emit({ status: 'not-available', progress: undefined, message: undefined })
  })

  autoUpdater.on('download-progress', (progress: any) => {
    const p: UpdateProgress = {
      percent: Math.max(0, Math.min(100, Number(progress?.percent ?? 0))),
      transferred: Number(progress?.transferred ?? 0),
      total: Number(progress?.total ?? 0),
      bytesPerSecond: Number(progress?.bytesPerSecond ?? 0)
    }
    emit({ status: 'downloading', progress: p, message: undefined })
  })

  autoUpdater.on('update-downloaded', (info) => {
    // Never launch a surprise installer when the listener simply closes the app.
    // Installation happens only after the explicit "Restart and install" action.
    autoUpdater.autoInstallOnAppQuit = false
    emit({
      status: 'ready',
      version: info?.version || state.version,
      releaseNotes: normalizeNotes(info) || state.releaseNotes,
      progress: { percent: 100, transferred: state.progress?.total ?? 0, total: state.progress?.total ?? 0, bytesPerSecond: 0 },
      message: undefined
    })
  })

  autoUpdater.on('error', (err) => {
    if (state.status === 'downloading' || state.status === 'ready') {
      emit({
        status: 'error',
        message: err instanceof Error ? err.message : String(err)
      })
    } else if (state.status === 'available') {
      emit({
        status: 'available',
        message: err instanceof Error ? err.message : String(err)
      })
    } else {
      emit({ status: 'idle', message: err instanceof Error ? err.message : String(err) })
    }
  })

  ipcMain.handle('update:getState', () => state)
  ipcMain.handle('update:check', () => check(true))
  ipcMain.handle('update:download', async () => {
    if (state.status !== 'available') return false
    emit({
      status: 'downloading',
      progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 },
      message: undefined
    })
    try {
      await autoUpdater.downloadUpdate()
      return true
    } catch (err) {
      emit({
        status: 'error',
        message: err instanceof Error ? err.message : String(err)
      })
      return false
    }
  })
  ipcMain.handle('update:install', () => {
    if (state.status !== 'ready') return false
    setImmediate(() => {
      try {
        // Silent NSIS installation in the existing per-user install directory, then relaunch.
        autoUpdater.quitAndInstall(true, true)
      } catch {
        // ignore
      }
    })
    return true
  })

  // First check after startup finishes painting; then every 30 minutes (silent on network errors).
  setTimeout(() => {
    void check(false)
  }, 5000)
  if (checkTimer) clearInterval(checkTimer)
  checkTimer = setInterval(() => {
    void check(false)
  }, 30 * 60 * 1000)
}
