import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { safeStorage } from 'electron'
import type { AuthUserProfile, OnlineSource } from '../../shared/types'

export interface StoredCredential {
  source: OnlineSource
  cookie: string
  token?: string
  profile?: AuthUserProfile
  loginMethod: 'qr' | 'web-fallback' | 'token' | 'anonymous'
  updatedAt: number
}

interface VaultFile {
  encrypted: boolean
  payload: string
}

export class CredentialVault {
  private readonly filePath: string
  private entries: Partial<Record<OnlineSource, StoredCredential>> = {}
  private loadBlocked = false

  constructor(filePath: string) {
    this.filePath = filePath
    this.load()
  }

  private load(): void {
    if (!existsSync(this.filePath)) return
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf-8')) as VaultFile
      let jsonStr: string
      if (raw.encrypted) {
        if (!safeStorage.isEncryptionAvailable()) {
          // Never decode ciphertext as Base64 and then overwrite it with an empty vault
          // when the system keyring is temporarily locked/unavailable.
          this.loadBlocked = true
          console.error('[vinyl/vault] credentials are encrypted but the keyring is unavailable')
          return
        }
        jsonStr = safeStorage.decryptString(Buffer.from(raw.payload, 'base64'))
      } else {
        jsonStr = Buffer.from(raw.payload, 'base64').toString('utf-8')
      }
      this.entries = JSON.parse(jsonStr)
    } catch {
      // Keep the unreadable bytes as a .corrupt copy and allow a fresh vault to be
      // written, so one bad read never makes every later login vanish silently.
      try {
        const backup = `${this.filePath}.corrupt-${Date.now()}`
        renameSync(this.filePath, backup)
        console.error('[vinyl/vault] unreadable vault preserved as', backup)
        this.entries = {}
        this.loadBlocked = false
      } catch {
        this.loadBlocked = true
        this.entries = {}
        console.error('[vinyl/vault] failed to read credentials vault; preserving the file')
      }
    }
  }

  private persist(): void {
    if (this.loadBlocked) {
      // The keyring may have become available again (or the lock was transient):
      // retry loading and merge any credentials created in memory since then.
      const pending = { ...this.entries }
      this.loadBlocked = false
      this.load()
      if (this.loadBlocked) {
        this.entries = pending
        console.error('[vinyl/vault] refusing to overwrite an unreadable credentials vault')
        return
      }
      this.entries = { ...this.entries, ...pending }
    }
    // A locked or unavailable macOS Keychain must never downgrade cookies to Base64.
    const encrypted = safeStorage.isEncryptionAvailable()
    if (process.platform === 'darwin' && !encrypted) return
    mkdirSync(dirname(this.filePath), { recursive: true })
    const jsonStr = JSON.stringify(this.entries)
    let file: VaultFile
    if (encrypted) {
      file = {
        encrypted: true,
        payload: safeStorage.encryptString(jsonStr).toString('base64')
      }
    } else {
      file = {
        encrypted: false,
        payload: Buffer.from(jsonStr, 'utf-8').toString('base64')
      }
    }
    const tmpPath = `${this.filePath}.tmp-${process.pid}`
    try {
      writeFileSync(tmpPath, JSON.stringify(file, null, 2), { encoding: 'utf-8', mode: 0o600 })
      try {
        chmodSync(tmpPath, 0o600)
      } catch {
        // ignore on filesystems without POSIX modes
      }
      try {
        renameSync(tmpPath, this.filePath)
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        if (code === 'EEXIST' || code === 'EPERM' || code === 'EACCES') {
          try {
            unlinkSync(this.filePath)
          } catch {
            // ignore
          }
          renameSync(tmpPath, this.filePath)
        } else {
          throw err
        }
      }
    } catch (err) {
      try {
        unlinkSync(tmpPath)
      } catch {
        // ignore
      }
      console.error('[vinyl/vault] failed to save credentials', err)
    }
  }

  get(source: OnlineSource): StoredCredential | undefined {
    return this.entries[source]
  }

  set(cred: StoredCredential): void {
    this.entries[cred.source] = cred
    this.persist()
  }

  delete(source: OnlineSource): void {
    delete this.entries[source]
    this.persist()
  }
}
