import { describe, expect, test } from 'bun:test'
import { Looking, type PartToLook, type ToLook } from '../look.ts'
import type { Held } from '../same.ts'

/** A number below `most`, and the same ones in each run. */
const chance = (seed: number) => (most: number): number => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0; return Math.floor((seed / 2 ** 32) * most) }

const TEXT: Held = { sort: 'text', currency: null, zone: null }
const MONEY: Held = { ...TEXT, sort: 'number', currency: 'EUR' }
const field = (at: number, held = TEXT, currencyAt: number | null = null) => ({ at, held, currencyAt })
/** key, name, country, changed */
const CRM: PartToLook = { name: 'crm', key: { at: [0], fields: ['account_no'], rule: { strip: 'C-', zeros: 'none' }, numbers: [] }, fields: [field(1), field(2), null], changed: { at: 3, zone: null, isDay: false }, label: 1 }
/** key, name, country, limit, changed */
const ERP: PartToLook = { name: 'erp', key: { at: [0], fields: ['kunnr'], rule: { zeros: 'none' }, numbers: [] }, fields: [field(1), field(2), field(3, MONEY)], changed: { at: 4, zone: null, isDay: false }, label: null }
/** key, country, limit, currency */
const SHOP: PartToLook = { name: 'shop', key: { at: [0], fields: ['customer'], rule: {}, numbers: [] }, fields: [null, field(1), field(2, MONEY, 3)], changed: null, label: null }
const FIELDS: ToLook['fields'] = [{ name: 'name', leads: { part: 'crm' } }, { name: 'country', leads: { part: 'erp' } }, { name: 'limit', leads: { part: null } }]

function look(rows: ReadonlyArray<ReadonlyArray<ReadonlyArray<string | null>>>, { fields = FIELDS, list = null, parts = [CRM, ERP, SHOP] }: Partial<ToLook> = {}) {
  const looking = new Looking({ parts: parts.slice(0, rows.length), fields, list })
  for (const [part, all] of rows.entries()) for (const row of all) looking.add(part, row)
  return looking.end()
}
const OLD = '2026-01-01 10:00'
const NEW = '2026-03-01 10:00'

