/**
 * PLT-09 step 3: AES-256-GCM with associated data, and the organisation keyring (data keys wrapped by the master
 * key, cached at most PLATFORM_DEK_CACHE_SECONDS). The keyring runs here on an in-memory `org_keys` table; the same
 * code against PostgreSQL is test/secrets.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createHttpMetrics } from '../../observability/metrics.ts'
import { aeadOpen, aeadSeal, type Sealed } from './aead.ts'
import { OrgKeyring, orgKeyAad, valueAad, type EncryptedValue } from './crypto.ts'
import { KeyUnavailableError, LocalKeyProvider } from './provider.ts'

const key = () => new Uint8Array(randomBytes(32))
const text = (s: string) => new TextEncoder().encode(s)
const flip = (b: Uint8Array, i = 0) => {
  const c = new Uint8Array(b)
  c[i] = (c[i] as number) ^ 0x01
  return c
}

describe('aeadSeal / aeadOpen', () => {
  test('round trip; a random IV per seal, a 16-byte tag', () => {
    const k = key()
    const a = aeadSeal(k, text('hello'), 'secret:o:s:1')
    const b = aeadSeal(k, text('hello'), 'secret:o:s:1')
    expect(new TextDecoder().decode(aeadOpen(k, a, 'secret:o:s:1'))).toBe('hello')
    expect(a.iv.length).toBe(12)
    expect(a.tag.length).toBe(16)
    expect(Buffer.from(a.iv).equals(Buffer.from(b.iv))).toBe(false)
    expect(Buffer.from(a.ciphertext).equals(Buffer.from(b.ciphertext))).toBe(false)
  })

  test('an empty value and a 64 KiB value round trip', () => {
    const k = key()
    for (const plain of [new Uint8Array(0), new Uint8Array(randomBytes(65536))]) {
      expect(Buffer.from(aeadOpen(k, aeadSeal(k, plain, 'x'), 'x')).equals(Buffer.from(plain))).toBe(true)
    }
  })

  test('a changed byte of the ciphertext, IV or tag fails authentication', () => {
    const k = key()
    const s = aeadSeal(k, text('a value that matters'), 'aad')
    const tampered: Sealed[] = [
      { ...s, ciphertext: flip(s.ciphertext) },
      { ...s, ciphertext: flip(s.ciphertext, s.ciphertext.length - 1) },
      { ...s, iv: flip(s.iv) },
      { ...s, tag: flip(s.tag, 15) },
      { ...s, ciphertext: s.ciphertext.slice(0, -1) },
      { ...s, tag: s.tag.slice(0, 12) },
      { ...s, iv: new Uint8Array(16) },
    ]
    for (const t of tampered) expect(() => aeadOpen(k, t, 'aad')).toThrow('aead: authentication failed')
  })

  test('the wrong associated data or the wrong key fails, with a message that holds no data', () => {
    const k = key()
    const s = aeadSeal(k, text('top-secret-plaintext'), 'secret:org-a:s1:1')
    let message = ''
    try {
      aeadOpen(k, s, 'secret:org-b:s1:1')
    } catch (e) {
      message = (e as Error).message
    }
    expect(message).toBe('aead: authentication failed')
    expect(() => aeadOpen(key(), s, 'secret:org-a:s1:1')).toThrow('aead: authentication failed')
  })

  test('a key that is not 32 bytes is refused', () => {
    expect(() => aeadSeal(new Uint8Array(16), text('x'), 'a')).toThrow('the key must be 32 bytes')
    expect(() => aeadOpen(new Uint8Array(31), aeadSeal(key(), text('x'), 'a'), 'a')).toThrow('the key must be 32 bytes')
  })
})

describe('associated data', () => {
  test('names the organisation, the row and the key version', () => {
    expect(orgKeyAad('o1', 3)).toBe('org-key:o1:3')
    expect(valueAad('o1', { label: 'secret', id: 's1' }, 2)).toBe('secret:o1:s1:2')
    expect(valueAad('o1', { label: 'workspace-key', id: 'w1:4' }, 2)).toBe('workspace-key:o1:w1:4:2')
  })

  test('a label must be lower case letters, digits or -', () => {
    for (const label of ['', 'Secret', 'a:b', '1abc', 'a'.repeat(41), 'a b']) {
      expect(() => valueAad('o1', { label, id: 's1' }, 1)).toThrow('label must be')
    }
  })
})

/** An `OrgTx` over an in-memory `org_keys` table: the keyring's four statements, by name. */
function memoryOrgKeys() {
  type Row = { org_id: string; version: number; kek_id: string; wrapped: Uint8Array; iv: Uint8Array; tag: Uint8Array; customer_key_id: string | null; retired_at: Date | null }
  const rows: Row[] = []
  const queries: string[] = []
  const txOf = (orgId: string) =>
    ({
      orgId,
      named:
        (name: string) =>
        async (_strings: TemplateStringsArray, ...values: unknown[]) => {
          queries.push(name)
          const mine = rows.filter((r) => r.org_id === orgId)
          switch (name) {
            case 'keys.org_key_current':
              return mine.filter((r) => r.retired_at === null).sort((a, b) => b.version - a.version).slice(0, 1)
            case 'keys.org_key_get':
              return mine.filter((r) => r.version === values[1])
            case 'keys.org_key_next':
              return [{ version: Math.max(0, ...mine.map((r) => r.version)) + 1 }]
            case 'keys.org_key_create': {
              const [org, version, kekId, wrapped, iv, tag, customerKeyId] = values as [string, number, string, Uint8Array, Uint8Array, Uint8Array, string | null]
              if (!mine.some((r) => r.version === version)) rows.push({ org_id: org, version, kek_id: kekId, wrapped, iv, tag, customer_key_id: customerKeyId, retired_at: null })
              return []
            }
            default:
              throw new Error(`unexpected statement ${name}`)
          }
        },
    }) as unknown as OrgTx
  return { rows, queries, txOf }
}

