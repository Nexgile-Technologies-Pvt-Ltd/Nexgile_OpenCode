/**
 * The job queue against PostgreSQL 16: concurrent claimers, retries with backoff, dead jobs, dedupe, schedules on
 * several instances, expired locks, retention, and jobs enqueued inside a transaction.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { createDb } from '../src/connect.ts'
import type { Db, OrgTx } from '../src/db.ts'
import { createJobQueue, JOBS_SOON_CHANNEL, MAX_ERROR_LENGTH, scheduleKey, type JobQueue, type JobsRan } from '../src/jobs.ts'
import { ORG_A, ORG_B, twoOrgFixture } from '../src/testing.ts'
import { testDb } from './helpers.ts'

let t: Awaited<ReturnType<typeof testDb>>
const extra: Db[] = []
beforeAll(async () => {
  t = await testDb()
  await twoOrgFixture(t.db)
})
afterAll(async () => {
  for (const d of extra) await d.close()
  await t?.drop()
})

async function anotherDb(): Promise<Db> {
  const d = await createDb({ url: t.url, env: 'test', poolMax: 4 })
  extra.push(d)
  return d
}

async function jobRow(id: string) {
  const [row] = await t.admin`select status, attempts, run_at, locked_by, locked_until, last_error, finished_at, org_id from jobs where id = ${id}`
  return row as { status: string; attempts: number; run_at: Date; locked_by: string | null; locked_until: Date | null; last_error: string | null; finished_at: Date | null; org_id: string | null }
}

/** Make a waiting job due now (instead of sleeping through its backoff). */
async function makeDue(id: string) {
  await t.admin`update jobs set run_at = now() - interval '1 second' where id = ${id}`
}

