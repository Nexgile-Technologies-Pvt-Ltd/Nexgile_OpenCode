/**
 * RUN-04 step 4: `CloudSecretProtector`, the credential file's protector on a runner. Its format, the
 * key choice by key id, the workspace id as additional authenticated data, and that every failure is
 * `OsProtectorKeyUnavailableError` (so the store locks instead of starting empty).
 */
import { describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OsProtectorKeyUnavailableError } from '@nexgile/shared/credentials/os-protection'
import { DataKeySet } from '../data-key.ts'
import { CloudSecretProtector, readCredentialKeyId } from '../secret-protector.ts'

const WS = '6f0c5c2e-3c55-4c1e-9d7b-1b1f2a3b4c5d'
const OTHER_WS = '0b8d7a1c-1111-4222-8333-944455566677'
const key = (id: string) => ({ keyId: id, key: randomBytes(32) })
const keys = (current = key('wk_v1_aaaaaaaa'), previous: Array<ReturnType<typeof key>> = []) => new DataKeySet(current, previous)

function unavailable(fn: () => unknown): string {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(OsProtectorKeyUnavailableError)
    return (error as Error).message
  }
  throw new Error('no error thrown')
}

describe('CloudSecretProtector', () => {
  it('is nexgile-cloud, fails closed, and round-trips a store', () => {
    const p = new CloudSecretProtector(keys(), WS)
    expect(p.name).toBe('nexgile-cloud')
    expect(p.failClosed).toBe(true)
    const text = JSON.stringify({ version: 1, credentials: { 'llm_api_key::anthropic': { value: 'sk-ant-test-1234' } } })
    expect(p.decrypt(p.encrypt(text))).toBe(text)
    expect(p.decrypt(p.encrypt(''))).toBe('')
    expect(p.decrypt(p.encrypt('ünïcödé ✓'))).toBe('ünïcödé ✓')
  })

  it('writes version 1, the key id length, the key id, a 12-byte IV, the ciphertext and a 16-byte tag', () => {
    const p = new CloudSecretProtector(keys(key('wk_v7_0123abcd')), WS)
    const out = p.encrypt('hello world')
    expect(out[0]).toBe(1)
    expect(out[1]).toBe('wk_v7_0123abcd'.length)
    expect(out.subarray(2, 2 + 14).toString('utf8')).toBe('wk_v7_0123abcd')
    // version + length + id + iv + ciphertext (GCM keeps the length) + tag
    expect(out.length).toBe(2 + 14 + 12 + 'hello world'.length + 16)
    expect(out.includes(Buffer.from('hello world'))).toBe(false)
  })

  it('never repeats an IV over 10,000 encryptions', () => {
    const p = new CloudSecretProtector(keys(key('k1')), WS)
    const ivs = new Set<string>()
    for (let i = 0; i < 10_000; i++) ivs.add(p.encrypt('x').subarray(4, 16).toString('hex'))
    expect(ivs.size).toBe(10_000)
  })

  it('decrypts with a previous key by its key id, and encrypts with the current one', () => {
    const old = key('wk_v1_11111111')
    const current = key('wk_v2_22222222')
    const written = new CloudSecretProtector(keys(old), WS).encrypt('{"a":1}')
    const p = new CloudSecretProtector(keys(current, [old]), WS)
    expect(p.decrypt(written)).toBe('{"a":1}')
    expect(p.encrypt('x').subarray(2, 16).toString()).toBe('wk_v2_22222222')
    expect(p.hasKey('wk_v1_11111111')).toBe(true)
    expect(p.hasKey('wk_v9_99999999')).toBe(false)
  })

  it('an unknown key id is "key unavailable", naming the id', () => {
    const written = new CloudSecretProtector(keys(key('wk_v1_11111111')), WS).encrypt('x')
    const p = new CloudSecretProtector(keys(key('wk_v2_22222222')), WS)
    expect(unavailable(() => p.decrypt(written))).toContain('wk_v1_11111111')
  })

  it('a file of another workspace does not decrypt (AAD), even with the same key', () => {
    const shared = key('wk_v1_11111111')
    const written = new CloudSecretProtector(keys(shared), OTHER_WS).encrypt('{"secret":true}')
    expect(unavailable(() => new CloudSecretProtector(keys(shared), WS).decrypt(written))).toContain('does not authenticate')
  })

  it('a flipped tag byte, a flipped ciphertext byte, a cut file, an unknown version and a short buffer are all "key unavailable"', () => {
    const k = key('wk_v1_11111111')
    const p = new CloudSecretProtector(keys(k), WS)
    const good = p.encrypt(JSON.stringify({ a: 'b'.repeat(100) }))
    const tag = Buffer.from(good); tag[tag.length - 1]! ^= 0x01
    const body = Buffer.from(good); body[40]! ^= 0x80
    const cut = good.subarray(0, Math.floor(good.length / 2))
    const version = Buffer.from(good); version[0] = 2
    for (const bad of [tag, body, cut, version, Buffer.alloc(0), Buffer.from([1]), Buffer.from([1, 0]), Buffer.from([1, 5, 0x61])]) unavailable(() => p.decrypt(bad))
  })

  it('refuses to encrypt once the keys are zeroed, and finds no key afterwards', () => {
    const set = keys(key('wk_v1_11111111'))
    const p = new CloudSecretProtector(set, WS)
    const written = p.encrypt('x')
    set.zero()
    expect(set.current.key.equals(Buffer.alloc(32))).toBe(true)
    unavailable(() => p.encrypt('y'))
    unavailable(() => p.decrypt(written))
  })

  it('encrypts and decrypts a 1 MB store in well under 10 ms each', () => {
    const p = new CloudSecretProtector(keys(), WS)
    const store = JSON.stringify({ blob: 'x'.repeat(1024 * 1024) })
    p.decrypt(p.encrypt(store)) // warm up
    const runs = 20
    let enc = 0
    let dec = 0
    for (let i = 0; i < runs; i++) {
      const a = performance.now()
      const out = p.encrypt(store)
      const b = performance.now()
      p.decrypt(out)
      dec += performance.now() - b
      enc += b - a
    }
    console.log(`[secret-protector] 1 MB store: encrypt ${(enc / runs).toFixed(2)} ms, decrypt ${(dec / runs).toFixed(2)} ms (mean of ${runs})`)
    // The budget is the cloud runner's, on Linux (about 1 ms there). The hosted macOS runner shares its machine: the same
    // code measured 1 to 14.7 ms there from one run to the next (DSK-12), so it gets three times the budget
    const budget = 10 * (process.platform === 'darwin' ? 3 : 1)
    expect(enc / runs).toBeLessThan(budget)
    expect(dec / runs).toBeLessThan(budget)
  })
})

