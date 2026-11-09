/** Choosing the OS secret store for credentials (issue #10). */
import { describe, expect, it } from 'bun:test'
import { createKeychainProtector } from '../credential-keychain'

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
