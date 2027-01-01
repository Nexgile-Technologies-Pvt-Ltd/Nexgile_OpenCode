/** Which area for tests is asked, and in the name of which project, in an organisation with units (#2122). */
import { expect, test } from 'bun:test'
import { ASIA, EUROPE, SPAIN, UNITS } from '../../units/__tests__/made-up'
import { type AskedPlace, placeFor } from '../use-places'

const place = (key: string, unitId: string | null): AskedPlace => ({ key, runtimeId: key, area: 'test', name: key, models: [], unitId })
const project = (id: string, unit: string | null) => ({ id, ...(unit !== null && { unit: { id: unit, name: 'A unit' } }) })
const shown = ({ place: one, projects }: ReturnType<typeof placeFor>) => [one?.key ?? null, projects.map(({ id }) => id)]

test('a Runtime of a unit is asked for the projects of this unit, of those above and below it, and of the whole organisation', () => {
  const mine = [project('asia', ASIA), project('spain', SPAIN), project('all', null)]
  expect(shown(placeFor([place('madrid', EUROPE)], mine, UNITS, null))).toEqual(['madrid', ['spain', 'all']])
  expect(shown(placeFor([place('lent', null)], mine, UNITS, null))).toEqual(['lent', ['asia', 'spain', 'all']])
})

test('without a choice it is the first area that takes something of the projects, and with one it is the chosen one', () => {
  const [places, mine] = [[place('tokyo', ASIA), place('madrid', EUROPE)], [project('spain', SPAIN)]]
  expect(shown(placeFor(places, mine, UNITS, null))).toEqual(['madrid', ['spain']])
  expect(shown(placeFor(places, mine, UNITS, 'tokyo'))).toEqual(['tokyo', []])
  expect(shown(placeFor(places, mine, UNITS, 'gone'))).toEqual(['madrid', ['spain']])
  // nothing fits: the first one, and the page says why there is no project
  expect(shown(placeFor(places, [], UNITS, null))).toEqual(['tokyo', []])
  expect(shown(placeFor([], mine, UNITS, null))).toEqual([null, ['spain']])
})

test('an organisation without units: everything belongs together', () => {
  expect(shown(placeFor([place('one', null), place('two', null)], [project('a', null), project('b', null)], [], null))).toEqual(['one', ['a', 'b']])
})
