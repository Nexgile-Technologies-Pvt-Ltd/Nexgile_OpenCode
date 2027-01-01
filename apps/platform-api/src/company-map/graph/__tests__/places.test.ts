/** Who gets which place (GRF-1): a place gives away that something is there, so none of an entry or a group that somebody may not see leaves the platform. */
import { describe, expect, test } from 'bun:test'
import type { GraphEntry } from '@nexgile/agent-ontology/graph'
import { COMPANY_MAP_GRAPH_VIEWS } from '@nexgile/platform-client'
import { boxesOf, type KeptPlace, placesFor, toKeep } from '../places.ts'

const entry = (kind: GraphEntry['kind'], id: string, more: Partial<GraphEntry> = {}): GraphEntry => ({ kind, id, title: id, state: 'approved', sources: [], ...more })
const ALL: GraphEntry[] = [
  entry('thing', 'customer', { sources: ['crm', 'erp'], area: 'Sales', parts: ['object/account', 'object/kna1'] }),
  entry('object', 'account', { sources: ['crm'], area: 'Sales' }),
  entry('object', 'kna1', { sources: ['erp'], area: 'Finance', owner: 'role:finance-head' }),
  entry('object', 'order', { sources: ['erp'], area: 'Finance' }),
  entry('link', 'placed-by', { sources: ['erp'], from: 'object/order', to: 'thing/customer' }),
]
/** Somebody who may ask the CRM and not the ERP. */
const MIA = [{ ...ALL[0]!, sources: ['crm'], parts: ['object/account'] }, ALL[1]!]
const place = (view: KeptPlace['view'], key: string, within = ''): KeptPlace => ({ view, within, key, x: 1, y: 2 })
const keysOf = (entries: readonly GraphEntry[], view: KeptPlace['view']): ReadonlySet<string> => new Set(boxesOf(entries, view).keys())
const KEPT = [place('none', 'thing/customer'), place('none', 'object/order'), place('none', 'object/account'), place('source', 'group/crm'), place('source', 'group/erp'), place('source', 'object/order', 'erp'), place('area', 'group/Finance'), place('area', 'group/Sales'), place('owner', 'group/role:finance-head'), place('none', 'object/gone')]
const keys = (places: ReturnType<typeof placesFor>): Record<string, string[]> => Object.fromEntries(COMPANY_MAP_GRAPH_VIEWS.map((view) => [view, places[view].map(({ key }) => key)]))

describe('the places of a graph', () => {
  test('somebody who sees everything gets all of them, but none of an entry that is gone', () => {
    expect(keys(placesFor(ALL, KEPT))).toEqual({ none: ['thing/customer', 'object/order', 'object/account'], source: ['group/crm', 'group/erp', 'object/order'], area: ['group/Finance', 'group/Sales'], owner: ['group/role:finance-head'] })
  })
  test('somebody who may not ask the ERP gets no name of it, neither of an entry nor of a group', () => {
    const places = placesFor(MIA, KEPT)
    expect(keys(places)).toEqual({ none: ['thing/customer', 'object/account'], source: ['group/crm'], area: ['group/Sales'], owner: [] })
    expect(JSON.stringify(places)).not.toMatch(/erp|order|Finance|kna1|gone/i)
  })
  test('they may put what they see somewhere, and nothing else', () => {
    expect([...keysOf(MIA, 'none')].sort()).toEqual(['object/account', 'thing/customer'])
    expect(keysOf(MIA, 'none').has('group/crm')).toBe(false)
    expect(keysOf(MIA, 'source').has('group/erp')).toBe(false)
    // an object in its thing, and beside it
    expect(keysOf(ALL, 'area').has('group/Finance')).toBe(true)
    expect([...keysOf(ALL, 'none')].some((key) => key.startsWith('link/'))).toBe(false)
  })
  test('a place counts in the group in which the box stood there: in another one it finds a new place, and its old one when it comes back', () => {
    const kept = [place('area', 'object/order', 'Finance'), { ...place('area', 'object/order', 'Sales'), x: 900 }]
    const moved = ALL.map((one) => (one.id === 'order' ? { ...one, area: 'Sales' } : one))
    expect([ALL, moved, ALL.map(({ area: _area, ...one }) => one)].map((entries) => placesFor(entries, kept).area.map(({ x }) => x))).toEqual([[1], [900], []])
    expect(toKeep(moved, 'area', [{ key: 'object/order', x: 5, y: 6 }, { key: 'group/Sales', x: 0, y: 0 }, { key: 'group/Nobody', x: 0, y: 0 }])).toEqual([{ within: 'Sales', key: 'object/order', x: 5, y: 6 }, { within: '', key: 'group/Sales', x: 0, y: 0 }])
  })
  test('a map without places has an empty list for each view', () => expect(placesFor(ALL, [])).toEqual({ none: [], source: [], area: [], owner: [] }))
})