describe('claiming', () => {
  test('200 jobs and 4 concurrent claimers: every job runs and completes exactly once', async () => {
    const kind = 'test.many'
    const queue = createJobQueue(t.db)
    const ids = new Set<string>()
    for (let i = 0; i < 200; i++) ids.add(await queue.enqueue({ kind, payload: { n: i } }))
    expect(ids.size).toBe(200)

    const runs = new Map<string, number>()
    const completedBy = new Map<string, string>()
    const claimers = await Promise.all([0, 1, 2, 3].map(async () => createJobQueue(await anotherDb())))
    await Promise.all(
      claimers.map(async (q, w) => {
        const workerId = `worker-${w}`
        let idle = 0
        while (idle < 3) {
          const jobs = await q.claim(workerId, [kind], 7, 60)
          if (jobs.length === 0) {
            idle++
            await Bun.sleep(5)
            continue
          }
          idle = 0
          await Promise.all(
            jobs.map(async (job) => {
              runs.set(job.id, (runs.get(job.id) ?? 0) + 1)
              await Bun.sleep(Math.random() * 3)
              expect(await q.complete(job.id, workerId)).toBe(true)
              completedBy.set(job.id, workerId)
            }),
          )
        }
      }),
    )
    expect(runs.size).toBe(200)
    expect([...runs.values()].every((n) => n === 1)).toBe(true)
    expect(new Set(completedBy.values()).size).toBeGreaterThan(1)
    const rows = await t.admin`select status, attempts, count(*)::int as n from jobs where kind = ${kind} group by 1, 2`
    expect(rows as unknown).toEqual([{ status: 'done', attempts: 1, n: 200 }])
  }, 60_000)

  test('claim takes only the asked kinds and only due jobs', async () => {
    const queue = createJobQueue(t.db)
    const later = await queue.enqueue({ kind: 'test.later', payload: {}, runAt: new Date(Date.now() + 60_000) })
    await queue.enqueue({ kind: 'test.other', payload: {} })
    expect(await queue.claim('w', ['test.later'], 10, 60)).toEqual([])
    await makeDue(later)
    const [job] = await queue.claim('w', ['test.later'], 10, 60)
    expect(job).toMatchObject({ id: later, kind: 'test.later', attempt: 1, orgId: null })
    expect(await queue.claim('w', [], 10, 60)).toEqual([])
    expect(await queue.claim('w', ['test.other'], 0, 60)).toEqual([])
  })

  test('a worker with many lines asks once which kinds wait: what is due, failed and due again, or left by a worker that died', async () => {
    const queue = createJobQueue(t.db)
    const isDue = async (kind: string) => (await queue.dueKinds()).has(kind)
    const id = await queue.enqueue({ kind: 'test.waits', payload: {}, runAt: new Date(Date.now() + 60_000) })
    expect(await isDue('test.waits')).toBe(false)
    await makeDue(id)
    expect(await isDue('test.waits')).toBe(true)
    await queue.claim('w', ['test.waits'], 1, 60)
    expect(await isDue('test.waits')).toBe(false)
    await t.admin`update jobs set locked_until = now() - interval '1 second' where id = ${id}`
    expect(await isDue('test.waits')).toBe(true)
    await queue.claim('w2', ['test.waits'], 1, 60)
    await queue.fail(id, 'w2', new Error('no'))
    expect(await isDue('test.waits')).toBe(false)
    await makeDue(id)
    expect(await isDue('test.waits')).toBe(true)
    await queue.claim('w3', ['test.waits'], 1, 60)
    await queue.complete(id, 'w3')
    expect(await isDue('test.waits')).toBe(false)
  })

  test('one claim gives its jobs in the order they are due, and those due at one moment in the order they were queued', async () => {
    // a table with many jobs is read by a hash join, which gives the rows in the order of the table
    const name = new URL(t.url).pathname.slice(1)
    await t.admin.unsafe(`alter database "${name}" set enable_nestloop = off`)
    const queue = createJobQueue(await anotherDb())
    const at = Date.now() - 60_000
    // queued last, due first: neither the order of the rows nor of the ids is the answer
    const later: string[] = []
    for (let i = 0; i < 30; i++) later.unshift(await queue.enqueue({ kind: 'test.order', payload: {}, runAt: new Date(at - i * 1_000) }))
    const together: string[] = []
    for (let i = 0; i < 30; i++) together.push(await queue.enqueue({ kind: 'test.order', payload: {}, runAt: new Date(at + 1_000) }))
    const first = await queue.claim('w', ['test.order'], 40, 60)
    expect(first.map((job) => job.id)).toEqual([...later, ...together.slice(0, 10)])
    expect((await queue.claim('w', ['test.order'], 40, 60)).map((job) => job.id)).toEqual(together.slice(10))
    await t.admin.unsafe(`alter database "${name}" reset enable_nestloop`)
  })

  test('a claim without some organisations leaves their jobs as they are, and takes those of the others and of none', async () => {
    const queue = createJobQueue(await anotherDb())
    await t.admin`delete from jobs`
    const ofA = await queue.enqueue({ kind: 'test.without', payload: {}, orgId: ORG_A.id })
    const others = [await queue.enqueue({ kind: 'test.without', payload: {}, orgId: ORG_B.id }), await queue.enqueue({ kind: 'test.without', payload: {} })]
    expect((await queue.claim('w', ['test.without'], 9, 60, [], [], [ORG_A.id])).map((job) => job.id).sort()).toEqual(others.sort())
    expect((await queue.claim('w', ['test.without'], 9, 60)).map((job) => job.id)).toEqual([ofA])
    await t.admin`delete from jobs`
  })

  test('a job of a later turn waits for those of an earlier one, and at most its turns in minutes', async () => {
    const queue = createJobQueue(await anotherDb())
    const kinds = ['test.places']
    await t.admin`delete from jobs`
    const many: string[] = []
    for (let turn = 0; turn < 6; turn++) many.push(await queue.enqueue({ kind: 'test.places', payload: {}, orgId: ORG_A.id, turn }))
    // two of somebody else come after all of them
    const other = [await queue.enqueue({ kind: 'test.places', payload: {}, orgId: ORG_A.id }), await queue.enqueue({ kind: 'test.places', payload: {}, orgId: ORG_A.id, turn: 1 })]
    const order: string[] = []
    for (let i = 0; i < 4; i++) order.push(...(await queue.claim('w', kinds, 1, 60)).map((job) => job.id))
    expect(order).toEqual([many[0]!, other[0]!, many[1]!, other[1]!])
    // the last one has waited for five minutes: whoever comes now does not go before it any more
    await t.admin`update jobs set run_at = run_at - interval '5 minutes 1 second' where id = ${many[5]!}`
    const late = await queue.enqueue({ kind: 'test.places', payload: {}, orgId: ORG_A.id })
    expect((await queue.claim('w', kinds, 2, 60)).map((job) => job.id)).toEqual([many[5]!, late])
    await t.admin`delete from jobs where kind = 'test.places'`
  })

  test('organisations take turns: the jobs that one queued by the thousand hold up nobody else', async () => {
    const queue = createJobQueue(await anotherDb())
    const kinds = ['test.turn', 'test.mail']
    // what the tests above still hold would count
    await t.admin`delete from jobs`
    await t.admin`
      insert into jobs (id, org_id, kind, payload, run_at)
      select gen_random_uuid(), ${ORG_A.id}, 'test.turn', '{}'::jsonb, now() - interval '1 hour' + n * interval '1 millisecond' from generate_series(1, 5000) n`
    // nobody else waits: it may have every place
    const many = await queue.claim('w', kinds, 4, 60)
    expect(many.map((job) => job.orgId)).toEqual([ORG_A.id, ORG_A.id, ORG_A.id, ORG_A.id])
    // another organisation's job, a job of the platform and one more of its own kind came last of all
    const other = await queue.enqueue({ kind: 'test.turn', payload: {}, orgId: ORG_B.id })
    const platform = await queue.enqueue({ kind: 'test.turn', payload: {} })
    const mail = await queue.enqueue({ kind: 'test.mail', payload: {}, orgId: ORG_A.id })
    expect((await queue.claim('w', kinds, 2, 60)).map((job) => job.id)).toEqual([other, platform])
    // then its own turn again, and of its own the kind that has no place yet
    expect((await queue.claim('w', kinds, 1, 60)).map((job) => job.id)).toEqual([mail])
    // with one place each, the one that is due first goes first: the thousands still come in the order they were queued
    const otherTwo = await queue.enqueue({ kind: 'test.turn', payload: {}, orgId: ORG_B.id })
    for (const job of many) expect(await queue.complete(job.id, 'w')).toBe(true)
    const next = await queue.claim('w', kinds, 1, 60)
    const [fifth] = await t.admin`select id from jobs where org_id = ${ORG_A.id} and kind = 'test.turn' order by run_at, id offset 4 limit 1`
    expect(next.map((job) => job.id)).toEqual([fifth!.id])
    // it has two now, the other organisation one
    expect((await queue.claim('w', kinds, 1, 60)).map((job) => job.id)).toEqual([otherTwo])
    await t.admin`delete from jobs where kind in ${t.admin(kinds)}`
  })

  test('organisations take turns also with jobs that are over before the next claim: what just ran counts', async () => {
    const queue = createJobQueue(await anotherDb())
    const kinds = ['test.quick', 'test.mail']
    await t.admin`delete from jobs`
    await t.admin`
      insert into jobs (id, org_id, kind, payload, run_at)
      select gen_random_uuid(), ${ORG_A.id}, 'test.quick', '{}'::jsonb, now() - interval '1 hour' + n * interval '1 millisecond' from generate_series(1, 2000) n`
    const ran = new Map<string, JobsRan>()
    /** A look of a worker with room for four: all of them are over at once. */
    const look = async () => {
      const jobs = await queue.claim('w', kinds, 4, 60, [...ran.values()])
      for (const { id, orgId, kind } of jobs) {
        expect(await queue.complete(id, 'w')).toBe(true)
        ran.set(`${orgId} ${kind}`, { orgId, kind, jobs: (ran.get(`${orgId} ${kind}`)?.jobs ?? 0) + 1 })
      }
      return jobs.map((job) => job.id)
    }
    for (let i = 0; i < 3; i++) expect(await look()).toHaveLength(4)
    const other = [await queue.enqueue({ kind: 'test.quick', payload: {}, orgId: ORG_B.id }), await queue.enqueue({ kind: 'test.mail', payload: {}, orgId: ORG_B.id })]
    const platform = await queue.enqueue({ kind: 'test.mail', payload: {} })
    const mail = await queue.enqueue({ kind: 'test.mail', payload: {}, orgId: ORG_A.id })
    const next = await look()
    expect(next.toSorted()).toEqual([...other, platform, mail].toSorted())
    // of the organisation with the thousands the kind that did not run lately comes first, after everybody else
    expect(next.at(-1)).toBe(mail)
    // who has places now still comes after who has none, whatever ran before
    const [held] = await queue.claim('w', kinds, 1, 60, [...ran.values()])
    expect(held!.orgId).toBe(ORG_A.id)
    const late = await queue.enqueue({ kind: 'test.quick', payload: {}, orgId: ORG_B.id })
    expect((await queue.claim('w', kinds, 1, 60, [{ orgId: ORG_B.id, kind: 'test.quick', jobs: 999 }])).map((job) => job.id)).toEqual([late])
    await t.admin`delete from jobs where kind in ${t.admin(kinds)}`
  })

  test("of the platform's own jobs each kind takes its turn like an organisation: one that always waits holds up no other", async () => {
    const queue = createJobQueue(await anotherDb())
    const kinds = ['test.often', 'test.each_minute', 'test.mail']
    await t.admin`delete from jobs`
    for (let i = 0; i < 3; i++) await queue.enqueue({ kind: 'test.often', payload: {} })
    // three places are taken by the platform's busy kind, one each by two organisations
    expect(await queue.claim('w', ['test.often'], 3, 60)).toHaveLength(3)
    for (const org of [ORG_A, ORG_B]) await queue.enqueue({ kind: 'test.mail', payload: {}, orgId: org.id })
    expect(await queue.claim('w', ['test.mail'], 2, 60)).toHaveLength(2)
    const more = await queue.enqueue({ kind: 'test.often', payload: {} })
    const mail = await queue.enqueue({ kind: 'test.mail', payload: {}, orgId: ORG_A.id })
    // it came last, and nothing of its kind has a place
    const minute = await queue.enqueue({ kind: 'test.each_minute', payload: {} })
    const next: string[] = []
    for (let i = 0; i < 3; i++) next.push(...(await queue.claim('w', kinds, 1, 60)).map((job) => job.id))
    expect(next).toEqual([minute, mail, more])
    // and with jobs that are over before the next claim
    await t.admin`delete from jobs`
    const again = [await queue.enqueue({ kind: 'test.often', payload: {} }), await queue.enqueue({ kind: 'test.mail', payload: {}, orgId: ORG_A.id }), await queue.enqueue({ kind: 'test.each_minute', payload: {} })]
    const ran = [{ orgId: null, kind: 'test.often', jobs: 40 }, { orgId: ORG_A.id, kind: 'test.mail', jobs: 9 }]
    const order: string[] = []
    for (let i = 0; i < 3; i++) order.push(...(await queue.claim('w', kinds, 1, 60, ran)).map((job) => job.id))
    expect(order).toEqual([again[2]!, again[1]!, again[0]!])
    await t.admin`delete from jobs where kind in ${t.admin(kinds)}`
  })

  test('a place that a dead worker held does not count against its organisation', async () => {
    const queue = createJobQueue(await anotherDb())
    for (let i = 0; i < 3; i++) await queue.enqueue({ kind: 'test.gone', payload: {}, orgId: ORG_A.id })
    const held = await queue.claim('dead-worker', ['test.gone'], 3, 60)
    expect(held).toHaveLength(3)
    await t.admin`update jobs set locked_until = now() - interval '1 second', run_at = now() - interval '1 minute' where kind = 'test.gone'`
    const late = await queue.enqueue({ kind: 'test.gone', payload: {}, orgId: ORG_B.id })
    // due first, and nobody holds them: they are taken up again before the one that came later
    const ids = (await queue.claim('w', ['test.gone'], 4, 60)).map((job) => job.id)
    expect(ids.slice(0, 3).sort()).toEqual(held.map((job) => job.id).sort())
    expect(ids[3]).toBe(late)
    await t.admin`delete from jobs where kind = 'test.gone'`
  })

  test('8 claimers and 20 organisations of very different size: every job runs once, and the small ones are done early', async () => {
    const queues = await Promise.all(Array.from({ length: 4 }, async () => createJobQueue(await anotherDb())))
    await t.admin`
      insert into organizations (id, name, slug)
      select ('00000000-0000-7000-8000-0000000009' || lpad(n::text, 2, '0'))::uuid, 'Turn ' || n, 'turn-' || n from generate_series(1, 20) n`
    await t.admin`
      insert into jobs (id, org_id, kind, payload, run_at)
      select gen_random_uuid(), ('00000000-0000-7000-8000-0000000009' || lpad(o::text, 2, '0'))::uuid, 'test.sizes', '{}'::jsonb, now() - (21 - o) * interval '1 minute' + n * interval '1 millisecond'
      from generate_series(1, 20) o, generate_series(1, case when o = 1 then 600 else 5 end) n`
    const order: string[] = []
    const seen = new Set<string>()
    await Promise.all(
      Array.from({ length: 8 }, async (_, w) => {
        const q = queues[w % 4]!
        for (let empty = 0; empty < 5; ) {
          const jobs = await q.claim(`w${w}`, ['test.sizes'], 2, 60)
          if (jobs.length === 0) {
            empty++
            await Bun.sleep(10)
            continue
          }
          empty = 0
          for (const job of jobs) {
            expect(seen.has(job.id)).toBe(false)
            seen.add(job.id)
            order.push(job.orgId!)
            expect(await q.complete(job.id, `w${w}`)).toBe(true)
          }
        }
      }),
    )
    expect(seen.size).toBe(600 + 19 * 5)
    const big = '00000000-0000-7000-8000-000000000901'
    const lastSmall = order.reduce((at, org, i) => (org === big ? at : i), 0)
    // 95 jobs of small ones; first come, first served would have ended them after all 600 of the big one
    expect(lastSmall).toBeLessThan(400)
    await t.admin`delete from jobs where kind = 'test.sizes'`
  })

  test('a job whose lock expired (its worker died) is claimed again with the next attempt', async () => {
    const queue = createJobQueue(t.db)
    const other = createJobQueue(await anotherDb())
    const id = await queue.enqueue({ kind: 'test.lock', payload: {} })
    const [first] = await queue.claim('dead-worker', ['test.lock'], 1, 1)
    expect(first!.attempt).toBe(1)
    expect(await other.claim('live-worker', ['test.lock'], 1, 60)).toEqual([])
    await Bun.sleep(1200)
    const [again] = await other.claim('live-worker', ['test.lock'], 1, 60)
    expect(again).toMatchObject({ id, attempt: 2 })
    // the first worker comes back: it no longer holds the job
    expect(await queue.complete(id, 'dead-worker')).toBe(false)
    expect(await queue.fail(id, 'dead-worker', new Error('late'))).toBeNull()
    expect(await other.complete(id, 'live-worker')).toBe(true)
    expect((await jobRow(id)).status).toBe('done')
  })

  test('a claim whose answer was lost: its jobs are put back at once, without an attempt, and no others are', async () => {
    const queue = createJobQueue(t.db)
    const ids: string[] = []
    for (let i = 0; i < 4; i++) ids.push(await queue.enqueue({ kind: 'test.lost', payload: { i }, maxAttempts: 1 }))
    const [known] = await queue.claim('worker', ['test.lost'], 1, 300)
    const lost = await queue.claim('worker', ['test.lost'], 2, 300)
    const [others] = await queue.claim('other', ['test.lost'], 1, 300)
    expect(await queue.giveBack('worker', [known!.id])).toBe(2)
    expect(await queue.giveBack('worker', [known!.id])).toBe(0)
    const again = await queue.claim('worker', ['test.lost'], 4, 300)
    expect(again.map((j) => [j.id, j.attempt]).sort()).toEqual(lost.map((j) => [j.id, 1] as [string, number]).sort())
    for (const j of again) expect(await queue.complete(j.id, 'worker')).toBe(true)
    expect(await queue.complete(known!.id, 'worker')).toBe(true)
    expect(await queue.complete(others!.id, 'other')).toBe(true)
    expect(await queue.giveBack('worker', [])).toBe(0)
  })

  test('a heartbeat keeps the lock; only the holder can extend it', async () => {
    const queue = createJobQueue(t.db)
    const id = await queue.enqueue({ kind: 'test.heartbeat', payload: {} })
    await queue.claim('holder', ['test.heartbeat'], 1, 1)
    for (let i = 0; i < 3; i++) {
      await Bun.sleep(500)
      expect(await queue.extendLock(id, 'holder', 1)).toBe(true)
    }
    expect(await queue.claim('other', ['test.heartbeat'], 1, 60)).toEqual([])
    expect(await queue.extendLock(id, 'other', 60)).toBe(false)
    expect(await queue.complete(id, 'holder')).toBe(true)
    expect(await queue.extendLock(id, 'holder', 60)).toBe(false)
  })

  test('a job whose lock expired on its last attempt is dead', async () => {
    const queue = createJobQueue(t.db)
    const id = await queue.enqueue({ kind: 'test.lastlock', payload: {}, maxAttempts: 1 })
    await queue.claim('w1', ['test.lastlock'], 1, 1)
    await Bun.sleep(1200)
    expect(await queue.claim('w2', ['test.lastlock'], 1, 60)).toEqual([])
    const row = await jobRow(id)
    expect(row.status).toBe('dead')
    expect(row.last_error).toBe('the worker stopped while running the last attempt')
    expect(row.finished_at).not.toBeNull()
  })
})

