/**
 * Decrypts Chrome and Edge cookie values (issue #74).
 *
 * Chromium encrypts each cookie value with a key that only the signed-in user can unlock:
 * - macOS: AES-128-CBC, key = PBKDF2(password from the Keychain item "<Browser> Safe Storage", 1003 rounds).
 * - Linux: AES-128-CBC; "v10" values use the fixed password "peanuts", "v11" values a password from the
 *   desktop keyring (libsecret), 1 round.
 * - Windows: AES-256-GCM with a key kept in "Local State", itself protected by Windows (DPAPI).
 *   Values marked "v20" use Chrome's app-bound encryption (Chrome 127+), which only Chrome itself can
 *   open; those cookies are skipped and reported.
 * Since Chromium 130 (cookie database version 24) the decrypted value starts with SHA-256(host).
 *
 * The OS calls (Keychain, keyring, DPAPI) go through `ChromiumKeyProvider` so tests can supply keys.
 */

import { createCipheriv, createDecipheriv, createHash, pbkdf2Sync } from 'crypto'
import { execFile } from 'child_process'
import { readFileSync } from 'fs'
import { join } from 'path'

const SALT = 'saltysalt'
const CBC_IV = Buffer.alloc(16, 0x20)

export type ChromiumBrowser = 'chrome' | 'edge'

/** What decrypting one value can end in. */
export type DecryptOutcome =
  | { ok: true; value: string }
  | { ok: false; reason: 'app-bound' | 'no-key' | 'bad-data' }

/** The OS secrets behind the cookie keys. Each returns null when the secret is not there. */
export interface ChromiumKeyProvider {
  /** macOS Keychain password for "<Browser> Safe Storage" */
  keychainPassword(browser: ChromiumBrowser): Promise<string | null>
  /** Linux keyring (libsecret) password for the browser */
  keyringPassword(browser: ChromiumBrowser): Promise<string | null>
  /** Windows DPAPI: unprotect bytes for the current user */
  dpapiUnprotect(data: Buffer): Promise<Buffer | null>
}

function run(command: string, args: string[], input?: string): Promise<string | null> {
  return new Promise((resolve) => {
    const child = execFile(command, args, { timeout: 60_000, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      resolve(error ? null : stdout.toString().replace(/\r?\n$/, ''))
    })
    child.on('error', () => resolve(null))
    if (input !== undefined) child.stdin?.end(input)
  })
}

/** The real OS secret stores. */
export const systemKeyProvider: ChromiumKeyProvider = {
  async keychainPassword(browser) {
    const [service, account] = browser === 'chrome'
      ? ['Chrome Safe Storage', 'Chrome']
      : ['Microsoft Edge Safe Storage', 'Microsoft Edge']
    // macOS asks the user to allow access the first time
    const withAccount = await run('security', ['find-generic-password', '-w', '-s', service, '-a', account])
    return withAccount ?? await run('security', ['find-generic-password', '-w', '-s', service])
  },
  async keyringPassword(browser) {
    const application = browser === 'chrome' ? 'chrome' : 'microsoft-edge'
    return await run('secret-tool', ['lookup', 'application', application])
  },
  async dpapiUnprotect(data) {
    // The bytes go in on stdin, so nothing secret shows in the process list
    const script = [
      'Add-Type -AssemblyName System.Security',
      '$in = [Console]::In.ReadToEnd().Trim()',
      '$bytes = [Convert]::FromBase64String($in)',
      '$out = [Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)',
      '[Console]::Out.Write([Convert]::ToBase64String($out))',
    ].join('; ')
    const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], data.toString('base64'))
    return out ? Buffer.from(out.trim(), 'base64') : null
  },
}

export function deriveCbcKey(password: string, iterations: number): Buffer {
  return pbkdf2Sync(password, SALT, iterations, 16, 'sha1')
}

/** Encrypts like Chromium on macOS/Linux; tests use it to build fixture databases. */
export function encryptCbc(plain: Buffer, key: Buffer, prefix = 'v10'): Buffer {
  const cipher = createCipheriv('aes-128-cbc', key, CBC_IV)
  return Buffer.concat([Buffer.from(prefix), cipher.update(plain), cipher.final()])
}

/** Encrypts like Chromium on Windows; tests use it to build fixture databases. */
export function encryptGcm(plain: Buffer, key: Buffer, nonce: Buffer, prefix = 'v10'): Buffer {
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  const body = Buffer.concat([cipher.update(plain), cipher.final()])
  return Buffer.concat([Buffer.from(prefix), nonce, body, cipher.getAuthTag()])
}

function decryptCbc(body: Buffer, key: Buffer): Buffer | null {
  if (body.length === 0 || body.length % 16 !== 0) return null
  try {
    const decipher = createDecipheriv('aes-128-cbc', key, CBC_IV)
    return Buffer.concat([decipher.update(body), decipher.final()])
  } catch {
    return null
  }
}