describe('readCredentialKeyId', () => {
  const header = (flags: number) => {
    const h = Buffer.alloc(64)
    Buffer.from('CRAFT01\0').copy(h, 0)
    h.writeUInt32LE(flags, 8)
    return h
  }
  const file = (content: Buffer) => {
    const path = join(mkdtempSync(join(tmpdir(), 'cred-keyid-')), 'credentials.enc')
    writeFileSync(path, content)
    return path
  }

  it('reads the key id after the 64-byte header of a protected file', () => {
    const payload = new CloudSecretProtector(keys(key('wk_v3_cafebabe')), WS).encrypt('{}')
    expect(readCredentialKeyId(file(Buffer.concat([header(1), payload])))).toBe('wk_v3_cafebabe')
  })

  it('is null for no file, a machine-key file, another magic, another protector or a cut header', () => {
    const payload = new CloudSecretProtector(keys(key('wk_v3_cafebabe')), WS).encrypt('{}')
    expect(readCredentialKeyId('/nonexistent/credentials.enc')).toBeNull()
    expect(readCredentialKeyId(file(Buffer.concat([header(0), payload])))).toBeNull()
    const other = header(1); other.write('OTHER01\0', 0)
    expect(readCredentialKeyId(file(Buffer.concat([other, payload])))).toBeNull()
    expect(readCredentialKeyId(file(Buffer.concat([header(1), Buffer.from('FAKEKC:xyz')])))).toBeNull()
    expect(readCredentialKeyId(file(Buffer.concat([header(1), payload.subarray(0, 5)])))).toBeNull()
    expect(readCredentialKeyId(file(header(1).subarray(0, 40)))).toBeNull()
  })
})