describe('retries', () => {
  test('an attempt that found no room on the disk is none, until the job is a day old', async () => {
    const queue = createJobQueue(t.db)
    const id = await queue.enqueue({ kind: 'test.full', payload: {}, maxAttempts: 2 })
    for (let round = 0; round < 4; round++) {
      expect(await queue.claim('w', ['test.full'], 1, 60)).toMatchObject([{ id, attempt: 1 }])
      expect(await queue.fail(id, 'w', new Error('no room'), { isNotCounted: true, retryAt: new Date(Date.now() + 60_000) })).toMatchObject({ status: 'failed', attempts: 0 })
      await makeDue(id)
    }
    await t.admin`update jobs set created_at = now() - interval '25 hours' where id = ${id}`
    for (const status of ['failed', 'dead']) {
      expect(await queue.claim('w', ['test.full'], 1, 60)).toHaveLength(1)
      expect(await queue.fail(id, 'w', new Error('no room'), { isNotCounted: true })).toMatchObject({ status })
      if (status === 'failed') await makeDue(id)
    }
  })

  test('a job that throws is retried with growing delays and ends dead after max_attempts', async () => {
    const queue = createJobQueue(t.db)
    const id = await queue.enqueue({ kind: 'test.flaky', payload: {}, maxAttempts: 4 })
    const delays: number[] = []
    for (let attempt = 1; attempt <= 4; attempt++) {
      const [job] = await queue.claim('w', ['test.flaky'], 1, 60)
      expect(job).toMatchObject({ id, attempt, maxAttempts: 4 })
      const before = Date.now()
      const result = await queue.fail(id, 'w', new Error(`attempt ${attempt} failed`))
      expect(result!.attempts).toBe(attempt)
      if (attempt < 4) {
        expect(result!.status).toBe('failed')
        const delay = result!.runAt.getTime() - before
        delays.push(delay)
        // min(2^attempts × 10 s, 1 h), allowing for the clock difference between this process and PostgreSQL
        expect(Math.abs(delay - 2 ** attempt * 10_000)).toBeLessThan(2000)
        // not due yet
        expect(await queue.claim('w', ['test.flaky'], 1, 60)).toEqual([])
        expect((await jobRow(id)).status).toBe('failed')
        await makeDue(id)
      } else {
        expect(result!.status).toBe('dead')
      }
    }
    expect(delays[1]!).toBeGreaterThan(delays[0]!)
    expect(delays[2]!).toBeGreaterThan(delays[1]!)
    const row = await jobRow(id)
    expect(row).toMatchObject({ status: 'dead', attempts: 4, locked_by: null, last_error: 'Error: attempt 4 failed' })
    expect(row.finished_at).not.toBeNull()
    await makeDue(id)
    expect(await queue.claim('w', ['test.flaky'], 1, 60)).toEqual([])
  })

  test('last_error is redacted and cut to 2,000 characters', async () => {
    const queue = createJobQueue(t.db)
    const id = await queue.enqueue({ kind: 'test.secret', payload: {} })
    await queue.claim('w', ['test.secret'], 1, 60)
    await queue.fail(id, 'w', new Error(`fetch failed with token=supersecretvalue123 at postgres://u:pw1234@h/db ${'x'.repeat(5000)}`))
    const row = await jobRow(id)
    expect(row.last_error).not.toContain('supersecretvalue123')
    expect(row.last_error).not.toContain('pw1234')
    expect(row.last_error!.length).toBe(MAX_ERROR_LENGTH)
  })
})

