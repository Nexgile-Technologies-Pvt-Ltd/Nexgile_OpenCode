/** ACR-5: what somebody chooses about whose rows a question gets, before it is saved. */
import { describe, expect, test } from 'bun:test'
import { DATA_ROWS_BY, DATA_SYSTEMS, type DataConnection, type DataRowRules, type DataRowsTable } from '@nexgile/platform-client'
import { ALL_ROWS, isOtherThan, OWN_ROWS, ruleInShort, ruleOf, rulesByTable, valuesIn, whyNotBy, withSaid, withWay, wrongInRules } from '../rows-draft'

const ORDERS = { schema: 'shop', name: 'orders' }
const COUNTRIES = { schema: 'shop', name: 'countries' }
const NORTH: DataRowsTable = { ...ORDERS, sees: 'own', column: 'region', is: 'field', field: 'region' }
const SAVED: DataRowRules = { by: 'column', tables: [NORTH, { ...COUNTRIES, ...ALL_ROWS }] }
const NOTHING: DataRowRules = { by: 'everyone', tables: [] }

test('an answer holds for the tables that were chosen, takes the place of the one before, and can be taken away', () => {
  const both = withSaid(SAVED, [ORDERS, { schema: 'shop', name: 'stock' }], ALL_ROWS)
  expect(both.tables).toHaveLength(3)
  expect(ruleOf(rulesByTable(both), ORDERS)).toEqual({ ...ORDERS, ...ALL_ROWS })
  expect(withSaid(both, [ORDERS], null).tables.map(({ name }) => name).sort()).toEqual(['countries', 'stock'])
  // a name with a point in it is not another schema
  expect(ruleOf(rulesByTable({ tables: [{ schema: 'a.b', name: 'c', ...ALL_ROWS }] }), { schema: 'a', name: 'b.c' })).toBeNull()
  expect(SAVED.tables).toHaveLength(2)
})

describe('another way', () => {
  test('takes along what means the same there, and never opens what was not open', () => {
    for (const by of ['database', 'own_account'] as const) expect(withWay(SAVED, by, SAVED)).toEqual({ by, tables: [{ ...ORDERS, ...OWN_ROWS }, { ...COUNTRIES, ...ALL_ROWS }] })
    const decided: DataRowRules = { by: 'database', tables: [{ ...ORDERS, ...OWN_ROWS }, { ...COUNTRIES, ...ALL_ROWS }] }
    // there is no column yet: closed until somebody chooses one
    expect(withWay(decided, 'column', decided)).toEqual({ by: 'column', tables: [{ ...COUNTRIES, ...ALL_ROWS }] })
    expect(withWay(SAVED, 'everyone', SAVED)).toEqual(NOTHING)
    expect(withWay(NOTHING, 'column', NOTHING)).toEqual({ by: 'column', tables: [] })
  })
  test('back to the one that is saved is what is saved, also over others', () => {
    let rules = withSaid(SAVED, [ORDERS], null)
    for (const by of ['own_account', 'everyone', 'database', 'column'] as const) rules = withWay(rules, by, SAVED)
    expect(isOtherThan(rules, SAVED)).toBe(false)
    expect(withWay(SAVED, 'column', SAVED)).toBe(SAVED)
  })
})

test('something is not saved yet only when it says something else', () => {
  expect(isOtherThan({ by: 'column', tables: [...SAVED.tables].reverse() }, SAVED)).toBe(false)
  expect(isOtherThan(withSaid(SAVED, [ORDERS], { ...NORTH, field: 'country' }), SAVED)).toBe(true)
  expect(isOtherThan(withSaid(withSaid(SAVED, [ORDERS], null), [{ schema: 'shop', name: 'stock' }], ALL_ROWS), SAVED)).toBe(true)
  expect(isOtherThan(NOTHING, SAVED)).toBe(true)
})

test('a way that the platform would refuse cannot be chosen', () => {
  const at = (system: DataConnection['system'], sign_in: string, relay: object | null = null) => ({ system, settings: { sign_in }, relay }) as unknown as DataConnection
  const ways = (connection: DataConnection) => DATA_ROWS_BY.filter((by) => whyNotBy(by, connection) === null)
  expect(ways(at('postgresql', 'password'))).toEqual(['everyone', 'database', 'column', 'own_account'])
  expect(ways(at('postgresql', 'password', { signsIn: true }))).toEqual(['everyone', 'database', 'column'])
  expect(ways(at('sqlserver', 'oauth'))).toEqual(['everyone', 'database', 'column'])
  expect(ways(at('snowflake', 'key_pair'))).toEqual(['everyone', 'column', 'own_account'])
  for (const [system, way] of [['bigquery', 'key'], ['databricks', 'oauth'], ['redshift', 'access_key'], ['snowflake', 'oauth']] as const) expect(ways(at(system, way))).toEqual(['everyone', 'column'])
  for (const system of DATA_SYSTEMS) expect(ways(at(system, 'nothing that there is')).slice(0, 1)).toEqual(['everyone'])
})

test('a rule in short, and values as people type them', () => {
  expect([NORTH, { ...NORTH, is: 'address' as const }, { ...NORTH, is: 'groups' as const }, OWN_ROWS].map((rule) => ruleInShort({ name: 'orders', ...rule }))).toEqual(['orders.region in person.region', 'orders.region = person.address', 'orders.region in person.groups', null])
  expect(valuesIn(' North \n\nEast, West\r\nNorth\n')).toEqual(['North', 'East, West'])
})

test('a refusal says which table it is about, and what is wrong with it', () => {
  expect(wrongInRules(['rows.tables.0.column'], SAVED)).toEqual({ is: 'column', table: ORDERS })
  expect(wrongInRules(['name', 'rows.tables.1'], SAVED)).toEqual({ is: 'table', table: COUNTRIES })
  expect(wrongInRules(['rows.by'], SAVED)).toEqual({ is: 'by' })
  // one that is not in what was sent, and a refusal about something else
  expect(wrongInRules(['rows.tables.9.field'], SAVED)).toEqual({ is: 'by' })
  expect(wrongInRules(['name', 'seen.tables.0'], SAVED)).toBeNull()
})
