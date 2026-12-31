import { expect, test } from 'bun:test'
import { KeptPlans } from '../kept-plans.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND

test('a transaction of Specs and of its routes keeps its plans, any other leaves the choice to PostgreSQL', () => {
  const plans = new KeptPlans()
  for (const name of ['specs.contents.tree.read', 'route.specs.features.list', 'authz.specs.features.list']) expect([name, plans.modeOf(name)]).toEqual([name, 'force_generic_plan'])
  for (const name of ['route.orgs.audit.list', 'mcp.specs.search', 'specsheet.read', 'specs', 'route.studio.specs.list']) expect([name, plans.modeOf(name)]).toEqual([name, 'auto'])
})

test('after a statement of 5 seconds they are planned anew for three minutes, and not again within a quarter of an hour', () => {
  let now = 0
  const plans = new KeptPlans(() => now)
  const mode = () => plans.modeOf('specs.contents.tree.read')
  // quick and slow ones, but none that says that a plan is wrong
  for (const ms of [0, 40, 4_999]) expect(plans.took(ms)).toBe(false)
  expect(mode()).toBe('force_generic_plan')

  expect(plans.took(5_000)).toBe(true)
  expect([mode(), plans.modeOf('route.orgs.audit.list')]).toEqual(['force_custom_plan', 'auto'])
  // others that began before it end now: said once
  expect(plans.took(12_000)).toBe(false)
  now = 3 * MINUTE - 1
  expect(mode()).toBe('force_custom_plan')
  now = 3 * MINUTE
  expect(mode()).toBe('force_generic_plan')

  // a database that is slow for another reason is not made slower by planning
  expect([plans.took(14_000), mode()]).toEqual([false, 'force_generic_plan'])
  now = 18 * MINUTE - 1
  expect(plans.took(14_000)).toBe(false)
  now = 18 * MINUTE
  expect([plans.took(14_000), mode()]).toEqual([true, 'force_custom_plan'])
})

/** Runs of a statement on one connection that has run it before. */
const runs = (plans: KeptPlans, statement: object, connection = 1) => {
  plans.answered(statement, { ms: 1, wasAnew: false, connection })
  return {
    kept: (...all: number[]) => all.map((ms) => plans.answered(statement, { ms, wasAnew: false, connection })).at(-1),
    anew: (ms: number) => plans.answered(statement, { ms, wasAnew: true, connection }),
    isAnew: () => plans.isAnew(statement),
  }
}

test('a statement that answers late twice is planned for its values once, and for an hour when that is three times as fast', () => {
  let now = 0
  const plans = new KeptPlans(() => now)
  const [slow, quick] = [runs(plans, {}), runs(plans, {})]
  // 100 ms are late, twice in a row, and only of the statement that took them
  expect([slow.kept(99, 99), slow.isAnew()]).toEqual([null, false])
  expect([slow.kept(400, 99, 400), slow.isAnew()]).toEqual([null, false])
  expect([slow.kept(100), slow.isAnew(), quick.isAnew()]).toEqual([null, true, false])
  // others with the kept plan end after it: the faster one of the first two counts
  expect(slow.kept(900)).toBeNull()
  expect([slow.anew(33), slow.isAnew()]).toEqual([100, true])
  // it is said once, and a late one from there on changes nothing
  expect([slow.anew(400), slow.kept(400, 400), slow.isAnew()]).toEqual([null, null, true])
  now = 60 * MINUTE - 1
  expect(slow.isAnew()).toBe(true)
  now = 60 * MINUTE
  expect(slow.isAnew()).toBe(false)
  // the kept plan is tried again, and is still a bad one
  expect([slow.kept(1_700, 1_800), slow.isAnew(), slow.anew(40), slow.isAnew()]).toEqual([null, true, 1_700, true])
})

test('a statement that is late with any plan keeps its own, and is tried again after a quarter of an hour', () => {
  let now = 0
  const plans = new KeptPlans(() => now)
  const busy = runs(plans, {})
  busy.kept(300, 300)
  expect([busy.anew(101), busy.isAnew()]).toEqual([null, false])
  now = 15 * MINUTE - 1
  expect([busy.kept(5_000, 5_000), busy.isAnew()]).toEqual([null, false])
  now = 15 * MINUTE
  expect([busy.isAnew(), busy.kept(300, 300), busy.isAnew()]).toEqual([false, null, true])
})

test('the first run on a connection says nothing, with either plan: twenty new connections are late together', () => {
  const plans = new KeptPlans(() => 0)
  const statement = {}
  const run = (connection: number | undefined, ms: number, wasAnew = false) => plans.answered(statement, { ms, wasAnew, connection })
  for (let connection = 1; connection <= 20; connection++) run(connection, 250)
  // and one of which nobody knows the connection
  for (let i = 0; i < 3; i++) run(undefined, 250)
  expect(plans.isAnew(statement)).toBe(false)
  run(1, 250)
  run(2, 250)
  expect(plans.isAnew(statement)).toBe(true)
  // the run that says whether planning helps is not the first on its connection either
  expect([run(21, 240, true), plans.isAnew(statement)]).toEqual([null, true])
  expect([run(21, 20, true), plans.isAnew(statement)]).toEqual([250, true])
  // a connection that is long gone is forgotten, and its number is a new one
  const other = {}
  for (let connection = 100; connection < 300; connection++) plans.answered(other, { ms: 1, wasAnew: false, connection })
  expect(plans.answered(statement, { ms: 900, wasAnew: false, connection: 1 })).toBeNull()
})