describe('enqueue', () => {
  test('a second enqueue with one dedupeKey returns the same id and leaves one row', async () => {
    const queue = createJobQueue(t.db)
    const a = await queue.enqueue({ kind: 'test.dedupe', payload: { v: 1 }, dedupeKey: 'dedupe-1' })
    const b = await queue.enqueue({ kind: 'test.dedupe', payload: { v: 2 }, dedupeKey: 'dedupe-1' })
    expect(b).toBe(a)
    const rows = await t.admin`select id, payload from jobs where dedupe_key = 'dedupe-1'`
    expect(rows as unknown).toEqual([{ id: a, payload: { v: 1 } }])
  })

  test('concurrent enqueues with one dedupeKey from two instances leave one row', async () => {
    const q1 = createJobQueue(t.db)
    const q2 = createJobQueue(await anotherDb())
    const ids = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? q1 : q2).enqueue({ kind: 'test.race', payload: {}, dedupeKey: 'race-1' })))
    expect(new Set(ids).size).toBe(1)
    expect((await t.admin`select count(*)::int as n from jobs where dedupe_key = 'race-1'`) as unknown).toEqual([{ n: 1 }])
  })

  test('dedupe within an organisation; a key taken by another organisation is reported', async () => {
    const queue = createJobQueue(t.db)
    const a = await queue.enqueue({ kind: 'test.org', payload: {}, orgId: ORG_A.id, dedupeKey: 'org-key' })
    expect(await queue.enqueue({ kind: 'test.org', payload: {}, orgId: ORG_A.id, dedupeKey: 'org-key' })).toBe(a)
    await expect(queue.enqueue({ kind: 'test.org', payload: {}, orgId: ORG_B.id, dedupeKey: 'org-key' })).rejects.toThrow('taken by a job this transaction cannot see')
    expect((await jobRow(a)).org_id).toBe(ORG_A.id)
  })

  test('a payload over 64 KiB is refused naming the kind and adds no row', async () => {
    const queue = createJobQueue(t.db)
    await expect(queue.enqueue({ kind: 'test.huge', payload: { blob: 'x'.repeat(70_000) } })).rejects.toThrow('job payload for "test.huge" is over 64 KiB')
    expect((await t.admin`select count(*)::int as n from jobs where kind = 'test.huge'`) as unknown).toEqual([{ n: 0 }])
  })

  test('a job enqueued inside a transaction exists only if the transaction commits', async () => {
    const queue = createJobQueue(t.db)
    let rolledBack = ''
    await t.db
      .withOrg(ORG_A.id, async (tx) => {
        rolledBack = await queue.enqueue({ kind: 'test.tx', payload: { n: 1 } }, tx)
        throw new Error('the change failed')
      })
      .catch(() => {})
    expect(await jobRow(rolledBack)).toBeUndefined()
    const committed = await t.db.withOrg(ORG_A.id, (tx) => queue.enqueue({ kind: 'test.tx', payload: { n: 2 } }, tx))
    expect((await jobRow(committed)).org_id).toBe(ORG_A.id)
    await expect(t.db.withOrg(ORG_A.id, (tx) => queue.enqueue({ kind: 'test.tx', payload: {}, orgId: ORG_B.id }, tx))).rejects.toThrow("orgId must be the transaction's organisation")
  })

  test('an organisation job is claimed with its orgId', async () => {
    const queue = createJobQueue(t.db)
    const id = await queue.enqueue({ kind: 'test.orgclaim', payload: { x: 1 }, orgId: ORG_B.id })
    const [job] = await queue.claim('w', ['test.orgclaim'], 1, 60)
    expect(job).toMatchObject({ id, orgId: ORG_B.id, payload: { x: 1 } })
  })

  test('depth counts queued and waiting jobs by kind', async () => {
    const queue = createJobQueue(t.db)
    for (let i = 0; i < 3; i++) await queue.enqueue({ kind: 'test.depth', payload: {} })
    const depth = await queue.depth()
    expect(depth['test.depth']).toBe(3)
    expect(depth['test.many']).toBeUndefined()
  })
})

