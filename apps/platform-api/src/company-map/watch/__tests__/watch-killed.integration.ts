/**
 * CMP-8 (#2440): the service is killed while it sees that a source changed. It runs twice, as the real program (`main()`), over two databases that answer. In each round the owner of the ERP renames
 * a column and writes half of the numbers of the customers in another way, or puts both back, and somebody has the source read again. After a moment that is another one each time the one that is at it gets SIGKILL:
 * while the tables are read, while they are compared, while the keys are counted. The other one goes on, and a new one begins. Afterwards each entry was stopped once, whoever is responsible heard
 * of it once, and nothing is lost.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { CompanyMapAnswerChanges } from '@nexgile/platform-client'
import { comesAbout, numbersFrom } from '../../../../test/helpers/kills.ts'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { WATCH_DUE_JOB } from '../jobs.ts'
import { inErp, NUMBERS, type PartnersWorld, partnersWorld } from './partners-world.ts'

/** `KILLS=30` for the long run. Several beside each other: another `KILLS_FROM` for each. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 4)))
/** So many objects rest on a table of their own there, so that a look at it takes its time. */
const OBJECTS = 40
const WHOLE = NUMBERS.slice(11).map(inErp)
const BROKEN = NUMBERS.slice(11).map((number, at) => (at % 2 === 0 ? inErp(number) : `K-${number}`))

let x: PartnersWorld
let at: Awaited<ReturnType<PartnersWorld['customers']>>
let names: string[] = []
let programs: Promise<PlatformProcess>[] = []
const start = async (): Promise<PlatformProcess> => {
  const program = spawnOnDb(x.w.t.url, { PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(',') })
  await program.waitForListening(60_000)
  return program
}
/** In this process the time stands still between two calls. */
const sync = () => { x.w.clock.now = Date.now() }
const states = async (): Promise<Map<string, string>> => new Map(((await x.sql`select kind || '/' || entry_id as name, state from company_map_entries where org_id = ${x.A}`) as Array<{ name: string; state: string }>).map(({ name, state }) => [name, state]))
const findings = async () => (await x.sql`select kind || '/' || entry_id as name, state from company_map_watched where org_id = ${x.A} and source = ${at.key.erp} and state is not null`) as Array<{ name: string; state: string }>
interface Done { outdated: number; twice: number; messages: number; versions: number }
/** What was done since a moment, as the audit log, the messages and the versions say it. */
async function done(since: Date): Promise<Done> {
  const [row] = await x.sql`
    select (select count(*)::int from audit_events where org_id = ${x.A} and action = 'company_map.entry_outdated' and occurred_at > ${since}) as outdated,
      (select count(*)::int from (select 1 from audit_events where org_id = ${x.A} and action = 'company_map.entry_outdated' and occurred_at > ${since} group by details->>'entry' having count(*) > 1) t) as twice,
      (select count(*)::int from notifications where org_id = ${x.A} and type = 'company_map.source_changed' and created_at > ${since}) as messages,
      (select version from company_maps where org_id = ${x.A})::int as versions`
  return { ...(row as Done) }
}
/** The minute of the clock comes sooner here, and the time that a count gives a check of the database is over at once. */
const minute = async () => {
  await x.sql`update company_map_key_counts set next_at = now() where org_id = ${x.A} and next_at between now() and now() + interval '1 minute'`
  await x.sql`insert into jobs (id, kind, payload, max_attempts) select gen_random_uuid(), ${WATCH_DUE_JOB}, '{}'::jsonb, 1 where not exists (select 1 from jobs where kind = ${WATCH_DUE_JOB} and status in ('queued', 'running') and run_at <= now())`
}
const comes = (what: () => Promise<boolean>, ms: number) => comesAbout(async () => { await minute(); return what() }, ms)
const isBroken = async (): Promise<boolean> => { const all = await states(); return names.every((name) => all.get(name) === 'outdated') }
/** Everything that was stopped can be used again. */
const isBack = async (): Promise<boolean> => { const all = new Map((await findings()).map(({ name, state }) => [name, state])); return names.every((name) => all.get(name) === 'back') }

async function change(to: 'broken' | 'whole'): Promise<void> {
  await x.shops.erp.admin.query(`alter table sales.branches rename column ${to === 'broken' ? 'city to town' : 'town to city'}`)
  await at.fill('erp', to === 'broken' ? BROKEN : WHOLE)
  sync()
  await x.call(x.P.admin, 'POST', `/source-changes/${at.key.erp}/look`, {})
}
const workerOf = (program: PlatformProcess): string => String(program.entries().find(({ event }) => event === 'worker_started')?.worker_id)
/** The one that has the work at this moment, or the older one. Its jobs are free when nobody has heard of it for a while: that while is over at once here. */
async function killsOne(): Promise<void> {
  const both = await Promise.all(programs)
  const [job] = (await x.sql`select locked_by as worker from jobs where status = 'running' and kind in ('data.check', 'company_map.watch_due', 'company_map.count_keys') order by run_at limit 1`) as Array<{ worker: string }>
  const of = Math.max(0, both.findIndex((program) => workerOf(program) === job?.worker))
  const killed = both[of]!
  killed.kill('SIGKILL')
  await killed.proc.exited
  programs = programs.filter((_, one) => one !== of)
  await x.sql`update jobs set locked_until = now() - interval '1 second' where status = 'running' and locked_by = ${workerOf(killed)}`
}

