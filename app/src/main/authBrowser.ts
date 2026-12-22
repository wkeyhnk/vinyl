import { execFile, spawn } from 'child_process'
import { shell } from 'electron'

export type AuthBrowserResult = {
  ok: boolean
  browserId: string
  browser: string
  message: string
}

export function mapBrowserDesktopId(desktop: string): string {
  const d = String(desktop || '').toLowerCase()
  if (d.includes('firefox')) return 'firefox'
  if (d.includes('brave')) return 'brave'
  if (d.includes('vivaldi')) return 'vivaldi'
  if (d.includes('opera')) return 'opera'
  if (d.includes('msedge') || d.includes('microsoft-edge') || d.includes('edge')) return 'edge'
  if (d.includes('google-chrome') || d.includes('chrome')) return 'chrome'
  if (d.includes('chromium')) return 'chromium'
  return ''
}

function browserLabel(browserId: string): string {
  switch (browserId) {
    case 'firefox':
      return 'Firefox'
    case 'chrome':
      return 'Google Chrome'
    case 'chromium':
      return 'Chromium'
    case 'edge':
      return 'Microsoft Edge'
    case 'brave':
      return 'Brave'
    case 'vivaldi':
      return 'Vivaldi'
    case 'opera':
      return 'Opera'
    case 'safari':
      return 'Safari'
    default:
      return ''
  }
}

function commandExists(cmd: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('which', [cmd], (err) => resolve(!err))
  })
}

function readCommand(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, (err, stdout) => resolve(err ? '' : String(stdout || '').trim()))
  })
}

async function detectDefaultBrowserId(): Promise<string> {
  if (process.platform === 'linux') {
    const desktop = await readCommand('xdg-settings', ['get', 'default-web-browser'])
    return mapBrowserDesktopId(desktop)
  }
  if (process.platform === 'win32') {
    const out = await readCommand('reg', [
      'query',
      'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http\\UserChoice',
      '/v',
      'ProgId'
    ])
    return mapBrowserDesktopId(out)
  }
  if (process.platform === 'darwin') {
    const out = await readCommand('defaults', [
      'read',
      'com.apple.LaunchServices/com.apple.launchservices.secure',
      'LSHandlers'
    ])
    return mapBrowserDesktopId(out)
  }
  return ''
}

function openInFirefox(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = spawn('firefox', ['--new-tab', url], {
        detached: true,
        stdio: 'ignore'
      })
      let done = false
      const finish = (ok: boolean) => {
        if (done) return
        done = true
        resolve(ok)
      }
      const timer = setTimeout(() => {
        child.unref()
        finish(true)
      }, 700)
      child.once('error', () => {
        clearTimeout(timer)
        finish(false)
      })
      child.once('spawn', () => {
        clearTimeout(timer)
        child.unref()
        finish(true)
      })
    } catch {
      resolve(false)
    }
  })
}

/**
 * Opens an OAuth/login page in a real system browser. Google refuses sign-in inside
 * embedded Electron webviews, and Chromium builds without Google branding are often
 * rejected too; on Linux with Chromium as default we therefore prefer Firefox when
 * installed. The returned browserId is compatible with `yt-dlp --cookies-from-browser`.
 */
export async function openAuthUrlInBestBrowser(url: string): Promise<AuthBrowserResult> {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    return { ok: false, browserId: '', browser: '', message: 'Invalid URL' }
  }
  let browserId = await detectDefaultBrowserId()

  if (process.platform === 'linux' && (!browserId || browserId === 'chromium')) {
    const candidates = ['firefox', 'google-chrome-stable', 'google-chrome', 'chromium']
    for (const cmd of candidates) {
      if (!(await commandExists(cmd))) continue
      const mapped =
        cmd === 'firefox'
          ? 'firefox'
          : cmd === 'chromium'
            ? 'chromium'
            : 'chrome'
      // Firefox is the most reliable for Google account sign-in and yt-dlp cookie import.
      if (mapped === 'firefox') {
        if (await openInFirefox(url)) {
          return { ok: true, browserId: 'firefox', browser: 'Firefox', message: '' }
        }
        continue
      }
      if (!browserId) browserId = mapped
      break
    }
  }

  try {
    await shell.openExternal(url)
    return {
      ok: true,
      browserId,
      browser: browserLabel(browserId),
      message: ''
    }
  } catch (err) {
    return {
      ok: false,
      browserId,
      browser: browserLabel(browserId),
      message: err instanceof Error ? err.message : 'Could not open browser'
    }
  }
}