describe('a job that somebody waits for', () => {
  test('is told to who listens when its transaction commits, and is due by the clock of the database', async () => {
    const queue = createJobQueue(t.db)
    const heard: string[] = []
    const other = await anotherDb()
    const { unlisten } = await other.listen(JOBS_SOON_CHANNEL, (kind) => heard.push(kind))
    const settled = async (n: number) => { for (let i = 0; i < 200 && heard.length < n; i++) await Bun.sleep(10) }
    let inside = -1
    const id = await t.db.withOrg(ORG_A.id, async (tx) => {
      const made = await queue.enqueue({ kind: 'test.soon', payload: {}, dedupeKey: 'soon-1', isSoon: true }, tx)
      await Bun.sleep(100)
      inside = heard.length
      return made
    })
    await settled(1)
    expect([inside, heard]).toEqual([0, ['test.soon']])
    expect((await t.admin`select run_at <= now() as due from jobs where id = ${id}`) as unknown).toEqual([{ due: true }])

    // the same job again, one that nobody waits for, and one whose change did not happen: nobody is told
    await t.db.withOrg(ORG_A.id, (tx) => queue.enqueue({ kind: 'test.soon', payload: {}, dedupeKey: 'soon-1', isSoon: true }, tx))
    await queue.enqueue({ kind: 'test.later', payload: {} })
    await t.db.withOrg(ORG_A.id, async (tx) => {
      await queue.enqueue({ kind: 'test.never', payload: {}, isSoon: true }, tx)
      throw new Error('taken back')
    }).catch(() => {})
    await queue.enqueue({ kind: 'test.last', payload: {}, isSoon: true })
    await settled(2)
    expect(heard).toEqual(['test.soon', 'test.last'])
    await unlisten()
    await expect(queue.enqueue({ kind: 'test.soon', payload: {}, isSoon: true, runAt: new Date() })).rejects.toThrow('now and for a later time')
  })
})

