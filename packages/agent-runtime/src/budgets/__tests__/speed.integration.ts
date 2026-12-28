/** How much longer a start takes in an area with budgets (ORG-2), with 10,000 runs in its tables. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { StartsWorld } from '../../triggers/__tests__/world.ts'
import type { Budgets } from '../index.ts'
import { spending } from '../testing/index.ts'

const STARTS = 150
const ALLOWED_MS = 10
/** Other programs of this machine can be in the way of one round, and hardly of all of them. */
const ROUNDS = 3

let world: StartsWorld
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())

const p95 = (times: number[]): number => times.toSorted((a, b) => a - b)[Math.floor(times.length * 0.95)]!

test(`adds less than ${ALLOWED_MS} ms to a start (p95)`, async () => {
  const area = await world.area()
  await area.activate(spending({ money: '0.01' }))
  const budgets: Budgets = {
    all: { for: 'area', per: 'month', money: '100000', atEnd: 'wait' }, day: { for: 'area', per: 'day', money: '100000', atEnd: 'wait' }, orders: { for: 'package', package: 'orders', per: 'day', money: '100000', atEnd: 'refuse' },
    clerk: { for: 'agent', package: 'orders', agent: 'clerk', per: 'day', tokens: 1_000_000_000_000, atEnd: 'wait' }, people: { for: 'person', per: 'day', money: '100000', atEnd: 'wait' }, keys: { for: 'access_key', per: 'month', runs: 1_000_000, atEnd: 'wait' },
  }
  area.budgets = budgets
  const first = await area.started({ order: 'first' })
  // 10,000 earlier runs, 500 of them at work, and a month of days with 200 people
  await world.sql.begin(async (sql) => {
    await sql`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) select area_id, 'c-' || n, package, workflow, 'old-' || n, 'r-' || n, key_until, created_at from cases, generate_series(1, 10000) n where area_id = ${area.id} and key = 'first'`
    await sql`insert into runs select (jsonb_populate_record(r, jsonb_build_object('id', 'r-' || n, 'case_id', 'c-' || n, 'state', case when n > 500 then 'done' else 'running' end, 'ended_at', case when n > 500 then r.created_at end))).* from runs r, generate_series(1, 10000) n where r.id = ${first}`
    await sql`insert into budget_runs select (jsonb_populate_record(b, jsonb_build_object('run_id', 'r-' || n, 'working', case when n > 500 then 0 else 1 end))).* from budget_runs b, generate_series(1, 10000) n where b.run_id = ${first}`
    await sql`insert into budget_days (area_id, kind, subject, day, part, usd, tokens, runs) select ${area.id}, 'person', 'p-' || p, date '2026-12-05' + d, part, 1, 1000, 1 from generate_series(1, 200) p, generate_series(0, 30) d, generate_series(0, 7) part`
  })
  await world.sql`analyze`
  let added = Number.POSITIVE_INFINITY
  for (let round = 0; round < ROUNDS && added >= ALLOWED_MS; round++) {
    const times: Record<'without' | 'with', number[]> = { without: [], with: [] }
    for (let n = 0; n < STARTS * 2; n++) {
      const name = n % 2 === 0 ? 'without' : 'with'
      area.budgets = name === 'with' ? budgets : null
      const begun = performance.now()
      await area.started({ order: `A-${round}-${n}` }, { by: { kind: 'person', id: 'mia' } })
      times[name].push(performance.now() - begun)
    }
    const [without, withBudgets] = [p95(times.without), p95(times.with)]
    console.log(`a start: ${without.toFixed(1)} ms without budgets and ${withBudgets.toFixed(1)} ms with six of them (p95)`)
    added = withBudgets - without
  }
  expect(added).toBeLessThan(ALLOWED_MS)
}, 60_000)
