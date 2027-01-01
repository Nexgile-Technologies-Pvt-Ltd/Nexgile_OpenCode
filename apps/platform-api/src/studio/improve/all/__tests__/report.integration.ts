/** What became of the findings, month by month (EVA-8, all/report.ts, all/costs.ts). Needs TEST_DATABASE_URL. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { StudioFindingsReport } from '@nexgile/platform-client'
import type { Person } from '../../../../../test/helpers/two-orgs.ts'
import { REAL_AREA } from '../../../runtimes/__tests__/made-up-runtime.ts'
import { DAY_MS, findingsWorld, type FindingsWorld, PACKAGE } from '../../__tests__/findings-world.ts'
import { countByHand } from '../costs.ts'

let w: FindingsWorld
const db = () => w.j.m.w.t.admin
beforeAll(async () => void (w = await findingsWorld('findingsreport')), 180_000)
afterAll(async () => w?.close())
beforeEach(async () => {
  for (const table of ['studio_findings', 'studio_wrong_looks', 'studio_improvements', 'studio_look_costs', 'studio_watch_months', 'studio_runtime_agent_numbers']) await db().unsafe(`delete from ${table}`)
  await w.anew()
})

const refunds = { agent: 'refunds' }
const report = async (query = '', who: Person = w.A.viewer): Promise<StudioFindingsReport> => StudioFindingsReport.parse(await w.j.ok(who, 'GET', `/findings/report${query && `?${query}`}`))
const month = (at = w.j.m.w.clock.now): string => new Date(at).toISOString().slice(0, 7)
/** What the Runtime told of the runs of the agent: 10 on each of these days, for 5 cents each. */
async function runsFor(from: number, to: number): Promise<void> {
  for (let day = from; day <= to; day++) {
    await db()`
      insert into studio_runtime_agent_numbers (org_id, runtime_id, area, package, agent, day, runs, failed, cost_usd, told_at)
      values (${w.org}, ${w.runtime.id}, ${REAL_AREA.id}, ${PACKAGE}, 'refunds', ${new Date(w.j.m.w.clock.now + day * DAY_MS).toISOString().slice(0, 10)}, 10, 0, 0.5, now())`
  }
}

test('nothing yet: every month is there with nothing in it', async () => {
  const { months, sums, open, late, from, to } = await report('months=3')
  expect([months.length, to, from === months[0]!.month, months.at(-1)!.month]).toEqual([3, month(), true, month()])
  expect(sums).toEqual({ found: 0, critical: 0, repaired: 0, back: 0, days: null, lookUsd: '0', avoided: 0, avoidedUsd: null })
  expect([open, late]).toEqual([{ critical: 0, high: 0, medium: 0, low: 0 }, 0])
})

test('found, repaired, how long it took, what the looks cost, and about how many runs did not go wrong since', async () => {
  // 6 times on two days, today is the second one
  await w.look([w.group('One', [2, 4], refunds), w.group('Two', [1], refunds, { worst: 'critical' })])
  await w.after(3 * DAY_MS)
  await w.say((await w.finding('One')).finding.id, { state: 'repaired' })
  // said twice: the first one counts
  await w.say((await w.finding('One')).finding.id, { state: 'repaired' })
  await w.after(7 * DAY_MS)
  await runsFor(-13, 0)
  await w.look([], { runs: Array.from({ length: 14 }, (_, day) => ({ agent: 'refunds', day: new Date(w.j.m.w.clock.now - day * DAY_MS).toISOString().slice(0, 10), runs: 10 })) })
  const { sums, open, months } = await report()
  // before: 6 of 50 runs on five days. Since then: 70 runs on seven days, so about 8 of them, and 5 cents each
  expect(sums).toEqual({ found: 2, critical: 1, repaired: 1, back: 0, days: 3, lookUsd: '0.16', avoided: 8, avoidedUsd: '0.42' })
  expect(months.at(-1)).toEqual({ month: month(), ...sums })
  expect(open).toMatchObject({ critical: 1, high: 0 })

  // the orders are over and counted, and are deleted after some weeks: the sum stays
  await w.j.m.w.t.db.system('studio.improve', countByHand, { name: 'test' })
  await w.j.m.w.t.db.system('studio.improve', countByHand, { name: 'test' })
  expect((await report()).sums.lookUsd).toBe('0.16')
  await db()`delete from studio_runtime_orders where org_id = ${w.org}`
  expect((await report()).sums.lookUsd).toBe('0.16')
})