describe('OrgKeyring', () => {
  const ORG_A = '0190a000-0000-7000-8000-00000000000a'
  const ORG_B = '0190b000-0000-7000-8000-00000000000b'

  function setup(options: { cacheSeconds?: number; maxEntries?: number } = {}) {
    const master = key()
    const provider = new LocalKeyProvider(master)
    const clock = { now: 1_000_000 }
    const capture = createCapturingLogger()
    const metrics = createHttpMetrics()
    const keyring = new OrgKeyring({
      provider,
      cacheSeconds: options.cacheSeconds ?? 300,
      now: () => clock.now,
      logger: capture.logger,
      decryptCounter: metrics.secretsDecrypt,
      ...(options.maxEntries ? { maxEntries: options.maxEntries } : {}),
    })
    return { master, provider, clock, capture, metrics, keyring, store: memoryOrgKeys() }
  }

  test('the first encrypt creates version 1 wrapped by the master key; decrypt opens it', async () => {
    const { keyring, store, provider } = setup()
    const tx = store.txOf(ORG_A)
    const v = await keyring.encrypt(tx, { label: 'secret', id: 's1' }, text('deploy-token-value'))
    expect(v.keyVersion).toBe(1)
    expect(store.rows).toHaveLength(1)
    expect(store.rows[0]?.kek_id).toBe(provider.currentKekId())
    // the stored data key is wrapped: not 32 bytes of plain key next to its row
    expect(store.rows[0]?.wrapped.length).toBe(32)
    expect(new TextDecoder().decode(await keyring.decrypt(tx, { label: 'secret', id: 's1' }, v))).toBe('deploy-token-value')
  })

  test('each organisation has its own key: a value of A does not open as B, nor as another row of A', async () => {
    const { keyring, store, capture } = setup()
    const a = await keyring.encrypt(store.txOf(ORG_A), { label: 'secret', id: 's1' }, text('value-of-a'))
    await keyring.encrypt(store.txOf(ORG_B), { label: 'secret', id: 's1' }, text('value-of-b'))
    expect(store.rows.map((r) => r.org_id).sort()).toEqual([ORG_A, ORG_B])
    await expect(keyring.decrypt(store.txOf(ORG_B), { label: 'secret', id: 's1' }, a)).rejects.toBeInstanceOf(KeyUnavailableError)
    await expect(keyring.decrypt(store.txOf(ORG_A), { label: 'secret', id: 's2' }, a)).rejects.toThrow('failed to decrypt')
    await expect(keyring.decrypt(store.txOf(ORG_A), { label: 'workspace-key', id: 's1' }, a)).rejects.toThrow('failed to decrypt')
    const logged = capture.entries().filter((e) => e.event === 'secret_decrypt_failed')
    expect(logged).toHaveLength(3)
    expect(logged[0]).toMatchObject({ org_id: ORG_B, secret_id: 's1', key_version: 1, reason: 'decrypt_failed' })
    expect(logged[2]).toMatchObject({ org_id: ORG_A, label: 'workspace-key', row_id: 's1' })
  })

  test('a decrypt failure is counted and logged without the value or ciphertext', async () => {
    const { keyring, store, capture, metrics } = setup()
    const tx = store.txOf(ORG_A)
    const plain = 'Zq8xLr2mNw4vBp6tYk0sHc3jFg5dAe7uWi9oQl1n'
    const v = await keyring.encrypt(tx, { label: 'secret', id: 's1' }, text(plain))
    await keyring.decrypt(tx, { label: 'secret', id: 's1' }, v)
    const bad: EncryptedValue = { ...v, tag: flip(v.tag) }
    const err = await keyring.decrypt(tx, { label: 'secret', id: 's1' }, bad).catch((e) => e)
    expect(err).toBeInstanceOf(KeyUnavailableError)
    expect((err as KeyUnavailableError).reason).toBe('decrypt_failed')
    expect(metrics.secretsDecrypt.get({ outcome: 'success' })).toBe(1)
    expect(metrics.secretsDecrypt.get({ outcome: 'failure' })).toBe(1)
    const all = capture.lines.join('\n')
    expect(all).toContain('secret_decrypt_failed')
    for (const part of [plain, Buffer.from(v.ciphertext).toString('hex'), Buffer.from(v.ciphertext).toString('base64'), Buffer.from(v.tag).toString('hex')]) expect(all).not.toContain(part)
    expect(err.message).not.toContain(plain)
  })

  test('an unknown master key id and a missing key version answer KeyUnavailableError', async () => {
    const { keyring, store } = setup()
    const tx = store.txOf(ORG_A)
    const v = await keyring.encrypt(tx, { label: 'secret', id: 's1' }, text('x'))
    // a version that does not exist
    await expect(keyring.decrypt(tx, { label: 'secret', id: 's1' }, { ...v, keyVersion: 9 })).rejects.toMatchObject({ reason: 'missing_key' })
    // the same rows read by a process that has another master key
    const other = new OrgKeyring({ provider: new LocalKeyProvider(key()), cacheSeconds: 300 })
    const err = await other.decrypt(tx, { label: 'secret', id: 's1' }, v).catch((e) => e)
    expect(err).toMatchObject({ reason: 'unknown_key', kekId: store.rows[0]?.kek_id })
    expect(err.message).toContain(store.rows[0]?.kek_id)
  })

  test('the data key is unwrapped once and cached until PLATFORM_DEK_CACHE_SECONDS passes', async () => {
    const { keyring, store, clock } = setup({ cacheSeconds: 300 })
    const tx = store.txOf(ORG_A)
    const v = await keyring.encrypt(tx, { label: 'secret', id: 's1' }, text('x'))
    for (let i = 0; i < 20; i++) await keyring.decrypt(tx, { label: 'secret', id: 's1' }, v)
    expect(keyring.unwraps).toBe(1)
    clock.now += 299_000
    await keyring.decrypt(tx, { label: 'secret', id: 's1' }, v)
    expect(keyring.unwraps).toBe(1)
    clock.now += 2_000
    await keyring.decrypt(tx, { label: 'secret', id: 's1' }, v)
    expect(keyring.unwraps).toBe(2)
  })

  test('drop(org) forgets only that organisation; cacheSeconds 0 keeps nothing; the cache is bounded', async () => {
    const { keyring, store } = setup()
    await keyring.encrypt(store.txOf(ORG_A), { label: 'secret', id: 's' }, text('a'))
    await keyring.encrypt(store.txOf(ORG_B), { label: 'secret', id: 's' }, text('b'))
    expect(keyring.cacheSize).toBe(2)
    keyring.drop(ORG_A)
    expect(keyring.cacheSize).toBe(1)
    keyring.clear()
    expect(keyring.cacheSize).toBe(0)

    const none = setup({ cacheSeconds: 0 })
    const tx = none.store.txOf(ORG_A)
    await none.keyring.encrypt(tx, { label: 'secret', id: 's' }, text('a'))
    await none.keyring.encrypt(tx, { label: 'secret', id: 's' }, text('a'))
    expect(none.keyring.cacheSize).toBe(0)
    expect(none.keyring.unwraps).toBe(2)

    const small = setup({ maxEntries: 3 })
    for (let i = 0; i < 10; i++) await small.keyring.encrypt(small.store.txOf(`0190c000-0000-7000-8000-00000000000${i}`), { label: 'secret', id: 's' }, text('a'))
    expect(small.keyring.cacheSize).toBe(3)
  })

  test('a new version (rotation) is used for new values; old values still open with their version', async () => {
    const { keyring, store } = setup()
    const tx = store.txOf(ORG_A)
    const old = await keyring.encrypt(tx, { label: 'secret', id: 's1' }, text('old'))
    const row = store.rows[0]
    if (row) row.retired_at = new Date()
    const fresh = await keyring.encrypt(tx, { label: 'secret', id: 's1' }, text('new'))
    expect(fresh.keyVersion).toBe(2)
    expect(new TextDecoder().decode(await keyring.decrypt(tx, { label: 'secret', id: 's1' }, old))).toBe('old')
  })

  test('non-functional: encrypt and decrypt of a 4 KiB value with a cached data key take under 1 ms on average (10,000 round trips)', async () => {
    const { keyring, store } = setup()
    const tx = store.txOf(ORG_A)
    const value = new Uint8Array(randomBytes(4096))
    const ctx = { label: 'secret', id: 's1' }
    await keyring.decrypt(tx, ctx, await keyring.encrypt(tx, ctx, value))
    const N = 10_000
    const started = performance.now()
    for (let i = 0; i < N; i++) {
      const v = await keyring.encrypt(tx, ctx, value)
      await keyring.decrypt(tx, ctx, v)
    }
    const meanMs = (performance.now() - started) / N
    // the cipher alone, without the keyring
    const dek = key()
    const rawStarted = performance.now()
    for (let i = 0; i < N; i++) aeadOpen(dek, aeadSeal(dek, value, 'secret:o:s:1'), 'secret:o:s:1')
    const rawMeanMs = (performance.now() - rawStarted) / N
    console.info(`[crypto] 4 KiB round trip with a cached data key: mean ${(meanMs * 1000).toFixed(1)} µs (keyring), ${(rawMeanMs * 1000).toFixed(1)} µs (AES-256-GCM alone) over ${N}`)
    expect(keyring.unwraps).toBe(1)
    expect(meanMs).toBeLessThan(1)
  })
})
