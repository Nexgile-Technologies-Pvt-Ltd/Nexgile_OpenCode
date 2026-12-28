/**
 * Schedules (FLW-1, #2062) with the real program as processes of its own: two of them make up for what was missed, fall fifty times at any place, and their
 * database goes away. Each planned time has one run and one line in the history, whoever wrote it.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { FallingPrograms, untilSame } from './falling-programs.ts'
import { activate } from './orders.ts'
import { killAll } from './own-process.ts'
import { nightly } from './schedule-things.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(240_000)

const MINUTE = 60_000
/** By the hour, so that no time comes by itself while this works. Two start at once, and one waits for its last run. */
const OWN = { startnow: 'start', startall: 'start', waitings: 'wait' } as const
const nameOf = (name: string) => `nights.returns._${name}`

let t: TestInstallation
let line: Proxy
let text = ''
beforeAll(async () => {
  const lines = Object.entries(OWN).map(([name, how]) => `      nights_returns__${name}: { title: ${name}, at: ["*/10 * * * *"], timeZone: Asia/Kolkata, whileRunning: ${how}, catchUp: { all: 100 }, case: each_time, input: { order: { time: moment } } }\n`)
  t = await createInstallation((own) => (text = `${withFeatures('schedules')(own).replace(/^( {2}finance:\n)/m, `$1    schedules:\n${lines.join('')}`)}network: { noProxy: [127.0.0.1] }\n`))
  const program = await t.start()
  await activate(program, nightly({ cron: '0 0 1 1 *' }), 'finance', 'nights')
  await program.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
}, 60_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
})

const TEN = 10 * MINUTE
/** The last `count` times that are over, the oldest first. Asks again when a new one comes. */
const timesBefore = (count: number, now: number): string[] => Array.from({ length: count }, (_, n) => new Date((Math.floor(now / TEN) - count + 1 + n) * TEN).toISOString())
const missSince = (first: string) => t.owner`update triggers set next_at = ${new Date(first)} where area_id = 'finance' and id = any(array(select jsonb_array_elements_text(${JSON.stringify(Object.keys(OWN).map(nameOf))}::text::jsonb)))`
const lines = async (name: string): Promise<string[]> => ((await t.owner`select planned_at, outcome from schedule_starts where trigger_id = ${nameOf(name)} order by planned_at`) as Array<{ planned_at: Date; outcome: string }>).map((row) => `${row.planned_at.toISOString()} ${row.outcome}`)
const runs = async (name: string): Promise<string[]> => ((await t.owner`select c.key, r.state from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.started_by = ${nameOf(name)} order by c.key`) as Array<{ key: string; state: string }>).map(({ key, state }) => `${key} ${state}`)
/** Not at the end of ten minutes: a time that comes in the middle would be one more. */
async function quiet(): Promise<number> {
  const left = TEN - (Date.now() % TEN)
  if (left < 200_000) await Bun.sleep(left + 1000)
  return Date.now()
}

test('programs that fall fifty times start each of 180 missed times once', async () => {
  const falling = new FallingPrograms(() => t, () => text)
  const planned = timesBefore(60, await quiet())
  await missSince(planned[0]!)
  const falls = await falling.while(Object.keys(OWN).map((name) => untilSame(name, async () => (await lines(name)).length, 60, 200_000)), 50)
  expect(falls).toBeGreaterThanOrEqual(50)
  // the last two stay, and take the runs of those that fell
  for (const name of Object.keys(OWN)) await untilSame(name, async () => (await runs(name)).filter((run) => run.endsWith(' done')).length, 60, 120_000)
  for (const name of Object.keys(OWN)) {
    expect(await runs(name)).toEqual(planned.map((at) => `${name} ${at} done`))
    expect(await lines(name)).toEqual(planned.map((at) => `${at} started`))
  }
  expect((await t.owner`select code, about from troubles where code like 'schedule.%' or code like 'start.%'`) as unknown[]).toEqual([])
  killAll()
}, 480_000)

test('the database is away for 30 seconds while a hundred times are made up for, of which sixty had their run before: nothing is lost, and nothing comes twice', async () => {
  const falling = new FallingPrograms(() => t, () => text)
  const programs = [await falling.start(), await falling.start()]
  const planned = timesBefore(100, await quiet())
  await missSince(planned[0]!)
  await Bun.sleep(1500)
  await line.fault('not_reachable')
  const between = (await runs('startall')).length
  await Bun.sleep(30_000)
  await line.fault('none')
  for (const name of Object.keys(OWN)) await untilSame(name, async () => (await runs(name)).filter((run) => run.endsWith(' done')).length, 100, 120_000)
  console.log(`${between} of 100 were there when the database went away`)
  for (const name of Object.keys(OWN)) {
    expect(await runs(name)).toEqual(planned.map((at) => `${name} ${at} done`))
    expect(await lines(name)).toEqual(planned.map((at) => `${at} started`))
  }
  for (const program of programs) await falling.end(program, 'SIGTERM')
}, 300_000)
