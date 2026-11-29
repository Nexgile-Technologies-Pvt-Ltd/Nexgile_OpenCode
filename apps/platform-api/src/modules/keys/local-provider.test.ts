/**
 * PLT-09 step 1: the `local` key provider and the master key settings (PLATFORM_MASTER_KEY, the previous keys of a
 * rotation, the production refusals). The configuration side is in config.ts; these tests read it through
 * `loadConfig` as main.ts does.
 */
import { describe, expect, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { ConfigError, loadConfig, MASTER_KEY_REQUIRED, parseMasterKey, redactedConfig, TEST_MASTER_KEY } from '../../config.ts'
import { createKeyProvider, isKeyUnavailable, kekIdOf, KeyUnavailableError, LocalKeyProvider } from './provider.ts'

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')
const fresh = () => new Uint8Array(randomBytes(32))

const BASE: Record<string, string> = {
  NEXGILE_ENV: 'development',
  DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db',
  PLATFORM_PUBLIC_URL: 'http://localhost:8080',
}

function problemOf(env: Record<string, string | undefined>): string {
  try {
    loadConfig(env)
  } catch (e) {
    if (e instanceof ConfigError) return e.message
    throw e
  }
  return ''
}

describe('kekIdOf', () => {
  test('is the first 8 hex characters of the SHA-256 of the key', () => {
    const k = fresh()
    expect(kekIdOf(k)).toBe(createHash('sha256').update(k).digest('hex').slice(0, 8))
    expect(kekIdOf(k)).toMatch(/^[0-9a-f]{8}$/)
    expect(kekIdOf(fresh())).not.toBe(kekIdOf(k))
  })
})

describe('parseMasterKey', () => {
  test('accepts base64 and base64url of 32 bytes, with spaces and a newline around it', () => {
    const k = fresh()
    for (const text of [b64(k), Buffer.from(k).toString('base64url'), ` ${b64(k)}\n`]) {
      const parsed = parseMasterKey(text)
      expect('key' in parsed && Buffer.from(parsed.key).equals(Buffer.from(k))).toBe(true)
    }
  })

  test('refuses 16 bytes, 33 bytes, an empty value and text that is not base64, without echoing it', () => {
    for (const text of [b64(new Uint8Array(randomBytes(16))), b64(new Uint8Array(randomBytes(33))), '', '   ', 'not base64 at all!!!', 'hunter2-hunter2-hunter2-hunter2-hunter2-hunter2']) {
      const parsed = parseMasterKey(text)
      expect('problem' in parsed).toBe(true)
      if ('problem' in parsed && text.trim().length > 3) expect(parsed.problem).not.toContain(text.trim())
    }
  })
})

describe('LocalKeyProvider', () => {
  test('wraps under the current key and unwraps with the same associated data', async () => {
    const master = fresh()
    const p = new LocalKeyProvider(master)
    const dek = fresh()
    const w = await p.wrap(dek, 'org-key:o1:1')
    expect(w.kekId).toBe(kekIdOf(master))
    expect(p.currentKekId()).toBe(kekIdOf(master))
    expect(Buffer.from(w.ciphertext).equals(Buffer.from(dek))).toBe(false)
    expect(Buffer.from(await p.unwrap(w, 'org-key:o1:1')).equals(Buffer.from(dek))).toBe(true)
  })

  test('another associated data or a changed byte answers decrypt_failed', async () => {
    const p = new LocalKeyProvider(fresh())
    const w = await p.wrap(fresh(), 'org-key:o1:1')
    const tag = new Uint8Array(w.tag)
    tag[0] = (tag[0] as number) ^ 1
    for (const [wrapped, aad] of [
      [w, 'org-key:o2:1'],
      [w, 'org-key:o1:2'],
      [{ ...w, tag }, 'org-key:o1:1'],
    ] as const) {
      const err = await p.unwrap(wrapped, aad).catch((e) => e)
      expect(isKeyUnavailable(err)).toBe(true)
      expect((err as KeyUnavailableError).reason).toBe('decrypt_failed')
    }
  })

  test('a previous key only unwraps; a key it does not have answers unknown_key naming the key id', async () => {
    const old = fresh()
    const next = fresh()
    const before = new LocalKeyProvider(old)
    const wrapped = await before.wrap(fresh(), 'a')
    const during = new LocalKeyProvider(next, [old])
    expect(during.currentKekId()).toBe(kekIdOf(next))
    expect(during.knows(kekIdOf(old))).toBe(true)
    expect(during.kekIds()).toEqual([kekIdOf(next), kekIdOf(old)])
    expect((await during.unwrap(wrapped, 'a')).length).toBe(32)
    expect((await during.wrap(fresh(), 'b')).kekId).toBe(kekIdOf(next))

    const after = new LocalKeyProvider(next)
    const err = await after.unwrap(wrapped, 'a').catch((e) => e)
    expect(err).toBeInstanceOf(KeyUnavailableError)
    expect(err.reason).toBe('unknown_key')
    expect(err.kekId).toBe(kekIdOf(old))
    expect(err.message).toContain(kekIdOf(old))
    expect(err.message).not.toContain(b64(old))
  })

  test('a previous key equal to the current one is kept once; keys that are not 32 bytes are refused', () => {
    const k = fresh()
    expect(new LocalKeyProvider(k, [k, k]).kekIds()).toEqual([kekIdOf(k)])
    expect(() => new LocalKeyProvider(new Uint8Array(16))).toThrow('32 bytes')
    expect(() => new LocalKeyProvider(fresh(), [new Uint8Array(31)])).toThrow('32 bytes')
  })
})

describe('the keys settings', () => {
  test('development without PLATFORM_MASTER_KEY stops with the documented message (no built-in key)', () => {
    expect(problemOf(BASE)).toContain(MASTER_KEY_REQUIRED)
    expect(MASTER_KEY_REQUIRED).toBe('PLATFORM_MASTER_KEY is required (base64 of 32 bytes; see docs/cloud/secrets-and-keys.md)')
  })

  test('PLATFORM_MASTER_KEY, PLATFORM_MASTER_KEYS_PREVIOUS (comma list) and PLATFORM_DEK_CACHE_SECONDS are read', () => {
    const a = fresh()
    const b = fresh()
    const c = loadConfig({ ...BASE, PLATFORM_MASTER_KEY: b64(a), PLATFORM_MASTER_KEYS_PREVIOUS: ` ${b64(b)} , ${b64(a)}`, PLATFORM_DEK_CACHE_SECONDS: '60' })
    expect(c.keys.provider).toBe('local')
    expect(Buffer.from(c.keys.masterKey).equals(Buffer.from(a))).toBe(true)
    expect(c.keys.previousKeys.map(kekIdOf)).toEqual([kekIdOf(b)])
    expect(c.keys.dekCacheSeconds).toBe(60)
    const provider = createKeyProvider(c.keys) as LocalKeyProvider
    expect(provider.kekIds()).toEqual([kekIdOf(a), kekIdOf(b)])
    expect(loadConfig({ ...BASE, PLATFORM_MASTER_KEY: b64(a) }).keys.dekCacheSeconds).toBe(300)
  })

  test('the redacted configuration names key ids, never keys', () => {
    const a = fresh()
    const b = fresh()
    const c = loadConfig({ ...BASE, PLATFORM_MASTER_KEY: b64(a), PLATFORM_MASTER_KEYS_PREVIOUS: b64(b) })
    const shown = JSON.stringify(redactedConfig(c))
    expect(shown).toContain(kekIdOf(a))
    expect(shown).toContain(kekIdOf(b))
    for (const k of [a, b]) {
      expect(shown).not.toContain(b64(k))
      expect(shown).not.toContain(Buffer.from(k).toString('hex'))
    }
  })

  test('a bad key, a bad previous key, an unknown provider and a bad cache time are refused by name', () => {
    expect(problemOf({ ...BASE, PLATFORM_MASTER_KEY: b64(new Uint8Array(16)) })).toContain('PLATFORM_MASTER_KEY')
    expect(problemOf({ ...BASE, PLATFORM_MASTER_KEY: b64(fresh()), PLATFORM_MASTER_KEYS_PREVIOUS: `${b64(fresh())},short` })).toContain('PLATFORM_MASTER_KEYS_PREVIOUS')
    expect(problemOf({ ...BASE, PLATFORM_MASTER_KEY: b64(fresh()), PLATFORM_KEY_PROVIDER: 'aws-kms' })).toContain('PLATFORM_KEY_PROVIDER')
    expect(problemOf({ ...BASE, PLATFORM_MASTER_KEY: b64(fresh()), PLATFORM_DEK_CACHE_SECONDS: '301' })).toContain('PLATFORM_DEK_CACHE_SECONDS')
    expect(problemOf({ ...BASE, PLATFORM_MASTER_KEY: b64(fresh()), PLATFORM_DEK_CACHE_SECONDS: '-1' })).toContain('PLATFORM_DEK_CACHE_SECONDS')
  })

  test('a refusal never prints the key it refused', () => {
    const short = b64(new Uint8Array(randomBytes(16)))
    const msg = problemOf({ ...BASE, PLATFORM_MASTER_KEY: short, PLATFORM_MASTER_KEYS_PREVIOUS: short })
    expect(msg).not.toContain(short)
  })

  test('PLATFORM_MASTER_KEY_FILE is read like the other secret variables', async () => {
    const k = fresh()
    const path = `${process.env.TMPDIR ?? '/tmp'}/plt09-master-${process.pid}-${Date.now()}.key`
    await Bun.write(path, `${b64(k)}\n`)
    try {
      const c = loadConfig({ ...BASE, PLATFORM_MASTER_KEY_FILE: path })
      expect(kekIdOf(c.keys.masterKey)).toBe(kekIdOf(k))
    } finally {
      await Bun.file(path).delete()
    }
  })

  test('TEST_MASTER_KEY is a valid key for the tests of this process', () => {
    const parsed = parseMasterKey(TEST_MASTER_KEY)
    expect('key' in parsed).toBe(true)
  })
})
