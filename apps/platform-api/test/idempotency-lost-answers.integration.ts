/**
 * #1687: what becomes of a request with an Idempotency-Key when the connection between platform-api and its database ends in the
 * middle of it. The change and its key are stored together or not at all, so the same request, sent again, is never done twice.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createDb, type Db, type OrgTx } from '@nexgile/db'
import { startTcpProxy, type TcpProxy } from '@nexgile/db/src/testing.ts'
import { orgScope, type Authorizer } from '../src/authz/authorize.ts'
import type { RequestContext } from '../src/http/context.ts'
import { WithStatus, type HandlerDef } from '../src/http/bind-routes.ts'
import { PostgresIdempotencyStore, type IdempotencyStore } from '../src/http/middleware/idempotency.ts'
import { ReadersToCheck } from '../src/knowledge/readers/fresh.ts'
import { ALICE, IDEMPOTENCY_ROUTES, itemsWorld, onDatabase, ORG_A, post, testUserAuthenticator } from './helpers/idempotency-routes.ts'
import { platformTestDb, within, type PlatformTestDb } from './helpers/platform-db.ts'
import { buildTestApp } from './helpers/test-app.ts'

const clock = { now: Date.parse('2026-12-26T10:00:00Z') }

let t: PlatformTestDb
let proxy: TcpProxy
let db: Db
/** What the handler does between its change and the end of the transaction. */
let meanwhile: () => Promise<void> | void = () => {}

beforeAll(async () => {
  t = await platformTestDb()
  await t.admin`create table things (id uuid primary key, org_id uuid not null, name text not null)`
  await t.admin`grant select, insert on things to nexgile_app`
  const target = new URL(t.url)
  proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
  db = await createDb({ url: Object.assign(new URL(t.url), { hostname: '127.0.0.1', port: String(proxy.port) }).href, env: 'test', poolMax: 4 })
})
afterAll(async () => {
  await db?.close()
  proxy?.stop()
  await t?.drop()
})
beforeEach(async () => {
  meanwhile = () => {}
  await t.admin`truncate things, idempotency_keys`
})

type Input = { params: { orgId: string }; body: { name: string } }

/** An instance whose handlers write to the database: `items.create` in the route's own transaction, or `apart` in another one. */
function instance({ apart = false, idempotency = new PostgresIdempotencyStore(db, { now: () => clock.now }) as IdempotencyStore } = {}) {
  const world = itemsWorld()
  const userId = ALICE
  const real = onDatabase(world.authorizer, db)
  const authorizer: Authorizer = {
    ...real,
    // as `deps.db` of the service: it asks the source of a file who may read it, and runs the transaction again
    inOrg: (...asked) => real.inOrg(...asked).catch((err: unknown) => (err instanceof ReadersToCheck ? real.inOrg(...asked) : Promise.reject(err))),
  }
  const write = async (tx: OrgTx, name: string) => {
    const id = crypto.randomUUID()
    await tx.sql`insert into things (id, org_id, name) values (${id}, ${ORG_A}, ${name})`
    await meanwhile()
    return id
  }
  const handlers: Record<string, HandlerDef> = {
    ...world.handlers,
    'items.create': {
      ...world.handlers['items.create']!,
      ...(apart ? { authz: { action: 'org.read', orgFrom: 'params.orgId', transaction: 'authz-only' } as never } : {}),
      async handle(ctx: RequestContext, input: unknown) {
        const { params, body } = input as Input
        const id = apart ? await db.withOrg(params.orgId, (tx) => write(tx, body.name), { userId, name: 'things.apart' }) : await write(orgScope(ctx).tx, body.name)
        const item = { id, orgId: params.orgId, name: body.name, n: 1, tags: [] }
        return body.name === 'not now' ? new WithStatus(409, item) : item
      },
    } as HandlerDef,
    'items.clear': {
      ...world.handlers['items.clear']!,
      async handle(ctx: RequestContext) {
        await write(orgScope(ctx).tx, 'cleared')
        return undefined
      },
    } as HandlerDef,
  }
  const app = buildTestApp({ routes: IDEMPOTENCY_ROUTES, handlers, deps: { db, authenticator: testUserAuthenticator, authorizer, idempotency, audit: { record: async () => {} } as never } })
  const create = (name: string, key?: string) => app.request(`/api/v1/orgs/${ORG_A}/items`, post({ name }, { user: ALICE, key }))
  return { app, create, clear: (key: string) => app.request(`/api/v1/orgs/${ORG_A}/items/clear`, post(undefined, { user: ALICE, key })) }
}