test('one that came back counts as that, and what goes wrong all the same is not avoided', async () => {
  const mistake = w.group('One', [2, 4], refunds)
  await w.look([mistake])
  await w.after(DAY_MS)
  await w.say((await w.finding('One')).finding.id, { state: 'repaired' })
  await w.after(4 * DAY_MS)
  await w.look([{ ...w.group('One', [9], refunds), id: mistake.id }])
  const { sums } = await report()
  expect(sums).toMatchObject({ found: 1, repaired: 1, back: 1, days: 1 })
  expect(sums.avoided).toBeLessThanOrEqual(6)
  await w.after(2 * DAY_MS)
  await w.say((await w.finding('One')).finding.id, { state: 'repaired' })
  expect((await report()).sums).toMatchObject({ repaired: 2, back: 1, days: 1.5 })
})

test('a look that began by itself, a unit, one project, and none of a project that is shut', async () => {
  await w.set({ monthUsd: '20' })
  await w.round()
  await w.found(await w.order('groups'), [w.group('One', [1], refunds)], { costUsd: '1.25' })
  expect((await report()).sums).toMatchObject({ found: 1, lookUsd: '1.25' })
  await w.round()
  expect((await report()).sums).toMatchObject({ found: 1, lookUsd: '1.25' })
  const unit = (await w.j.ok(w.A.owner, 'POST', '/units', { name: 'Reported', parentId: null }, 201)).unit.id
  expect((await report(`unitId=${unit}`, w.A.owner)).sums).toMatchObject({ found: 0, lookUsd: '0' })
  expect((await report(`projectId=${crypto.randomUUID()}`)).sums).toMatchObject({ found: 0, lookUsd: '0' })
  await w.j.ok(w.A.owner, 'PUT', `/projects/${w.project}/unit`, { unitId: unit, was: null })
  expect((await report(`unitId=${unit}`, w.A.owner)).sums).toMatchObject({ found: 1, lookUsd: '1.25' })
  // Victor has no place in the unit
  expect(await report()).toMatchObject({ sums: { found: 0, lookUsd: '0' }, open: { critical: 0, high: 0, medium: 0, low: 0 } })
})

test('on the evening of the last day of a month, west and east of UTC, what was found an hour ago is counted', async () => {
  const at = new Date(w.j.m.w.clock.now)
  const first = Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)
  // In UTC the next month has begun; in California it is the last evening of this one
  await w.after(first + 4 * 3_600_000 - w.j.m.w.clock.now)
  await runsFor(-3, 0)
  await w.look([w.group('One', [1], refunds)])
  const west = await report('months=2&timeZone=America/Los_Angeles')
  expect([west.to, west.sums.found, west.sums.lookUsd]).toEqual([month(first), 1, (await report('months=2')).sums.lookUsd])
  // In Auckland it is the next month already; in UTC it is still the last day of this one
  const next = Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 2, 1)
  await w.after(next - 2 * 3_600_000 - w.j.m.w.clock.now)
  const east = await report('months=2&timeZone=Pacific/Auckland')
  expect([east.to, east.months.map(({ found }) => found)]).toEqual([month(next), [1, 0]])
})

test('as a file, for a program and for a spreadsheet', async () => {
  await w.look([w.group('One', [2, 4], refunds)])
  const file = await w.j.call(w.A.viewer, 'GET', '/findings/report/csv?months=2')
  expect([file.status, file.headers.get('content-type'), file.headers.get('cache-control')]).toEqual([200, 'text/csv; charset=utf-8', 'private, no-store'])
  const lines = file.text.trim().split(/\r?\n/)
  expect(lines[0]).toContain('Month,Found,Critical ones,Repaired,Came back')
  expect(lines).toHaveLength(4)
  expect(lines[2]).toStartWith(`${month()},1,0,0,0,,0.08,0,`)
  expect(lines[3]).toStartWith('All months,1,')
  expect((await w.j.call(w.A.viewer, 'GET', '/findings/report/csv?separator=semicolon')).text).toContain(';"0,08";')
  for (const query of ['months=0', 'months=25', 'months=x', 'timeZone=Mars/Base', 'separator=x', 'more=1']) await w.j.refused(w.A.viewer, 'GET', `/findings/report/csv?${query}`, undefined, 400, 'validation_failed')
})
