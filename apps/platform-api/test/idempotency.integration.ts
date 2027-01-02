/**
 * Idempotency-Key with the PostgreSQL store (PLT-13): replay, conflicts, concurrency across two instances sharing the
 * database, refusal on secret routes, a 500 not stored, takeover after 60 s and the 24-hour cleanup (fake clock).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { PostgresIdempotencyStore, requestHash } from '../src/http/middleware/idempotency.ts'
import { registerPlatformJobs } from '../src/jobs/platform-jobs.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { ALICE, BOB, IDEMPOTENCY_ROUTES, itemsWorld, onDatabase, ORG_A, ORG_B, post, testUserAuthenticator } from './helpers/idempotency-routes.ts'
import { platformTestDb, type PlatformTestDb } from './helpers/platform-db.ts'
import { buildTestApp } from './helpers/test-app.ts'

let t: PlatformTestDb
beforeAll(async () => {
  t = await platformTestDb()
})
afterAll(async () => {
  await t?.drop()
})

const clock = { now: Date.parse('2026-11-29T10:00:00Z') }

/** One platform-api instance on the shared test database (a second call is a second instance). */
function instance(world = itemsWorld()) {
  const app = buildTestApp({
    routes: IDEMPOTENCY_ROUTES,
    handlers: world.handlers,
    deps: { db: t.db, authenticator: testUserAuthenticator, authorizer: onDatabase(world.authorizer, t.db), idempotency: new PostgresIdempotencyStore(t.db, { now: () => clock.now }) },
  })
  const create = (orgId: string, body: unknown, opts: { user?: string; key?: string } = {}) => app.request(`/api/v1/orgs/${orgId}/items`, post(body, { user: ALICE, ...opts }))
  return { app, world, create }
}

async function rows(key: string) {
  return (await t.admin`select principal_key, org_scope, key, route_id, state, response_status, response_body::text as body from idempotency_keys where key = ${key} order by principal_key, org_scope`) as Array<{
    principal_key: string
    org_scope: string
    key: string
    route_id: string
    state: string
    response_status: number | null
    body: string | null
  }>
}

async function reason(res: Response): Promise<string | undefined> {
  return ((await res.json()) as { error: { details?: { reason?: string } } }).error.details?.reason
}

describe('the table', () => {
  test('only the system role reaches idempotency_keys; the request role has no privilege on it', async () => {
    for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
      const [app] = await t.admin`select has_table_privilege('nexgile_app', 'public.idempotency_keys', ${privilege}) as ok`
      expect(app.ok).toBe(false)
      const [system] = await t.admin`select has_table_privilege('nexgile_system', 'public.idempotency_keys', ${privilege}) as ok`
      expect(system.ok).toBe(true)
    }
  })
})

