/**
 * Credentials encrypted with the OS keychain (issue #10): migration from the
 * machine-key file, the locked state, unreadable files and the fallback.
 *
 * Each scenario runs in a subprocess because the credentials file path is
 * resolved from NEXGILE_CONFIG_DIR at import time.
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'

const CREDENTIALS = pathToFileURL(join(import.meta.dir, '..', 'index.ts')).href

/** A stand-in for safeStorage: reversible, and marks its output so tests can tell. */
const FAKE_PROTECTOR = `{
  name: 'fake-keychain',
  encrypt: (s) => Buffer.concat([Buffer.from('FAKEKC:'), Buffer.from(s, 'utf8').map(b => b ^ 0x5a)]),
  decrypt: (b) => {
    if (!b.subarray(0, 7).equals(Buffer.from('FAKEKC:'))) throw new Error('not mine')
    return Buffer.from(b.subarray(7).map(x => x ^ 0x5a)).toString('utf8')
  },
}`

function run(configDir: string, body: string): unknown[] {
  const script = `
    import { getCredentialManager, setOsSecretProtector, CREDENTIALS_LOCKED_MESSAGE } from '${CREDENTIALS}'
    const fake = ${FAKE_PROTECTOR}
    const out = []
    const id = { type: 'llm_api_key', connectionSlug: 'deepseek' }
    ${body}
    console.log(JSON.stringify(out))
  `
  const proc = Bun.spawnSync([process.execPath, '--eval', script], {
    env: { ...process.env, NEXGILE_CONFIG_DIR: configDir },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString())
  const lines = proc.stdout.toString().trim().split('\n')
  return JSON.parse(lines[lines.length - 1]!)
}

const fileOf = (dir: string) => readFileSync(join(dir, 'credentials.enc'))
const flagsOf = (dir: string) => fileOf(dir).readUInt32LE(8)

describe('credentials in the OS keychain', () => {
  it('migrates a machine-key file to the keychain on first launch, with no re-entry', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-kc-migrate-'))
    // Before: an older build saved a key with the machine-key encryption
    run(dir, `await getCredentialManager().set(id, { value: 'sk-secret-123' }); out.push((await getCredentialManager().getProtectionStatus()).mode)`)
    expect(flagsOf(dir)).toBe(0)

    // First launch with the keychain: same credential, file now keychain-protected
    const result = run(dir, `
      setOsSecretProtector(fake)
      out.push((await getCredentialManager().get(id))?.value)
      out.push(await getCredentialManager().getProtectionStatus())
    `)
    expect(result).toEqual(['sk-secret-123', { mode: 'os-keychain', store: 'fake-keychain' }])
    expect(flagsOf(dir)).toBe(1)
    expect(fileOf(dir).subarray(64, 71).toString()).toBe('FAKEKC:')
    expect(fileOf(dir).includes(Buffer.from('sk-secret-123'))).toBe(false)

    // Later launches read and write through the keychain
    expect(run(dir, `
      setOsSecretProtector(fake)
      await getCredentialManager().set({ type: 'llm_api_key', connectionSlug: 'other' }, { value: 'sk-2' })
      out.push((await getCredentialManager().get(id))?.value, (await getCredentialManager().get({ type: 'llm_api_key', connectionSlug: 'other' }))?.value)
    `)).toEqual(['sk-secret-123', 'sk-2'])
    expect(flagsOf(dir)).toBe(1)
  })

  it('is locked, not wiped, when the file needs the keychain and the keychain is unavailable', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-kc-locked-'))
    run(dir, `setOsSecretProtector(fake); await getCredentialManager().set(id, { value: 'sk-keep-me' })`)
    const before = fileOf(dir)

    const result = run(dir, `
      setOsSecretProtector(null, 'no-secret-store')
      out.push(await getCredentialManager().get(id))
      out.push(await getCredentialManager().getProtectionStatus())
      try { await getCredentialManager().set(id, { value: 'sk-overwrite' }); out.push('written') } catch (e) { out.push(e.message === CREDENTIALS_LOCKED_MESSAGE ? 'refused' : e.message) }
    `)
    expect(result).toEqual([null, { mode: 'locked', reason: 'no-secret-store' }, 'refused'])
    expect(fileOf(dir).equals(before)).toBe(true)

    // Keychain back: everything is still there
    expect(run(dir, `setOsSecretProtector(fake); out.push((await getCredentialManager().get(id))?.value)`)).toEqual(['sk-keep-me'])
  })

  it('moves a keychain file it cannot decrypt aside instead of deleting it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-kc-unreadable-'))
    run(dir, `setOsSecretProtector(fake); await getCredentialManager().set(id, { value: 'sk-old' })`)
    const result = run(dir, `
      setOsSecretProtector({ name: 'other-keychain', encrypt: fake.encrypt, decrypt: () => { throw new Error('wrong key') } })
      out.push(await getCredentialManager().get(id))
    `)
    expect(result).toEqual([null])
    expect(readdirSync(dir).some(name => name.startsWith('credentials.enc.unreadable-'))).toBe(true)
  })

  it('falls back to the machine-key file when no OS secret store is available', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-kc-fallback-'))
    const result = run(dir, `
      setOsSecretProtector(null, 'no-secret-store')
      await getCredentialManager().set(id, { value: 'sk-fallback' })
      out.push((await getCredentialManager().get(id))?.value)
      out.push(await getCredentialManager().getProtectionStatus())
    `)
    expect(result).toEqual(['sk-fallback', { mode: 'machine-key', reason: 'no-secret-store' }])
    expect(flagsOf(dir)).toBe(0)
    expect(fileOf(dir).includes(Buffer.from('sk-fallback'))).toBe(false)
  })
})