describe('how many records differ', () => {
  const crm = [['C-1', 'Nordwerk GmbH', 'DE', OLD], ['C-2', 'Anna Berg', 'FR', NEW], ['C-3', 'Lind AG', null, OLD], ['C-4', 'Only here', 'PL', OLD], ['C-5', 'Same', 'DE', OLD]]
  const erp = [['0001', 'NORDWERK GMBH', 'DE', '10.00', NEW], ['0002', 'Anna Lind', 'DE', '20', OLD], ['0003', 'Lind AG', 'PL', '0', OLD], ['0005', 'Same', 'DE', null, OLD], ['0099', 'Nobody knows it', 'DE', '1', OLD]]

  test('for each field: real ones, those that are only spelled in another way, and who was changed last', () => {
    const { things, rows, fields: [name, country, limit] } = look([crm, erp])
    expect(things).toBe(5)
    expect(rows).toEqual({ crm: { all: 5, without: 0, twice: 0 }, erp: { all: 5, without: 0, twice: 0 } })
    expect(name).toEqual({
      field: 'name', beside: 'crm', compared: 4, differ: 1, spelling: 1, apart: 0,
      parts: { crm: { there: 4, filled: 4, missing: 0, differ: 0, spelling: 0, apart: 0, newest: 1 }, erp: { there: 4, filled: 4, missing: 1, differ: 1, spelling: 1, apart: 0, newest: 0 } },
    })
    // the CRM has no country of C-3: nothing that differs, but something that is missing. The ERP, which counts, has no such record as the fifth one, whose country the CRM has
    expect(country).toMatchObject({ beside: 'erp', compared: 3, differ: 1, spelling: 0, parts: { crm: { there: 4, filled: 3, missing: 1, differ: 1, newest: 1 }, erp: { filled: 4, missing: 1, differ: 0 } } })
    // one part alone has it, so there is nothing to hold it against
    expect(limit).toMatchObject({ compared: 0, differ: 0, parts: { erp: { there: 0 } } })
  })

  test('the value of the part that counts is missing, and another one has it', () => {
    const { fields: [, country] } = look([[['C-1', 'a', 'DE', OLD]], [['1', 'a', ' ', null, OLD]]])
    expect(country).toMatchObject({ compared: 0, differ: 0, parts: { crm: { filled: 1, missing: 0 }, erp: { filled: 0, missing: 1 } } })
  })

  test('one system for each country: of each record the one that has it is heard, and how many the one that counts does not have', () => {
    const { fields: [, country, limit] } = look([[['C-1', 'a', null, OLD], ['C-2', 'b', null, OLD], ['C-3', 'c', null, OLD]], [['1', 'a', 'DE', '5', OLD]], [['2', 'FR', '7', 'EUR'], ['3', 'FR', '9', 'EUR']]])
    for (const one of [country, limit]) expect(one).toMatchObject({ beside: 'erp', compared: 0, differ: 0, parts: { shop: { missing: 1 }, erp: { missing: 2 } } })
    // the share of filled ones stays a share of the records that a system has
    expect(country!.parts['erp']).toMatchObject({ there: 1, filled: 1 })
  })

  test('three systems, three values: one record that differs', () => {
    const { fields: [, country, limit], list } = look([[['C-1', 'a', 'DE', OLD]], [['1', 'a', 'FR', '5', OLD]], [['1', 'PL', '7', 'EUR']]], { list: { field: 'country', kinds: ['different'], most: 10 } })
    expect(country).toMatchObject({ beside: 'erp', compared: 1, differ: 1, parts: { crm: { differ: 1 }, erp: { differ: 0 }, shop: { differ: 1 } } })
    expect(limit).toMatchObject({ beside: 'erp', compared: 1, differ: 1 })
    expect(list).toEqual({ all: 1, items: [{ key: ['C-1'], label: 'a', said: 'different', values: ['DE', 'FR', 'PL'], counts: 'erp', newest: null }] })
  })

  test('the part that counts has none, and the two others differ', () => {
    const { fields: [, country], list } = look([[['C-1', 'a', 'DE', OLD]], [['1', 'a', null, '5', OLD]], [['1', 'PL', '5', 'EUR']]], { list: { field: 'country', kinds: ['different'], most: 10 } })
    expect(country).toMatchObject({ beside: 'erp', compared: 1, differ: 1, parts: { crm: { missing: 0, differ: 0 }, erp: { missing: 1 }, shop: { missing: 0, differ: 1 } } })
    expect(list!.items[0]).toMatchObject({ values: ['DE', null, 'PL'], counts: null })
  })

  test('amounts in two currencies are counted apart, and the list shows them with it', () => {
    const { fields: [, , limit], list } = look([[['C-1', 'a', 'DE', OLD], ['C-2', 'b', 'DE', OLD]], [['1', 'a', 'DE', '100', OLD], ['2', 'b', 'DE', '100', OLD]], [['1', 'DE', '110', 'USD'], ['2', 'DE', '100.0', 'EUR']]], { list: { field: 'limit', kinds: ['apart'], most: 10 } })
    expect(limit).toMatchObject({ compared: 2, differ: 0, apart: 1 })
    expect(list).toMatchObject({ all: 1, items: [{ said: 'apart', values: [null, '100', '110 USD'], counts: null }] })
  })

  test('a row without a key, and two rows with one key: the one that says more counts', () => {
    const { rows, fields: [name], list } = look([[['C-1', 'Nordwerk', 'DE', OLD], ['', 'nobody', 'DE', OLD], [null, 'nobody', 'DE', OLD]], [['1', null, null, null, null], ['01', 'Südwerk', 'DE', '1', NEW], ['001', null, 'DE', '1', NEW]]], { list: { field: 'name', kinds: ['different'], most: 5 } })
    expect(rows).toEqual({ crm: { all: 3, without: 2, twice: 0 }, erp: { all: 3, without: 0, twice: 2 } })
    expect(name).toMatchObject({ compared: 1, differ: 1 })
    expect(list!.items).toEqual([{ key: ['C-1'], label: 'Nordwerk', said: 'different', values: ['Nordwerk', 'Südwerk'], counts: 'crm', newest: 'erp' }])
  })

  test('nobody was changed last when the two were changed at one time, or one of them on a day without a time', () => {
    const on = (one: string, other: string, isDay = false) => look([[['C-1', 'a', 'DE', one]], [['1', 'b', 'DE', '1', other]]], { parts: [CRM, { ...ERP, changed: { at: 4, zone: 'Europe/Berlin', isDay } }], list: { field: 'name', kinds: ['different'], most: 1 } }).list!.items[0]!.newest
    expect([on('2026-07-01 08:00', '2026-07-01 10:00'), on('2026-07-01 08:01', '2026-07-01 10:00'), on('2026-07-01 08:01', '2026-07-01', true), on('2026-07-01 08:01', '2026-07-02', true), on('', '2026-07-02')]).toEqual([null, 'crm', null, 'erp', null])
  })

  test('a list has as many as were asked for, and says how many there are', () => {
    const many = Array.from({ length: 30 }, (_, at) => [`C-${at + 1}`, `Name ${at}`, 'DE', OLD])
    const { list } = look([many, many.map(([key]) => [key!.slice(2), `Another ${key}`, 'DE', '1', OLD])], { list: { field: 'name', kinds: ['different'], most: 4 } })
    expect(list!.all).toBe(30)
    expect(list!.items.map(({ key }) => key[0])).toEqual(['C-1', 'C-2', 'C-3', 'C-4'])
  })
})

