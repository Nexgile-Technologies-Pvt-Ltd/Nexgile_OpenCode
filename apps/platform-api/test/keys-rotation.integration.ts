/**
 * Key startup and the three rotations against PostgreSQL (PLT-09 steps 1, 7 and 8), with real platform-api processes
 * and `scripts/keys.ts`:
 *
 * - an empty database: the first start makes one signing key, the JWKS lists exactly it, a token signed at once verifies;
 * - rows under a master key the process does not have stop startup, naming the key id;
 * - rotate-master over 1,200 organisation keys, killed with SIGKILL after its first batch of 500 and run again, then
 *   verify with the old key removed;
 * - rotate-org while a second platform-api process writes secrets, and a write one second later on that process;
 * - rotate-signing (scheduled and --immediate) and the signing rotation timeline on a fake clock;
 * - verify reporting a changed secret by id, printing no value.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Jwks } from '@nexgile/platform-client'
import { RunnerTokenClaims } from '@nexgile/platform-client/internal'
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from 'jose'
import { startFakeOidcServer, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import { runKeys } from '../scripts/keys.ts'
import { TEST_MASTER_KEY, testConfig } from '../src/config.ts'
import { orgKeyAad } from '../src/modules/keys/crypto.ts'
import { createKeyServices, type KeyServices } from '../src/modules/keys/index.ts'
import { kekIdOf, LocalKeyProvider } from '../src/modules/keys/provider.ts'
import { CloudKeys, IDENTITY_PUBLISH_AHEAD_MS, SIGNING_OVERLAP_MS, SIGNING_PUBLISH_AHEAD_MS, SigningKeys } from '../src/modules/keys/signing.ts'
import { PushKeys } from '../src/notifications/push/keys.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { APP_DIR, baseEnv, spawnPlatform, type PlatformProcess } from './helpers/process.ts'
import { platformTestDb, spawnOnDb, type PlatformTestDb } from './helpers/platform-db.ts'
import { checkGuardedValues, describeGuard, guardedValue } from './helpers/secret-guard.ts'
import { authHeaders, signIn, type SignedIn } from './helpers/sign-in.ts'

const OLD_B64 = TEST_MASTER_KEY
const OLD = new Uint8Array(Buffer.from(OLD_B64, 'base64'))
const NEW = new Uint8Array(randomBytes(32))
const NEW_B64 = Buffer.from(NEW).toString('base64')
const OLD_ID = kekIdOf(OLD)
const NEW_ID = kekIdOf(NEW)
const PUBLIC_URL = 'http://localhost:5182'
const ORIGIN = new URL(PUBLIC_URL).origin
/** Until the service answers: 5 seconds on a quiet machine, 30 and more when many test files run beside this one. */
const STARTS_MS = 90_000

let t: PlatformTestDb
let oidc: FakeOidcServer
let dir: string
const procs: PlatformProcess[] = []
beforeAll(async () => {
  t = await platformTestDb()
  oidc = await startFakeOidcServer({ clientId: 'nexgile-web-keys', clientSecret: 'keys-secret', users: [], license: null })
  dir = mkdtempSync(join(tmpdir(), 'plt09-keys-'))
})
afterAll(async () => {
  for (const p of procs) p.kill('SIGKILL')
  const guard = t ? await checkGuardedValues(t.admin) : null
  if (guard) console.info(describeGuard(guard))
  await oidc?.close()
  await t?.drop()
  if (dir) rmSync(dir, { recursive: true, force: true })
  expect(guard?.found ?? []).toEqual([])
})

/** Key services of this test process on the test database, with `master` (and `previous`). */
function servicesWith(master: Uint8Array, previous: Uint8Array[] = []): KeyServices {
  const base = testConfig()
  const config = testConfig({ keys: { ...base.keys, masterKey: master, previousKeys: previous }, publicUrl: PUBLIC_URL })
  return createKeyServices({ config, db: t.db, logger: createCapturingLogger().logger })
}

