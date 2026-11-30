/**
 * RUN-04 step 5: a protector that cannot read the file right now (the cloud runner's
 * `OsProtectorKeyUnavailableError`, or any failure of a `failClosed` protector) locks the store
 * instead of moving the file aside: nothing is read, every write is refused, the file is kept byte
 * for byte, and the same file reads again once the right key is back. Also the rotation helper
 * `rewriteWithCurrentProtector`. The desktop's quarantine of other errors is in os-keychain-storage.test.ts.
 *
 * Each scenario runs in a subprocess because the credentials file path is resolved from
 * NEXGILE_CONFIG_DIR at import time.
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'

const CREDENTIALS = pathToFileURL(join(import.meta.dir, '..', 'index.ts')).href

/**
 * A protector shaped like the cloud runner's: `<id>:` then the XORed text; a file of another id, or one
 * without the prefix, is "key unavailable". `failClosed` as the runner's.
 */
const KEYED_PROTECTOR = `(id, failClosed = true) => ({
  name: 'test-cloud',
  failClosed,
  encrypt: (s) => Buffer.concat([Buffer.from(id + ':'), Buffer.from(s, 'utf8').map(b => b ^ 0x2a)]),
  decrypt: (b) => {
    const text = b.toString('latin1')
    const colon = text.indexOf(':')
    const fileId = colon > 0 ? text.slice(0, colon) : null
    if (fileId === null) throw new OsProtectorKeyUnavailableError('not this format')
    if (fileId !== id && !(globalThis.extraIds ?? []).includes(fileId)) throw new OsProtectorKeyUnavailableError('needs key ' + fileId)
    return Buffer.from(b.subarray(colon + 1).map(x => x ^ 0x2a)).toString('utf8')
  },
})`

function run(configDir: string, body: string): unknown[] {
  const script = `
    import { getCredentialManager, setOsSecretProtector, CREDENTIALS_LOCKED_MESSAGE, OsProtectorKeyUnavailableError } from '${CREDENTIALS}'
    const keyed = ${KEYED_PROTECTOR}
    const out = []
    const id = { type: 'llm_api_key', connectionSlug: 'anthropic' }
    const refused = async (value) => {
      try { await getCredentialManager().set(id, { value }); return 'written' } catch (e) { return e.message === CREDENTIALS_LOCKED_MESSAGE ? 'refused' : e.message }
    }
    ${body}
    console.log(JSON.stringify(out))
  `
  const proc = Bun.spawnSync([process.execPath, '--eval', script], { env: { ...process.env, NEXGILE_CONFIG_DIR: configDir }, stdout: 'pipe', stderr: 'pipe' })
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString())
  const lines = proc.stdout.toString().trim().split('\n')
  return JSON.parse(lines[lines.length - 1]!)
}

const fileOf = (dir: string) => readFileSync(join(dir, 'credentials.enc'))
const aside = (dir: string) => readdirSync(dir).filter(n => n.startsWith('credentials.enc.') )

