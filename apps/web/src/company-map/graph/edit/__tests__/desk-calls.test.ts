/** What the forms of the graph read and try while somebody has changes that nobody else sees (GRF-2). */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { make } from '@nexgile/agent-ontology/edit'
import type { CompanyMapTried } from '@nexgile/platform-client'
import type { CompanyMapCalls } from '../../../map'
import { TriedLater } from '../../../write/use-try'
import { Desk } from '../desk'
import { deskCalls } from '../desk-calls'
import { namesWith } from '../entries'
import { keyAsk } from '../together'
import { FakeMap, SHOP, textOf } from './fake-map'

const windowBefore = globalThis.window
beforeEach(() => { Object.assign(globalThis, { window: { ...(windowBefore ?? {}), sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } } }) })
afterEach(() => { Object.assign(globalThis, { window: windowBefore }) })

const signal = new AbortController().signal
const PROBLEMS = ['The map has no object "parcel".', 'The map has no object "nobody".'].map((message) => ({ path: ['object'], message }))
async function desk() {
  const map = new FakeMap()
  const asked: (string | null)[] = []
  const mine = new Desk(map.calls, async () => {}, async () => undefined)
  await mine.read(['object/order', 'number/orders'])
  mine.step((texts, id) => make(texts, textOf('object', 'parcel', { title: 'Parcel', table: 'parcels', key: 'id', fields: { id: {} } }), id))
  const service = { tryIt: async (_kind: string, id: string | null) => { asked.push(id); return { problems: PROBLEMS, checks: [], sentences: [] } as unknown as CompanyMapTried } } as unknown as CompanyMapCalls
  return { calls: deskCalls(service, mine), asked }
}

describe('an entry that is tried while somebody has changes of their own', () => {
  test('names what only this tab knows: nobody is asked, and it says that it is tried when it is saved', async () => {
    const { calls, asked } = await desk()
    const number = (object: string) => calls.tryIt('number', null, { title: 'Parcels', object, formula: 'count()' }, signal)
    await expect(number('parcel')).rejects.toBeInstanceOf(TriedLater)
    await expect(calls.tryIt('link', null, { title: 'brings', from: { object: 'parcel', fields: ['id'] }, to: { object: 'order', fields: ['number'] } }, signal)).rejects.toBeInstanceOf(TriedLater)
    expect(asked).toEqual([])
    // what everybody has is tried at once, and so is a name that nobody has
    expect((await number('order')).problems.map(({ message }) => message)).toEqual([PROBLEMS[1]!.message])
    await number('nobody')
    expect(asked).toEqual([null, null])
  })
  test('an entry of the map is tried as that entry, and one that only this tab has as a new one', async () => {
    const { calls, asked } = await desk()
    await calls.tryIt('number', 'orders', { title: 'Orders', object: 'order', formula: 'count()' }, signal)
    await calls.tryIt('object', 'parcel', { title: 'Parcel', table: 'parcels' }, signal)
    expect(asked).toEqual(['orders', null])
  })
})

test('a source and a person that only an entry of this tab names have their names, and what the answer says goes first', () => {
  const sources = [{ key: 'crm', otherKeys: ['crm-copy'], name: 'CRM' }, { key: 'erp', otherKeys: [], name: 'ERP' }]
  expect(namesWith({ 'source:erp': 'The ERP', 'person:u2': 'Adam' }, { id: 'u1', displayName: ' ', email: 'eddie@acme.test' }, sources))
    .toEqual({ 'person:u1': 'eddie@acme.test', 'person:u2': 'Adam', 'source:crm': 'CRM', 'source:crm-copy': 'CRM', 'source:erp': 'The ERP' })
  expect(namesWith(undefined, { id: 'u1', displayName: 'Eddie Editor', email: null }, [])).toEqual({ 'person:u1': 'Eddie Editor' })
})

describe('whether the keys of two boxes meet in the data', () => {
  const map = new Map(SHOP.map((text) => [`${text.kind}/${text.id}`, text]))
  const thing = (more: object) => textOf('thing', 'customer', { title: 'Customer', in: { crm: { object: 'customer', key: 'number' }, erp: { object: 'buyer', key: 'id', ...more } }, leading: 'crm' })
  test('the rule goes along as it is written, a partner that stands for several too; only a match says by itself who is the same', () => {
    expect(keyAsk(map, 'object/buyer', thing({ zeros: 'none' }), false)).toMatchObject({ chosen: { holds: 'from', place: 0, columns: ['id'], rule: { zeros: 'none' } } })
    expect(keyAsk(map, 'object/buyer', thing({ moved_to: 'name' }), false)?.chosen?.rule).toEqual({})
    expect(keyAsk(map, 'object/buyer', thing({ match: 'same-name' }), false)).toBeNull()
  })
})
