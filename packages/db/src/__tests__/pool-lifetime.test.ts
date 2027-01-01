import { expect, test } from 'bun:test'
import { lifetimeOf } from '../pool.ts'

test('connections that open together do not end together', () => {
  expect([lifetimeOf(1800, () => 0), lifetimeOf(1800, () => 0.5), lifetimeOf(1800, () => 1)]).toEqual([900, 1350, 1800])
  // never 0, which is "for ever" to Bun
  expect(lifetimeOf(1, () => 0)).toBe(1)
  const all = Array.from({ length: 20 }, () => lifetimeOf(1800))
  expect(Math.max(...all) - Math.min(...all)).toBeGreaterThan(200)
})