describe('locked, not quarantined, when the key is unavailable (RUN-04)', () => {
  it('keeps the file, reads nothing, refuses writes and deletes, and reports locked with key-unavailable', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-locked-'))
    run(dir, `setOsSecretProtector(keyed('k1')); await getCredentialManager().set(id, { value: 'sk-ant-keep-me' })`)
    const before = fileOf(dir)
    expect(before.subarray(64, 67).toString()).toBe('k1:')

    const result = run(dir, `
      setOsSecretProtector(keyed('k2'))
      out.push(await getCredentialManager().get(id))
      out.push(await getCredentialManager().getProtectionStatus())
      out.push(await refused('sk-overwrite'))
      out.push(await getCredentialManager().delete(id))
      out.push(await getCredentialManager().rewriteWithCurrentProtector())
    `)
    expect(result).toEqual([null, { mode: 'locked', reason: 'key-unavailable' }, 'refused', false, false])
    expect(fileOf(dir).equals(before)).toBe(true)
    expect(aside(dir)).toEqual([])

    // The right key back: everything is still there
    expect(run(dir, `setOsSecretProtector(keyed('k1')); out.push((await getCredentialManager().get(id))?.value, (await getCredentialManager().getProtectionStatus()).mode)`)).toEqual(['sk-ant-keep-me', 'os-keychain'])
  })

  it('a key that arrives while the process runs unlocks the store (the protector is registered again)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-unlock-'))
    run(dir, `setOsSecretProtector(keyed('k1')); await getCredentialManager().set(id, { value: 'sk-1' })`)
    expect(run(dir, `
      const p = keyed('k2')
      setOsSecretProtector(p)
      out.push((await getCredentialManager().getProtectionStatus()).mode)
      globalThis.extraIds = ['k1']
      setOsSecretProtector(p)
      out.push((await getCredentialManager().get(id))?.value, (await getCredentialManager().getProtectionStatus()).mode)
    `)).toEqual(['locked', 'sk-1', 'os-keychain'])
  })

  it('a fail-closed protector also locks on any other decrypt error and on a store that is not JSON', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-failclosed-'))
    run(dir, `setOsSecretProtector(keyed('k1')); await getCredentialManager().set(id, { value: 'sk-1' })`)
    const before = fileOf(dir)
    expect(run(dir, `
      setOsSecretProtector({ name: 'x', failClosed: true, encrypt: () => Buffer.from('x'), decrypt: () => { throw new Error('some other failure') } })
      out.push((await getCredentialManager().getProtectionStatus()).mode)
      setOsSecretProtector({ name: 'x', failClosed: true, encrypt: () => Buffer.from('x'), decrypt: () => 'not json {' })
      out.push((await getCredentialManager().getProtectionStatus()).mode, await refused('sk-2'))
    `)).toEqual(['locked', 'locked', 'refused'])
    expect(fileOf(dir).equals(before)).toBe(true)
    expect(aside(dir)).toEqual([])
  })

  it('a fail-closed protector keeps a file cut below the header, one with another magic, and a machine-key file that does not decrypt', () => {
    for (const [label, content] of [
      ['cut', Buffer.from('CRAFT01\0\x01\0\0\0short')],
      ['magic', Buffer.concat([Buffer.from('BROKEN!\0'), Buffer.alloc(200, 7)])],
      ['machine-key garbage', Buffer.concat([Buffer.from('CRAFT01\0'), Buffer.alloc(56), Buffer.alloc(120, 9)])],
    ] as const) {
      const dir = mkdtempSync(join(tmpdir(), 'nexgile-failclosed-file-'))
      writeFileSync(join(dir, 'credentials.enc'), content)
      const result = run(dir, `
        setOsSecretProtector(keyed('k1'))
        out.push(await getCredentialManager().get(id), (await getCredentialManager().getProtectionStatus()).mode, await refused('sk-2'))
      `)
      expect([label, ...result]).toEqual([label, null, 'locked', 'refused'])
      expect(fileOf(dir).equals(content)).toBe(true)
      expect(aside(dir)).toEqual([])
    }
  })

  it('without failClosed, a decrypt error that is not "key unavailable" still moves the file aside (desktop unchanged)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-desktop-'))
    run(dir, `setOsSecretProtector(keyed('k1', false)); await getCredentialManager().set(id, { value: 'sk-1' })`)
    expect(run(dir, `
      setOsSecretProtector({ name: 'keychain', encrypt: () => Buffer.from('x'), decrypt: () => { throw new Error('wrong key') } })
      out.push(await getCredentialManager().get(id))
    `)).toEqual([null])
    expect(readdirSync(dir).some(n => n.startsWith('credentials.enc.unreadable-'))).toBe(true)
  })
})

describe('rewriteWithCurrentProtector (RUN-04 step 7, key rotation)', () => {
  it('writes the store again with the protector registered now; false with nothing to write or no protector', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-rewrite-'))
    expect(run(dir, `setOsSecretProtector(keyed('v1')); out.push(await getCredentialManager().rewriteWithCurrentProtector())`)).toEqual([false])
    run(dir, `setOsSecretProtector(keyed('v1')); await getCredentialManager().set(id, { value: 'sk-rotate' })`)
    expect(fileOf(dir).subarray(64, 67).toString()).toBe('v1:')
    expect(run(dir, `
      globalThis.extraIds = ['v1']
      setOsSecretProtector(keyed('v2'))
      out.push(await getCredentialManager().rewriteWithCurrentProtector())
    `)).toEqual([true])
    expect(fileOf(dir).subarray(64, 67).toString()).toBe('v2:')
    // Only the new key is needed now
    expect(run(dir, `setOsSecretProtector(keyed('v2')); out.push((await getCredentialManager().get(id))?.value)`)).toEqual(['sk-rotate'])
    expect(run(dir, `setOsSecretProtector(null, 'not-registered'); out.push(await getCredentialManager().rewriteWithCurrentProtector())`)).toEqual([false])
  })
})
