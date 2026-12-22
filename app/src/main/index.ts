import { join } from 'path'
import * as electron from 'electron'
import { app } from 'electron'
import { installMacMenu } from './macOS'
import { applyNetworkProxy } from './networkProxy'
import { registerIpcHandlers } from './ipcHandlers'
import { setMainLanguage } from './i18n'
import {
  mountLocalStreamProtocol,
  registerPrivilegedSchemes
} from './protocol/localStreamProtocol'
import { ProviderRegistry } from './providers/registry'
import { CredentialVault } from './storage/credentialVault'
import { VinylDatabase } from './storage/database'
import { DiskCache } from './storage/diskCache'
import { WindowManager } from './windowManager'
import { initAutoUpdater } from './updater'

registerPrivilegedSchemes()

// Preserve existing %APPDATA%/vinyl-player data directory while displaying brand name "Vinyl" everywhere.
// VINYL_USER_DATA_DIR is a test-only override so smoke tests never touch the real profile.
const stableUserDataDir =
  process.env.VINYL_USER_DATA_DIR?.trim() || join(app.getPath('appData'), 'vinyl-player')
app.setName('Vinyl')
app.setPath('userData', stableUserDataDir)

const UNUSED_CHROMIUM_FEATURES =
  'SpareRendererForSitePerProcess,BackForwardCache,Translate,MediaRouter,DialMediaRouteProvider,OptimizationHints'

if (process.platform === 'win32') {
  app.setAppUserModelId('com.vinyl.app')
  // Disable Chromium's 200x200 low-res MediaSession SMTC publisher (native WinRT HD bridge owns SMTC)
  // plus idle spare renderer & unused browser features to keep RAM footprint minimal
  app.commandLine.appendSwitch(
    'disable-features',
    `HardwareMediaKeyHandling,${UNUSED_CHROMIUM_FEATURES}`
  )
} else {
  app.commandLine.appendSwitch('enable-features', 'HardwareMediaKeyHandling,MediaSessionService')
  app.commandLine.appendSwitch('disable-features', UNUSED_CHROMIUM_FEATURES)
}

// Keep V8 young-gen nursery compact (zero JIT penalty) and avoid extra spare renderers
// (Do NOT cap force-gpu-mem-available-mb so D3D11 3D CoverFlow & backdrop-filter tiles never evict mid-frame!)
app.commandLine.appendSwitch('renderer-process-limit', '3')
app.commandLine.appendSwitch('js-flags', '--max-semi-space-size=8')
// Allow audio playback without a transient user gesture
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

let db: VinylDatabase | null = null
let registry: ProviderRegistry | null = null
let windowManager: WindowManager | null = null

app.on('second-instance', () => {
  windowManager?.showMainWindow()
})

app
  .whenReady()
  .then(async () => {
  if (!gotLock) return
  // Initialize CastLabs Widevine CDM component (cached after first launch; bounded wait so offline startup never stalls)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const comps = (electron as any).components
  if (comps && typeof comps.whenReady === 'function') {
    await Promise.race([
      comps.whenReady().catch(() => {}),
      new Promise<void>((r) => setTimeout(r, 4500))
    ])
  }

  const userData = app.getPath('userData')
  db = new VinylDatabase(join(userData, 'vinyl.sqlite'))
  await db.init()
  setMainLanguage(db.getSettings().appLanguage)

  const vault = new CredentialVault(join(userData, 'credentials.vault.json'))
  const cache = new DiskCache(join(userData, 'cache'))
  windowManager = new WindowManager(db)
  if (process.platform === 'darwin') installMacMenu(windowManager)

  registry = new ProviderRegistry({
    db,
    vault,
    cache,
    getMainWindow: () => windowManager?.getMainWindow() ?? null,
    emitScanProgress: (ev) => windowManager?.emitScanProgress(ev),
    emitLibraryChanged: (src) => windowManager?.emitLibraryChanged(src)
  })

  mountLocalStreamProtocol(db, cache)
  registerIpcHandlers({ db, cache, registry, windowManager })

  const settings = db.getSettings()
  await applyNetworkProxy(settings)
  windowManager.createMainWindow(settings)
  if (process.env.VINYL_DISABLE_UPDATER !== '1') {
    initAutoUpdater(() => windowManager?.getMainWindow() ?? null)
  }
  registry.local.initWatchers()
  // Keep the local library in sync with files added/changed while the app was closed.
  void registry.local.rescanAllFolders().catch(() => {})
  })
  .catch((err) => {
    console.error('[vinyl/startup] failed to initialize', err)
    try {
      electron.dialog.showErrorBox(
        'Vinyl',
        `Не удалось запустить приложение.\n${err instanceof Error ? err.message : String(err)}`
      )
    } catch {
      // ignore dialog failure
    }
    app.quit()
  })

app.on('before-quit', () => {
  windowManager?.setQuitting(true)
  registry?.dispose()
  windowManager?.dispose()
})

app.on('will-quit', () => {
  db?.close()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
