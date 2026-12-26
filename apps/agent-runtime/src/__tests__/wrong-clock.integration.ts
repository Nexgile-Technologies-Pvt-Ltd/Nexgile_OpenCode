/** The machine of one Runtime has a wrong clock while cases are open: no case ends for it (#1690). */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { type OutsideOfBookings, startOutsideOfBookings } from './agent-things.ts'
import { call } from './callers.ts'
import { machineIsAhead, trueNow } from '@nexgile/agent-runtime/testing'
import { type OpenCases, openCases } from './open-cases.ts'
import { settingsError } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const DAY = 24 * 3_600_000

let outside: OutsideOfBookings
let cases: OpenCases
beforeAll(() => {
  outside = startOutsideOfBookings()
})
afterAll(() => outside.stop())
beforeEach(async () => {
  cases = await openCases(outside)
})
afterEach(async () => {
  machineIsAhead(0)
  await cases.drop()
})

test.each([['ahead', 40], ['behind', -40]])('a Runtime begins on a machine that is 40 days %s: it says both times and changes nothing, and with the right clock every case goes on', async (_words, days) => {
  await cases.program.stop()
  const before = await cases.rows()
  machineIsAhead(days * DAY)
  const said = await settingsError(cases.start((text) => text.replace('name: Sales', 'name: Shops')))
  const [machine, database] = /^SettingsError: clock: it is (\S+) on this machine and (\S+) in its database/.exec(said)!.slice(1).map((time) => Date.parse(time)) as [number, number]
  expect(Math.round((machine - database) / DAY)).toBe(days)
  expect(Math.abs(database - trueNow().getTime())).toBeLessThan(10_000)
  expect(await cases.rows()).toEqual(before)

  machineIsAhead(0)
  await cases.start()
  await cases.goOn()
})

test('the clock jumps by 40 days while the Runtime works: no deadline is over for it, people work on, and what begins has the true time', async () => {
  const { t, program, otto } = cases
  const windowOf = async () => (await program.runtime.ledger.used('sales', { counter: 'refunds', per: 'day', timeZone: 'UTC' })).window.key
  for (const days of [40, -40]) {
    const day = await windowOf()
    machineIsAhead(days * DAY)
    // each wait looks at the clock every second
    await Bun.sleep(3_000)
    expect(await cases.states()).toEqual({ person: 'waiting', system: 'running', model: 'running' })
    expect((await t.owner`select state from approvals`).map(({ state }: { state: string }) => state)).toEqual(['open'])
    // the limit of a day counts in the day of the database
    expect(await windowOf()).toBe(day)
    const { status, body } = await call(program, otto, 'POST', '/api/v1/areas/sales/workflows/look/runs', { input: { invoiceId: `INV-${days}` } })
    expect(status).toBe(201)
    await until('the new one is done', async () => (await t.owner`select state from runs where id = ${body.runId}`)[0].state === 'done')
    const [row] = await t.owner`select started_at, ended_at from runs where id = ${body.runId}`
    // what was read has the time of what was done, else nobody knows which came first
    const [seen] = await t.owner`select at from observations where run_id = ${body.runId}`
    for (const at of [row.started_at, row.ended_at, seen.at]) expect(Math.abs(at.getTime() - trueNow().getTime())).toBeLessThan(20_000)
    machineIsAhead(0)
  }
  await cases.goOn()
})
