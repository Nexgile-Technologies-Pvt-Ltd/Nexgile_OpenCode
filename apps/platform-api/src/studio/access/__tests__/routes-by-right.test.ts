/**
 * Each route of Studio stands in one of the two lists of routes-by-right.ts. The tests with a database (every-route.integration.ts here and in `units`)
 * ask only what stands there, as somebody to whom the project is shut, with each right and each role. This one needs no database, so it says at once
 * (`bun run test:guards`) that a new route is missing.
 */
import { expect, test } from 'bun:test'
import { STUDIO_ROUTE_IDS } from '../../../flags/registry.ts'
import { routeOf } from './ask-every-route.ts'
import { BELOW, BESIDE, FINDS, FOR_MORE, OF_THE_ORGANISATION } from './routes-by-right.ts'

const isBelowProject = (id: string) => routeOf(id).path.includes('/studio/projects/:projectId')

test('each route of Studio is in one of the two lists, and its place in it is right', () => {
  expect([...BELOW.map(({ id }) => id), ...OF_THE_ORGANISATION].sort()).toEqual([...STUDIO_ROUTE_IDS].sort())
  expect(BELOW.filter(({ id }) => !isBelowProject(id))).toEqual([])
  expect(OF_THE_ORGANISATION.filter(isBelowProject)).toEqual([])
})

test('what is said of single routes is said of routes that are there', () => {
  const below = new Set(BELOW.map(({ id }) => id))
  expect([...Object.keys(FOR_MORE), ...Object.keys(BESIDE)].filter((id) => !below.has(id))).toEqual([])
  expect(FINDS.filter((id) => !OF_THE_ORGANISATION.includes(id))).toEqual([])
})
