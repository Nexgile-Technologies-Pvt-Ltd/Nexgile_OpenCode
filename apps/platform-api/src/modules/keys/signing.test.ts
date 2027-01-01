/**
 * PLT-09 step 7: the platform's Ed25519 signing keys, the JWKS and the runner access token, on a fake clock and an
 * in-memory `signing_keys` table (the statements of signing.ts, by name). keys-rotation.integration.ts repeats the
 * rotation against PostgreSQL.
 */
import { describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import type { Db } from '@nexgile/db'
import { readRunnerTokenRights, RUNNER_ACCESS_TOKEN_TYP, RunnerTokenClaims, type RunnerTokenSubject } from '@nexgile/platform-client/internal'
import { COWORK_RIGHTS, Jwks } from '@nexgile/platform-client'
import { calculateJwkThumbprint, createLocalJWKSet, decodeProtectedHeader, jwtVerify } from 'jose'
import { createCapturingLogger } from '../../observability/logger.ts'
import { KeyUnavailableError, LocalKeyProvider } from './provider.ts'
import { NO_RETIREMENT, SIGNING_DELETE_AFTER_MS, SIGNING_OVERLAP_MS, SIGNING_PUBLISH_AHEAD_MS, SIGNING_ROTATE_AFTER_DAYS, SigningKeys } from './signing.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR

interface Row {
  kid: string
  public_jwk: { x: string }
  private_wrapped: Uint8Array
  iv: Uint8Array
  tag: Uint8Array
  kek_id: string
  created_at: Date
  active_from: Date
  retire_after: Date
}

/** A `Db` whose `system('keys.signing')` runs the statements of signing.ts on an in-memory table. */
function memorySigningDb() {
  const rows: Row[] = []
  const audit: Array<Record<string, unknown>> = []
  const t = (d: unknown) => (d as Date).getTime()
  const byActiveDesc = (a: Row, b: Row) => t(b.active_from) - t(a.active_from)
  const tx = {
    /** The name of the table: the statements are known by their own names here, so only that it is the one of the runners matters. */
    fragment: (text: TemplateStringsArray) => {
      if (text.join('') !== 'signing_keys') throw new Error(`unexpected table ${text.join('')}`)
      return { table: text.join('') }
    },
    named:
      (name: string) =>
      async (_s: TemplateStringsArray, ...values: unknown[]) => {
        const v = name.startsWith('keys.signing_') ? values.filter((value) => typeof (value as { table?: unknown } | null)?.table !== 'string') : values
        switch (name) {
          case 'keys.signing_list':
            return [...rows].sort(byActiveDesc)
          case 'keys.signing_lock':
            return []
          case 'keys.signing_active':
            return rows.filter((r) => t(r.active_from) <= t(v[0]) && t(r.retire_after) > t(v[1])).sort(byActiveDesc).slice(0, 1)
          case 'keys.signing_pending':
            return rows.filter((r) => t(r.active_from) > t(v[0])).sort(byActiveDesc).slice(0, 1)
          case 'keys.signing_drop_pending': {
            const keep = rows.filter((r) => !(t(r.active_from) > t(v[0])))
            rows.splice(0, rows.length, ...keep)
            return []
          }
          case 'keys.signing_insert': {
            const [kid, alg, public_jwk, private_wrapped, iv, tag, kek_id, created_at, active_from, retire_after] = v as [string, string, { x: string }, Uint8Array, Uint8Array, Uint8Array, string, Date, Date, Date]
            if (alg !== 'EdDSA') throw new Error(`unexpected algorithm ${alg}`)
            rows.push({ kid, public_jwk, private_wrapped, iv, tag, kek_id, created_at, active_from, retire_after })
            return []
          }
          case 'keys.signing_retire': {
            const [retireAfter, kid, than] = v as [Date, string, Date]
            const changed = rows.filter((r) => r.kid !== kid && t(r.retire_after) > t(than))
            for (const r of changed) r.retire_after = retireAfter
            return changed.map((r) => ({ kid: r.kid }))
          }
          case 'keys.signing_delete': {
            const gone = rows.filter((r) => t(r.retire_after) <= t(v[0]))
            rows.splice(0, rows.length, ...rows.filter((r) => !gone.includes(r)))
            return gone.map((r) => ({ kid: r.kid }))
          }
          case 'audit.insert':
            audit.push({ values: v })
            return []
          default:
            throw new Error(`unexpected statement ${name}`)
        }
      },
  }
  const tasks: string[] = []
  const db = {
    system: async (task: string, fn: (tx: unknown) => Promise<unknown>) => {
      tasks.push(task)
      return fn(tx)
    },
  } as unknown as Db
  return { db, rows, audit, tasks }
}

function setup(start = Date.UTC(2026, 10, 1, 12)) {
  const clock = { now: start }
  const mem = memorySigningDb()
  const provider = new LocalKeyProvider(new Uint8Array(randomBytes(32)))
  const capture = createCapturingLogger()
  const signing = new SigningKeys({ db: mem.db, provider, now: () => clock.now, logger: capture.logger, refreshMs: 0 })
  return { clock, ...mem, provider, signing, capture }
}

const SUBJECT: RunnerTokenSubject = {
  sub: '0190a000-0000-7000-8000-000000000001',
  org: '0190a000-0000-7000-8000-000000000002',
  ws: '0190a000-0000-7000-8000-000000000003',
  rid: '0190a000-0000-7000-8000-000000000004',
  role: 'editor',
  name: 'Dana Example',
  cid: 'conn-1',
}

/** Verifies `token` against the JWKS of `signing` now, as a runner would. */
async function verify(signing: SigningKeys, token: string, clock: { now: number }) {
  const jwks = createLocalJWKSet(await signing.jwks())
  return jwtVerify(token, jwks, { algorithms: ['EdDSA'], currentDate: new Date(clock.now) })
}

describe('SigningKeys', () => {
  test('an empty table gets one key, active at once; a second start creates none', async () => {
    const s = setup()
    const first = await s.signing.ensureKey()
    expect(first.created).toBe(true)
    expect(s.rows).toHaveLength(1)
    expect(s.rows[0]?.active_from.getTime()).toBe(s.clock.now)
    expect(s.rows[0]?.retire_after.getTime()).toBe(NO_RETIREMENT.getTime())
    expect(s.tasks.every((task) => task === 'keys.signing')).toBe(true)
    expect(await s.signing.ensureKey()).toEqual({ created: false, kid: first.kid })
    expect(s.rows).toHaveLength(1)
    expect(s.capture.entries().filter((e) => e.event === 'signing_key_created')).toHaveLength(1)
  })

  test('the JWKS lists the public key only: OKP, Ed25519, kid = the JWK thumbprint', async () => {
    const s = setup()
    const { kid } = await s.signing.ensureKey()
    const jwks = await s.signing.jwks()
    expect(Jwks.parse(jwks)).toEqual(jwks)
    expect(jwks.keys).toHaveLength(1)
    const [key] = jwks.keys
    expect(key).toMatchObject({ kty: 'OKP', crv: 'Ed25519', alg: 'EdDSA', use: 'sig', kid })
    expect(Object.keys(key as object).sort()).toEqual(['alg', 'crv', 'kid', 'kty', 'use', 'x'])
    expect(await calculateJwkThumbprint({ kty: 'OKP', crv: 'Ed25519', x: key?.x as string })).toBe(kid)
  })

  test('the private key is stored wrapped by the master key, never as PKCS#8', async () => {
    const s = setup()
    await s.signing.ensureKey()
    const row = s.rows[0] as Row
    // every Ed25519 PKCS#8 starts with these 16 bytes
    const prefix = Buffer.from('302e020100300506032b657004220420', 'hex')
    expect(Buffer.from(row.private_wrapped).subarray(0, 16).equals(prefix)).toBe(false)
    expect(Buffer.from(row.private_wrapped).includes(prefix)).toBe(false)
    expect(row.kek_id).toBe(s.provider.currentKekId())
    expect(row.iv.length).toBe(12)
    expect(row.tag.length).toBe(16)
  })

  test('signWithPlatformKey: EdDSA with the active kid and typ; verifies against the JWKS; exp - iat is bounded', async () => {
    const s = setup()
    const { kid } = await s.signing.ensureKey()
    const token = await s.signing.sign({ sub: 'platform:test' }, { typ: 'nexgile-platform-call+jwt', maxLifetimeSeconds: 60 })
    expect(decodeProtectedHeader(token)).toEqual({ alg: 'EdDSA', kid, typ: 'nexgile-platform-call+jwt' })
    const { payload } = await verify(s.signing, token, s.clock)
    expect((payload.exp as number) - (payload.iat as number)).toBe(60)
    await expect(s.signing.sign({ iat: 100, exp: 221 }, { typ: 'a+jwt', maxLifetimeSeconds: 120 })).rejects.toThrow('exp - iat')
    await expect(s.signing.sign({ iat: 100, exp: 100 }, { typ: 'a+jwt', maxLifetimeSeconds: 120 })).rejects.toThrow('exp - iat')
    await expect(s.signing.sign({}, { typ: 'Bad Typ', maxLifetimeSeconds: 60 })).rejects.toThrow('typ')
    await expect(s.signing.sign({}, { typ: 'a+jwt', maxLifetimeSeconds: 0 })).rejects.toThrow('maxLifetimeSeconds')
  })

  test('the first sign on an empty table creates the key it needs', async () => {
    const s = setup()
    const token = await s.signing.sign({}, { typ: 'a+jwt', maxLifetimeSeconds: 10 })
    expect(s.rows).toHaveLength(1)
    await verify(s.signing, token, s.clock)
  })

  test('signRunnerToken: the claims of RunnerTokenClaims, 60 seconds, typ nexgile-runner-access+jwt', async () => {
    const s = setup()
    await s.signing.ensureKey()
    const token = await s.signing.signRunnerToken('https://app.example.com', SUBJECT)
    expect(decodeProtectedHeader(token).typ).toBe(RUNNER_ACCESS_TOKEN_TYP)
    const { payload } = await verify(s.signing, token, s.clock)
    const claims = RunnerTokenClaims.parse(payload)
    expect(claims).toMatchObject({ ...SUBJECT, iss: 'https://app.example.com', aud: `nexgile-runner:${SUBJECT.ws}`, scope: 'rpc' })
    expect(claims.exp - claims.iat).toBe(60)
    expect(claims.iat).toBe(Math.floor(s.clock.now / 1000))
    expect(payload).not.toHaveProperty('wid')
    const second = RunnerTokenClaims.parse((await verify(s.signing, await s.signing.signRunnerToken('https://app.example.com', SUBJECT), s.clock)).payload)
    expect(second.jti).not.toBe(claims.jti)
    await expect(s.signing.signRunnerToken('https://app.example.com', { ...SUBJECT, role: 'admin' as never })).rejects.toThrow()
  })

  test('signRunnerToken: rights stand in the signed header only for somebody without all of them, and the claims stay those that every image knows (CTL-3)', async () => {
    const s = setup()
    await s.signing.ensureKey()
    const signed = async (more: Partial<Parameters<typeof s.signing.signRunnerToken>[1]>) => {
      const token = await s.signing.signRunnerToken('https://app.example.com', { ...SUBJECT, role: 'editor', ...more })
      const { payload } = await verify(s.signing, token, s.clock)
      RunnerTokenClaims.parse(payload) // strict: an image from before the rights reads it as it did
      return decodeProtectedHeader(token) as Record<string, unknown>
    }
    expect(Object.keys(await signed({})).sort()).toEqual(['alg', 'kid', 'typ'])
    expect(Object.keys(await signed({ rights: [...COWORK_RIGHTS] })).sort()).toEqual(['alg', 'kid', 'typ'])
    // a viewer only looks: nothing to name
    expect(Object.keys(await signed({ role: 'viewer', rights: [] })).sort()).toEqual(['alg', 'kid', 'typ'])
    const limited = await signed({ rights: ['cowork.approve', 'cowork.threads.start'] })
    expect(limited).toMatchObject({ alg: 'EdDSA', typ: RUNNER_ACCESS_TOKEN_TYP })
    expect(readRunnerTokenRights(limited)?.sort()).toEqual(['cowork.approve', 'cowork.threads.start'])
    expect(readRunnerTokenRights(await signed({ rights: [] }))).toEqual([])
  })

  test('rotation publishes the new key 24 h before it signs; the old key stays in the JWKS 1 h after it stops (fake clock)', async () => {
    const s = setup()
    const t0 = s.clock.now
    const { kid: oldKid } = await s.signing.ensureKey()
    const r = await s.signing.rotate({ type: 'operator', id: 'test' })
    expect(r.created).toBe(true)
    expect(r.activeFrom.getTime()).toBe(t0 + SIGNING_PUBLISH_AHEAD_MS)
    expect(SIGNING_PUBLISH_AHEAD_MS).toBe(24 * HOUR)
    expect(SIGNING_OVERLAP_MS).toBe(HOUR)
    const kids = async () => (await s.signing.jwks()).keys.map((k) => k.kid).sort()
    const signer = async () => decodeProtectedHeader(await s.signing.sign({}, { typ: 'a+jwt', maxLifetimeSeconds: 10 })).kid

    // published at once, the old key still signs
    expect(await kids()).toEqual([oldKid, r.kid].sort())
    expect(await signer()).toBe(oldKid)
    s.clock.now = t0 + 24 * HOUR - 1
    expect(await signer()).toBe(oldKid)
    // from active_from the new key signs; the old one is still published
    s.clock.now = t0 + 24 * HOUR
    expect(await signer()).toBe(r.kid)
    expect(await kids()).toEqual([oldKid, r.kid].sort())
    const lastOld = s.rows.find((row) => row.kid === oldKid) as Row
    expect(lastOld.retire_after.getTime()).toBe(t0 + 25 * HOUR)
    s.clock.now = t0 + 25 * HOUR - 1
    expect(await kids()).toContain(oldKid)
    s.clock.now = t0 + 25 * HOUR
    expect(await kids()).toEqual([r.kid])

    // a token of the old key signed just before the switch verifies until the key leaves the JWKS
    s.clock.now = t0 + 24 * HOUR - 5_000
    const oldToken = await s.signing.sign({}, { typ: 'a+jwt', maxLifetimeSeconds: 60 })
    s.clock.now = t0 + 24 * HOUR + 30_000
    await verify(s.signing, oldToken, s.clock)

    // the audit event has counts only
    expect(s.audit).toHaveLength(1)
    const auditText = JSON.stringify(s.audit[0])
    expect(auditText).toContain('keys.signing_rotated')
    expect(auditText).toContain('retiring')
    expect(auditText).not.toContain(Buffer.from((s.rows[0] as Row).private_wrapped).toString('base64'))
  })

  test('a second rotation while a key is scheduled changes nothing', async () => {
    const s = setup()
    await s.signing.ensureKey()
    const r1 = await s.signing.rotate({ type: 'operator', id: 'test' })
    s.clock.now += HOUR
    const r2 = await s.signing.rotate({ type: 'operator', id: 'test' })
    expect(r2).toMatchObject({ created: false, kid: r1.kid })
    expect(r2.activeFrom.getTime()).toBe(r1.activeFrom.getTime())
    expect(s.rows).toHaveLength(2)
    expect(s.audit).toHaveLength(1)
  })

  test('--immediate (a suspected leak): the new key signs at once and every other key leaves the JWKS at once', async () => {
    const s = setup()
    const { kid: oldKid } = await s.signing.ensureKey()
    const pending = await s.signing.rotate({ type: 'operator', id: 'test' })
    const r = await s.signing.rotate({ type: 'operator', id: 'test' }, { immediate: true })
    expect(r.created).toBe(true)
    expect(r.activeFrom.getTime()).toBe(s.clock.now)
    expect((await s.signing.jwks()).keys.map((k) => k.kid)).toEqual([r.kid])
    expect(s.rows.map((row) => row.kid)).not.toContain(pending.kid)
    expect(decodeProtectedHeader(await s.signing.sign({}, { typ: 'a+jwt', maxLifetimeSeconds: 10 })).kid).toBe(r.kid)
    // a token of the old key no longer verifies
    expect(s.rows.find((row) => row.kid === oldKid)?.retire_after.getTime()).toBe(s.clock.now)
  })

  test('the daily job rotates when the newest key is 30 days old and deletes keys retired more than a day ago', async () => {
    const s = setup()
    const t0 = s.clock.now
    await s.signing.ensureKey()
    s.clock.now = t0 + (SIGNING_ROTATE_AFTER_DAYS - 1) * DAY
    expect((await s.signing.rotateIfDue({ type: 'system', id: 'keys.rotate_signing' })).rotated).toBeNull()
    s.clock.now = t0 + SIGNING_ROTATE_AFTER_DAYS * DAY
    const due = await s.signing.rotateIfDue({ type: 'system', id: 'keys.rotate_signing' })
    expect(due.rotated?.created).toBe(true)
    expect(due.newestCreatedAt?.getTime()).toBe(s.clock.now)
    // the next day: a key is scheduled, nothing new
    s.clock.now += DAY
    expect((await s.signing.rotateIfDue({ type: 'system', id: 'keys.rotate_signing' })).rotated).toBeNull()
    expect(s.rows).toHaveLength(2)
    // the old key retired at +25 h; a day later it is deleted
    s.clock.now = (due.rotated?.activeFrom.getTime() as number) + SIGNING_OVERLAP_MS + SIGNING_DELETE_AFTER_MS
    const later = await s.signing.rotateIfDue({ type: 'system', id: 'keys.rotate_signing' })
    expect(later.deleted).toBe(1)
    expect(s.rows.map((r) => r.kid)).toEqual([due.rotated?.kid as string])
  })

  test('a key wrapped under a master key this process does not have cannot sign (503 upstream)', async () => {
    const s = setup()
    await s.signing.ensureKey()
    const other = new SigningKeys({ db: s.db, provider: new LocalKeyProvider(new Uint8Array(randomBytes(32))), now: () => s.clock.now, refreshMs: 0 })
    const err = await other.sign({}, { typ: 'a+jwt', maxLifetimeSeconds: 10 }).catch((e) => e)
    expect(err).toBeInstanceOf(KeyUnavailableError)
    expect(err.reason).toBe('unknown_key')
  })
})
