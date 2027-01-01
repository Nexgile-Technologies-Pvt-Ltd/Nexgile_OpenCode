/** A drawn link, before and after it was tried (GRF-2): what is asked, what was found, and the entries that come out of it. */
import { describe, expect, test } from 'bun:test'
import { KeyReadingSchema } from '@nexgile/agent-spec/schema'
import { CompanyMapLinkTry, type CompanyMapTriedLink } from '@nexgile/platform-client'
import { keyOf, type MapText, type MapTexts } from '@nexgile/agent-ontology/edit'
import lumina from '../../../example/lumina.json'
import { askOf, endsOf, type Ends, foundOf, type Joined, linksBetween, linkStep, shareOf, sidesByHand } from '../link'

const object = (id: string, title: string, connection: string, key: string[], fields: Record<string, object>): MapText => ({ kind: 'object', id, area: 'Sales', sources: [`database ${connection}`], content: { id, title, table: `t.${id}`, key, questions: { connection }, fields } })
const ORDER = object('order', 'Order', 'shop', ['number'], { number: { title: 'Number', column: 'order_no' }, client: { title: 'Client number', column: 'client_ref' }, shop: { title: 'Shop' } })
const CLIENT = object('client', 'Client', 'desk', ['no'], { no: { title: 'Number', column: 'client_no' }, name: { title: 'Name' } })
const PARCEL = object('parcel', 'Parcel', 'shop', ['id'], { id: {}, order: { title: 'Order', column: 'order_no' } })
const map = (...texts: MapText[]): MapTexts => new Map([ORDER, CLIENT, PARCEL, ...texts].map((text) => [keyOf(text), text]))
const ME = { id: 'u1', displayName: 'Eddie', email: 'eddie@acme.test' } as never
const ends = (sides: { from: string; to: string }, from = map()): Ends => { const found = endsOf(from, sides); if ('why' in found) throw new Error(found.why); return found }
const SIDES = { from: 'object/order', to: 'object/client' }
const tried = (more: Partial<CompanyMapTriedLink> = {}): CompanyMapTriedLink => ({ holds: 'from', place: 0, columns: ['client_ref'], rule: {}, keyRule: { strip: 'C-', zeros: 'none' }, many: 'from', count: { keys: 10, looked: 8, one: 5, none: 2, several: 1, empty: 0 }, all: false, byChance: 0, ...more })

