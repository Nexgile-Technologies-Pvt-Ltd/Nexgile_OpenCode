/** What kinds and links are called in a Neo4j of the customer (KNW-4). */
import { expect, test } from 'bun:test'
import { graphOfBase } from '../../../connectors/fact-graph/index.ts'
import { FactMapSchema } from '../../map.ts'
import { graphNames, sameNames } from '../names.ts'

const mapOf = (kinds: Record<string, string>, links: Record<string, string> = {}) => FactMapSchema.parse({ kinds: Object.entries(kinds).map(([id, title]) => ({ id, title })), links: Object.entries(links).map(([id, title]) => ({ id, title, from: Object.keys(kinds)[0]!, to: Object.keys(kinds)[0]! })), trusted: [] })

test('a kind is called like its title with the prefix, and a link in capital letters', () => {
  expect(graphNames(mapOf({ part: 'Part', material: 'Prüf Größe' }, { built_into: 'is built into' }), { prefix: 'Nx_' })).toEqual({ all: 'Nx_Thing', kinds: { part: 'Nx_Part', material: 'Nx_Prüf_Größe' }, links: { built_into: 'Nx_IS_BUILT_INTO' } })
  expect(graphNames(mapOf({ part: 'Part' }, { built_into: 'is built into' }), { prefix: 'F_', names: { kinds: { part: 'Bau Teil' }, links: { built_into: 'verbaut in' } } })).toEqual({ all: 'F_Thing', kinds: { part: 'F_Bau Teil' }, links: { built_into: 'F_verbaut in' } })
})

test('two that would be called the same are told apart by their ids, and none takes the label that every node has', () => {
  expect(graphNames(mapOf({ one: 'Order item', two: 'Order_item', three: 'Thing' }), { prefix: 'Nx_' }).kinds).toEqual({ one: 'Nx_Order_item_one', two: 'Nx_Order_item_two', three: 'Nx_Thing_three' })
  expect(graphNames(mapOf({ one: 'Order', two: 'Unit' }), { prefix: 'Nx_', names: { kinds: { two: 'Order' } } }).kinds).toEqual({ one: 'Nx_Order_one', two: 'Nx_Order_two' })
})

test('the same names in another order are the same', () => {
  const names = graphNames(mapOf({ one: 'Order', two: 'Unit' }), { prefix: 'Nx_' })
  expect(sameNames({ ...names, kinds: { two: 'Nx_Unit', one: 'Nx_Order' } }, names)).toBe(true)
  expect([sameNames(null, names), sameNames({ ...names, all: 'Thing' }, names)]).toEqual([false, false])
})

test('the connection of a base is called after it, and a long id still fits', () => {
  expect(graphOfBase('plant-documents')).toBe('facts-plant-documents')
  const [long, other] = ['a'.repeat(60) + '-one', 'a'.repeat(60) + '-two'].map(graphOfBase)
  expect([long!.length <= 63, /^[a-z0-9]+(-[a-z0-9]+)*$/.test(long!), long === other]).toEqual([true, true, false])
})
