/** createDb against PostgreSQL 16: pool and statement timeouts, query compilation off, plans that are kept, the ping pool, an outage and recovery, observer hooks. */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createDb } from '../src/connect.ts'
import type { Tx } from '../src/db.ts'
import { internals } from '../src/internal.ts'
import { DbNewShapeError, DbPoolTimeoutError, DbStatementTimeoutError, DbUnavailableError, isRowGone } from '../src/errors.ts'
import { patiently } from '../src/outage.ts'
import { COPY_LOOK_MS } from '../src/pool.ts'
import { ORG_A, startTcpProxy, twoOrgFixture } from '../src/testing.ts'
import { asUpkeep } from '../src/upkeep.ts'
import { testDb, waitFor } from './helpers.ts'

let t: Awaited<ReturnType<typeof testDb>>
beforeAll(async () => {
  t = await testDb()
  await twoOrgFixture(t.db)
})
afterAll(async () => {
  await t?.drop()
})

describe('timeouts', () => {
  test('with one connection held, a second transaction gives up after the acquire timeout', async () => {
    const db = await createDb({ url: t.url, env: 'test', poolMax: 1, acquireTimeoutMs: 500 })
    try {
      const holder = db.withOrg(ORG_A.id, (tx) => tx.sql`select pg_sleep(1.5)`, { name: 'test.hold' })
      await Bun.sleep(50)
      const started = performance.now()
      const err = await db.withOrg(ORG_A.id, (tx) => tx.sql`select 1`, { name: 'test.waiter' }).catch((e: unknown) => e)
      const waited = performance.now() - started
      expect(err).toBeInstanceOf(DbPoolTimeoutError)
      expect((err as DbPoolTimeoutError).queryName).toBe('test.waiter')
      expect(waited).toBeGreaterThan(450)
      expect(waited).toBeLessThan(1200)
      // the readiness ping has its own connection and still answers
      await db.ping()
      await holder
      expect(await db.withOrg(ORG_A.id, (tx) => tx.sql`select 1 as one`)).toEqual([{ one: 1 }])
    } finally {
      await db.close()
    }
  })

  test('END-5: work that holds a connection and asks for another, of its own pool or of the other one, never stands still, however much of it comes at once', async () => {
    const db = await createDb({ url: t.url, env: 'test', poolMax: 10, acquireTimeoutMs: 3_000 })
    try {
      const org = (fn: (tx: Tx) => Promise<unknown>) => db.withOrg(ORG_A.id, fn, { name: 'test.of_org' })
      const platform = (fn: (tx: Tx) => Promise<unknown>) => db.system('jobs.claim', fn, { name: 'test.of_platform' })
      const both = [[org, org], [org, platform], [platform, org], [platform, platform]] as const
      const work = (n: number) => {
        const [outer, inner] = both[n % both.length]!
        return outer(async (tx) => {
          await tx.sql`select pg_sleep(0.02)`
          await inner((another) => another.sql`select 1`)
        })
      }
      const ends = await Promise.allSettled(Array.from({ length: 120 }, (_, n) => work(n)))
      expect(ends.flatMap((one) => (one.status === 'rejected' ? [String(one.reason)] : []))).toEqual([])
    } finally {
      await db.close()
    }
  })

  test('a statement over the statement timeout is cancelled with DbStatementTimeoutError and the query name', async () => {
    const db = await createDb({ url: t.url, env: 'test', poolMax: 2, statementTimeoutMs: 300 })
    try {
      const started = performance.now()
      const err = await db.withOrg(ORG_A.id, (tx) => tx.named('test.sleep')`select pg_sleep(2)`).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(DbStatementTimeoutError)
      expect((err as DbStatementTimeoutError).queryName).toBe('test.sleep')
      expect(performance.now() - started).toBeLessThan(1500)
      // the timeout is per transaction: the connection is clean afterwards
      expect(await db.withOrg(ORG_A.id, (tx) => tx.sql`select current_setting('statement_timeout') as v`)).toEqual([{ v: '300ms' }])
      expect(await db.system('jobs.claim', (tx) => tx.sql`select pg_sleep(0.1)`)).toHaveLength(1)
    } finally {
      await db.close()
    }
  })
})

describe('an update while people work', () => {
  test('a table gets a column: a statement that reads all columns and was known before is asked for again once, writes nothing then, and goes through the next time', async () => {
    const db = await createDb({ url: t.url, env: 'test', poolMax: 1 })
    try {
      await t.admin.unsafe('create table grows (id int primary key, word text)')
      await t.admin.unsafe('grant select, insert, update on grows to public')
      const write = (id: number) => db.withOrg(ORG_A.id, (tx) => tx.sql`insert into grows (id, word) values (${id}, 'a') returning *`, { name: 'test.grows' })
      for (const id of [1, 2, 3]) expect(await write(id)).toEqual([{ id, word: 'a' }])
      await t.admin.unsafe('alter table grows add column more int')
      const err = await write(4).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(DbNewShapeError)
      expect(err).toMatchObject({ reason: 'new_shape', queryName: 'test.grows', maybeDone: false })
      // the one that failed is not there, and the same one again is stored once
      expect(await write(4)).toEqual([{ id: 4, word: 'a', more: null }])
      expect(await db.withOrg(ORG_A.id, (tx) => tx.sql`select id from grows order by id`)).toEqual([1, 2, 3, 4].map((id) => ({ id })))
    } finally {
      await db.close()
      await t.admin.unsafe('drop table if exists grows')
    }
  })
})