describe('a program whose clock is wrong', () => {
  test('its jobs are due when the database says so: what is for now is due now, and what is for later is as much later', async () => {
    const queue = createJobQueue(t.db)
    const inSeconds = async (id: string) => Math.round(Number((await t.admin`select extract(epoch from run_at - now()) as s from jobs where id = ${id}`)[0]!.s))
    for (const wrongByMs of [600_000, -600_000, 30 * 86_400_000]) {
      const kind = 'test.clock'
      setSystemTime(new Date(Date.now() + wrongByMs))
      try {
        const [first, second, third] = [
          await queue.enqueue({ kind, payload: {} }),
          await queue.enqueue({ kind, payload: {}, orgId: ORG_A.id, runAt: new Date() }),
          await queue.enqueue({ kind, payload: {}, orgId: ORG_A.id, runAt: new Date(Date.now() + 120_000), dedupeKey: `clock:${wrongByMs}` }),
        ]
        expect([await inSeconds(first), await inSeconds(second), await inSeconds(third)]).toEqual([expect.closeTo(0, -1), expect.closeTo(0, -1), expect.closeTo(120, -1)])
        expect(await t.db.withOrg(ORG_A.id, (tx) => queue.putOff(`clock:${wrongByMs}`, new Date(Date.now() + 300_000), tx))).toBe(true)
        expect(await inSeconds(third)).toBeWithin(290, 301)
        const taken = (await queue.claim('clock-worker', [kind], 10, 60)).map((job) => job.id)
        expect(taken.toSorted()).toEqual([first, second].toSorted())
        const failed = await queue.fail(first, 'clock-worker', new Error('later'), { retryAt: new Date(Date.now() + 60_000) })
        expect(failed!.status).toBe('failed')
        expect(await inSeconds(first)).toBeWithin(50, 61)
        expect(Math.abs((await queue.now()).getTime() - (Date.now() - wrongByMs))).toBeLessThan(2_000)
      } finally {
        setSystemTime()
        await t.admin`delete from jobs where kind = ${kind}`
      }
    }
  })

  test('a worker that is behind by a second takes no job before the time at which the job itself finds that its time has come', async () => {
    const queue = createJobQueue(t.db)
    const kind = 'test.behind'
    const claimed = async (behindByMs: number) => {
      setSystemTime(new Date(Date.now() - behindByMs))
      try {
        const due = (await queue.dueKinds()).has(kind)
        const jobs = (await queue.claim('behind-worker', [kind], 10, 60)).map((job) => job.id)
        expect(due).toBe(jobs.length > 0)
        return { jobs, at: Date.now() }
      } finally {
        setSystemTime()
      }
    }
    // for 0.3 seconds ago, as a program with the right time says it, and one that waits for no time
    const time = Date.now() - 300
    const timed = await queue.enqueue({ kind, payload: {}, runAt: new Date(time) })
    await t.admin`update jobs set created_at = now() - interval '1 hour' where id = ${timed}`
    const atOnce = await queue.enqueue({ kind, payload: {} })
    expect((await claimed(2_000)).jobs).toEqual([atOnce])
    const then = await claimed(0)
    expect(then.jobs).toEqual([timed])
    expect(then.at).toBeGreaterThanOrEqual(time)
    // a retry for a time waits for it too, and a clock that is wrong altogether keeps nothing back
    await queue.fail(timed, 'behind-worker', new Error('later'), { retryAt: new Date(Date.now() - 300) })
    await t.admin`update jobs set run_at = ${new Date(Date.now() - 300)} where id = ${timed}`
    expect((await claimed(2_000)).jobs).toEqual([])
    expect((await claimed(60_000)).jobs).toEqual([timed])
    await t.admin`delete from jobs where kind = ${kind}`
  })
})

