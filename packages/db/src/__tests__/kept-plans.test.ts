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