describe('what is asked', () => {
  test('the tables and the columns as the source calls them, and nothing that the map does not know', () => {
    expect(askOf(ends(SIDES), false, null)).toEqual({
      from: { title: 'Order', isThing: false, places: [{ source: 'shop', table: 't.order', columns: ['order_no', 'client_ref', 'shop'], key: ['order_no'] }] },
      to: { title: 'Client', isThing: false, places: [{ source: 'desk', table: 't.client', columns: ['client_no', 'name'], key: ['client_no'] }] },
    })
  })
  test('a field that somebody has chosen is asked for without a rule, so that one is looked for; the rule of somebody is kept', () => {
    const joined: Joined = { holds: 'from', place: 0, fields: ['client'], rule: null, keyRule: null, many: '' }
    const open = askOf(ends(SIDES), true, joined)!
    expect(open.chosen).toEqual({ holds: 'from', place: 0, columns: ['client_ref'] })
    expect(open.to).toMatchObject({ isThing: true, isNew: true })
    expect(open.to.places[0]).not.toHaveProperty('rule')
    const fixed = askOf(ends(SIDES), true, { ...joined, rule: {}, keyRule: { strip: 'C-' } })!
    expect([fixed.chosen!.rule, fixed.to.places[0]!.rule, fixed.from.places[0]!.rule]).toEqual([{}, { strip: 'C-' }, undefined])
  })
  test('between every two boxes of a whole company the question is one that the service takes, also where rows are merged or only the first counts', () => {
    const all = new Map((lumina.entries as unknown as MapText[]).map((one): [string, MapText] => { const text = { ...one, id: String(one.content.id), sources: [] }; return [keyOf(text), text] }))
    const boxes = [...all.keys()].filter((key) => /^(object|thing)\//.test(key))
    let asked = 0
    for (const from of boxes) for (const to of boxes) {
      const both = endsOf(all, { from, to })
      if ('why' in both) continue
      const body = askOf(both, false, null)!
      asked++
      expect([from, to, CompanyMapLinkTry.safeParse(body).error?.issues ?? []]).toEqual([from, to, []])
      for (const { rule } of [...body.from.places, ...body.to.places]) expect([from, to, KeyReadingSchema.safeParse(rule ?? {}).error?.issues ?? []]).toEqual([from, to, []])
    }
    expect(asked).toBeGreaterThan(400)
  })
  test('as long as a field is empty nobody is asked', () => expect(askOf(ends(SIDES), false, { holds: 'from', place: 0, fields: [''], rule: null, keyRule: null, many: '' })).toBeNull())
  test('a rule for each field of a key names the fields of the map here, and the columns there', () => {
    const both = ends(SIDES)
    const found = foundOf(both, tried({ columns: ['shop', 'client_ref'], rule: { join: '-', by_field: { client_ref: { zeros: 'none' } } }, keyRule: { by_field: { client_no: { strip: 'C-' } } } }))
    expect(found).toMatchObject({ fields: ['shop', 'client'], rule: { join: '-', by_field: { client: { zeros: 'none' } } }, keyRule: { by_field: { no: { strip: 'C-' } } } })
    const again = askOf(both, true, found)!
    expect([again.chosen!.rule, again.to.places[0]!.rule]).toEqual([{ join: '-', by_field: { client_ref: { zeros: 'none' } } }, { by_field: { client_no: { strip: 'C-' } } }] as never)
  })
  test('a box of which nobody knows the table says so', () => expect(endsOf(map({ ...CLIENT, content: { ...CLIENT.content, table: undefined } }), SIDES)).toEqual({ side: 'to', why: 'no_table' }))
})

describe('what comes out of it', () => {
  const step = (asThings: boolean, joined: Joined, from = map(), sides = SIDES) => linkStep(from, { ...sides, word: 'was placed by', joined, asThings, owner: 'person:u1', me: ME }, '1')
  test('inside of one source the two objects are linked as they are', () => {
    const { put, what } = step(false, { holds: 'from', place: 0, fields: ['order'], rule: {}, keyRule: {}, many: 'from' }, map(), { from: 'object/parcel', to: 'object/order' })
    expect(what).toEqual({ do: 'link', title: 'was placed by', from: 'Parcel', to: 'Order' })
    expect(put.map(keyOf)).toEqual(['link/was-placed-by'])
    expect(put[0]!.content).toMatchObject({ from: { object: 'parcel', fields: ['order'] }, to: { object: 'order', fields: ['number'] }, many: 'from', owner: 'person:u1' })
    expect(JSON.stringify(put[0]!.content)).not.toContain('key_rule')
  })
  test('between two sources the one that is named becomes a thing, with the rule that was found for its key', () => {
    const { put } = step(true, foundOf(ends(SIDES), tried({ rule: { zeros: 'none' } })))
    // `client` is the table in a question already, and with the same id no question would find the thing (#2427)
    expect(put.map(keyOf)).toEqual(['thing/client-2', 'link/was-placed-by'])
    expect(put[0]).toMatchObject({ area: 'Sales', content: { title: 'Client', in: { desk: { object: 'client', key: 'no', strip: 'C-', zeros: 'none' } } } })
    expect(put[1]!.content).toMatchObject({ from: { object: 'order', fields: ['client'], key_rule: { zeros: 'none' } }, to: { thing: 'client-2' } })
  })
  test('a link that says the same is found, and another one between the two is named, also when it leads to an object of the thing', () => {
    const { put: [link] } = step(false, { holds: 'from', place: 0, fields: ['order'], rule: {}, keyRule: {}, many: 'from' }, map(), { from: 'object/parcel', to: 'object/order' })
    const thing: MapText = { kind: 'thing', id: 'sale', area: null, sources: [], content: { id: 'sale', title: 'Sale', in: { shop: { object: 'order', key: 'number' } } } }
    const now = map(link!, thing)
    const sides = { from: 'object/parcel', to: 'object/order' }
    expect(linksBetween(now, sides, link!.content)).toEqual({ same: link!, others: [] })
    expect(linksBetween(now, { from: 'thing/sale', to: 'object/parcel' }, null)).toEqual({ same: null, others: [link!] })
    expect(linksBetween(now, SIDES, null)).toEqual({ same: null, others: [] })
  })
  test('of those that were compared, those that find one or several count', () => expect([shareOf(tried()), shareOf(tried({ count: { keys: 0, looked: 0, one: 0, none: 0, several: 0, empty: 3 } }))]).toEqual([0.75, 0]))
  test('by hand both sides are in the form already', () => expect(sidesByHand({ from: 'thing/sale', to: 'object/parcel' })).toEqual({ from: { thing: 'sale' }, to: { object: 'parcel', fields: [''] } }))
})
