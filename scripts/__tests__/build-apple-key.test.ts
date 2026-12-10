/**
 * DSK-01: the App Store Connect key (.p8) that scripts/build.ts writes for
 * electron-builder is private while the build runs and gone after it, also when
 * the build fails.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { basename, dirname, join } from 'path'
import { materialiseAppleApiKey, withAppleApiKey } from '../build'

const PEM = '-----BEGIN PRIVATE KEY-----\nMIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQg\n-----END PRIVATE KEY-----' // gitleaks:allow: a test value, not a secret (OPS-05)

let parent: string
beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), 'apple-key-test-'))
})
afterEach(() => rmSync(parent, { recursive: true, force: true }))

const notaryFolders = () => readdirSync(parent).filter(name => name.startsWith('nexgile-notary-'))

describe('materialiseAppleApiKey', () => {
  it('writes the .p8 contents to a 0600 file in a nexgile-notary-* folder and points APPLE_API_KEY at it', () => {
    const env: Record<string, string | undefined> = { APPLE_API_KEY: PEM, APPLE_API_KEY_ID: 'ABC123DEF4' }
    const remove = materialiseAppleApiKey(env, parent)
    expect(remove).toBeFunction()
    const path = env.APPLE_API_KEY!
    expect(basename(path)).toBe('AuthKey_ABC123DEF4.p8')
    expect(basename(dirname(path))).toStartWith('nexgile-notary-')
    expect(dirname(dirname(path))).toBe(parent)
    expect(readFileSync(path, 'utf-8')).toBe(`${PEM}\n`)
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)

    remove!()
    expect(existsSync(path)).toBe(false)
    expect(notaryFolders()).toEqual([])
    // Running the clean-up twice is harmless
    remove!()
  })

  it('trims the value and keeps a key ID with path characters inside the folder', () => {
    const env: Record<string, string | undefined> = { APPLE_API_KEY: `  ${PEM}\n\n`, APPLE_API_KEY_ID: '../../evil/ID 9' }
    const remove = materialiseAppleApiKey(env, parent)!
    expect(basename(env.APPLE_API_KEY!)).toBe('AuthKey_evilID9.p8')
    expect(dirname(dirname(env.APPLE_API_KEY!))).toBe(parent)
    expect(readFileSync(env.APPLE_API_KEY!, 'utf-8')).toBe(`${PEM}\n`)
    remove()
  })

  it('names the file AuthKey_notary.p8 without a key ID', () => {
    const env: Record<string, string | undefined> = { APPLE_API_KEY: PEM }
    const remove = materialiseAppleApiKey(env, parent)!
    expect(basename(env.APPLE_API_KEY!)).toBe('AuthKey_notary.p8')
    remove()
  })

  it('leaves a value that is already a path unchanged and writes nothing', () => {
    const env: Record<string, string | undefined> = { APPLE_API_KEY: '/Users/me/keys/AuthKey_ABC.p8', APPLE_API_KEY_ID: 'ABC' }
    expect(materialiseAppleApiKey(env, parent)).toBeUndefined()
    expect(env.APPLE_API_KEY).toBe('/Users/me/keys/AuthKey_ABC.p8')
    expect(notaryFolders()).toEqual([])
  })

  it('does nothing without a key, or with an empty one', () => {
    expect(materialiseAppleApiKey({}, parent)).toBeUndefined()
    expect(materialiseAppleApiKey({ APPLE_API_KEY: '   ' }, parent)).toBeUndefined()
    expect(notaryFolders()).toEqual([])
  })
})

describe('withAppleApiKey', () => {
  it('the key file exists during the build and is gone after it', async () => {
    const env: Record<string, string | undefined> = { APPLE_API_KEY: PEM, APPLE_API_KEY_ID: 'K1' }
    let seen = ''
    const result = await withAppleApiKey(env, async () => {
      seen = env.APPLE_API_KEY!
      expect(readFileSync(seen, 'utf-8')).toContain('BEGIN PRIVATE KEY')
      return 'built'
    }, parent)
    expect(result).toBe('built')
    expect(existsSync(seen)).toBe(false)
    expect(notaryFolders()).toEqual([])
  })

  it('removes the key file when the build throws, and passes the error on', async () => {
    const env: Record<string, string | undefined> = { APPLE_API_KEY: PEM }
    await expect(withAppleApiKey(env, async () => {
      expect(notaryFolders()).toHaveLength(1)
      throw new Error('notarization failed')
    }, parent)).rejects.toThrow('notarization failed')
    expect(notaryFolders()).toEqual([])
  })

  it('runs the build unchanged when there is no key to write', async () => {
    const env: Record<string, string | undefined> = { APPLE_API_KEY: '/path/to/key.p8' }
    expect(await withAppleApiKey(env, async () => env.APPLE_API_KEY, parent)).toBe('/path/to/key.p8')
    expect(notaryFolders()).toEqual([])
  })
})
