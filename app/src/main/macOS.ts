import { app, Menu, nativeImage, type Display, type NativeImage } from 'electron'
import type { WindowManager } from './windowManager'
import type { LibraryMenuAction } from '../shared/types'
import { tm } from './i18n'

// The Dock and the menu bar (including the camera housing) occupy part of bounds.
export function islandBounds(display: Display) {
  return process.platform === 'darwin' ? display.workArea : display.bounds
}

// Monochrome disc with a transparent spindle and groove. macOS tints template images.
export function menuBarDisc(): NativeImage {
  const size = 36
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x - 17.5, y - 17.5)
      const coverage = Math.min(16.5 - r, r - 2, Math.abs(r - 7) - 0.65)
      pixels[(y * size + x) * 4 + 3] = Math.round(Math.max(0, Math.min(1, coverage)) * 255)
    }
  }
  const icon = nativeImage.createFromBitmap(pixels, { width: size, height: size, scaleFactor: 2 })
  icon.setTemplateImage(true)
  return icon
}

export function installMacMenu(windows: WindowManager): void {
  const library = (action: LibraryMenuAction) => {
    windows.showMainWindow()
    windows.getMainWindow()?.webContents.send('library:menu', action)
  }
  const playback: Electron.MenuItemConstructorOptions[] = [
    { id: 'play-pause', label: tm('Play or pause'), accelerator: 'Cmd+P', click: () => windows.dispatchRemoteCommand('toggle') },
    { id: 'prev-track', label: tm('Previous track'), accelerator: 'Cmd+[', click: () => windows.dispatchRemoteCommand('prev') },
    { id: 'next-track', label: tm('Next track'), accelerator: 'Cmd+]', click: () => windows.dispatchRemoteCommand('next') }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: app.name,
      submenu: [
        { role: 'about', label: tm('About Vinyl') },
        { type: 'separator' },
        { id: 'settings', label: tm('Settings…'), accelerator: 'Cmd+,', click: () => library('settings') },
        { type: 'separator' },
        { role: 'services', label: tm('Service') },
        { type: 'separator' },
        { role: 'hide', label: tm('Hide Vinyl') },
        { role: 'hideOthers', label: tm('Hide other apps') },
        { role: 'unhide', label: tm('Show all') },
        { type: 'separator' },
        { role: 'quit', label: tm('Quit Vinyl') }
      ]
    },
    {
      label: tm('File'),
      submenu: [
        { id: 'import-folder', label: tm('Add music folder…'), accelerator: 'Cmd+O', click: () => library('import') },
        { role: 'close', label: tm('Close window') }
      ]
    },
    { role: 'editMenu', label: tm('Edit') },
    { label: tm('Play'), submenu: playback },
    {
      label: tm('Show'),
      submenu: [
        { label: tm('Search music'), accelerator: 'Cmd+K', click: () => library('search') },
        { type: 'separator' },
        { id: 'mini', label: tm('Switch mini record'), accelerator: 'Cmd+Shift+M', click: () => windows.toggleMiniWidget() },
        { id: 'desktop-lyrics', label: tm('Switch desktop lyrics'), accelerator: 'Cmd+Shift+L', click: () => windows.toggleDesktopLyrics() },
        { id: 'island', label: tm('Switch Smart Island'), accelerator: 'Cmd+Shift+I', click: () => windows.toggleDynamicIsland() },
        { type: 'separator' },
        { role: 'togglefullscreen', label: tm('Toggle full screen'), accelerator: 'Ctrl+Cmd+F' }
      ]
    },
    {
      role: 'windowMenu', label: tm('Window'),
      submenu: [
        { role: 'minimize', label: tm('Minimize') },
        { role: 'zoom', label: tm('Zoom') },
        { label: tm('Show main window'), accelerator: 'Cmd+1', click: () => windows.showMainWindow() },
        { type: 'separator' },
        { role: 'front', label: tm('Bring all windows to front') }
      ]
    }
  ]))
  app.dock?.setMenu(Menu.buildFromTemplate([
    ...playback.map(({ label, click }) => ({ label, click })),
    { type: 'separator' },
    { label: tm('Show main window'), click: () => windows.showMainWindow() }
  ]))
  app.on('activate', () => windows.showMainWindow())
}
