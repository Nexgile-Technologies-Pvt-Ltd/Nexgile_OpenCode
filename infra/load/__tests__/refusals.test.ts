import { expect, test } from 'bun:test'
import { areaRoutes } from '../agents/refusals.ts'

const known = { run: 'r-1', conversation: 'c-1', approval: 'a-1' }

test('every address of an area is asked for, with what is at hand in the place of its names', () => {
  const routes = areaRoutes(known)
  expect(routes.length).toBeGreaterThan(300)
  expect(routes).toContainEqual({ method: 'GET', path: '/runs/r-1', isNew: false })
  expect(routes.filter(({ path }) => /[{}]/.test(path))).toEqual([])
  expect(routes.some(({ isNew }) => isNew)).toBe(false)
})

test('what the version of before does not know is new, whatever it calls the parts of an address', () => {
  const routes = areaRoutes(known, ['GET /api/v1/areas/:unit/runs/:id', 'GET /api/v1/areas/:area/runs'])
  expect(routes.filter(({ isNew }) => !isNew)).toEqual([{ method: 'GET', path: '/runs', isNew: false }, { method: 'GET', path: '/runs/r-1', isNew: false }])
})