const things = async () => (await t.admin`select id, name from things order by id`) as Array<{ id: string; name: string }>
const stateOf = async (key: string) => (await t.admin`select state from idempotency_keys where key = ${key}`)[0]?.state as string | undefined
const reason = async (res: Response) => ((await res.json()) as { error: { details?: { reason?: string } } }).error.details?.reason

describe('the handler shares the transaction of the route', () => {
  test('the change is stored and nobody hears so: the same request gets the first answer, and nothing is done twice', async () => {
    const { create } = instance()
    meanwhile = () => proxy.loseCommit('answer')
    expect((await create('one', 'lost-answer')).status).toBe(503)
    meanwhile = () => {}
    expect(await things()).toHaveLength(1)
    expect(await stateOf('lost-answer')).toBe('done')
    // at once, from another instance, and much later
    for (const wait of [0, 0, 3600_000]) {
      clock.now += wait
      const again = await instance().create('one', 'lost-answer')
      expect(again.status).toBe(201)
      expect(again.headers.get('idempotent-replayed')).toBe('true')
      expect(((await again.json()) as { id: string }).id).toBe((await things())[0]!.id)
    }
    expect(await things()).toHaveLength(1)
  })

  test('the same for an answer without a body', async () => {
    const { clear } = instance()
    meanwhile = () => proxy.loseCommit('answer')
    expect((await clear('lost-204')).status).toBe(503)
    meanwhile = () => {}
    const again = await clear('lost-204')
    expect([again.status, again.headers.get('idempotent-replayed')]).toEqual([204, 'true'])
    expect(await things()).toHaveLength(1)
  })

  test('the change never arrived: the key is free at once, and the same request does it once', async () => {
    const { create } = instance()
    meanwhile = () => proxy.loseCommit('question')
    expect((await create('one', 'lost-question')).status).toBe(503)
    meanwhile = () => {}
    expect(await things()).toEqual([])
    // the server may need a moment to notice that the connection is gone
    expect(await within(3_000, async () => (await stateOf('lost-question')) === undefined || (await create('one', 'lost-question')).status === 201, 50)).not.toBeNull()
    const res = await create('one', 'lost-question')
    expect(res.status).toBe(201)
    expect(await things()).toHaveLength(1)
  })

  test('the database still holds the transaction open: nobody waits for it, nobody does the change beside it, and after it ended it is done once', async () => {
    const { create } = instance()
    meanwhile = () => proxy.loseCommit('question', { serverHears: false })
    const began = performance.now()
    expect((await create('one', 'held')).status).toBe(503)
    meanwhile = () => {}
    // now, and when the time of the first attempt is long over
    for (const wait of [0, 61_000]) {
      clock.now += wait
      const busy = await create('one', 'held')
      expect([busy.status, busy.headers.get('retry-after'), await reason(busy)]).toEqual([409, '1', 'idempotency_in_progress'])
    }
    expect(performance.now() - began).toBeLessThan(3_000)
    expect(await things()).toEqual([])
    // the server gives the connection up (after a minute of silence, packages/db/src/let-go.ts)
    const [held] = await t.admin`select pg_terminate_backend(pid) as ended from pg_stat_activity where datname = current_database() and state = 'idle in transaction'`
    expect(held.ended).toBe(true)
    expect(await within(3_000, async () => (await create('one', 'held')).status === 201, 50)).not.toBeNull()
    expect(await things()).toHaveLength(1)
  })

  test('an attempt that is so late that another one has taken its key over does not store its change as well', async () => {
    const [slow, quick] = [instance(), instance()]
    const inside = Promise.withResolvers<void>()
    const goOn = Promise.withResolvers<void>()
    meanwhile = () => {
      inside.resolve()
      return goOn.promise
    }
    const late = slow.create('one', 'late')
    await inside.promise
    meanwhile = () => {}
    clock.now += 61_000
    const first = await quick.create('one', 'late')
    expect(first.status).toBe(201)
    goOn.resolve()
    const answer = await late
    expect([answer.status, answer.headers.get('retry-after'), await reason(answer)]).toEqual([409, '1', 'idempotency_in_progress'])
    expect(slow.app.logs().some((l) => l.event === 'idempotency_overtaken')).toBe(true)
    const { id } = (await first.json()) as { id: string }
    expect(await things()).toEqual([{ id, name: 'one' }])
    // who heard "still being handled" asks again, and gets the answer of the one that was stored
    expect(((await (await slow.create('one', 'late')).json()) as { id: string }).id).toBe(id)
  })

  test('two instances get the same key at the same time: one does it', async () => {
    const answers = await Promise.all(Array.from({ length: 12 }, () => instance().create('one', 'together')))
    expect(answers.filter((r) => r.status === 201 && !r.headers.has('idempotent-replayed'))).toHaveLength(1)
    for (const r of answers) expect(r.status === 201 || r.status === 409).toBe(true)
    expect(await things()).toHaveLength(1)
  })

  test('the transaction runs twice inside one request, because a source had to be asked first: one change, one answer', async () => {
    const { create } = instance()
    let runs = 0
    meanwhile = () => {
      if (runs++ === 0) throw new ReadersToCheck(new Map([['f', 'Drive']]))
    }
    expect((await create('one', 'twice')).status).toBe(201)
    expect(runs).toBe(2)
    expect(await things()).toHaveLength(1)
    expect((await create('one', 'twice')).headers.get('idempotent-replayed')).toBe('true')
  })

  test('an answer that is no success is not kept: the same request runs again', async () => {
    const { create } = instance()
    expect((await create('not now', 'refused')).status).toBe(409)
    expect(await stateOf('refused')).toBeUndefined()
    expect((await create('not now', 'refused')).headers.has('idempotent-replayed')).toBe(false)
  })

  test('the release before this one runs beside it: each knows the keys of the other', async () => {
    const store = new PostgresIdempotencyStore(db, { now: () => clock.now })
    // it stores the answer in a transaction of its own, afterwards
    const before: IdempotencyStore = { begin: (i) => store.begin(i), complete: (i) => store.complete(i), release: (i) => store.release(i), deleteExpired: () => store.deleteExpired() }
    const [older, newer] = [instance({ idempotency: before }), instance()]
    for (const [first, second, key] of [[older, newer, 'older-first'], [newer, older, 'newer-first']] as const) {
      const text = await (await first.create('one', key)).text()
      const again = await second.create('one', key)
      expect([again.status, again.headers.get('idempotent-replayed'), await again.text()]).toEqual([201, 'true', text])
    }
    expect(await things()).toHaveLength(2)
  })

  test('a key costs no more trips to the database than before', async () => {
    const store = new PostgresIdempotencyStore(db, { now: () => clock.now })
    const before: IdempotencyStore = { begin: (i) => store.begin(i), complete: (i) => store.complete(i), release: (i) => store.release(i), deleteExpired: () => store.deleteExpired() }
    const trips = async (one: ReturnType<typeof instance>, key: string) => {
      const start = proxy.trips
      expect((await one.create('one', key)).status).toBe(201)
      return proxy.trips - start
    }
    const [older, newer] = [instance({ idempotency: before }), instance()]
    // each statement is prepared once on each connection: warm all of them
    for (let i = 0; i < 6; i++) await Promise.all(Array.from({ length: 4 }, (_, j) => (j % 2 ? older : newer).create('one', `warm-${i}-${j}`)))
    const counted = { before: await trips(older, 'trips-1'), now: await trips(newer, 'trips-2') }
    console.log(`[idempotency] trips to the database for a change with a key: ${counted.before} before, ${counted.now} now`)
    expect(counted.now).toBeLessThan(counted.before)
  })
})