describe('Idempotency-Key with PostgreSQL', () => {
  test('the first answer is stored once and replayed byte for byte with Idempotent-Replayed: true', async () => {
    const { world, create, app } = instance()
    const first = await create(ORG_A, { name: 'one', tags: ['z', 'a'] }, { key: 'pg-1' })
    expect(first.status).toBe(201)
    const text = await first.text()
    const again = await create(ORG_A, { tags: ['z', 'a'], name: 'one' }, { key: 'pg-1' })
    expect(again.status).toBe(201)
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect(await again.text()).toBe(text)
    expect(world.created).toHaveLength(1)
    const stored = await rows('pg-1')
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ principal_key: `user:${ALICE}`, route_id: 'items.create', state: 'done', response_status: 201, body: text })
    expect(app.deps.metrics.idempotencyReplays.get({ route: 'items.create' })).toBe(1)
  })

  test('one key and body on organisation A then B: two separate creations, B never gets A\'s answer', async () => {
    const { world, create } = instance()
    const aRes = await create(ORG_A, { name: 'same' }, { key: 'pg-2' })
    const bRes = await create(ORG_B, { name: 'same' }, { key: 'pg-2' })
    expect([aRes.status, bRes.status]).toEqual([201, 201])
    expect(bRes.headers.get('idempotent-replayed')).toBeNull()
    const a = (await aRes.json()) as { orgId: string; id: string }
    const b = (await bRes.json()) as { orgId: string; id: string }
    expect([a.orgId, b.orgId]).toEqual([ORG_A, ORG_B])
    expect(a.id).not.toBe(b.id)
    expect(world.created).toHaveLength(2)
    expect((await rows('pg-2')).map((r) => r.org_scope).sort()).toEqual([`org:${ORG_A}`, `org:${ORG_B}`].sort())
    // Each replays its own answer.
    expect(((await (await create(ORG_B, { name: 'same' }, { key: 'pg-2' })).json()) as { id: string }).id).toBe(b.id)
    expect(world.created).toHaveLength(2)
  })

  test('another person with the same key has their own row', async () => {
    const { world, create } = instance()
    expect((await create(ORG_A, { name: 'n' }, { key: 'pg-3' })).status).toBe(201)
    const bob = await create(ORG_A, { name: 'n' }, { key: 'pg-3', user: BOB })
    expect(bob.status).toBe(201)
    expect(bob.headers.get('idempotent-replayed')).toBeNull()
    expect((await rows('pg-3')).map((r) => r.principal_key)).toEqual([`user:${ALICE}`, `user:${BOB}`].sort())
    expect(world.created).toHaveLength(2)
  })

  test('after the person is removed from organisation A, a replay of their A request answers 404', async () => {
    const { world, create } = instance()
    expect((await create(ORG_A, { name: 'n' }, { key: 'pg-4' })).status).toBe(201)
    world.members.delete(`${ORG_A}:${ALICE}`)
    const res = await create(ORG_A, { name: 'n' }, { key: 'pg-4' })
    expect(res.status).toBe(404)
    expect(res.headers.get('idempotent-replayed')).toBeNull()
  })

  test('anonymous callers, keys of 256 characters, and the header on a refuse route answer 400 and store nothing', async () => {
    const { app, create } = instance()
    expect((await app.request('/api/v1/waitlist', post({ name: 'n' }, { key: 'pg-5' }))).status).toBe(400)
    expect((await create(ORG_A, { name: 'n' }, { key: 'x'.repeat(256) })).status).toBe(400)
    const secret = await app.request('/api/v1/me/secrets', post({ name: 'n' }, { user: ALICE, key: 'pg-5' }))
    expect(secret.status).toBe(400)
    expect(await rows('pg-5')).toHaveLength(0)
    expect((await t.admin`select count(*)::int as n from idempotency_keys where length(key) > 255`)[0].n).toBe(0)
    // Nothing secret ever reaches the table.
    expect((await t.admin`select count(*)::int as n from idempotency_keys where route_id = 'secrets.create'`)[0].n).toBe(0)
  })

  test('twenty concurrent requests with one key across two instances make one row and one creation', async () => {
    const world = itemsWorld()
    const one = instance(world)
    const two = instance(world)
    const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? two : one).create(ORG_A, { name: 'race', delayMs: 100 }, { key: 'pg-6' })))
    const statuses = answers.map((r) => r.status)
    expect(world.created).toHaveLength(1)
    expect(statuses.filter((s) => s === 201)).toHaveLength(1)
    expect(statuses.filter((s) => s === 409)).toHaveLength(19)
    for (const r of answers.filter((x) => x.status === 409)) expect(await reason(r)).toBe('idempotency_in_progress')
    expect(await rows('pg-6')).toHaveLength(1)
    // Once done, every repeat (from either instance) is the same stored answer with the replay header.
    const firstText = await answers.find((r) => r.status === 201)!.text()
    const repeats = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? two : one).create(ORG_A, { name: 'race', delayMs: 100 }, { key: 'pg-6' })))
    for (const r of repeats) {
      expect(r.status).toBe(201)
      expect(r.headers.get('idempotent-replayed')).toBe('true')
      expect(await r.text()).toBe(firstText)
    }
    expect(world.created).toHaveLength(1)
  }, 30_000)

  test('the same key with another body answers 409 idempotency_key_reused', async () => {
    const { create, app } = instance()
    await create(ORG_A, { name: 'first' }, { key: 'pg-7' })
    const res = await create(ORG_A, { name: 'second' }, { key: 'pg-7' })
    expect(res.status).toBe(409)
    expect(await reason(res)).toBe('idempotency_key_reused')
    expect(app.deps.metrics.idempotencyConflicts.get({ route: 'items.create', reason: 'idempotency_key_reused' })).toBe(1)
  })

  test('a 500 is not stored: the row is removed and the retry runs the handler again', async () => {
    const { world, create } = instance()
    world.failNext.count = 1
    expect((await create(ORG_A, { name: 'n' }, { key: 'pg-8' })).status).toBe(500)
    expect(await rows('pg-8')).toHaveLength(0)
    const retry = await create(ORG_A, { name: 'n' }, { key: 'pg-8' })
    expect(retry.status).toBe(201)
    expect(retry.headers.get('idempotent-replayed')).toBeNull()
    expect((await rows('pg-8'))[0]?.state).toBe('done')
  })

  test('an in_progress row older than 60 s (fake clock) is taken over by a retry with the same key and body', async () => {
    const { world, create, app } = instance()
    const store = new PostgresIdempotencyStore(t.db, { now: () => clock.now })
    const crashed = await store.begin({
      principalKey: `user:${ALICE}`,
      scope: `org:${ORG_A}`,
      key: 'pg-9',
      routeId: 'items.create',
      requestHash: requestHash('items.create', { params: { orgId: ORG_A }, query: undefined, body: { name: 'n', tags: [] } }),
      takeoverSeconds: 60,
    })
    expect(crashed.kind).toBe('started')
    const busy = await create(ORG_A, { name: 'n' }, { key: 'pg-9' })
    expect(busy.status).toBe(409)
    expect(busy.headers.get('retry-after')).toBe('1')
    clock.now += 61_000
    const res = await create(ORG_A, { name: 'n' }, { key: 'pg-9' })
    expect(res.status).toBe(201)
    expect(world.created).toHaveLength(1)
    expect(app.logs().some((l) => l.event === 'idempotency_taken_over')).toBe(true)
    // The crashed attempt can neither store nor remove the row any more.
    await store.complete({ principalKey: `user:${ALICE}`, scope: `org:${ORG_A}`, key: 'pg-9', attemptId: (crashed as { attemptId: string }).attemptId, status: 201, bodyText: '{"stale":true}' })
    await store.release({ principalKey: `user:${ALICE}`, scope: `org:${ORG_A}`, key: 'pg-9', attemptId: (crashed as { attemptId: string }).attemptId })
    const stored = await rows('pg-9')
    expect(stored[0]?.state).toBe('done')
    expect(stored[0]?.body).not.toContain('stale')
  })

  test('the hourly idempotency.cleanup job deletes rows older than 24 hours (fake clock)', async () => {
    const { create } = instance()
    await create(ORG_A, { name: 'n' }, { key: 'pg-10' })
    const registry = new JobRegistry()
    registerPlatformJobs(registry)
    const job = registry.get('idempotency.cleanup')!
    expect(job.schedule).toEqual({ everySeconds: 3600 })
    const { logger } = createCapturingLogger()
    const run = (at: number) => {
      const ctx: JobContext = { jobId: 'j', kind: 'idempotency.cleanup', orgId: null, attempt: 1, maxAttempts: 2, log: logger, signal: new AbortController().signal, db: t.db, queue: createJobQueue(t.db), now: () => new Date(at) }
      return job.handler({}, ctx)
    }
    await run(clock.now + 23 * 3600_000)
    expect(await rows('pg-10')).toHaveLength(1)
    await run(clock.now + 24 * 3600_000 + 1000)
    expect(await rows('pg-10')).toHaveLength(0)
    expect((await t.admin`select count(*)::int as n from idempotency_keys where expires_at <= ${new Date(clock.now + 24 * 3600_000 + 1000)}`)[0].n).toBe(0)
  })

  test('an expired row that the cleanup has not reached yet is replaced by a new request', async () => {
    const { world, create } = instance()
    await create(ORG_A, { name: 'n' }, { key: 'pg-11' })
    clock.now += 24 * 3600_000 + 1000
    const res = await create(ORG_A, { name: 'another body' }, { key: 'pg-11' })
    expect(res.status).toBe(201)
    expect(res.headers.get('idempotent-replayed')).toBeNull()
    expect(world.created).toHaveLength(2)
    expect(await rows('pg-11')).toHaveLength(1)
  })

  test('a 204 route stores no body and replays the empty answer', async () => {
    const { app } = instance()
    const go = () => app.request(`/api/v1/orgs/${ORG_A}/items/clear`, post(undefined, { user: ALICE, key: 'pg-12' }))
    expect((await go()).status).toBe(204)
    const again = await go()
    expect(again.status).toBe(204)
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect((await rows('pg-12'))[0]).toMatchObject({ state: 'done', response_status: 204, body: null })
  })

  test('of a request only a hash under the key of the service is kept; a row of an earlier key, or of before there were keys, is still known', async () => {
    const [older, newer] = [new Uint8Array(32).fill(1), new Uint8Array(32).fill(2)]
    const store = (...hashKeys: Uint8Array[]) => new PostgresIdempotencyStore(t.db, { now: () => clock.now, hashKeys })
    const plain = requestHash('items.create', { params: { orgId: ORG_A }, body: { password: 'spring' } })
    const asked = (key: string, requestHash = plain) => ({ principalKey: `user:${ALICE}`, scope: `org:${ORG_A}`, key, routeId: 'items.create', requestHash, takeoverSeconds: 60 })
    const answer = { kind: 'replay', status: 201, bodyText: '{"n":1}' } as const
    const done = async (by: PostgresIdempotencyStore, key: string) => {
      const begun = await by.begin(asked(key))
      if (begun.kind !== 'started') throw new Error(begun.kind)
      await by.complete({ ...asked(key), attemptId: begun.attemptId, status: answer.status, bodyText: answer.bodyText })
      return Buffer.from((await t.admin`select request_hash from idempotency_keys where key = ${key}`)[0].request_hash).toString('hex')
    }

    const kept = await done(store(older), 'pg-13')
    expect(kept).toHaveLength(64)
    expect(kept).not.toBe(Buffer.from(plain).toString('hex'))
    expect(await done(store(newer), 'pg-14')).not.toBe(kept)
    expect(await done(store(), 'pg-15')).toBe(Buffer.from(plain).toString('hex'))

    expect(await store(older).begin(asked('pg-13'))).toEqual(answer)
    // the key was changed meanwhile, and the earlier one is still listed
    expect(await store(newer, older).begin(asked('pg-13'))).toEqual(answer)
    expect(await store(newer, older).begin(asked('pg-15'))).toEqual(answer)
    expect(await store(newer).begin(asked('pg-13'))).toEqual({ kind: 'reused' })
    expect(await store(older).begin(asked('pg-13', requestHash('items.create', { params: { orgId: ORG_A }, body: { password: 'summer' } })))).toEqual({ kind: 'reused' })
  })
})