beforeAll(async () => {
  x = await partnersWorld()
  sync()
  const { admin, reader } = x.shops.erp
  await admin.query(`create table sales.branches (no text primary key, city text); grant select on sales.branches to ${reader}`)
  at = await x.customers()
  const object = (n: number) => ({
    id: `branch-${n}`, title: `Branch ${n}`, table: 'sales.branches', key: ['no'], source: { kind: 'database', ref: at.key.erp, place: 'sales.branches' },
    questions: { connection: at.key.erp, rows: [{ who: 'role:sales', all: true }] }, fields: { no: { type: 'string', title: 'Number', agents_may: ['show'] }, city: { type: 'string', title: 'City', agents_may: ['show'] } },
  })
  for (let n = 0; n < OBJECTS; n++) await x.approved('object', object(n))
  // the thing falls because of its keys, and the objects because of a column that the thing does not need
  names = [at.name, ...Array.from({ length: OBJECTS }, (_, n) => `object/branch-${n}`)]
  programs.push(start(), start())
  await Promise.all(programs)
  sync()
  await x.call(x.P.admin, 'POST', `/source-changes/${at.key.erp}/look`, {})
  // the keys are counted once while everything is right
  expect(await comes(async () => (await at.row())?.pairs != null, 60_000)).toBe(true)
}, 180_000)
afterAll(async () => {
  for (const program of programs) (await program.catch(() => null))?.kill('SIGKILL')
  await x?.close()
}, 60_000)

test(`${KILLS} kills while a source is seen to have changed: every entry stops once, is told of once, and comes back`, async () => {
  const next = numbersFrom(Number(process.env.KILLS_FROM ?? 2440))
  /** One change of the ERP and the way back. `kill`: after which moment of each of the two. */
  async function round(kill: ((takes: number) => number) | null, takes: [number, number]): Promise<{ did: Done; took: [number, number] }> {
    const since = new Date(Date.now() - 1)
    const before = await done(since)
    const took: [number, number] = [0, 0]
    for (const [half, to, isOver] of [[0, 'broken', isBroken], [1, 'whole', isBack]] as const) {
      const begun = performance.now()
      await change(to)
      if (kill) {
        await minute()
        await Bun.sleep(kill(takes[half]))
        await killsOne()
        programs.push(start())
      }
      if (!(await comes(isOver, 60_000))) throw new Error(`${to}: it did not come about. ${JSON.stringify([(await findings()).slice(0, 4), await at.row(), await x.sql`select to_jsonb(q) - 'statement' as q from data_questions q order by asked_at desc limit 6`, await x.sql`select kind, status, attempts, last_error from jobs where status <> 'done'`])}`)
      took[half] = performance.now() - begun
    }
    const after = await done(since)
    // one press brings all of them back, with the approval that they had
    sync()
    const now = (await at.changes())!
    expect(now.changes.every(({ state }) => state === 'back')).toBe(true)
    const answers: CompanyMapAnswerChanges['answers'] = now.changes.map(({ id }) => ({ id, is: 'again' }))
    await x.call(x.P.admin, 'POST', `/source-changes/${at.key.erp}`, { mark: now.mark, answers })
    const all = await states()
    expect(names.filter((name) => all.get(name) !== 'approved')).toEqual([])
    await Promise.all(programs)
    return { did: { ...after, versions: after.versions - before.versions }, took }
  }
  const calm = await round(null, [0, 0])
  expect(calm.did).toMatchObject({ outdated: names.length, twice: 0 })
  const all: Done[] = []
  for (let n = 0; n < KILLS; n++) all.push((await round((takes) => next() * takes, calm.took)).did)
  console.info(`[cmp-8] ${KILLS * 2} kills in looks of ${calm.took.map(Math.round).join(' and ')} ms at ${names.length} entries. Without one: ${JSON.stringify(calm.did)}`)
  // nothing twice and nothing lost: each entry stopped once in each round, and nobody heard of it more often than without a kill
  for (const did of all) {
    expect({ outdated: did.outdated, twice: did.twice }).toEqual({ outdated: names.length, twice: 0 })
    expect(did.messages).toBeLessThanOrEqual(calm.did.messages)
    expect(did.messages).toBeGreaterThan(0)
  }
  // one whose program was killed each time ends, and the clock orders the next one. Nothing else may end a job
  expect([...(await x.sql`select kind, last_error from jobs where kind in ('company_map.watch_due', 'company_map.count_keys', 'data.check') and status = 'dead' and last_error <> 'the worker stopped while running the last attempt'`)]).toEqual([])
}, 120_000 + KILLS * 60_000)