describe('the handler works outside the transaction of the route', () => {
  test('the change is stored and nobody hears so: it is not done again by itself; after a minute the request runs again', async () => {
    const { create, app } = instance({ apart: true })
    meanwhile = () => proxy.loseCommit('answer')
    expect((await create('one', 'apart')).status).toBe(503)
    meanwhile = () => {}
    expect(await things()).toHaveLength(1)
    expect(app.logs().some((l) => l.event === 'idempotency_maybe_done')).toBe(true)
    for (const wait of [200, 1_000, 5_000]) {
      clock.now += wait
      const again = await create('one', 'apart')
      expect([again.status, await reason(again)]).toEqual([409, 'idempotency_in_progress'])
    }
    expect(await things()).toHaveLength(1)
    // the limit of these routes, as after an instance that died (docs/cloud/platform-api.md)
    clock.now += 60_000
    expect((await create('one', 'apart')).status).toBe(201)
    expect(await things()).toHaveLength(2)
  })

  test('a failure that is certain frees the key at once', async () => {
    const { create } = instance({ apart: true })
    meanwhile = () => {
      throw new Error('on purpose')
    }
    expect((await create('one', 'apart-fails')).status).toBe(500)
    meanwhile = () => {}
    expect((await create('one', 'apart-fails')).status).toBe(201)
    expect(await things()).toHaveLength(1)
  })
})

