/** Choosing the OS secret store for credentials (issue #10). */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { getOsSecretProtector, setOsSecretProtector } from '@nexgile/shared/credentials'
import { createKeychainProtector, osKeySaved, registerOsCredentialProtection } from '../credential-keychain'

function fakeSafeStorage(options: { available?: boolean; backend?: string; broken?: boolean } = {}) {
  return {
    isEncryptionAvailable: () => options.available ?? true,
    getSelectedStorageBackend: () => options.backend ?? 'gnome_libsecret',
    encryptString: (s: string) => Buffer.from(`enc:${s}`),
    decryptString: (b: Buffer) => (options.broken ? 'garbage' : b.toString().slice(4)),
  }
}

describe('createKeychainProtector', () => {
  it('uses the macOS Keychain and Windows DPAPI when safeStorage is available', () => {
    expect(createKeychainProtector(fakeSafeStorage(), 'darwin', {}).protector?.name).toBe('keychain')
    expect(createKeychainProtector(fakeSafeStorage(), 'win32', {}).protector?.name).toBe('dpapi')
  })

  it('uses a real Linux secret store (GNOME Keyring, KWallet)', () => {
    const reg = createKeychainProtector(fakeSafeStorage({ backend: 'gnome_libsecret' }), 'linux', {})
    expect(reg.protector?.name).toBe('gnome_libsecret')
    expect(reg.protector!.decrypt(reg.protector!.encrypt('x'))).toBe('x')
    expect(createKeychainProtector(fakeSafeStorage({ backend: 'kwallet5' }), 'linux', {}).protector?.name).toBe('kwallet5')
  })

  it("does not treat Chromium's basic_text fallback on Linux as a keychain", () => {
    expect(createKeychainProtector(fakeSafeStorage({ backend: 'basic_text' }), 'linux', {})).toEqual({ protector: null, reason: 'no-secret-store', linuxBackend: 'basic_text' })
  })

  it('falls back when safeStorage is unavailable or cannot round-trip', () => {
    expect(createKeychainProtector(fakeSafeStorage({ available: false }), 'darwin', {}).protector).toBeNull()
    expect(createKeychainProtector(fakeSafeStorage({ broken: true }), 'win32', {}).protector).toBeNull()
  })

  it('can be turned off with NEXGILE_CREDENTIAL_STORE=file', () => {
    expect(createKeychainProtector(fakeSafeStorage(), 'darwin', { NEXGILE_CREDENTIAL_STORE: 'file' })).toEqual({ protector: null, reason: 'disabled' })
  })
})

describe('osKeySaved', () => {
  it("on Windows, is true only once Chromium's Local State holds the key", () => {
    const dir = mkdtempSync(join(tmpdir(), 'keychain-test-'))
    try {
      expect(osKeySaved(dir, 'win32')).toBe(false)
      writeFileSync(join(dir, 'Local State'), JSON.stringify({ browser: {} }))
      expect(osKeySaved(dir, 'win32')).toBe(false)
      writeFileSync(join(dir, 'Local State'), JSON.stringify({ os_crypt: { encrypted_key: 'RFBBUEkBAAAA' } }))
      expect(osKeySaved(dir, 'win32')).toBe(true)
      // Elsewhere the OS store keeps the key itself
      expect(osKeySaved(join(dir, 'missing'), 'darwin')).toBe(true)
      expect(osKeySaved(join(dir, 'missing'), 'linux')).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('registerOsCredentialProtection', () => {
  afterEach(() => setOsSecretProtector(null))

  it('registers the OS store at once when its key is saved', () => {
    const reg = registerOsCredentialProtection(fakeSafeStorage(), () => true)
    expect(reg.waitingForKey).toBeUndefined()
    expect(getOsSecretProtector()).toBe(reg.protector)
  })

  it('keeps the file encryption until the key is on disk, then registers the OS store', async () => {
    let saved = false
    const reg = registerOsCredentialProtection(fakeSafeStorage(), () => saved, { pollMs: 10 })
    expect(reg.waitingForKey).toBe(true)
    await new Promise(r => setTimeout(r, 50))
    expect(getOsSecretProtector()).toBeNull()
    saved = true
    await new Promise(r => setTimeout(r, 50))
    expect(getOsSecretProtector()).toBe(reg.protector)
  })

  it('stops looking after a while and leaves the file encryption on', async () => {
    let checks = 0
    registerOsCredentialProtection(fakeSafeStorage(), () => { checks++; return false }, { pollMs: 10, giveUpAfterMs: 30 })
    await new Promise(r => setTimeout(r, 120))
    const after = checks
    await new Promise(r => setTimeout(r, 60))
    expect(checks).toBe(after)
    expect(getOsSecretProtector()).toBeNull()
  })
})
