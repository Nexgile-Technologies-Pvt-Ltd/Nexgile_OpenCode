/**
 * Idempotency-Key through the binder with the memory store (no database). test/idempotency.integration.ts runs the
 * PostgreSQL store against the same routes.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AuditEvent } from '../../audit.ts'
import { ALICE, BOB, IDEMPOTENCY_ROUTES, itemsWorld, ORG_A, ORG_B, post, testUserAuthenticator } from '../../../test/helpers/idempotency-routes.ts'
import { buildTestApp } from '../../../test/helpers/test-app.ts'
import {
  canonicalJson,
  IDEMPOTENCY_TAKEOVER_SECONDS,
  keyHash,
  keyScope,
  MemoryIdempotencyStore,
  principalKey,
  requestHash,
  requestHashKeys,
  takeoverSeconds,
} from './idempotency.ts'

function setup() {
  let now = Date.parse('2026-11-29T10:00:00Z')
  const clock = {
    now: () => now,
    advance: (ms: number) => {
      now += ms
    },
  }
  const store = new MemoryIdempotencyStore({ now: clock.now })
  const world = itemsWorld()
  const audits: AuditEvent[] = []
  const t = buildTestApp({
    routes: IDEMPOTENCY_ROUTES,
    handlers: world.handlers,
    deps: { authenticator: testUserAuthenticator, authorizer: world.authorizer, idempotency: store, audit: { record: (e) => void audits.push(e) } },
  })
  const create = (orgId: string, body: unknown, opts: { user?: string; key?: string } = {}) => t.request(`/api/v1/orgs/${orgId}/items`, post(body, { user: ALICE, ...opts }))
  return { t, store, world, clock, audits, create }
}

async function errorOf(res: Response): Promise<{ code: string; reason?: string; message: string }> {
  const body = (await res.json()) as { error: { code: string; message: string; details?: { reason?: string } } }
  return { code: body.error.code, reason: body.error.details?.reason, message: body.error.message }
}

describe('helpers', () => {
  test('principalKey names the owner of a key; anonymous callers have none', () => {
    expect(principalKey({ kind: 'user', userId: ALICE, sessionId: 's' })).toBe(`user:${ALICE}`)
    expect(principalKey({ kind: 'operator', name: 'ops.alice' })).toBe('operator:ops.alice')
    expect(principalKey({ kind: 'anonymous' })).toBeNull()
  })

  test('requestHash covers the route id, path parameters, query and body, and ignores key order', () => {
    const base = requestHash('items.create', { params: { orgId: ORG_A }, body: { name: 'a', tags: ['x'] } })
    expect(base).toHaveLength(32)
    expect(requestHash('items.create', { params: { orgId: ORG_A }, body: { tags: ['x'], name: 'a' } })).toEqual(base)
    expect(requestHash('items.create', { params: { orgId: ORG_B }, body: { name: 'a', tags: ['x'] } })).not.toEqual(base)
    expect(requestHash('items.other', { params: { orgId: ORG_A }, body: { name: 'a', tags: ['x'] } })).not.toEqual(base)
    expect(requestHash('items.create', { params: { orgId: ORG_A }, body: { name: 'a', tags: ['x', 'y'] } })).not.toEqual(base)
    expect(requestHash('items.create', { params: { orgId: ORG_A }, query: { a: 1 }, body: { name: 'a', tags: ['x'] } })).not.toEqual(base)
    expect(canonicalJson({ b: { d: 1, c: [{ z: 1, y: 2 }] }, a: undefined })).toBe('{"b":{"c":[{"y":2,"z":1}],"d":1}}')
  })

  test('requestHashKeys: one of its own for each key of the service, the newest first; none for a key that is made at each start', () => {
    const [now, before] = [new Uint8Array(32).fill(7), new Uint8Array(32).fill(8)]
    const keys = requestHashKeys({ unsubscribeKey: now, unsubscribeKeyGenerated: false, previousUnsubscribeKeys: [before] })
    expect(keys.map((key) => key.length)).toEqual([32, 32])
    expect(new Set([now, before, ...keys].map((key) => Buffer.from(key).toString('hex'))).size).toBe(4)
    expect(requestHashKeys({ unsubscribeKey: before, unsubscribeKeyGenerated: false, previousUnsubscribeKeys: [] })).toEqual([keys[1]!])
    expect(requestHashKeys({ unsubscribeKey: now, unsubscribeKeyGenerated: true, previousUnsubscribeKeys: [before] })).toEqual([])
  })

  test('keyHash is a short hex reference that is not the key', () => {
    expect(keyHash('order-42')).toMatch(/^[0-9a-f]{16}$/)
    expect(keyHash('order-42')).not.toContain('order')
  })

  test('keys are kept per organisation on organisation routes, and in one space elsewhere', () => {
    expect(keyScope(IDEMPOTENCY_ROUTES['items.create'], { orgId: ORG_A })).toBe(`org:${ORG_A}`)
    expect(keyScope(IDEMPOTENCY_ROUTES['waitlist.join'], undefined)).toBe('')
    expect(keyScope(IDEMPOTENCY_ROUTES['secrets.create'], { orgId: ORG_A })).toBe('')
  })

  test('the takeover time is 60 s, or the route time limit plus 5 s when longer', () => {
    expect(takeoverSeconds(IDEMPOTENCY_ROUTES['items.create'], 30_000)).toBe(IDEMPOTENCY_TAKEOVER_SECONDS)
    expect(takeoverSeconds(IDEMPOTENCY_ROUTES['items.create'], 120_000)).toBe(125)
    expect(takeoverSeconds({ ...IDEMPOTENCY_ROUTES['items.create'], rawBody: { contentTypes: ['application/zip'], timeoutSeconds: 600 } }, 30_000)).toBe(605)
    expect(takeoverSeconds({ ...IDEMPOTENCY_ROUTES['items.create'], answerSeconds: 110 }, 30_000)).toBe(115)
  })

  test('every SQL statement on idempotency_keys names principal_key, except the marked cleanup', () => {
    const source = readFileSync(join(import.meta.dir, 'idempotency.ts'), 'utf8')
    const statements = [...source.matchAll(/((?:\/\/[^\n]*\n\s*)?)(?:const \w+ = )?(?:\(await )?(?:await )?tx\.sql`([^`]*)`/g)].map((m) => ({ comment: m[1] ?? '', sql: m[2]!.replace(/\s+/g, ' ').trim() }))
    expect(statements.length).toBeGreaterThanOrEqual(6)
    // The one that the request role sends: a function that takes the whole key and the attempt (0381).
    const kept = statements.filter((s) => s.sql.startsWith('select idempotency_keep('))
    expect(kept.map((s) => s.sql)).toEqual(['select idempotency_keep(${pk}, ${scope}, ${key}, ${attemptId}::uuid, ${status}::integer, ${bodyText}::text) as kept'])
    statements.splice(statements.indexOf(kept[0]!), 1)
    for (const s of statements) expect(s.sql).toMatch(/idempotency_keys/)
    const without = statements.filter((s) => !/\bprincipal_key\b/.test(s.sql))
    expect(without).toHaveLength(1)
    expect(without[0]!.comment).toContain('cleanup:')
    expect(without[0]!.sql).toMatch(/^delete from idempotency_keys where expires_at <= \$\{now\}$/)
    // The statements that read or change one row name it in their WHERE clause (or in the inserted row).
    for (const s of statements.filter((x) => x !== without[0])) {
      if (s.sql.startsWith('insert')) expect(s.sql).toMatch(/^insert into idempotency_keys \(principal_key, org_scope, key,/)
      else expect(s.sql).toMatch(/ where principal_key = \$\{pk\} and org_scope = \$\{scope\} and key = \$\{key\}/)
    }
  })
})

describe('Idempotency-Key through the binder (memory store)', () => {
  test('a repeat with the same key and body replays the first answer byte for byte, once created', async () => {
    const { t, world, create, audits } = setup()
    const first = await create(ORG_A, { name: 'one', tags: ['b', 'a'] }, { key: 'k-1' })
    expect(first.status).toBe(201)
    expect(first.headers.get('idempotent-replayed')).toBeNull()
    const firstText = await first.text()
    for (let i = 0; i < 3; i++) {
      const again = await create(ORG_A, { tags: ['b', 'a'], name: 'one' }, { key: 'k-1' })
      expect(again.status).toBe(201)
      expect(again.headers.get('idempotent-replayed')).toBe('true')
      expect(again.headers.get('content-type')).toBe('application/json; charset=utf-8')
      expect(again.headers.get('x-request-id')).toBeTruthy()
      expect(await again.text()).toBe(firstText)
    }
    expect(world.created).toHaveLength(1)
    expect(t.deps.metrics.idempotencyReplays.get({ route: 'items.create' })).toBe(3)
    // A replay writes no audit event (nothing happened); the first request wrote one.
    expect(audits.filter((a) => a.action === 'org.created')).toHaveLength(1)
    const replayed = t.logs().filter((l) => l.event === 'idempotency_replayed')
    expect(replayed).toHaveLength(3)
    expect(replayed[0]).toMatchObject({ route: 'items.create', principal: 'user', idempotency_hash: keyHash('k-1') })
    expect(t.lines.join('\n')).not.toContain('k-1')
    expect(t.lines.join('\n')).not.toContain('"one"')
  })

  test('without a key every request creates', async () => {
    const { world, create } = setup()
    expect((await create(ORG_A, { name: 'x' })).status).toBe(201)
    expect((await create(ORG_A, { name: 'x' })).status).toBe(201)
    expect(world.created).toHaveLength(2)
  })

  test('the same key with another body or on another route answers 409 idempotency_key_reused', async () => {
    const { t, world, create } = setup()
    await create(ORG_A, { name: 'one' }, { key: 'k-2' })
    const other = await create(ORG_A, { name: 'two' }, { key: 'k-2' })
    expect(other.status).toBe(409)
    expect(await errorOf(other)).toMatchObject({ code: 'conflict', reason: 'idempotency_key_reused' })
    const clear = await t.request(`/api/v1/orgs/${ORG_A}/items/clear`, post(undefined, { user: ALICE, key: 'k-2' }))
    expect(clear.status).toBe(409)
    expect(world.created).toHaveLength(1)
    expect(t.deps.metrics.idempotencyConflicts.get({ route: 'items.create', reason: 'idempotency_key_reused' })).toBe(1)
    expect(t.deps.metrics.idempotencyConflicts.get({ route: 'items.clear', reason: 'idempotency_key_reused' })).toBe(1)
  })

  test("one key and body on organisation A then B makes two creations, and B never gets A's answer", async () => {
    const { world, create } = setup()
    const aRes = await create(ORG_A, { name: 'same' }, { key: 'k-3' })
    const bRes = await create(ORG_B, { name: 'same' }, { key: 'k-3' })
    expect([aRes.status, bRes.status]).toEqual([201, 201])
    expect(bRes.headers.get('idempotent-replayed')).toBeNull()
    const a = (await aRes.json()) as { orgId: string; id: string }
    const b = (await bRes.json()) as { orgId: string; id: string }
    expect([a.orgId, b.orgId]).toEqual([ORG_A, ORG_B])
    expect(a.id).not.toBe(b.id)
    expect(world.created.map((c) => c.orgId)).toEqual([ORG_A, ORG_B])
    // Each organisation then replays its own answer.
    const againA = (await (await create(ORG_A, { name: 'same' }, { key: 'k-3' })).json()) as { id: string }
    const againB = (await (await create(ORG_B, { name: 'same' }, { key: 'k-3' })).json()) as { id: string }
    expect([againA.id, againB.id]).toEqual([a.id, b.id])
    expect(world.created).toHaveLength(2)
  })

  test('keys belong to their caller: another person with the same key and body creates their own', async () => {
    const { world, create } = setup()
    const alice = await create(ORG_A, { name: 'n' }, { key: 'shared-key' })
    const bob = await create(ORG_A, { name: 'n' }, { key: 'shared-key', user: BOB })
    expect(bob.status).toBe(201)
    expect(bob.headers.get('idempotent-replayed')).toBeNull()
    expect(((await alice.json()) as { id: string }).id).not.toBe(((await bob.json()) as { id: string }).id)
    expect(world.created).toHaveLength(2)
  })

  test('after the person is removed from the organisation, a replay answers 404, not the stored answer', async () => {
    const { world, create } = setup()
    expect((await create(ORG_A, { name: 'n' }, { key: 'k-4' })).status).toBe(201)
    world.members.delete(`${ORG_A}:${ALICE}`)
    const res = await create(ORG_A, { name: 'n' }, { key: 'k-4' })
    expect(res.status).toBe(404)
    expect(res.headers.get('idempotent-replayed')).toBeNull()
  })

  test('bad headers answer 400: anonymous caller, 256 characters, empty, spaces or non-ASCII', async () => {
    const { t, world, create } = setup()
    // An anonymous caller has no key of its own: 400 on a public route (a session route answers 401 first).
    const anon = await t.request('/api/v1/waitlist', post({ name: 'n' }, { key: 'k' }))
    expect(anon.status).toBe(400)
    expect((await errorOf(anon)).message).toContain('needs a signed-in caller')
    expect((await t.request('/api/v1/waitlist', post({ name: 'n' }))).status).toBe(201)
    expect((await t.request('/api/v1/waitlist', post({ name: 'n' }, { key: 'k', user: ALICE }))).status).toBe(201)
    expect((await t.request(`/api/v1/orgs/${ORG_A}/items`, post({ name: 'n' }, { key: 'k' }))).status).toBe(401)
    for (const key of ['k'.repeat(256), '', 'has space', 'café', 'tab\tkey']) {
      const res = await create(ORG_A, { name: 'n' }, { key })
      expect(res.status).toBe(400)
      expect((await errorOf(res)).message).toContain('1 to 255 visible ASCII')
    }
    expect((await create(ORG_A, { name: 'n' }, { key: 'k'.repeat(255) })).status).toBe(201)
    expect((await create(ORG_A, { name: 'n' }, { key: '!~#$%&()*+,-./:;<=>?@[]^_`{|}' })).status).toBe(201)
    expect(world.created).toHaveLength(2)
  })

  test('the header on a route marked refuse, or on a route without idempotency, answers 400', async () => {
    const { t } = setup()
    const secret = await t.request('/api/v1/me/secrets', post({ name: 'x' }, { user: ALICE, key: 'k-5' }))
    expect(secret.status).toBe(400)
    expect((await errorOf(secret)).message).toContain('holds a secret')
    expect((await t.request('/api/v1/me/secrets', post({ name: 'x' }, { user: ALICE }))).status).toBe(201)
    const touch = await t.request('/api/v1/me/touch', post(undefined, { user: ALICE, key: 'k-5' }))
    expect(touch.status).toBe(400)
    expect((await errorOf(touch)).message).toContain('does not accept an Idempotency-Key')
  })

  test('a 500 is not stored: the retry with the same key and body runs again and succeeds', async () => {
    const { world, create } = setup()
    world.failNext.count = 1
    const failed = await create(ORG_A, { name: 'n' }, { key: 'k-6' })
    expect(failed.status).toBe(500)
    const retry = await create(ORG_A, { name: 'n' }, { key: 'k-6' })
    expect(retry.status).toBe(201)
    expect(retry.headers.get('idempotent-replayed')).toBeNull()
    const replay = await create(ORG_A, { name: 'n' }, { key: 'k-6' })
    expect(replay.headers.get('idempotent-replayed')).toBe('true')
    expect(world.created).toHaveLength(1)
  })

  test('a 4xx from the handler is not stored either', async () => {
    const { world, create } = setup()
    expect((await create(ORG_A, { name: 'n', fail: 'conflict' }, { key: 'k-7' })).status).toBe(409)
    const again = await create(ORG_A, { name: 'n', fail: 'conflict' }, { key: 'k-7' })
    expect(again.status).toBe(409)
    expect((await errorOf(again)).reason).toBeUndefined()
    expect(world.created).toHaveLength(0)
  })

  test('a request while the first is still running answers 409 idempotency_in_progress with Retry-After: 1', async () => {
    const { t, world, create } = setup()
    const slow = create(ORG_A, { name: 'n', delayMs: 200 }, { key: 'k-8' })
    await Bun.sleep(30)
    const busy = await create(ORG_A, { name: 'n', delayMs: 200 }, { key: 'k-8' })
    expect(busy.status).toBe(409)
    expect(busy.headers.get('retry-after')).toBe('1')
    expect(await errorOf(busy)).toMatchObject({ code: 'conflict', reason: 'idempotency_in_progress' })
    expect((await slow).status).toBe(201)
    expect((await create(ORG_A, { name: 'n', delayMs: 200 }, { key: 'k-8' })).headers.get('idempotent-replayed')).toBe('true')
    expect(world.created).toHaveLength(1)
    expect(t.deps.metrics.idempotencyConflicts.get({ route: 'items.create', reason: 'idempotency_in_progress' })).toBe(1)
  })

  test('twenty concurrent requests with one key make one creation; every other answer is a 409 in progress', async () => {
    const { world, create } = setup()
    const answers = await Promise.all(Array.from({ length: 20 }, () => create(ORG_A, { name: 'n', delayMs: 50 }, { key: 'k-9' })))
    expect(world.created).toHaveLength(1)
    expect(answers.filter((r) => r.status === 201)).toHaveLength(1)
    expect(answers.filter((r) => r.status === 409)).toHaveLength(19)
  })

  test('an in-progress row older than 60 s (a crashed instance, fake clock) is taken over and answered normally', async () => {
    const { t, store, world, clock, create } = setup()
    // The crashed attempt: its row was inserted, then the instance died before storing or releasing.
    const crashed = await store.begin({ principalKey: `user:${ALICE}`, scope: `org:${ORG_A}`, key: 'k-10', routeId: 'items.create', requestHash: requestHash('items.create', { params: { orgId: ORG_A }, query: undefined, body: { name: 'n', tags: [] } }), takeoverSeconds: 60 })
    expect(crashed.kind).toBe('started')
    clock.advance(59_000)
    expect((await create(ORG_A, { name: 'n' }, { key: 'k-10' })).status).toBe(409)
    clock.advance(2_000)
    const res = await create(ORG_A, { name: 'n' }, { key: 'k-10' })
    expect(res.status).toBe(201)
    expect(world.created).toHaveLength(1)
    expect(t.logs().some((l) => l.event === 'idempotency_taken_over')).toBe(true)
    // The crashed attempt can no longer store or release the row.
    await store.release({ principalKey: `user:${ALICE}`, scope: `org:${ORG_A}`, key: 'k-10', attemptId: (crashed as { attemptId: string }).attemptId })
    expect((await create(ORG_A, { name: 'n' }, { key: 'k-10' })).headers.get('idempotent-replayed')).toBe('true')
  })

  test('rows expire after 24 hours (fake clock); the key then works as new', async () => {
    const { store, world, clock, create } = setup()
    await create(ORG_A, { name: 'n' }, { key: 'k-11' })
    clock.advance(24 * 3600_000 - 1000)
    expect(await store.deleteExpired()).toBe(0)
    expect((await create(ORG_A, { name: 'n' }, { key: 'k-11' })).headers.get('idempotent-replayed')).toBe('true')
    clock.advance(2000)
    expect(await store.deleteExpired()).toBe(1)
    const fresh = await create(ORG_A, { name: 'other body now' }, { key: 'k-11' })
    expect(fresh.status).toBe(201)
    expect(fresh.headers.get('idempotent-replayed')).toBeNull()
    expect(world.created).toHaveLength(2)
  })

  test('a 204 route replays its empty answer', async () => {
    const { t } = setup()
    const go = () => t.request(`/api/v1/orgs/${ORG_A}/items/clear`, post(undefined, { user: ALICE, key: 'k-12' }))
    const first = await go()
    expect(first.status).toBe(204)
    const again = await go()
    expect(again.status).toBe(204)
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect(await again.text()).toBe('')
  })
})