describe('several events that one job works through', () => {
  const kind = 'test.events'
  const clear = () => t.admin`delete from jobs where kind = ${kind}`

  test('a job that is due and has not begun takes the next event along, and begins only once that one is written', async () => {
    const queue = createJobQueue(t.db)
    const id = await queue.enqueue({ kind, payload: {}, orgId: ORG_A.id, dedupeKey: 'event:1' })
    const isDue = (keys: string[], orgId: string = ORG_A.id) => t.db.withOrg(orgId, (tx) => queue.isDue(keys, tx))
    expect([await isDue(['event:1']), await isDue(['event:0', 'event:1']), await isDue(['event:0']), await isDue([]), await isDue(['event:1'], ORG_B.id)]).toEqual([true, true, false, false, false])
    await t.db.withOrg(ORG_A.id, async (tx) => {
      expect(await queue.isDue(['event:1'], tx)).toBe(true)
      // the event is not written yet: nobody may look before it is
      expect(await queue.claim('early', [kind], 5, 60)).toEqual([])
    })
    expect((await queue.claim('worker', [kind], 5, 60)).map((job) => job.id)).toEqual([id])
    // it runs, and may have looked already
    expect(await isDue(['event:1'])).toBe(false)
    await queue.fail(id, 'worker', new Error('later'))
    expect(await isDue(['event:1'])).toBe(false)
    await makeDue(id)
    await queue.claim('worker', [kind], 5, 60)
    await queue.complete(id, 'worker')
    expect(await isDue(['event:1'])).toBe(false)
    await queue.enqueue({ kind, payload: {}, orgId: ORG_A.id, dedupeKey: 'event:2', runAt: new Date(Date.now() + 60_000) })
    expect(await isDue(['event:2'])).toBe(false)
    await clear()
  })

  test('a worker that takes it at the same moment is not waited for, and its job does not count', async () => {
    const queue = createJobQueue(t.db)
    const id = await queue.enqueue({ kind, payload: {}, orgId: ORG_A.id, dedupeKey: 'event:3' })
    await t.admin.begin(async (worker) => {
      await worker`select id from jobs where id = ${id} for update`
      expect(await t.db.withOrg(ORG_A.id, (tx) => queue.isDue(['event:3'], tx))).toBe(false)
      expect(await t.db.withOrg(ORG_A.id, (tx) => queue.settle(['event:3'], tx))).toBe(0)
    })
    await clear()
  })

  test('what another job has done already is over, unless it has begun; only of the own organisation', async () => {
    const queue = createJobQueue(t.db)
    const [first, second, others] = [
      await queue.enqueue({ kind, payload: {}, orgId: ORG_A.id, dedupeKey: 'event:4' }), await queue.enqueue({ kind, payload: {}, orgId: ORG_A.id, dedupeKey: 'event:5' }),
      await queue.enqueue({ kind, payload: {}, orgId: ORG_B.id, dedupeKey: 'event:6' }),
    ]
    await t.admin`update jobs set status = 'running', locked_by = 'worker', locked_until = now() + interval '1 minute' where id = ${first}`
    expect(await t.db.withOrg(ORG_A.id, (tx) => queue.settle(['event:4', 'event:5', 'event:6'], tx))).toBe(1)
    expect([(await jobRow(first)).status, (await jobRow(second)).status, (await jobRow(others)).status]).toEqual(['running', 'done', 'queued'])
    expect((await jobRow(second)).finished_at).not.toBeNull()
    await clear()
  })
})