/** A platform-api process on the test database (api role, OIDC of the fake server). */
async function instance(env: Record<string, string> = {}): Promise<{ p: PlatformProcess; base: string; internal: string }> {
  const p = spawnOnDb(t.url, {
    PLATFORM_ROLE: 'api',
    PLATFORM_PUBLIC_URL: PUBLIC_URL,
    PLATFORM_OIDC_ISSUER: oidc.issuer,
    PLATFORM_OIDC_CLIENT_ID: 'nexgile-web-keys',
    PLATFORM_OIDC_CLIENT_SECRET: 'keys-secret',
    ...env,
  })
  procs.push(p)
  const { publicPort, internalPort } = await p.waitForListening(STARTS_MS)
  return { p, base: `http://127.0.0.1:${publicPort}`, internal: `http://127.0.0.1:${internalPort}` }
}

/** `bun scripts/keys.ts <args>` as its own process. */
function keysProcess(args: string[], env: Record<string, string>): PlatformProcess {
  const p = spawnPlatform(['bun', 'scripts/keys.ts', ...args], { cwd: APP_DIR, env: baseEnv({ NEXGILE_ENV: 'test', DATABASE_URL: t.url, ...env }) })
  procs.push(p)
  return p
}

/** `runKeys` in this process; the exit code and what it printed. */
async function keys(args: string[], env: Record<string, string>) {
  const out: string[] = []
  const err: string[] = []
  const code = await runKeys(args, { NEXGILE_ENV: 'test', DATABASE_URL: t.url, ...env }, { out: (l) => out.push(l), err: (l) => err.push(l) })
  return { code, out, err, text: [...out, ...err].join('\n') }
}

const kekCounts = async () => {
  const rows = (await t.admin`select kek_id, count(*)::int as n from org_keys group by kek_id`) as Array<{ kek_id: string; n: number }>
  return Object.fromEntries(rows.map((r) => [r.kek_id, r.n]))
}

let owner: SignedIn
let SUBJECT_ORG = ''
const seededSecrets: Array<{ orgId: string; id: string; value: string }> = []

describe('startup and the signing key on an empty database', () => {
  test('the first start creates one signing key active at once; the JWKS lists exactly it; a token signed right after start verifies', async () => {
    expect(await t.admin`select 1 from signing_keys`).toHaveLength(0)
    const started = Date.now()
    const { p, base, internal } = await instance()
    const rows = (await t.admin`select kid, kek_id, active_from, retire_after from signing_keys`) as Array<{ kid: string; kek_id: string; active_from: Date; retire_after: Date }>
    expect(rows).toHaveLength(1)
    const row = rows[0] as (typeof rows)[number]
    expect(row.kek_id).toBe(OLD_ID)
    expect(row.active_from.getTime()).toBeWithin(started - 1_000, Date.now() + 1_000)
    expect(p.entries().find((e) => e.event === 'signing_key_created')?.kid).toBe(row.kid)
    expect(p.entries().find((e) => e.event === 'keys_ready')).toMatchObject({ key_provider: 'local', master_key_id: OLD_ID })
    const startup = p.entries().find((e) => e.event === 'startup')?.config as Record<string, unknown>
    expect(startup).toMatchObject({ kek_provider: 'local', master_kek_id: OLD_ID, previous_master_kek_ids: [] })

    const res = await fetch(`${internal}/internal/v1/jwks.json`)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('public, max-age=300')
    const jwks = Jwks.parse(await res.json())
    expect(jwks.keys).toHaveLength(1)
    expect(jwks.keys[0]).toMatchObject({ kty: 'OKP', crv: 'Ed25519', alg: 'EdDSA', use: 'sig', kid: row.kid })
    // the public listener does not serve it
    expect((await fetch(`${base}/internal/v1/jwks.json`)).status).toBe(404)

    // a runner token signed now (by this process, with the same master key) verifies against the served JWKS
    const signing = new SigningKeys({ db: t.db, provider: new LocalKeyProvider(OLD) })
    const subject = { sub: Bun.randomUUIDv7(), org: Bun.randomUUIDv7(), ws: Bun.randomUUIDv7(), rid: Bun.randomUUIDv7(), role: 'owner' as const, name: 'Owner', cid: 'c1' }
    const token = await signing.signRunnerToken(PUBLIC_URL, subject)
    expect(decodeProtectedHeader(token).kid).toBe(row.kid)
    const { payload } = await jwtVerify(token, createLocalJWKSet(jwks), { algorithms: ['EdDSA'], typ: 'nexgile-runner-access+jwt', issuer: PUBLIC_URL, audience: `nexgile-runner:${subject.ws}` })
    const claims = RunnerTokenClaims.parse(payload)
    for (const k of ['sub', 'org', 'ws', 'rid', 'role', 'name', 'jti', 'exp'] as const) expect(claims[k]).toBeDefined()
    expect(payload).not.toHaveProperty('wid')
    // no key is ever printed
    expect(p.lines.join('\n')).not.toContain(OLD_B64)

    // a second instance creates no second key
    await instance()
    expect(await t.admin`select 1 from signing_keys`).toHaveLength(1)
    owner = await signIn(base, `keys-owner-${Date.now().toString(36)}@acme.test`)
    for (const x of procs.splice(0)) x.kill('SIGKILL')
  }, 240_000)
})