describe('two people at the same place', () => {
  test('somebody puts a thing into a box that another one deletes: the error says that the box is gone, and not when a box cannot go because of its things', async () => {
    const db = await createDb({ url: t.url, env: 'test', poolMax: 3 })
    const org = <T>(fn: (tx: Tx) => Promise<T>) => db.withOrg(ORG_A.id, fn, { name: 'test.boxes' })
    const refused = (run: Promise<unknown>) => run.then(() => 'stored', (e: unknown) => ({ gone: isRowGone(e), constraint: (e as { constraint?: unknown }).constraint }))
    try {
      // a box may stand in a box: the table names itself
      await t.admin.unsafe('create table boxes (id int primary key, inside int constraint box_inside references boxes(id))')
      await t.admin.unsafe('create table things (id int primary key, box int not null constraint thing_box references boxes(id))')
      await t.admin.unsafe('grant select, insert, update, delete on boxes, things to public')
      await org((tx) => tx.sql`insert into boxes (id) values (1), (2)`)

      let thing: Promise<unknown> | undefined
      await org(async (tx) => {
        await tx.sql`delete from boxes where id = 1`
        // it has seen the box, and its insert waits for the end of this transaction
        thing = refused(org(async (other) => {
          expect(await other.sql`select id from boxes where id = 1`).toEqual([{ id: 1 }])
          await other.sql`insert into things (id, box) values (1, 1)`
        }))
        expect(await waitFor(async () => (await t.admin`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length > 0, 5_000)).toBe(true)
      })
      expect(await thing).toEqual({ gone: true, constraint: 'thing_box' })
      expect(await refused(org((tx) => tx.sql`insert into boxes (id, inside) values (3, 1)`))).toEqual({ gone: true, constraint: 'box_inside' })
      expect(await refused(org((tx) => tx.sql`update boxes set inside = 1 where id = 2`))).toEqual({ gone: true, constraint: 'box_inside' })

      await org((tx) => tx.sql`insert into boxes (id, inside) values (4, 2)`)
      expect(await refused(org((tx) => tx.sql`delete from boxes where id = 2`))).toEqual({ gone: false, constraint: 'box_inside' })
      await org((tx) => tx.sql`insert into things (id, box) values (1, 4)`)
      expect(await refused(org((tx) => tx.sql`delete from boxes where id = 4`))).toEqual({ gone: false, constraint: 'thing_box' })
    } finally {
      await db.close()
      await t.admin.unsafe('drop table if exists things, boxes')
    }
  })
})

describe('the ways to the database and back', () => {
  test('what a transaction sets up goes out with its first question, and always before it: also on a connection that never asked either of them', async () => {
    const who = (tx: Tx) => tx.named('test.who')`select current_setting('app.org_id', true) as org, current_setting('statement_timeout') as most`
    for (let round = 0; round < 8; round++) {
      const db = await createDb({ url: t.url, env: 'test', poolMax: 6, statementTimeoutMs: 7_000 })
      try {
        const orgs = Array.from({ length: 24 }, () => crypto.randomUUID())
        const answers = await Promise.all(orgs.map((org, i) => db.withOrg(org, (tx) => (i % 3 === 0 ? tx.sql`select current_setting('app.org_id', true) as org, ${'7s'}::text as most` : who(tx)))))
        expect(answers.map(([row]) => row)).toEqual(orgs.map((org) => ({ org, most: '7s' })))
        // the setting ends with the transaction
        expect(await db.system('jobs.claim', who, { isOneQuestion: true })).toEqual([{ org: null, most: '7s' }].map((row) => expect.objectContaining({ most: row.most })))
      } finally {
        await db.close()
      }
    }
  })

  test('and before a question that the connection knows already, while the set-up is new to it', async () => {
    for (let round = 0; round < 6; round++) {
      const db = await createDb({ url: t.url, env: 'test', poolMax: 1 })
      const who = (tx: Tx) => tx.named('test.who')`select current_setting('app.org_id', true) as org`
      try {
        expect(await internals(db).appOne('test.alone', who)).toEqual([{ org: null }])
        expect(await db.withOrg(ORG_A.id, who)).toEqual([{ org: ORG_A.id }])
      } finally {
        await db.close()
      }
    }
  })

  test('a transaction with one question goes three times, a question alone goes once', async () => {
    const { hostname, port } = new URL(t.url)
    const proxy = startTcpProxy({ host: hostname, port: Number(port) })
    const url = new URL(t.url)
    url.port = String(proxy.port)
    const db = await createDb({ url: String(url), env: 'test', poolMax: 1 })
    const one = (tx: Tx) => tx.named('test.one')`select 1 as one`
    try {
      for (let i = 0; i < 3; i++) await Promise.all([db.withOrg(ORG_A.id, one), db.system('jobs.claim', one, { isOneQuestion: true })])
      const count = async (run: () => Promise<unknown>) => {
        const before = proxy.trips
        await run()
        return proxy.trips - before
      }
      expect(await count(() => db.withOrg(ORG_A.id, one))).toBe(3)
      expect(await count(() => db.system('jobs.claim', one, { isOneQuestion: true }))).toBe(1)
    } finally {
      await db.close()
      proxy.stop()
    }
  })

  test('what goes wrong in the set-up is what the caller hears, not that the transaction had ended', async () => {
    const db = await createDb({ url: t.url, env: 'test', poolMax: 1 })
    try {
      // a text that no setting takes
      const err = await db.withOrg(ORG_A.id, (tx) => tx.sql`select 1`, { userId: crypto.randomUUID(), files: { userId: 'a\u0000b' } }).catch((e: unknown) => e as Error)
      expect(String(err)).not.toContain('aborted')
      expect(err).toBeInstanceOf(Error)
      expect(await db.withOrg(ORG_A.id, (tx) => tx.sql`select 1 as one`)).toEqual([{ one: 1 }])
    } finally {
      await db.close()
    }
  })

  test('a question alone: no second one, the same time to answer, a failure harms nothing, and the pool is held no longer than it takes', async () => {
    const db = await createDb({ url: t.url, env: 'test', poolMax: 1, statementTimeoutMs: 300 })
    const alone = <T>(fn: (tx: Tx) => Promise<T>) => db.system('jobs.claim', fn, { name: 'test.alone', isOneQuestion: true })
    try {
      const two = await alone(async (tx) => [await tx.sql`select 1 as one`, await tx.sql`select 2 as two`]).catch((e: unknown) => e)
      expect(String(two)).toContain('test.alone asks one question, not two')
      expect(await alone((tx) => tx.named('test.sleep')`select pg_sleep(2)`).catch((e: unknown) => e)).toMatchObject({ queryName: 'test.sleep' })
      expect(await alone((tx) => tx.sql`select 1 / ${0}::int as one`).catch((e: unknown) => String(e))).toContain('division by zero')
      // each is over when it is answered: nothing that it set for its transaction is left
      expect(await alone((tx) => tx.sql`select set_config('app.org_id', ${ORG_A.id}, true) as org`)).toEqual([{ org: ORG_A.id }])
      expect(await alone((tx) => tx.sql`select nullif(current_setting('app.org_id', true), '') as org`)).toEqual([{ org: null }])
      expect(await db.withOrg(ORG_A.id, (tx) => tx.sql`select 1 as one`)).toEqual([{ one: 1 }])
    } finally {
      await db.close()
    }
  })
})

describe('query compilation', () => {
  test('is off in every transaction, also where the server has it on', async () => {
    const admin = new SQL(t.url, { max: 1 })
    try {
      await admin.unsafe(`alter database "${t.name}" set jit = on`)
    } finally {
      await admin.close()
    }
    const db = await createDb({ url: t.url, env: 'test', poolMax: 1 })
    const jit = (tx: Tx) => tx.named('test.jit')`select current_setting('jit') as "inTx", reset_val as "server" from pg_settings where name = 'jit'`
    try {
      const off = [{ inTx: 'off', server: 'on' }]
      expect(await db.withOrg(ORG_A.id, jit)).toEqual(off)
      expect(await db.withUser(crypto.randomUUID(), jit)).toEqual(off)
      expect(await db.system('jobs.claim', jit)).toEqual(off)
    } finally {
      await db.close()
    }
  })
})

describe('plans', () => {
  test('in the transactions of Specs a connection plans a statement once and keeps the plan; any other gets plans for its values', async () => {
    const db = await createDb({ url: t.url, env: 'test', poolMax: 1 })
    try {
      const names: string[] = []
      const ask = (name: string, id: string, isAnew = false) =>
        db.withOrg(
          ORG_A.id,
          async (tx) => {
            if (isAnew) await tx.sql`select set_config('plan_cache_mode', 'force_custom_plan', true)`
            names.push(...(await tx.named('test.plans')<{ name: string }>`select name as name from organizations where id = ${id} and ${'planned'}::text is not null`).map((row) => row.name))
            const [plans] = await tx.named('test.kept')<{ kept: number; anew: number }>`
              select generic_plans::int as kept, custom_plans::int as anew from pg_prepared_statements where statement like '%from organizations%is not null%' and statement not like '%pg_prepared%'`
            return plans
          },
          { name },
        )
      expect(await ask('route.specs.features.list', ORG_A.id)).toEqual({ kept: 1, anew: 0 })
      expect(await ask('authz.specs.features.list', crypto.randomUUID())).toEqual({ kept: 2, anew: 0 })
      expect(await ask('specs.contents.tree.read', ORG_A.id)).toEqual({ kept: 3, anew: 0 })
      // one that needs a plan for its values asks for it, and the next one has the kept plan again
      expect(await ask('specs.contents.tree.read', ORG_A.id, true)).toEqual({ kept: 3, anew: 1 })
      expect(await ask('specs.contents.tree.read', ORG_A.id)).toEqual({ kept: 4, anew: 1 })
      expect(names).toHaveLength(4)
      const modes = await Promise.all(['route.orgs.audit.list', 'mcp.specs.search', 'specsheet.read'].map((name) => db.withOrg(ORG_A.id, (tx) => tx.sql<{ mode: string }>`select current_setting('plan_cache_mode') as mode`, { name })))
      expect(modes.flat().map((row) => row.mode)).toEqual(['auto', 'auto', 'auto'])
    } finally {
      await db.close()
    }
  })

  test('after a statement that took far too long the next ones are planned anew, in the same transaction and in others, and it is said once', async () => {
    const said: Array<[string, number]> = []
    const db = await createDb({ url: t.url, env: 'test', poolMax: 2, observer: { onPlansAnew: (name, ms) => said.push([name, ms]) } })
    const mode = async (tx: Tx) => (await tx.named('test.mode')<{ mode: string }>`select current_setting('plan_cache_mode') as mode`)[0]!.mode
    const inTx = (name: string, fn: (tx: Tx) => Promise<unknown> = async () => {}) => db.withOrg(ORG_A.id, async (tx) => [await mode(tx), await fn(tx), await mode(tx)], { name })
    try {
      const sleep = (seconds: number) => (tx: Tx) => tx.named('test.sleep')`select pg_sleep(${seconds})`.then(() => 'slept')
      // a statement of something else that is slow says nothing about the plans that are kept
      expect(await inTx('knowledge.search', sleep(5.1))).toEqual(['auto', 'slept', 'auto'])
      expect(await inTx('specs.pages.read', sleep(0.1))).toEqual(['force_generic_plan', 'slept', 'force_generic_plan'])
      expect(said).toEqual([])
      expect(await Promise.all([inTx('specs.pages.read', sleep(5.1)), inTx('specs.other.read', sleep(5.2))])).toEqual([
        ['force_generic_plan', 'slept', 'force_custom_plan'],
        ['force_generic_plan', 'slept', 'force_generic_plan'],
      ])
      expect(said).toEqual([['test.sleep', expect.any(Number)]])
      expect(said[0]![1]).toBeGreaterThanOrEqual(5_000)
      expect(await inTx('route.specs.features.list')).toEqual(['force_custom_plan', undefined, 'force_custom_plan'])
      expect(await inTx('route.orgs.audit.list')).toEqual(['auto', undefined, 'auto'])
    } finally {
      await db.close()
    }
  }, 30_000)

  test('one statement that is late with its kept plan is planned for its values from its next run on, when that helps, and the others of its transaction are not', async () => {
    const said: Array<[string, number, number]> = []
    const db = await createDb({ url: t.url, env: 'test', poolMax: 1, observer: { onPlanAnew: (name, kept, anew) => said.push([name, kept, anew]) } })
    try {
      const mode = (tx: Tx) => tx.named('test.mode')<{ mode: string }>`select current_setting('plan_cache_mode') as mode`.then(([row]) => row!.mode)
      // late unless it is planned for its values, as the real ones are
      const helped = (tx: Tx) => tx.named('test.helped')<{ mode: string }>`select current_setting('plan_cache_mode') as mode from pg_sleep(case current_setting('plan_cache_mode') when 'force_custom_plan' then 0 else 0.2 end)`.then(([row]) => row!.mode)
      const busy = (tx: Tx) => tx.named('test.busy')<{ mode: string }>`select current_setting('plan_cache_mode') as mode from pg_sleep(0.2)`.then(([row]) => row!.mode)
      const inTx = <T>(fn: (tx: Tx) => Promise<T>, name = 'route.specs.pages.read') => db.withOrg(ORG_A.id, fn, { name })
      const [KEPT, ANEW] = ['force_generic_plan', 'force_custom_plan']
      // all at once: what waited for the late one was not late itself. The first run on a connection does not count, two late ones do
      for (let i = 0; i < 3; i++) expect(await inTx((tx) => Promise.all([mode(tx), helped(tx), mode(tx)]))).toEqual([KEPT, KEPT, KEPT])
      expect(said).toEqual([])
      expect(await inTx((tx) => Promise.all([mode(tx), helped(tx), mode(tx), helped(tx), mode(tx)]))).toEqual([KEPT, ANEW, KEPT, ANEW, KEPT])
      expect(said).toEqual([['test.helped', expect.any(Number), expect.any(Number)]])
      expect(said[0]![1]).toBeGreaterThanOrEqual(190)
      expect(said[0]![2]).toBeLessThan(100)
      // in every transaction of Specs, one after the other too; where PostgreSQL chooses itself nothing is set
      expect(await inTx(async (tx) => [await helped(tx), await mode(tx)], 'authz.specs.pages.read')).toEqual([ANEW, KEPT])
      expect(await inTx(async (tx) => [await helped(tx), await mode(tx)], 'route.orgs.audit.list')).toEqual(['auto', 'auto'])
      // a transaction that chose plans for its values has them after it too
      expect(await inTx(async (tx) => (await tx.sql`select set_config('plan_cache_mode', 'force_custom_plan', true)`, [await helped(tx), await mode(tx)]))).toEqual([ANEW, ANEW])

      // one that takes its time with any plan is tried once, and left in peace
      expect(await inTx(async (tx) => [await busy(tx), await busy(tx), await busy(tx), await busy(tx), await busy(tx), await mode(tx)])).toEqual([KEPT, KEPT, KEPT, ANEW, KEPT, KEPT])
      expect(said).toHaveLength(1)

      // one that fails says nothing about its plan, and its transaction is over as before
      const fails = (tx: Tx) => tx.named('test.fails')`select 1 / (length(pg_sleep(0.2)::text) * 0)`
      for (let i = 0; i < 4; i++) await expect(inTx(fails)).rejects.toThrow()
      expect(await inTx(mode)).toBe(KEPT)
      expect(said).toHaveLength(1)
    } finally {
      await db.close()
    }
  }, 30_000)
})

describe('outage', () => {
  test('ping fails while PostgreSQL is unreachable and recovers when it is back; queries recover too', async () => {
    const target = new URL(t.url)
    const proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
    const url = new URL(t.url)
    url.port = String(proxy.port)
    const db = await createDb({ url: url.toString(), env: 'test', poolMax: 2, acquireTimeoutMs: 1000 })
    try {
      await db.ping()
      expect(await db.withOrg(ORG_A.id, (tx) => tx.sql`select 1 as one`)).toEqual([{ one: 1 }])
      proxy.down()
      const started = performance.now()
      const err = await db.ping().catch((e: unknown) => e)
      expect(err).toBeInstanceOf(DbUnavailableError)
      expect((err as DbUnavailableError).reason).toBe('connection')
      expect(performance.now() - started).toBeLessThan(3000)
      const q = await db.withOrg(ORG_A.id, (tx) => tx.sql`select 1`).catch((e: unknown) => e)
      expect(q).toBeInstanceOf(DbUnavailableError)
      proxy.up()
      const back = performance.now()
      expect(
        await waitFor(async () => {
          try {
            await db.ping()
            return true
          } catch {
            return false
          }
        }, 5000, 100),
      ).toBe(true)
      console.log(`[db] ping answered again ${Math.round(performance.now() - back)} ms after the database came back`)
      expect(await db.withOrg(ORG_A.id, (tx) => tx.sql`select 1 as one`)).toEqual([{ one: 1 }])
    } finally {
      proxy.stop()
      await db.close()
    }
  })

  test('an answer that got lost: the error says whether COMMIT was sent, because the change may be stored then', async () => {
    const target = new URL(t.url)
    const proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
    const db = await createDb({ url: Object.assign(new URL(t.url), { hostname: '127.0.0.1', port: String(proxy.port) }).href, env: 'test', poolMax: 2 })
    const add = (name: string, before: () => void) =>
      db.withOrg(ORG_A.id, async (tx) => {
        await tx.sql`insert into maybe values (${name})`
        before()
        await tx.sql`select 1`
      }).catch((e: unknown) => e as DbUnavailableError)
    try {
      await t.admin`create table maybe (name text)`
      await t.admin`grant insert on maybe to nexgile_app`
      const answer = await add('answer lost', () => proxy.loseCommit('answer'))
      const question = await add('question lost', () => proxy.loseCommit('question'))
      const before = await add('gone before', () => {
        proxy.down()
        proxy.up()
      })
      for (const err of [answer, question, before]) expect(err).toBeInstanceOf(DbUnavailableError)
      expect([answer, question, before].map((err) => (err as DbUnavailableError).maybeDone)).toEqual([true, true, false])
      expect([...((await t.admin`select name from maybe`) as Array<{ name: string }>)]).toEqual([{ name: 'answer lost' }])
      // what the caller did wrong itself is not in doubt
      const own = await db.withOrg(ORG_A.id, () => Promise.reject(new DbUnavailableError('connection', 'another database'))).catch((e: unknown) => e as DbUnavailableError)
      expect((own as DbUnavailableError).maybeDone).toBe(false)
    } finally {
      await db.close()
      proxy.stop()
    }
  })

  test('work that is done patiently: PostgreSQL goes away in the middle, and each of its rows is there once', async () => {
    const target = new URL(t.url)
    const proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
    const db = await createDb({ url: Object.assign(new URL(t.url), { hostname: '127.0.0.1', port: String(proxy.port) }).href, env: 'test', poolMax: 2 })
    const away: string[] = []
    try {
      await t.admin`create table steps (n int)`
      await t.admin`grant insert, select on steps to nexgile_app`
      const add = (n: number) =>
        db.withOrg(ORG_A.id, async (tx) => {
          await tx.sql`insert into steps values (${n})`
          // the connection breaks after the row was written, and before it is stored
          if (n === 2 && away.length === 0) {
            proxy.down()
            setTimeout(() => proxy.up(), 700)
          }
          await tx.sql`select 1`
        })
      await patiently(async () => {
        for (let n = 1; n <= 4; n++) await add(n)
      }, { onAway: (err) => away.push(err.reason) })
      expect(away.length).toBeGreaterThan(0)
      expect([...((await t.admin`select n from steps order by n`) as Array<{ n: number }>)].map((row) => row.n)).toEqual([1, 2, 3, 4])
    } finally {
      await db.close()
      proxy.stop()
    }
  })

  test('a server that vanished: each transaction ends after the silence, and the next ones get connections that work', async () => {
    const target = new URL(t.url)
    const proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
    const url = new URL(t.url)
    url.port = String(proxy.port)
    const replaced: string[] = []
    const db = await createDb({ url: url.toString(), env: 'test', poolMax: 2, acquireTimeoutMs: 300, silenceMs: 700, observer: { onPoolReplaced: (pool) => replaced.push(pool) } })
    try {
      const one = () => db.withOrg(ORG_A.id, (tx) => tx.sql`select 1 as one`).catch((e: unknown) => e)
      expect(await Promise.all([one(), one()])).toEqual([[{ one: 1 }], [{ one: 1 }]])
      await db.ping()
      // one transaction is in its second statement when the server vanishes, one has its COMMIT to come
      const between = Promise.withResolvers<void>()
      const inWork = db.withOrg(ORG_A.id, async (tx) => {
        await tx.sql`select 1`
        await between.promise
        return tx.sql`select 2`
      }).catch((e: unknown) => e)
      const committing = db.withOrg(ORG_A.id, async (tx) => {
        await tx.sql`select 1`
        await between.promise
        return 'done'
      }).catch((e: unknown) => e)
      await Bun.sleep(100)
      proxy.silence()
      between.resolve()
      const started = performance.now()
      for (const err of await Promise.all([inWork, committing])) {
        expect(err).toBeInstanceOf(DbUnavailableError)
        expect((err as DbUnavailableError).reason).toBe('connection')
        expect((err as DbUnavailableError).message).toBe('The database did not answer within 700 ms')
      }
      expect(performance.now() - started).toBeLessThan(2000)
      // both places are free again, and the pool has new connections
      expect(await Promise.all([one(), one()])).toEqual([[{ one: 1 }], [{ one: 1 }]])
      expect(replaced).toEqual(['app'])
      // the readiness check's own connection is as dead as the others were
      expect(await db.ping().catch((e: unknown) => e)).toBeInstanceOf(DbUnavailableError)
      await db.ping()
      expect(replaced).toEqual(['app', 'ping'])
    } finally {
      proxy.stop()
      await db.close()
    }
  }, 15_000)

  test('a server whose place another one has taken answers and takes no changes: every pool leaves it, and says so', async () => {
    const own = new SQL(t.url, { max: 1 })
    const name = new URL(t.url).pathname.slice(1)
    // Each connection that begins now is one to the copy, and stays one after the name of the database leads to the new server
    const copy = async (work: () => Promise<void>) => {
      await own.unsafe(`alter database "${name}" set default_transaction_read_only = on`)
      try {
        await work()
      } finally {
        await own.begin(async (sql) => {
          await sql`set transaction read write`
          await sql.unsafe(`alter database "${name}" reset default_transaction_read_only`)
        })
      }
    }
    const replaced: string[] = []
    const observer = { onPoolReplaced: (pool: string, why: string) => replaced.push(`${pool} ${why}`) }
    const open: Array<Awaited<ReturnType<typeof createDb>>> = []
    const write = (db: (typeof open)[number]) => db.withOrg(ORG_A.id, (tx) => tx.sql`update organizations set name = name where id = ${ORG_A.id}`).then(() => 'written', (err: unknown) => err)
    try {
      let refused: unknown
      await copy(async () => {
        for (const _ of ['writes', 'reads']) open.push(await createDb({ url: t.url, env: 'test', poolMax: 2, observer }))
        const upkeep: string[] = []
        for (const db of open) {
          // a page opens, and leaves out what it would have put right first
          await db.withOrg(ORG_A.id, (tx) => asUpkeep(tx, async () => void upkeep.push('an organisation')))
          await db.system('db.server_stats', (tx) => asUpkeep(tx, async () => void upkeep.push('the system')))
          await db.system('db.server_stats', (tx) => tx.sql`select 1`)
          await db.ping()
        }
        expect(upkeep).toEqual([])
        // a pool that is younger would lead to the same server again
        refused = await write(open[0]!)
        expect(refused).toBeInstanceOf(DbUnavailableError)
        expect(refused).toMatchObject({ reason: 'connection', message: 'The database takes no changes now', maybeDone: false })
        expect(replaced).toEqual([])
        await Bun.sleep(COPY_LOOK_MS)
      })
      const [writes, reads] = open as [(typeof open)[number], (typeof open)[number]]
      expect(await write(writes)).toBeInstanceOf(DbUnavailableError)
      expect(replaced.splice(0)).toEqual(['app no_changes', 'system no_changes', 'ping no_changes'])
      expect(await write(writes)).toBe('written')
      // an instance that only reads hears it from its readiness check
      await reads.ping()
      expect(replaced.splice(0).sort()).toEqual(['app no_changes', 'ping no_changes', 'system no_changes'])
      expect(await write(reads)).toBe('written')
      for (const db of open) await db.ping()
      expect(replaced).toEqual([])
      const upkeep: string[] = []
      await reads.withOrg(ORG_A.id, (tx) => asUpkeep(tx, async () => void upkeep.push('an organisation')))
      await reads.withUser(crypto.randomUUID(), (tx) => asUpkeep(tx, async () => void upkeep.push('a person')))
      await reads.system('db.server_stats', (tx) => asUpkeep(tx, async () => void upkeep.push('the system')))
      expect(upkeep).toEqual(['an organisation', 'a person', 'the system'])
    } finally {
      await Promise.all(open.map((db) => db.close()))
      await own.close()
    }
  }, 20_000)

  test('as few connections stay open as work at the same time: the first free one works, and one that nobody needs ends', async () => {
    const db = await createDb({ url: t.url, env: 'test', poolMax: 6, idleSeconds: 1 })
    const looks = new SQL(t.url, { max: 1 })
    try {
      const pid = () => db.withOrg(ORG_A.id, async (tx) => {
        const [row] = await tx.sql<{ pid: number }>`select pg_backend_pid() as pid, pg_sleep(0.02)`
        return row!.pid
      })
      const together = async (n: number) => new Set(await Promise.all(Array.from({ length: n }, pid)))
      const open = async (pids: ReadonlySet<number>) => (await looks`select pid from pg_stat_activity where pid = any(${`{${[...pids].join(',')}}`}::int[])`).length
      const six = await together(6)
      expect(six.size).toBe(6)
      // one after the other: always the same one, however many there are
      const alone = new Set<number>()
      for (let i = 0; i < 12; i++) alone.add(await pid())
      expect(alone.size).toBe(1)
      // more than there are share them
      expect(await together(20)).toEqual(six)
      // a second later only the one that still works is there
      const until = Date.now() + 10_000
      while ((await open(six)) > 1 && Date.now() < until) {
        await pid()
        await Bun.sleep(100)
      }
      expect(await open(six)).toBe(1)
      expect(await together(1)).toEqual(alone)
      expect((await together(6)).size).toBe(6)
    } finally {
      await looks.close()
      await db.close()
    }
    await expect(db.withOrg(ORG_A.id, (tx) => tx.sql`select 1`)).rejects.toMatchObject({ closed: true })
  }, 20_000)

  test('a statement that the server ends itself, and time between two statements, are no silence', async () => {
    const replaced: string[] = []
    const db = await createDb({ url: t.url, env: 'test', poolMax: 2, statementTimeoutMs: 400, observer: { onPoolReplaced: (pool) => replaced.push(pool) } })
    try {
      // the server ends it first, and work between two statements is no silence at all
      const err = await db.withOrg(ORG_A.id, (tx) => tx.sql`select pg_sleep(1)`).catch((e: unknown) => e)
      expect((err as DbUnavailableError).reason).toBe('statement_timeout')
      expect(await db.withOrg(ORG_A.id, async (tx) => {
        await tx.sql`select 1`
        await Bun.sleep(900)
        return tx.sql`select 2 as two`
      })).toEqual([{ two: 2 }])
      expect(replaced).toEqual([])
    } finally {
      await db.close()
    }
  }, 15_000)

  test('createDb against a stopped server fails with DbUnavailableError and no connection string in the message', async () => {
    const err = await createDb({ url: 'postgres://nexgile:nexgile-dev@127.0.0.1:1/x', env: 'test' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(DbUnavailableError)
    expect(String((err as Error).message)).not.toContain('nexgile-dev')
  })
})

describe('client', () => {
  test('staging and production need DATABASE_SYSTEM_URL', async () => {
    await expect(createDb({ url: t.url, env: 'production' })).rejects.toThrow('DATABASE_SYSTEM_URL is required in staging and production')
    await expect(createDb({ url: t.url, env: 'staging' })).rejects.toThrow('DATABASE_SYSTEM_URL is required')
  })

  test('after close every call fails with DbUnavailableError', async () => {
    const db = await createDb({ url: t.url, env: 'test', poolMax: 1 })
    await db.close()
    await db.close()
    await expect(db.withOrg(ORG_A.id, (tx) => tx.sql`select 1`)).rejects.toBeInstanceOf(DbUnavailableError)
  })

  test('tx.fragment nests a condition into a query of the transaction; its values stay bound; text is refused (PLT-10)', async () => {
    const rows = await t.db.withOrg(ORG_A.id, async (tx) => {
      const hostile = "x'); drop table organizations; --"
      const inner = tx.fragment`v.n = ${2}`
      const either = tx.fragment`(${inner} or v.s = ${hostile})`
      return tx.sql<{ n: number }>`select v.n from (values (1, 'a'), (2, 'b'), (3, ${hostile})) v(n, s) where ${either} order by v.n`
    })
    expect(rows.map((r) => r.n)).toEqual([2, 3])
    expect((await t.admin`select count(*)::int as n from organizations`)[0].n).toBeGreaterThan(0)
    await t.db.withOrg(ORG_A.id, async (tx) => {
      expect(() => (tx.fragment as unknown as (s: string) => unknown)('1 = 1')).toThrow('a fragment is a tagged template')
      // Never run on its own: a fragment that is not interpolated does nothing.
      tx.fragment`select pg_sleep(${10})`
    })
  })

  test('a text that was cut in the middle of an emoji is stored without the half, as text and in jsonb; in its middle and in a key the half stays as a sign', async () => {
    const db = await createDb({ url: t.url, env: 'test', poolMax: 1 })
    const cut = '👍👍'.slice(0, 3)
    try {
      const [row] = await db.withOrg(ORG_A.id, (tx) => tx.sql<Record<string, unknown>>`select ${cut}::text as text, ${{ v: [cut] }}::jsonb as json, ${cut}::jsonb as one, (${tx.fragment`${{ [cut]: cut }}::jsonb`}) as key`)
      // `one` is bound as a JSON text, which is not looked at as a text that somebody cut.
      expect(row).toEqual({ text: '👍', json: { v: ['👍'] }, one: '👍\ufffd', key: { '👍\ufffd': '👍' } })
      const inside = `${cut}end`
      const [kept] = await db.withOrg(ORG_A.id, (tx) => tx.sql<Record<string, unknown>>`select ${inside}::text as text, ${{ v: [inside] }}::jsonb as json`)
      expect(kept).toEqual({ text: '👍\ufffdend', json: { v: ['👍\ufffdend'] } })
    } finally {
      await db.close()
    }
  })

  test('transaction names are checked', async () => {
    await expect(t.db.withOrg(ORG_A.id, (tx) => tx.sql`select 1`, { name: 'select * from x' })).rejects.toThrow('transaction name must match')
  })

  test('the observer sees query names and durations, pool use and system tasks', async () => {
    const queries: Array<[string, boolean]> = []
    const pools: Array<[string, number, number]> = []
    const tasks: string[] = []
    const db = await createDb({
      url: t.url,
      env: 'test',
      poolMax: 1,
      observer: { onQuery: (n, ms, failed) => (expect(ms).toBeGreaterThanOrEqual(0), queries.push([n, failed])), onPool: (p, u, w) => pools.push([p, u, w]), onSystemAccess: (task) => tasks.push(task) },
    })
    try {
      await db.withOrg(ORG_A.id, async (tx) => {
        await tx.sql`select 1`
        await tx.named('orgs.read')`select 2`
        await tx.sql`select * from no_such_table`.catch(() => {})
      }, { name: 'test.observe' }).catch(() => {})
      await db.system('retention.sweep', (tx) => tx.sql`select 1`)
      await Promise.all([db.withOrg(ORG_A.id, (tx) => tx.sql`select pg_sleep(0.05)`), db.withOrg(ORG_A.id, (tx) => tx.sql`select 1`)])
      expect(queries.slice(0, 3)).toEqual([
        ['test.observe', false],
        ['orgs.read', false],
        ['test.observe', true],
      ])
      expect(queries).toContainEqual(['system.retention.sweep', false])
      expect(tasks).toEqual(['retention.sweep'])
      expect(pools).toContainEqual(['app', 1, 1])
      expect(pools).toContainEqual(['system', 1, 0])
      expect(pools.at(-1)).toEqual(['app', 0, 0])
    } finally {
      await db.close()
    }
  })
})