test('the request role finishes only an attempt whose number it knows, and reads and changes no key', async () => {
  const store = new PostgresIdempotencyStore(db, { now: () => clock.now })
  const owner = { principalKey: `user:${ALICE}`, scope: `org:${ORG_A}`, key: 'mine' }
  const begun = await store.begin({ ...owner, routeId: 'items.create', requestHash: new Uint8Array(32), takeoverSeconds: 60 })
  if (begun.kind !== 'started') throw new Error('not started')
  const asApp = <T>(work: (tx: Parameters<NonNullable<IdempotencyStore['keepIn']>>[0]) => Promise<T>) => db.withOrg(ORG_A, work, { userId: ALICE })
  const answer = { status: 201, bodyText: '{"a":1}' }
  expect(await asApp((tx) => store.keepIn(tx, { ...owner, ...answer, attemptId: crypto.randomUUID() }))).toBe(false)
  expect(await asApp((tx) => store.keepIn(tx, { ...owner, ...answer, principalKey: 'user:somebody', attemptId: begun.attemptId }))).toBe(false)
  expect(await stateOf('mine')).toBe('in_progress')
  await expect(asApp((tx) => tx.sql`select key from idempotency_keys`)).rejects.toThrow('permission denied')
  await expect(asApp((tx) => tx.sql`delete from idempotency_keys`)).rejects.toThrow('permission denied')
  expect(await asApp((tx) => store.keepIn(tx, { ...owner, ...answer, attemptId: begun.attemptId }))).toBe(true)
  // an answer that was given stays as it was given
  expect(await asApp((tx) => store.keepIn(tx, { ...owner, status: 200, bodyText: '{"a":2}', attemptId: begun.attemptId }))).toBe(false)
  expect(await store.begin({ ...owner, routeId: 'items.create', requestHash: new Uint8Array(32), takeoverSeconds: 60 })).toEqual({ kind: 'replay', status: 201, bodyText: '{"a":1}' })
  const [who] = await t.admin`select has_function_privilege('nexgile_app', 'idempotency_keep(text, text, text, uuid, integer, text)', 'execute') as app, has_function_privilege('nexgile_system', 'idempotency_keep(text, text, text, uuid, integer, text)', 'execute') as system, (select coalesce(bool_or(a.grantee = 0), false) from pg_proc p, aclexplode(p.proacl) a where p.proname = 'idempotency_keep') as everybody`
  expect({ ...who }).toEqual({ app: true, system: false, everybody: false })
})