function decryptGcm(body: Buffer, key: Buffer): Buffer | null {
  if (body.length < 12 + 16) return null
  try {
    const nonce = body.subarray(0, 12)
    const tag = body.subarray(body.length - 16)
    // The tag length is fixed, so a shortened tag never authenticates (Semgrep gcm-no-tag-length, OPS-05)
    const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 })
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(body.subarray(12, body.length - 16)), decipher.final()])
  } catch {
    return null
  }
}

/** Drops the SHA-256(host) prefix newer Chromium puts in front of the value. */
export function stripHostDigest(plain: Buffer, hostKey: string): Buffer {
  if (plain.length >= 32 && plain.subarray(0, 32).equals(createHash('sha256').update(hostKey).digest())) {
    return plain.subarray(32)
  }
  return plain
}

/** CBC decryption gives garbage (not an error) with some wrong keys; a cookie value is printable text. */
function looksLikeCookieValue(text: string): boolean {
  return !/[\u0000-\u0008\u000e-\u001f�]/.test(text)
}

/**
 * Decrypts the values of one browser profile. Keys are looked up once, on first need, so a profile
 * whose cookies are all unencrypted never asks for the Keychain.
 */
export class ChromiumCookieDecryptor {
  private cbcKeys: Map<string, Promise<Buffer[]>> = new Map()

  private gcmKey: Promise<Buffer | null> | null = null

  constructor(
    private readonly browser: ChromiumBrowser,
    private readonly platform: NodeJS.Platform,
    private readonly userDataDir: string,
    private readonly keys: ChromiumKeyProvider = systemKeyProvider,
  ) {}

  private keysFor(prefix: string): Promise<Buffer[]> {
    let pending = this.cbcKeys.get(prefix)
    if (!pending) {
      pending = this.loadCbcKeys(prefix)
      this.cbcKeys.set(prefix, pending)
    }
    return pending
  }

  private async loadCbcKeys(prefix: string): Promise<Buffer[]> {
    if (this.platform === 'darwin') {
      const password = await this.keys.keychainPassword(this.browser)
      return password === null ? [] : [deriveCbcKey(password, 1003)]
    }
    // Linux
    if (prefix === 'v10') return [deriveCbcKey('peanuts', 1)]
    const password = await this.keys.keyringPassword(this.browser)
    // Without a keyring Chromium falls back to an empty password
    return password === null ? [deriveCbcKey('', 1)] : [deriveCbcKey(password, 1), deriveCbcKey('', 1)]
  }

  private loadGcmKey(): Promise<Buffer | null> {
    if (!this.gcmKey) {
      this.gcmKey = (async () => {
        try {
          const localState = JSON.parse(readFileSync(join(this.userDataDir, 'Local State'), 'utf-8')) as { os_crypt?: { encrypted_key?: string } }
          const wrapped = Buffer.from(localState.os_crypt?.encrypted_key ?? '', 'base64')
          if (wrapped.subarray(0, 5).toString() !== 'DPAPI') return null
          return await this.keys.dpapiUnprotect(wrapped.subarray(5))
        } catch {
          return null
        }
      })()
    }
    return this.gcmKey
  }

  async decrypt(encrypted: Buffer, hostKey: string): Promise<DecryptOutcome> {
    const prefix = encrypted.subarray(0, 3).toString('latin1')
    const body = encrypted.subarray(3)

    if (prefix === 'v20') return { ok: false, reason: 'app-bound' }

    if (this.platform === 'win32') {
      if (prefix !== 'v10' && prefix !== 'v11') {
        // Very old profiles: the value itself is DPAPI-protected
        const plain = await this.keys.dpapiUnprotect(encrypted)
        return plain ? { ok: true, value: plain.toString('utf-8') } : { ok: false, reason: 'no-key' }
      }
      const key = await this.loadGcmKey()
      if (!key) return { ok: false, reason: 'no-key' }
      const plain = decryptGcm(body, key)
      return plain ? { ok: true, value: stripHostDigest(plain, hostKey).toString('utf-8') } : { ok: false, reason: 'bad-data' }
    }

    if (prefix !== 'v10' && prefix !== 'v11') return { ok: false, reason: 'bad-data' }
    const candidates = await this.keysFor(prefix)
    if (candidates.length === 0) return { ok: false, reason: 'no-key' }
    for (const key of candidates) {
      const plain = decryptCbc(body, key)
      if (!plain) continue
      const value = stripHostDigest(plain, hostKey).toString('utf-8')
      if (looksLikeCookieValue(value)) return { ok: true, value }
    }
    return { ok: false, reason: 'bad-data' }
  }
}
