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

test('a statement that answers late is planned for its values once, and for an hour when that is three times as fast', () => {
  let now = 0
  const plans = new KeptPlans(() => now)
  const [slow, quick] = [{}, {}]
  // 100 ms are late, and only of the statement that took them
  expect([plans.answered(slow, 99, false), plans.isAnew(slow)]).toEqual([null, false])
  expect([plans.answered(slow, 100, false), plans.isAnew(slow), plans.isAnew(quick)]).toEqual([null, true, false])
  // others with the kept plan end after it, an even later one too: the first one counts
  expect(plans.answered(slow, 900, false)).toBeNull()
  expect([plans.answered(slow, 33, true), plans.isAnew(slow)]).toEqual([100, true])
  // it is said once, and a late one from there on changes nothing
  expect([plans.answered(slow, 400, true), plans.answered(slow, 400, false), plans.isAnew(slow)]).toEqual([null, null, true])
  now = 60 * MINUTE - 1
  expect(plans.isAnew(slow)).toBe(true)
  now = 60 * MINUTE
  expect(plans.isAnew(slow)).toBe(false)
  // the kept plan is tried again, and is still a bad one
  expect([plans.answered(slow, 1_700, false), plans.isAnew(slow), plans.answered(slow, 40, true), plans.isAnew(slow)]).toEqual([null, true, 1_700, true])
})

test('a statement that is late with any plan keeps its own, and is tried again after a quarter of an hour', () => {
  let now = 0
  const plans = new KeptPlans(() => now)
  const busy = {}
  plans.answered(busy, 300, false)
  expect([plans.answered(busy, 101, true), plans.isAnew(busy)]).toEqual([null, false])
  now = 15 * MINUTE - 1
  expect([plans.answered(busy, 5_000, false), plans.isAnew(busy)]).toEqual([null, false])
  now = 15 * MINUTE
  expect([plans.isAnew(busy), plans.answered(busy, 300, false), plans.isAnew(busy)]).toEqual([false, null, true])
})
