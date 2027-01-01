/**
 * USE-6 (#2470): the database of the platform goes away while watched numbers are looked at, or its line breaks right at the end of a transaction, so that what was written is not heard. Two copies of
 * the service look beside each other. Afterwards each fall was told once. A program that is killed: killed.integration.ts.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { createDb, type OrgTx } from '@nexgile/db'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import type { DataEnv } from '../../../data-connections/env.ts'
import { LOOK_JOB, lookAtNumber, numbersDue } from '../clock.ts'
import { dayOf, SEVEN, type WatchedWorld, watchedWorld } from './watched-world.ts'

/** `AWAY_SECONDS=30` for the long run. */
const AWAY_SECONDS = Number(process.env.AWAY_SECONDS ?? 3)
const MINUTE = 60_000

let m: WatchedWorld
let line: ReturnType<typeof startTcpProxy>
type Db = Awaited<ReturnType<typeof createDb>>
let dbs: [Db, Db]
let copies: [DataEnv, DataEnv]
beforeAll(async () => {
  m = await watchedWorld()
  const url = new URL(m.x.w.t.url)
  line = startTcpProxy({ host: url.hostname, port: Number(url.port) })
  url.port = String(line.port)
  const open = () => createDb({ url: url.toString(), env: 'test', poolMax: 4, acquireTimeoutMs: 1_000, statementTimeoutMs: 5_000 })
  dbs = [await open(), await open()]
  copies = [{ ...m.x.env, db: dbs[0] }, { ...m.x.env, db: dbs[1] }]
}, 180_000)
afterAll(async () => { await Promise.all(dbs?.map((db) => db.close()) ?? []); line?.stop(); await m?.close() }, 60_000)
beforeEach(() => m.clear())

/** What the workers of this copy do, each job once. What fails is there again some minutes later, as the queue and the clock have it. */
async function works(env: DataEnv): Promise<string[]> {
  const said: string[] = []
  const tries = async (what: () => Promise<unknown>) => said.push(String(await what().catch((error: Error) => error.constructor.name)))
  await tries(async () => `due ${(await numbersDue(env)).due}`)
  const jobs = (await m.sql`update jobs set status = 'done', finished_at = now() where kind = ${LOOK_JOB} and status = 'queued' returning payload`) as unknown as Array<{ payload: { lookId: string } }>
  for (const { payload } of jobs) await tries(() => lookAtNumber(env, m.x.A, payload.lookId, new AbortController().signal))
  return said
}
/** The line breaks right at the end of the first transaction of this name. */
const breaksAt = (db: Db, name: string, lost: 'answer' | 'question'): Db => {
  let isLost = false
  const call = <R>(given: string | undefined, go: () => R): R => { if (given === name && !isLost) { isLost = true; line.loseCommit(lost) } return go() }
  return Object.assign(Object.create(db) as Db, {
    withOrg: <T>(orgId: string, work: (tx: OrgTx) => Promise<T>, options?: Parameters<Db['withOrg']>[2]): Promise<T> => call(options?.name, () => db.withOrg(orgId, work, options)),
  })
}
const once = async (watchId: string): Promise<void> => {
  expect((await m.told()).map(({ type, payload }) => [type, payload.watchId, payload.value])).toEqual([['company_map.number_told', watchId, '50']])
  expect(await m.states(watchId)).toEqual(['told'])
  expect((await m.audits()).filter(({ action, details }) => action === 'company_map.watch_told' && details.watch === watchId)).toHaveLength(1)
  expect([...(await m.sql`select id from email_outbox where template = 'company_map.number_told'`)]).toHaveLength(1)
}

test(`the database is away for ${AWAY_SECONDS} seconds while a source is asked, and one of two copies does not come back: the other one tells it once`, async () => {
  const one = await m.watch()
  await m.day(dayOf(SEVEN, -1), 20, 10)
  await m.to(SEVEN)
  await numbersDue(copies[0])
  const [job] = (await m.sql`update jobs set status = 'done', finished_at = now() where kind = ${LOOK_JOB} returning payload`) as unknown as Array<{ payload: { lookId: string } }>
  // the source answers only when the database is gone
  await m.erpShop.admin.query('begin')
  await m.erpShop.admin.query('lock table sales.deliveries in access exclusive mode')
  const stops = new AbortController()
  const first = lookAtNumber(copies[0], m.x.A, job!.payload.lookId, stops.signal).then(String, (error: Error) => error.constructor.name)
  for (let n = 0; n < 200 && !((await m.sql`select 1 from data_questions where state = 'running'`) as unknown as unknown[]).length; n++) await Bun.sleep(25)
  line.down()
  await m.erpShop.admin.query('commit')
  const begun = performance.now()
  // the other copy finds no database, and says so at once
  expect(await numbersDue(copies[1]).then(() => 'found it', (error: Error) => error.constructor.name)).toBe('DbUnavailableError')
  await Bun.sleep(Math.max(0, AWAY_SECONDS * 1_000 - (performance.now() - begun)))
  expect(await m.told()).toEqual([])
  stops.abort(new Error('the service ends'))
  line.up()
  await first
  // it is held for some minutes, and then it is there for everybody
  await m.to(SEVEN, MINUTE)
  await works(copies[1])
  await m.to(SEVEN, 7 * MINUTE)
  await m.sql`update data_questions set seen_at = seen_at - interval '5 minutes' where state = 'running'`
  await works(copies[1])
  await once(one.id)
}, 60_000 + AWAY_SECONDS * 1_000)

test.each(['company_map.numbers_due', 'company_map.numbers_take', 'company_map.numbers_end'].flatMap((name) => (['answer', 'question'] as const).map((lost) => [name, lost] as const)))('the line breaks at the end of `%s`, and the %s is lost: it is told once', async (name, lost) => {
  const one = await m.watch()
  await m.day(dayOf(SEVEN, -1), 20, 10)
  await m.to(SEVEN)
  const said = await works({ ...copies[0], db: breaksAt(dbs[0], name, lost) })
  // it did break, and this try was lost
  expect(said).toContain('DbUnavailableError')
  for (const minutes of [1, 7, 8]) { await m.to(SEVEN, minutes * MINUTE); await works(copies[minutes % 2]!) }
  await once(one.id)
}, 60_000)