test('which one counts can hang on another field: two systems for two countries', () => {
  const leads = { part: 'erp', by: { field: 1, parts: { US: 'shop' } } }
  const crm = [['C-1', 'a', 'US', OLD], ['C-2', 'b', 'DE', OLD], ['C-3', 'c', null, OLD]]
  const erp = [['1', 'a', 'US', '100', OLD], ['2', 'b', 'DE', '100', OLD], ['3', 'c', null, '100', OLD]]
  const shop = [['1', 'US', '200', 'EUR'], ['2', 'DE', '200', 'EUR'], ['3', null, '200', 'EUR']]
  const { list } = look([crm, erp, shop], { fields: [FIELDS[0]!, FIELDS[1]!, { name: 'limit', leads }], list: { field: 'limit', kinds: ['different'], most: 9 } })
  expect(list!.items.map(({ key, counts }) => [key[0], counts])).toEqual([['C-1', 'shop'], ['C-2', 'erp'], ['C-3', 'erp']])
})

describe('one system has several rows of a record, and the map does not say which one counts (#2427)', () => {
  const crm = [['C-1', 'Nordwerk', 'DE', OLD]]
  const narrow = (part: PartToLook, field: number): PartToLook => ({ ...part, fields: part.fields.map((one, at) => (at === field ? one : null)) })
  /** As the list of one field is read: nothing of the other columns is there. */
  const only = (part: PartToLook, field: number, rows: ReadonlyArray<ReadonlyArray<string | null>>) => {
    const { at, currencyAt = null } = part.fields[field] ?? { at: -1 }
    return rows.map((row) => row.map((value, place) => (part.key.at.includes(place) || place === at || place === currencyAt || place === part.changed?.at ? value : null)))
  }

  test('the count of all fields and the list of one say the same, whatever stands in the other columns', () => {
    const erp = [['1', null, 'DE', '5', OLD], ['01', 'Nordwerk', 'AT', '5', OLD]]
    // the second row says more, and for the country alone the first value is the one that counts
    for (const rows of [erp, erp.toReversed()]) {
      const { fields: [, country], rows: read } = look([crm, rows])
      expect([country, read.erp]).toMatchObject([{ compared: 1, differ: 1, parts: { erp: { filled: 1 } } }, { all: 2, twice: 1 }])
      const { list } = look([only(CRM, 1, crm), only(ERP, 1, rows)], { parts: [narrow(CRM, 1), narrow(ERP, 1)], list: { field: 'country', kinds: ['different'], most: 9 } })
      expect(list).toMatchObject({ all: 1, items: [{ values: ['DE', 'AT'] }] })
    }
  })
  test('of two rows with one value the one that was changed last says when', () => {
    const erp = [['1', 'Südwerk', 'DE', '5', '2025-01-01 10:00'], ['1', 'Südwerk', 'FR', null, NEW]]
    for (const rows of [erp, erp.toReversed()]) expect(look([crm, rows]).fields[0]!.parts.erp!.newest).toBe(1)
  })
  test('with any rows', () => {
    const next = chance(11)
    const one = (from: readonly (string | null)[]) => from[next(from.length)]!
    for (let round = 0; round < 60; round++) {
      const ours = Array.from({ length: 6 }, (_, at) => [`C-${at}`, one(['a', 'b', null]), one(['DE', 'FR', null]), one([OLD, NEW])])
      const theirs = Array.from({ length: 14 }, () => [String(next(6)).padStart(1 + next(3), '0'), one(['a', 'b', 'c', null]), one(['DE', 'FR', 'AT', null]), one(['1', '2', null]), one([OLD, NEW, null])])
      const shop = Array.from({ length: 9 }, () => [String(next(6)), one(['DE', 'AT', null]), one(['1', '3', null]), one(['EUR', 'USD', null])])
      const { fields } = look([ours, theirs, shop])
      for (const [at, { name }] of FIELDS.entries()) for (const [said, kinds] of [['differ', ['different']], ['apart', ['apart']]] as const) {
        const { list } = look([only(CRM, at, ours), only(ERP, at, theirs), only(SHOP, at, shop)], { parts: [CRM, ERP, SHOP].map((part) => narrow(part, at)), list: { field: name, kinds, most: 99 } })
        expect([round, name, said, list!.all]).toEqual([round, name, said, fields[at]![said]])
      }
    }
  })
})

test('names that JavaScript has for itself are names as all others', () => {
  const { fields: [name] } = look([[['constructor', '__proto__', 'DE', OLD]], [['constructor', 'toString', 'DE', '1', OLD]]])
  expect(name).toMatchObject({ compared: 1, differ: 1 })
})

test('200,000 records of two systems in a few seconds', () => {
  const begun = performance.now()
  const looking = new Looking({ parts: [CRM, ERP], fields: FIELDS, list: null })
  for (let at = 0; at < 200_000; at++) looking.add(0, [`C-${at}`, `Nordwerk ${at} GmbH`, 'DE', OLD])
  for (let at = 0; at < 200_000; at++) looking.add(1, [String(at).padStart(10, '0'), at % 100 === 0 ? `Südwerk ${at} GmbH` : at % 50 === 1 ? `NORDWERK ${at} GMBH` : `Nordwerk ${at} GmbH`, 'DE', '1', NEW])
  const { fields: [name] } = looking.end()
  expect(name).toMatchObject({ compared: 200_000, differ: 2_000, spelling: 4_000 })
  expect(performance.now() - begun).toBeLessThan(8_000)
}, 20_000)
