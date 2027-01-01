import { describe, expect, test } from 'bun:test'
import { KeyReadingSchema, LinkSchema, ThingPartSchema } from '@nexgile/agent-spec/schema'
import { ABOUT_PART, around, endToTry, linkContent, type MapTexts } from '../index.ts'
import { AROUND, COMPANY, mapOf, text, TWO_THINGS } from './made-up.ts'

describe('where the sides of a link lie', () => {
  test('an object in its table, and a thing in those of its parts, the one that leads first', () => {
    const object = endToTry(COMPANY, 'object/kna1')
    if (typeof object === 'string') throw new Error(object)
    expect(object.end).toMatchObject({ isThing: false, places: [{ source: 'erp', key: ['KUNNR'] }] })
    expect(object.end.places[0]!.table).not.toBe('')
    const thing = endToTry(COMPANY, 'thing/customer')
    if (typeof thing === 'string') throw new Error(thing)
    expect(thing.end.isThing).toBe(true)
    expect(thing.end.places.map(({ source }) => source)).toEqual(['crm', 'erp', 'support'])
    expect(thing.end.places[1]).toMatchObject({ key: ['KUNNR'], rule: { zeros: 'none' } })
    // what the thing calls a column, and not what its object does
    expect(Object.fromEntries(thing.fields[0]!)).toMatchObject({ account_name: 'name' })
  })

  test('what a part says about its rows is no rule for its key, so a link to it can be tried', () => {
    const letter = text('object', 'letter', { title: 'Letter', table: 'desk.letters', key: ['id'], questions: { connection: 'support' }, fields: { id: { type: 'string' }, claim_no: { type: 'string' }, written_at: { type: 'string' } } })
    const buyer = text('object', 'buyer', { title: 'Buyer', table: 'shop.buyers', key: ['no'], questions: { connection: 'shop' }, fields: { no: { type: 'string' }, merged_into: { type: 'string' } } })
    const map = mapOf(letter, buyer, text('thing', 'claim', { title: 'Claim', in: {
      support: { object: 'letter', key: 'claim_no', zeros: 'none', first_by: 'written_at' }, shop: { object: 'buyer', key: 'no', moved_to: 'merged_into' }, by_hand: { source: 'shop', object: 'buyer', key: 'no', match: 'buyers' },
    }, leading: 'support' }))
    const claim = endToTry(map, 'thing/claim')
    if (typeof claim === 'string') throw new Error(claim)
    expect(claim.end.places.map(({ rule, isFirst }) => [rule, isFirst])).toEqual([[{ zeros: 'none' }, true], [undefined, undefined], [undefined, undefined]])
    // a field that is new in the form of a part is one or the other
    const named = new Set<string>([...ABOUT_PART, ...Object.keys(KeyReadingSchema.shape)])
    expect(Object.keys(ThingPartSchema.shape).filter((name) => !named.has(name))).toEqual([])
  })

  test('nobody has said where it lies', () => {
    expect(endToTry(mapOf(text('object', 'paper', { title: 'Paper', key: ['no'], fields: { no: { type: 'string' } } })), 'object/paper')).toBe('no_table')
    expect(endToTry(COMPANY, 'object/nothing')).toBe('no_table')
  })

  test('the entry has the shape of the form, for a thing and for two objects', () => {
    const check = (content: Record<string, unknown>) => LinkSchema.safeParse({ id: 'one', title: 'One', ...AROUND, ...content })
    const toThing = linkContent(COMPANY, { from: 'object/client', to: 'thing/customer' }, { holds: 'from', fields: ['ref'], rule: { only: 'digits' }, many: 'from' })
    expect(toThing).toEqual({ from: { object: 'client', fields: ['ref'], key_rule: { only: 'digits' } }, to: { thing: 'customer' }, many: 'from' })
    const objects = linkContent(COMPANY, { from: 'object/kna1', to: 'object/account' }, { holds: 'to', fields: ['account_no'], rule: {}, many: 'to' })
    expect(objects).toEqual({ from: { object: 'kna1', fields: ['kunnr'] }, to: { object: 'account', fields: ['account_no'] }, many: 'to' })
    for (const content of [toThing, objects]) expect(check(content).error?.issues ?? []).toEqual([])
  })
})

describe('what somebody has to have in front of them', () => {
  const has = (map: MapTexts, ...keys: string[]) => [...around(map, keys)].sort()

  test('everything that hangs on it, however far, and everything that these name', () => {
    const found = has(TWO_THINGS, 'thing/client')
    expect(found).toEqual(expect.arrayContaining(['thing/client', 'number/moods', 'number/names', 'word/client', 'link/same-as', 'object/client', 'thing/customer', 'object/account']))
    // it has nothing to do with the clients
    expect(found).not.toContain('number/customers')
    expect(has(TWO_THINGS, 'number/moods')).toEqual(['number/moods', 'object/client', 'thing/client'])
    expect(has(TWO_THINGS, 'thing/nothing')).toEqual([])
  })

  test('an example by the words of its query, as a query writes them', () => {
    const map = mapOf(text('object', 'open-order', { title: 'Open order' }), text('number', 'all-orders', { title: 'All', object: 'open-order', formula: 'count()' }), text('example', 'how-many', { title: 'How many?', question: 'How many?', query: 'SELECT all_orders FROM open_order' }))
    expect(has(map, 'object/open-order')).toEqual(['example/how-many', 'number/all-orders', 'object/open-order'])
    expect(has(map, 'number/all-orders')).toEqual(['example/how-many', 'number/all-orders', 'object/open-order'])
  })
})
