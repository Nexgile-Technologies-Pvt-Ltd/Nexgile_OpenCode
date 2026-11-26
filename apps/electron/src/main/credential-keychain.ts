/**
 * Credentials in the OS keychain through Electron safeStorage (issue #10).
 *
 * Registers an OsSecretProtector for the shared credential store, so
 * ~/.nexgile-opencode/credentials.enc is encrypted with a key held by the OS:
 * macOS Keychain, Windows DPAPI, or on Linux the Secret Service (GNOME
 * Keyring, KWallet). Must run after `app.whenReady()` (Linux needs it).
 *
 * When no OS store is usable (Linux with no keyring, where Chromium falls back
 * to its hard-coded "basic_text" key, or a store that fails a round trip) the
 * credentials keep the machine-bound file encryption. Setting
 * NEXGILE_CREDENTIAL_STORE=file forces that fallback.
 */

import { readFileSync } from 'fs'
import { join } from 'path'
import type { safeStorage as ElectronSafeStorage } from 'electron'
import { setOsSecretProtector, type OsSecretProtector } from '@nexgile/shared/credentials'

type SafeStorage = Pick<typeof ElectronSafeStorage, 'isEncryptionAvailable' | 'encryptString' | 'decryptString'> & {
  getSelectedStorageBackend?: () => string
}

function electronSafeStorage(): SafeStorage {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require('electron') as typeof import('electron')).safeStorage
}

export interface KeychainRegistration {
  protector: OsSecretProtector | null
  /** Why the OS store is not used, when it is not. */
  reason?: 'no-secret-store' | 'disabled'
  /** Linux: the Chromium password-store backend that was selected. */
  linuxBackend?: string
}

/** Linux backends that are not a real secret store. */
const INSECURE_LINUX_BACKENDS = new Set(['basic_text', 'unknown'])

export function createKeychainProtector(
  safeStorage: SafeStorage,
  platform: NodeJS.Platform = process.platform,
  env: Record<string, string | undefined> = process.env,
): KeychainRegistration {
  if (env.NEXGILE_CREDENTIAL_STORE === 'file') return { protector: null, reason: 'disabled' }

  let linuxBackend: string | undefined
  if (platform === 'linux') {
    try {
      linuxBackend = safeStorage.getSelectedStorageBackend?.()
    } catch {
      linuxBackend = 'unknown'
    }
    if (!linuxBackend || INSECURE_LINUX_BACKENDS.has(linuxBackend)) {
      return { protector: null, reason: 'no-secret-store', linuxBackend }
    }
  }

  let available = false
  try {
    available = safeStorage.isEncryptionAvailable()
  } catch {
    available = false
  }
  if (!available) return { protector: null, reason: 'no-secret-store', linuxBackend }

  const name = platform === 'darwin' ? 'keychain' : platform === 'win32' ? 'dpapi' : (linuxBackend ?? 'secret-service')
  const protector: OsSecretProtector = {
    name,
    encrypt: (plaintext) => safeStorage.encryptString(plaintext),
    decrypt: (ciphertext) => safeStorage.decryptString(ciphertext),
  }

  // A store that cannot round-trip (e.g. keyring refuses access) is treated as missing
  try {
    const probe = `nexgile-probe-${Date.now()}`
    if (protector.decrypt(protector.encrypt(probe)) !== probe) throw new Error('round trip mismatch')
  } catch {
    return { protector: null, reason: 'no-secret-store', linuxBackend }
  }
  return { protector, linuxBackend }
}

/**
 * Whether safeStorage's key is on disk. On Windows Chromium keeps it (DPAPI-wrapped) in
 * `<userData>/Local State`, written some seconds after the key is made and at a clean quit. Before
 * that, an app that crashes or is ended makes a new key on its next start, and a credentials file
 * encrypted with the lost one can never be read again. Elsewhere the OS store keeps the key itself.
 */
export function osKeySaved(userDataDir: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== 'win32') return true
  try {
    const state = JSON.parse(readFileSync(join(userDataDir, 'Local State'), 'utf-8')) as { os_crypt?: { encrypted_key?: unknown } }
    return typeof state.os_crypt?.encrypted_key === 'string' && state.os_crypt.encrypted_key.length > 0
  } catch {
    return false
  }
}

/** How often, and how long, to look for the key on disk on a first start */
const KEY_SAVED_POLL_MS = 2_000
const KEY_SAVED_GIVE_UP_MS = 5 * 60_000

/**
 * Register the protector with the credential store. Returns what was registered, for logging.
 * While the OS store's key is not on disk yet (a first start on Windows) the credentials keep the
 * machine-key encryption and the protector is registered once it is: the store then moves them over.
 */
export function registerOsCredentialProtection(
  safeStorage?: SafeStorage,
  keySaved: () => boolean = () => true,
  timing: { pollMs?: number; giveUpAfterMs?: number } = {},
): KeychainRegistration & { waitingForKey?: boolean } {
  const registration = createKeychainProtector(safeStorage ?? electronSafeStorage())
  const { protector } = registration
  if (protector && !keySaved()) {
    const startedAt = Date.now()
    const timer = setInterval(() => {
      if (keySaved()) setOsSecretProtector(protector)
      else if (Date.now() - startedAt < (timing.giveUpAfterMs ?? KEY_SAVED_GIVE_UP_MS)) return
      clearInterval(timer)
    }, timing.pollMs ?? KEY_SAVED_POLL_MS)
    timer.unref?.()
    return { ...registration, waitingForKey: true }
  }
  setOsSecretProtector(protector, registration.reason ?? 'no-secret-store')
  return registration
}