describe('rotate-master', () => {
  test('seed: 1,200 organisation keys and some secrets under the old master key', async () => {
    const provider = new LocalKeyProvider(OLD)
    const run = Date.now().toString(36)
    const orgs: Array<{ id: string; slug: string; name: string }> = []
    for (let i = 0; i < 1200; i++) orgs.push({ id: Bun.randomUUIDv7(), slug: `rot-${run}-${i}`, name: `Rotation ${i}` })
    for (let i = 0; i < orgs.length; i += 300) {
      const chunk = orgs.slice(i, i + 300)
      await t.admin`insert into organizations ${t.admin(chunk, 'id', 'slug', 'name')}`
      const keyRows = await Promise.all(
        chunk.map(async (o) => {
          const w = await provider.wrap(new Uint8Array(randomBytes(32)), orgKeyAad(o.id, 1))
          return { org_id: o.id, version: 1, kek_id: w.kekId, wrapped: Buffer.from(w.ciphertext), iv: Buffer.from(w.iv), tag: Buffer.from(w.tag) }
        }),
      )
      await t.admin`insert into org_keys ${t.admin(keyRows, 'org_id', 'version', 'kek_id', 'wrapped', 'iv', 'tag')}`
    }
    // secrets in five of them, written by the old key's services
    const svc = servicesWith(OLD)
    for (const o of orgs.slice(0, 5)) {
      for (let i = 0; i < 4; i++) {
        const value = guardedValue()
        const { secret } = await t.db.withOrg(o.id, (tx) => svc.secrets.put(tx, { userId: owner.userId, requestId: 'seed', ip: '127.0.0.1', userAgent: null }, { scope: 'org' }, `SEED_${i}`, { value, kind: 'env', shareWithWorkspaces: true }))
        seededSecrets.push({ orgId: o.id, id: secret.id, value })
      }
    }
    SUBJECT_ORG = (orgs[0] as { id: string }).id
    expect(await kekCounts()).toEqual({ [OLD_ID]: 1200 })
  }, 60_000)

  test('rows under a master key the process does not have stop startup, naming the key id', async () => {
    const p = spawnOnDb(t.url, { PLATFORM_ROLE: 'api', PLATFORM_MASTER_KEY: NEW_B64 })
    procs.push(p)
    const code = await p.exited
    expect(code).not.toBe(0)
    const line = p.entries().find((e) => e.event === 'master_key_unknown')
    expect(line?.kek_ids).toEqual([OLD_ID])
    expect(String(line?.msg)).toContain(OLD_ID)
    expect(p.lines.join('\n')).not.toContain(NEW_B64)
    expect(p.lines.join('\n')).not.toContain(OLD_B64)
  }, 90_000)

  test('a new key file that is not PLATFORM_MASTER_KEY is refused before anything changes', async () => {
    const file = join(dir, 'new.key')
    writeFileSync(file, `${NEW_B64}\n`)
    const r = await keys(['rotate-master', '--new-key-file', file], { PLATFORM_MASTER_KEY: OLD_B64 })
    expect(r.code).toBe(1)
    expect(r.text).toContain(`the new key (${NEW_ID}) is not PLATFORM_MASTER_KEY (${OLD_ID})`)
    expect(r.text).not.toContain(NEW_B64)
    expect(await kekCounts()).toEqual({ [OLD_ID]: 1200 })
    const bad = join(dir, 'short.key')
    writeFileSync(bad, Buffer.alloc(16).toString('base64'))
    expect((await keys(['rotate-master', '--new-key-file', bad], { PLATFORM_MASTER_KEY: NEW_B64, PLATFORM_MASTER_KEYS_PREVIOUS: OLD_B64 })).code).toBe(1)
    expect((await keys(['rotate-master'], { PLATFORM_MASTER_KEY: NEW_B64 })).code).toBe(2)
  })

  test('killed with SIGKILL after its first batch of 500 and run again, it finishes with every row under the new key', async () => {
    const file = join(dir, 'new.key')
    writeFileSync(file, `${NEW_B64}\n`)
    const env = { PLATFORM_MASTER_KEY: NEW_B64, PLATFORM_MASTER_KEYS_PREVIOUS: OLD_B64 }
    const first = keysProcess(['rotate-master', '--new-key-file', file, '--batch-size', '500', '--pause-ms', '5000'], env)
    const progress = await first.waitFor((e) => e.event === 'keys_rotation_progress' && e.batch === 1, 30_000)
    expect(progress).toMatchObject({ command: 'rotate-master', table: 'org_keys', rows_done: 500 })
    first.kill('SIGKILL')
    expect(await first.exited).not.toBe(0)
    expect(await kekCounts()).toEqual({ [NEW_ID]: 500, [OLD_ID]: 700 })
    // a process with both keys reads every row in the meantime
    const both = servicesWith(NEW, [OLD])
    const sample = seededSecrets[0] as (typeof seededSecrets)[number]
    expect(Object.values(await both.resolveForWorkspace(sample.orgId, Bun.randomUUIDv7()))).toContain(sample.value)

    const second = keysProcess(['rotate-master', '--new-key-file', file], env)
    expect(await second.exited).toBe(0)
    const out = second.lines.join('\n')
    expect(out).toContain(`rotate-master: 700 organisation keys and 1 signing keys re-wrapped under ${NEW_ID}`)
    expect(out).toContain('0 rows left under other master keys: the old key can be removed from PLATFORM_MASTER_KEYS_PREVIOUS')
    expect(out).toContain('0 failures')
    expect(out).not.toContain(NEW_B64)
    expect(out).not.toContain(OLD_B64)
    expect(await kekCounts()).toEqual({ [NEW_ID]: 1200 })
    expect(await t.admin`select 1 from signing_keys where kek_id <> ${NEW_ID}`).toHaveLength(0)
    const audit = (await t.admin`select details, outcome from audit_events where action = 'keys.master_rotated' order by occurred_at`) as Array<{ details: Record<string, unknown>; outcome: string }>
    expect(audit.at(-1)).toEqual({ outcome: 'success', details: { org_rows_rewrapped: 700, signing_rows_rewrapped: 1, failures: 0, rows_left: 0 } })
    expect(JSON.stringify(audit)).not.toContain('[REDACTED]')
    // a third run has nothing to do
    const third = await keys(['rotate-master', '--new-key-file', file], env)
    expect(third.code).toBe(0)
    expect(third.out[0]).toBe(`rotate-master: 0 organisation keys and 0 signing keys re-wrapped under ${NEW_ID}`)
  }, 240_000)

  test('with the old key removed, verify reports 0 failures, every secret decrypts and the process starts', async () => {
    const v = await keys(['verify'], { PLATFORM_MASTER_KEY: NEW_B64 })
    expect(v.code).toBe(0)
    expect(v.out[0]).toBe(`verify: 1200 organisation keys, 1 signing keys, ${seededSecrets.length} secrets, 0 workspace keys, 0 other values opened`)
    expect(v.out.at(-1)).toBe('0 failures')
    const only = servicesWith(NEW)
    for (const s of seededSecrets) expect(Object.values(await only.resolveForWorkspace(s.orgId, Bun.randomUUIDv7()))).toContain(s.value)
    const { p } = await instance({ PLATFORM_MASTER_KEY: NEW_B64 })
    expect(p.entries().find((e) => e.event === 'keys_ready')?.master_key_id).toBe(NEW_ID)
    p.kill('SIGKILL')
  }, 240_000)
})