describe('a job that has to see what its transaction writes', () => {
  const kind = 'test.sees'
  const ask = (queue: JobQueue, dedupeKey: string, tx?: OrgTx) => queue.enqueue({ kind, payload: {}, orgId: ORG_A.id, dedupeKey, seesThis: true }, tx)
  const keysOf = async () => ((await t.admin`select dedupe_key as key, status from jobs where kind = ${kind} order by id`) as unknown as { key: string; status: string }[]).map((j) => `${j.key} ${j.status}`)
  afterEach(async () => void (await t.admin`delete from jobs where kind = ${kind}`))

  test('one that is due and has not begun is the same one, and no worker takes it before the commit', async () => {
    const queue = createJobQueue(t.db)
    const id = await ask(queue, 'sees:1')
    await t.db.withOrg(ORG_A.id, async (tx) => {
      expect(await ask(queue, 'sees:1', tx)).toBe(id)
      // somebody else asks for it at the same time, and nobody waits for the other
      await t.db.withOrg(ORG_A.id, async (other) => expect(await ask(queue, 'sees:1', other)).toBe(id))
      expect(await queue.claim('early', [kind], 5, 60)).toEqual([])
    })
    expect((await queue.claim('worker', [kind], 5, 60)).map((job) => job.id)).toEqual([id])
    expect(await keysOf()).toEqual(['sees:1 running'])
  })

  test('behind one that runs, or is over, another is queued, and one for all who ask meanwhile', async () => {
    const queue = createJobQueue(t.db)
    const first = await ask(queue, 'sees:2')
    await queue.claim('worker', [kind], 5, 60)
    // without the word nothing is queued, which is right for a push that is told twice
    expect(await queue.enqueue({ kind, payload: {}, orgId: ORG_A.id, dedupeKey: 'sees:2' })).toBe(first)
    const second = await ask(queue, 'sees:2')
    expect([await ask(queue, 'sees:2'), await ask(queue, 'sees:2')]).toEqual([second, second])
    expect(await keysOf()).toEqual(['sees:2 running', 'sees:2:2 queued'])
    await queue.complete(first, 'worker')
    expect((await queue.claim('worker', [kind], 5, 60)).map((job) => job.id)).toEqual([second])
    await queue.complete(second, 'worker')
    await ask(queue, 'sees:2')
    expect(await keysOf()).toEqual(['sees:2 done', 'sees:2:2 done', 'sees:2:3 queued'])
  })

  test('one that failed and is tried again reads anew, so it is the same one', async () => {
    const queue = createJobQueue(t.db)
    const id = await ask(queue, 'sees:3')
    await queue.claim('worker', [kind], 5, 60)
    await queue.fail(id, 'worker', new Error('later'))
    expect(await ask(queue, 'sees:3')).toBe(id)
    expect(await keysOf()).toEqual(['sees:3 failed'])
  })

  test('one that a worker takes at this moment does not count, and is not waited for', async () => {
    const queue = createJobQueue(t.db)
    const id = await ask(queue, 'sees:4')
    await t.admin.begin(async (worker) => {
      await worker`select id from jobs where id = ${id} for update`
      expect(await ask(queue, 'sees:4')).not.toBe(id)
    })
    expect(await keysOf()).toEqual(['sees:4 queued', 'sees:4:2 queued'])
  })

  test('of many who ask at the same time while one runs, all have the same next one', async () => {
    const queue = createJobQueue(t.db)
    await ask(queue, 'sees:5')
    await queue.claim('worker', [kind], 5, 60)
    await Promise.all(Array.from({ length: 12 }, () => ask(queue, 'sees:5')))
    expect(await keysOf()).toEqual(['sees:5 running', 'sees:5:2 queued'])
  })
})

describe('schedules', () => {
  test('two workers polling in the same minute enqueue one job; the next minute adds one more', async () => {
    const q1 = createJobQueue(t.db)
    const q2 = createJobQueue(await anotherDb())
    for (const q of [q1, q2]) q.schedule({ kind: 'test.tick', everySeconds: 60, payload: { from: 'schedule' } })
    const minute = Math.floor(Date.now() / 60_000) * 60_000
    const now = new Date(minute + 5_000)
    await Promise.all([q1.enqueueDue(now), q2.enqueueDue(now), q1.enqueueDue(new Date(minute + 30_000)), q2.enqueueDue(new Date(minute + 59_000))])
    const rows = await t.admin`select dedupe_key, payload from jobs where kind = 'test.tick'`
    expect(rows as unknown).toEqual([{ dedupe_key: scheduleKey('test.tick', 60, now.getTime()), payload: { from: 'schedule' } }])
    await Promise.all([q1.enqueueDue(new Date(minute + 60_000)), q2.enqueueDue(new Date(minute + 61_000))])
    expect((await t.admin`select count(*)::int as n from jobs where kind = 'test.tick'`) as unknown).toEqual([{ n: 2 }])
  })
})

describe('retention', () => {
  test('deleteFinished removes done and dead jobs finished before the cut-off and keeps the rest (fake clock)', async () => {
    const queue = createJobQueue(t.db)
    const mk = async (status: string, finishedDaysAgo: number | null) => {
      const id = await queue.enqueue({ kind: 'test.retention', payload: {} })
      await t.admin`update jobs set status = ${status}, finished_at = case when ${finishedDaysAgo}::int is null then null else now() - make_interval(days => ${finishedDaysAgo}::int) end where id = ${id}`
      return id
    }
    const oldDone = await mk('done', 8)
    const oldDead = await mk('dead', 30)
    const newDone = await mk('done', 6)
    const newDead = await mk('dead', 1)
    const queued = await mk('queued', null)
    const oldFailed = await mk('failed', 9) // waiting for a retry: never deleted
    const cutOff = new Date(Date.now() - 7 * 86_400_000)
    expect(await queue.deleteFinished(cutOff)).toBe(2)
    for (const id of [oldDone, oldDead]) expect(await jobRow(id)).toBeUndefined()
    for (const id of [newDone, newDead, queued, oldFailed]) expect(await jobRow(id)).toBeDefined()
    expect(await queue.deleteFinished(cutOff)).toBe(0)
  })

  test('deleteFinished lets go earlier of what the clock queues all the time and went well (#2305)', async () => {
    const queue = createJobQueue(t.db)
    const mk = async (kind: string, status: string, hoursAgo: number, dedupeKey?: string) => {
      const id = await queue.enqueue({ kind, payload: {}, dedupeKey })
      await t.admin`update jobs set status = ${status}, finished_at = now() - make_interval(hours => ${hoursAgo}::int) where id = ${id}`
      return id
    }
    const went = await mk('test.often', 'done', 30, 'schedule:test.often:1')
    const kept = await Promise.all([
      mk('test.often', 'done', 20, 'schedule:test.often:2'),
      mk('test.often', 'dead', 30, 'schedule:test.often:3'),
      // Asked for by somebody, and one of a kind that is not due again yet: without its row the clock would queue it a second time
      mk('test.often', 'done', 30),
      mk('test.weekly', 'done', 30, 'schedule:test.weekly:1'),
    ])
    const before = (hours: number) => new Date(Date.now() - hours * 3_600_000)
    expect(await queue.deleteFinished(before(7 * 24), { kinds: ['test.often'], before: before(24) })).toBe(1)
    expect(await jobRow(went)).toBeUndefined()
    for (const id of kept) expect(await jobRow(id)).toBeDefined()
  })
})
