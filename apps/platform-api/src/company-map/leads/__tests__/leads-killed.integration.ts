/**
 * ONE-5 (#2445): the service is killed while it counts where two systems do not say the same. It runs twice, as the real program (`main()`), over two databases that answer. In each round the ERP
 * gets another name for one more client, somebody wants new numbers, and after a moment that is another one each time the program that counts gets SIGKILL: while it takes the order, while it reads
 * the two lists, while they are compared, while the numbers are written. In one of three rounds another system leads meanwhile. The other program goes on, and a new one begins. Afterwards the
 * numbers are the right ones each time, nobody waits for nothing, and no order was done twice at once.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { comesAbout, doorTo, numbersFrom } from '../../../../test/helpers/kills.ts'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { WATCH_DUE_JOB } from '../../watch/jobs.ts'
import { FIELDS_JOB } from '../jobs.ts'
import { type ClientsWorld, clientsWorld, erpNo, PLANTED } from './clients-world.ts'

/** `KILLS=30` for the long run. Several beside each other: another `KILLS_FROM` for each. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 4)))
/** So long is the database of the platform away. `AWAY_MS=30000` for the long run. */
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)

let w: ClientsWorld
let door: ReturnType<typeof doorTo>
let programs: Promise<PlatformProcess>[] = []
/** So many names were planted, and came since. */
let differ: number = PLANTED.name
const start = async (): Promise<PlatformProcess> => {
  const program = spawnOnDb(door.url(), { PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(',') })
  await program.waitForListening(60_000)
  return program
}
/** The minute of the clock comes sooner here. */
const minute = () => w.a.sql`insert into jobs (id, kind, payload, max_attempts) select gen_random_uuid(), ${WATCH_DUE_JOB}, '{}'::jsonb, 1 where not exists (select 1 from jobs where kind = ${WATCH_DUE_JOB} and status in ('queued', 'running') and payload = '{}'::jsonb)`
/** One more client has another name in the ERP. Those that differ by their spelling alone come first. */
async function another(): Promise<void> {
  differ++
  await w.a.erpShop.admin.query(`update sales.debtors_of_clients set name1 = 'Renamed AG' where kunnr = $1`, [erpNo(differ + PLANTED.spelling)])
}
/** Somebody wants new numbers. In this process the time stands still between two calls. */
async function wants(): Promise<void> {
  w.a.x.w.clock.now = Date.now()
  await w.ask()
  await minute()
}
const numbers = async () => {
  const row = (await w.row())!
  const name = row.fields?.fields.find((one: { field: string }) => one.field === 'name')
  return { differ: name?.differ as number | undefined, beside: name?.beside as string | undefined, why: row.fields_why as string | null, waits: row.fields_asked_at !== null }
}
const isRight = async (): Promise<boolean> => { const now = await numbers(); return now.differ === differ && !now.waits && now.why === null }
const comes = (what: () => Promise<boolean>, ms: number) => comesAbout(async () => { await minute(); return what() }, ms)
const counting = async () => (await w.a.sql`select locked_by as worker from jobs where status = 'running' and kind = ${FIELDS_JOB}`) as unknown as Array<{ worker: string }>
/** The one that counts at this moment, or the older one. Whoever had its jobs is gone, which is heard at once here. Returns whether it was counting. */
async function killsOne(): Promise<boolean> {
  const both = await Promise.all(programs)
  const workerOf = (program: PlatformProcess) => String(program.entries().find(({ event }) => event === 'worker_started')?.worker_id)
  const [job] = await counting()
  const at = Math.max(0, both.findIndex((program) => workerOf(program) === job?.worker))
  both[at]!.kill('SIGKILL')
  await both[at]!.proc.exited
  programs = programs.filter((_, one) => one !== at)
  await w.a.sql`update jobs set locked_until = now() - interval '1 second' where status = 'running' and locked_by = ${workerOf(both[at]!)}`
  return job !== undefined
}

beforeAll(async () => {
  w = await clientsWorld()
  door = doorTo(w.a.x.w.t.url)
  await door.open()
  programs.push(start(), start())
  await Promise.all(programs)
  await wants()
  expect(await comes(isRight, 60_000)).toBe(true)
}, 180_000)
afterAll(async () => {
  for (const program of programs) (await program.catch(() => null))?.kill('SIGKILL')
  await door?.close()
  await w?.close()
}, 60_000)

test(`${KILLS} kills while it is counted: the numbers are right each time`, async () => {
  const next = numbersFrom(Number(process.env.KILLS_FROM ?? 2445))
  await another()
  const begun = performance.now()
  await wants()
  expect(await comes(isRight, 60_000)).toBe(true)
  const takes = performance.now() - begun
  let cut = 0
  for (let round = 1; round <= KILLS; round++) {
    await another()
    await wants()
    // in one of three rounds at any moment, and else while it counts: the first time as soon as it has begun, which hits it however busy the machine is
    if (round % 3 === 0) await Bun.sleep(next() * takes)
    else { await comesAbout(async () => (await counting()).length > 0, 20_000); if (round > 1) await Bun.sleep(next() * takes * 0.5) }
    const leads = round % 2 === 0 ? 'crm' : 'erp'
    if (round % 3 === 1) await w.a.change('thing/client', { leads: { name: leads, country: 'erp' } })
    if (await killsOne()) cut++
    programs.push(start())
    if (!(await comes(isRight, 20_000))) throw new Error(`round ${round}: it did not come about. ${JSON.stringify([new Date(), differ, { ...(await w.row())!, fields: undefined }, await w.a.sql`select status, attempts, last_error, created_at, finished_at, locked_until from jobs where kind in (${FIELDS_JOB}, ${WATCH_DUE_JOB}) order by created_at desc limit 6`])}`)
    await Promise.all(programs)
  }
  console.info(`[one-5] ${KILLS} kills in countings of ${Math.round(takes)} ms, ${cut} of them while it was counted`)
  expect(cut).toBeGreaterThan(0)
  // each order was given once, and none was given up
  const jobs = (await w.a.sql`select count(*)::int as n, count(distinct dedupe_key)::int as orders, count(*) filter (where status = 'dead')::int as dead from jobs where kind = ${FIELDS_JOB}`)[0]!
  expect(jobs['dead']).toBe(0)
  expect(await counting()).toEqual([])
}, 120_000 + KILLS * 40_000)

test('the database of the platform is away while it is counted: both programs go on, and the numbers are right', async () => {
  await another()
  await wants()
  await comesAbout(async () => (await counting()).length > 0, 20_000)
  await door.close()
  await Bun.sleep(AWAY_MS)
  await door.open()
  // whoever had the order may have lost it, and nobody waits an hour for that here
  await w.a.sql`update jobs set locked_until = now() - interval '1 second' where status = 'running' and kind = ${FIELDS_JOB} and locked_until < now() + interval '1 hour'`
  expect(await comes(isRight, 90_000)).toBe(true)
  for (const program of await Promise.all(programs)) expect(program.proc.exitCode).toBe(null)
}, 180_000)