describe('rotate-org', () => {
  test('while a second process writes, every secret ends under the new version; a write one second later on that process uses it; other organisations are untouched', async () => {
    const env = { PLATFORM_MASTER_KEY: NEW_B64 }
    const one = await instance(env)
    const two = await instance(env)
    const me = await signIn(one.base, `rot-org-${Date.now().toString(36)}@acme.test`)
    const created = await fetch(`${one.base}/api/v1/orgs`, {
      method: 'POST',
      headers: { ...authHeaders(me, ORIGIN), 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Rotating', slug: `rotating-${Date.now().toString(36)}` }),
    })
    expect(created.status).toBe(201)
    const orgId = ((await created.json()) as { org: { id: string } }).org.id
    const putOn = async (base: string, name: string) => {
      const value = guardedValue()
      const res = await fetch(`${base}/api/v1/orgs/${orgId}/secrets/${name}`, {
        method: 'PUT',
        headers: { ...authHeaders(me, ORIGIN), 'content-type': 'application/json' },
        body: JSON.stringify({ value, kind: 'env', shareWithWorkspaces: true }),
      })
      if (res.status !== 201 && res.status !== 200) throw new Error(`PUT ${name} answered ${res.status} ${await res.text()}`)
      return { name, value, id: ((await res.json()) as { secret: { id: string } }).secret.id }
    }
    const written = [await putOn(two.base, 'BEFORE_0'), await putOn(two.base, 'BEFORE_1'), await putOn(one.base, 'BEFORE_2')]
    // more rows, and two workspace keys, through this process's services
    const svc = servicesWith(NEW)
    for (let i = 0; i < 97; i++) {
      const value = guardedValue()
      const { secret } = await t.db.withOrg(orgId, (tx) => svc.secrets.put(tx, { userId: me.userId, requestId: 'seed', ip: '127.0.0.1', userAgent: null }, { scope: 'org' }, `BULK_${i}`, { value, kind: 'env', shareWithWorkspaces: true }))
      written.push({ name: `BULK_${i}`, value, id: secret.id })
    }
    const wsKey = await svc.createWorkspaceKey(orgId, Bun.randomUUIDv7())
    await svc.createWorkspaceKey(orgId, Bun.randomUUIDv7())
    expect(await t.admin`select 1 from secrets where org_id = ${orgId} and key_version <> 1`).toHaveLength(0)
    const others = async () =>
      ((await t.admin`
        select md5(coalesce(string_agg(t, '|' order by t), '')) as h from (
          select row_to_json(k)::text as t from org_keys k where org_id <> ${orgId}
          union all select row_to_json(s)::text from secrets s where org_id <> ${orgId}) x`) as Array<{ h: string }>)[0]?.h
    const othersBefore = await others()

    // rotate slowly (10 rows a batch, 150 ms apart) while the second process writes
    const rot = keysProcess(['rotate-org', '--org', orgId, '--batch-size', '10', '--pause-ms', '150'], env)
    let done = false
    void rot.exited.then(() => {
      done = true
    })
    let raced = 0
    while (!done && raced < 40) {
      written.push(await putOn(two.base, `RACE_${raced++}`))
      await Bun.sleep(60)
    }
    expect(await rot.exited).toBe(0)
    expect(raced).toBeGreaterThan(3)
    const out = rot.lines.join('\n')
    expect(out).toMatch(new RegExp(`rotate-org: organisation ${orgId} now uses key version 2 \\(retired 1\\); \\d+ secrets, 2 workspace keys and 0 other values re-encrypted`))

    await Bun.sleep(1000)
    written.push(await putOn(two.base, 'AFTER_TWO'))
    written.push(await putOn(one.base, 'AFTER_ONE'))
    const versions = (await t.admin`select key_version, count(*)::int as n from secrets where org_id = ${orgId} group by key_version`) as Array<{ key_version: number; n: number }>
    expect(versions).toEqual([{ key_version: 2, n: written.length }])
    expect(await t.admin`select 1 from workspace_keys where org_id = ${orgId} and key_version <> 2`).toHaveLength(0)
    const keyRows = (await t.admin`select version, retired_at from org_keys where org_id = ${orgId} order by version`) as Array<{ version: number; retired_at: Date | null }>
    expect(keyRows.map((r) => [r.version, r.retired_at !== null])).toEqual([
      [1, true],
      [2, false],
    ])
    // every value decrypts with a fresh process's keys, and the workspace key is the same key
    const fresh = servicesWith(NEW)
    const resolved = await fresh.resolveForWorkspace(orgId, Bun.randomUUIDv7())
    for (const s of written) expect([s.name, resolved[s.name]]).toEqual([s.name, s.value])
    const ws = (await t.admin`select workspace_id from workspace_keys where org_id = ${orgId} order by workspace_id`) as Array<{ workspace_id: string }>
    const keysNow = await Promise.all(ws.map((r) => fresh.workspaceProtectorKey(orgId, r.workspace_id)))
    expect(keysNow.some((k) => Buffer.from(k.key).equals(Buffer.from(wsKey.key)))).toBe(true)
    expect(await others()).toBe(othersBefore)
    const audit = (await t.admin`select details from audit_events where action = 'keys.org_rotated' and target_id = ${orgId}`) as Array<{ details: Record<string, unknown> }>
    expect(audit).toHaveLength(1)
    expect(audit[0]?.details).toMatchObject({ from_versions: [1], to_version: 2, values_reencrypted: expect.any(Number), protector_rows_reencrypted: 2 })
    expect(Object.keys(audit[0]?.details ?? {}).sort()).toEqual(['from_versions', 'protector_rows_reencrypted', 'to_version', 'values_reencrypted'])
    expect(JSON.stringify(audit[0]?.details)).not.toContain('[REDACTED]')
    expect((await keys(['verify'], env)).out.at(-1)).toBe('0 failures')

    // an organisation that does not exist
    const none = await keys(['rotate-org', '--org', Bun.randomUUIDv7()], env)
    expect(none.code).toBe(1)
    expect(none.text).toContain('no organisation')
    for (const x of procs.splice(0)) x.kill('SIGKILL')
  }, 300_000)

  test('rotate-org of another organisation leaves this one alone, and the rotation is per organisation', async () => {
    const env = { PLATFORM_MASTER_KEY: NEW_B64 }
    const before = (await t.admin`select org_id, version from org_keys where org_id <> ${SUBJECT_ORG} and retired_at is null order by org_id`) as unknown[]
    const r = await keys(['rotate-org', '--org', SUBJECT_ORG], env)
    expect(r.code).toBe(0)
    expect(r.out[0]).toContain(`organisation ${SUBJECT_ORG} now uses key version 2 (retired 1); 4 secrets, 0 workspace keys and 0 other values re-encrypted`)
    expect((await t.admin`select org_id, version from org_keys where org_id <> ${SUBJECT_ORG} and retired_at is null order by org_id`) as unknown[]).toEqual(before)
    const svc = servicesWith(NEW)
    for (const s of seededSecrets.filter((x) => x.orgId === SUBJECT_ORG)) expect(Object.values(await svc.resolveForWorkspace(s.orgId, Bun.randomUUIDv7()))).toContain(s.value)
  })
})

describe('signing key rotation', () => {
  test('rotate-signing schedules a key 24 h ahead (once); --immediate signs at once and takes the old keys out of the JWKS', async () => {
    const env = { PLATFORM_MASTER_KEY: NEW_B64 }
    const now = Date.now()
    const r = await keys(['rotate-signing'], env)
    expect(r.code).toBe(0)
    expect(r.out[0]).toMatch(/^rotate-signing: new key [A-Za-z0-9_-]+ signs from .*; it is in the JWKS now$/)
    const pending = (await t.admin`select kid, active_from from signing_keys where active_from > now()`) as Array<{ kid: string; active_from: Date }>
    expect(pending).toHaveLength(1)
    expect(Math.abs((pending[0] as { active_from: Date }).active_from.getTime() - (now + SIGNING_PUBLISH_AHEAD_MS))).toBeLessThan(30_000)
    const again = await keys(['rotate-signing'], env)
    expect(again.out[0]).toContain('is already scheduled')
    expect(await t.admin`select 1 from signing_keys where active_from > now()`).toHaveLength(1)

    const imm = await keys(['rotate-signing', '--immediate'], env)
    expect(imm.out[0]).toContain('(now); the old keys left the JWKS')
    const signing = new SigningKeys({ db: t.db, provider: new LocalKeyProvider(NEW), refreshMs: 0 })
    const jwks = await signing.jwks()
    expect(jwks.keys).toHaveLength(1)
    const token = await signing.sign({}, { typ: 'a+jwt', maxLifetimeSeconds: 10 })
    expect(decodeProtectedHeader(token).kid).toBe(jwks.keys[0]?.kid)
    const audit = (await t.admin`select details from audit_events where action = 'keys.signing_rotated' order by occurred_at`) as Array<{ details: Record<string, unknown> }>
    expect(audit).toHaveLength(2)
    expect(audit[1]?.details).toMatchObject({ immediate: true, retiring: expect.any(Number) })
    expect(JSON.stringify(audit)).not.toContain('[REDACTED]')
  })

  test('rotate-signing --identity changes the key that the clouds of customers check, three days ahead, and leaves the runners\' alone; the other way round, too', async () => {
    const env = { PLATFORM_MASTER_KEY: NEW_B64 }
    const provider = new LocalKeyProvider(NEW)
    const kids = async (which: SigningKeys | CloudKeys) => (await which.jwks()).keys.map(({ kid }) => kid).sort()
    const runners = () => kids(new SigningKeys({ db: t.db, provider, refreshMs: 0 }))
    const clouds = () => kids(new CloudKeys({ db: t.db, provider, refreshMs: 0 }))
    const before = await runners()
    expect(await clouds()).toEqual([])
    const now = Date.now()
    const r = await keys(['rotate-signing', '--identity'], env)
    expect(r).toMatchObject({ code: 0 })
    const [, kid, from] = /^rotate-signing: new key (\S+) signs from (\S+); it is in the JWKS now$/.exec(r.out[0]!)!
    expect(Math.abs(Date.parse(from!) - (now + IDENTITY_PUBLISH_AHEAD_MS))).toBeLessThan(30_000)
    // the first one signs until then
    const two = await clouds()
    expect(two).toHaveLength(2)
    expect(two).toContain(kid!)
    expect((await keys(['rotate-signing', '--immediate'], env)).code).toBe(0)
    expect(await clouds()).toEqual(two)
    const others = await runners()
    expect(others).not.toEqual(before)
    // a suspected leak: at once, and the ones before are taken nowhere any more
    expect((await keys(['rotate-signing', '--immediate', '--identity'], env)).out[0]).toContain('(now); the old keys left the JWKS')
    const last = await clouds()
    expect(last).toHaveLength(1)
    expect(two).not.toContain(last[0]!)
    expect(await runners()).toEqual(others)
    for (const command of [['rotate-push'], ['verify'], ['rotate-master']]) expect((await keys([...command, '--identity'], env)).code).toBe(2)
  })

  test('rotate-push makes a new key; the one before serves its devices until --leaked ends them', async () => {
    const env = { PLATFORM_MASTER_KEY: NEW_B64 }
    const push = () => new PushKeys(t.db, new LocalKeyProvider(NEW))
    const first = await push().current()
    const user = Bun.randomUUIDv7()
    await t.admin`insert into users (id, primary_email) values (${user}, ${`${user}@keys.test`})`
    const device = async (kid: string, n: number) =>
      t.admin`insert into push_devices (id, user_id, kid, endpoint_hash, sealed, service, kind, system, browser) values (${Bun.randomUUIDv7()}, ${user}, ${kid}, ${Buffer.alloc(32, n)}, ${Buffer.alloc(40, n)}, 'test', 'phone', 'android', 'chrome')`
    await device(first.kid, 1)
    const r = await keys(['rotate-push'], env)
    expect(r).toMatchObject({ code: 0 })
    expect(r.out[0]).toMatch(/^rotate-push: new key [A-Za-z0-9_-]{43}; devices of the key before get messages until they subscribe again$/)
    const second = await push().current()
    expect(second.kid).not.toBe(first.kid)
    expect(await push().byId(first.kid)).toMatchObject({ kid: first.kid, retired: true })
    expect(await t.admin`select 1 from push_devices where user_id = ${user} and ended_at is null`).toHaveLength(1)
    await device(second.kid, 2)
    expect((await keys(['rotate-push', '--leaked'], env)).out[0]).toContain('; 2 devices of the keys before ended')
    expect([...(await t.admin`select ended_why, sealed from push_devices where user_id = ${user}`)]).toEqual([{ ended_why: 'key', sealed: null }, { ended_why: 'key', sealed: null }])
    const audit = (await t.admin`select details from audit_events where action = 'keys.push_rotated' order by occurred_at`) as Array<{ details: unknown }>
    expect(audit.map((a) => a.details)).toEqual([{ leaked: false, devices_ended: 0 }, { leaked: true, devices_ended: 2 }])
    expect((await keys(['rotate-signing', '--leaked'], env)).code).toBe(2)
    expect((await keys(['rotate-push', '--immediate'], env)).code).toBe(2)
  })

  test('on a fake clock: the new key is published 24 h before it signs; the old key stays in the JWKS 1 h after it stops', async () => {
    const clock = { now: Date.now() }
    const signing = new SigningKeys({ db: t.db, provider: new LocalKeyProvider(NEW), now: () => clock.now, refreshMs: 0 })
    const { kid: oldKid } = await signing.ensureKey()
    const t0 = clock.now
    const r = await signing.rotate({ type: 'operator', id: 'test' })
    const kids = async () => (await signing.jwks()).keys.map((k) => k.kid).sort()
    const signer = async () => decodeProtectedHeader(await signing.sign({}, { typ: 'a+jwt', maxLifetimeSeconds: 10 })).kid
    expect(r.activeFrom.getTime()).toBe(t0 + SIGNING_PUBLISH_AHEAD_MS)
    expect(await kids()).toEqual([oldKid, r.kid].sort())
    expect(await signer()).toBe(oldKid)
    clock.now = t0 + SIGNING_PUBLISH_AHEAD_MS
    expect(await signer()).toBe(r.kid)
    expect(await kids()).toEqual([oldKid, r.kid].sort())
    clock.now = t0 + SIGNING_PUBLISH_AHEAD_MS + SIGNING_OVERLAP_MS - 1000
    expect(await kids()).toContain(oldKid)
    clock.now = t0 + SIGNING_PUBLISH_AHEAD_MS + SIGNING_OVERLAP_MS
    expect(await kids()).toEqual([r.kid])
  })
})

describe('verify', () => {
  test('a secret whose tag changed is reported by id, with no value or ciphertext printed', async () => {
    const env = { PLATFORM_MASTER_KEY: NEW_B64 }
    const target = seededSecrets[5] as (typeof seededSecrets)[number]
    const [row] = (await t.admin`select ciphertext, tag from secrets where id = ${target.id}`) as Array<{ ciphertext: Uint8Array; tag: Uint8Array }>
    const tag = Buffer.from(row?.tag as Uint8Array)
    const bad = Buffer.from(tag)
    bad[3] = (bad[3] as number) ^ 0x10
    await t.admin`update secrets set tag = ${bad} where id = ${target.id}`
    const r = await keys(['verify'], env)
    expect(r.code).toBe(1)
    expect(r.out).toContain(`  failed: secret ${target.id} (decrypt_failed)`)
    expect(r.out.at(-1)).toBe('1 failures')
    const ct = Buffer.from(row?.ciphertext as Uint8Array)
    for (const part of [target.value, ct.toString('hex'), ct.toString('base64'), tag.toString('hex'), bad.toString('hex')]) expect(r.text).not.toContain(part)
    expect(r.err.some((l) => l.includes('secret_decrypt_failed'))).toBe(true)
    await t.admin`update secrets set tag = ${tag} where id = ${target.id}`
    expect((await keys(['verify'], env)).out.at(-1)).toBe('0 failures')
  }, 90_000)

  test('usage errors exit 2; a database it cannot reach exits 1 without printing the URL', async () => {
    expect((await keys(['rotate-everything'], { PLATFORM_MASTER_KEY: NEW_B64 })).code).toBe(2)
    expect((await keys(['rotate-org', '--org', 'not-a-uuid'], { PLATFORM_MASTER_KEY: NEW_B64 })).code).toBe(2)
    expect((await keys(['verify', '--immediate'], { PLATFORM_MASTER_KEY: NEW_B64 })).code).toBe(2)
    const down = await runKeys(['verify'], { NEXGILE_ENV: 'test', DATABASE_URL: 'postgres://nexgile:nexgile-dev@127.0.0.1:1/none', PLATFORM_MASTER_KEY: NEW_B64 }, { out: () => {}, err: () => {} })
    expect(down).toBe(1)
    const missing = await keys(['verify'], {})
    expect(missing.code).toBe(1)
    expect(missing.text).toContain('PLATFORM_MASTER_KEY is required')
  })
})
