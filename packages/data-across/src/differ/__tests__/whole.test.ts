/** All fields of a thing beside each other: what each system is asked for, and that the numbers and the list are those that somebody counts by hand in `firms.ts`. */
import { describe, expect, test } from 'bun:test'
import { askableOf } from '@nexgile/agent-spec/asked'
import { type ColumnsOf, Looking, wholeOf } from '../index.ts'
import { made, mapWith, OBJECTS } from './firms.ts'

const all: ColumnsOf = (object) => Object.entries(OBJECTS[object as keyof typeof OBJECTS].fields).map(([name, field]) => ({ name: (field as { column?: string }).column ?? name, kind: 'text' as const }))
const thingOf = ({ connections = ['crm', 'erp', 'shop'], elsewhere = [] as string[], leads }: { connections?: string[]; elsewhere?: string[]; leads?: Record<string, string> } = {}) =>
  askableOf(mapWith(leads ? { leads } : {}), Object.keys(OBJECTS), () => true, ['boss'], { things: ['customer'], connections, elsewhere: { customer: elsewhere } }).tables.find(({ thing }) => thing)!
type Options = Partial<Parameters<typeof wholeOf>[1]>
const whole = (thing = thingOf(), more: Options = {}) => wholeOf(thing, { columnsOf: all, today: '2026-12-31', limit: 1_000, ...more })
async function look(thing = thingOf(), more: Options = {}) {
  const found = whole(thing, more)!
  const sources = await made()
  const looking = new Looking(found.of)
  for (const [at, part] of found.parts.entries()) for (const row of await sources.ask(part, null)) looking.add(at, row)
  return looking.end()
}

describe('the fields of a thing that several systems have', () => {
  test('are counted as somebody counts them by hand', async () => {
    const { things, fields } = await look()
    expect(things).toBe(4)
    expect(fields.map(({ field, beside, compared, differ, spelling, apart }) => [field, beside, compared, differ, spelling, apart])).toEqual([
      // 12 KGM and 13 kg; 12 KGM and 12 pieces
      ['stock', 'erp', 2, 1, 0, 1],
      // "Nordwerk GmbH" is only written in capitals; "Lind & Söhne AG" is another name
      ['name', 'crm', 3, 1, 1, 0],
      // of the third one the ERP has none, and the other two say PL and AT
      ['country', 'erp', 3, 2, 0, 0],
      // 1000 and 900; 20 EUR and 20 USD; 5 and 5
      ['credit_limit', 'erp', 3, 1, 0, 1],
      // nobody has decided: Berg and Lind
      ['in_charge', 'crm', 3, 1, 0, 0],
      ['since', 'crm', 2, 1, 0, 0],
      // agents never hear what the ERP has there, and people may know that the two differ
      ['secret', 'crm', 1, 1, 0, 0],
    ].toSorted((a, b) => fields.findIndex(({ field }) => field === a[0]) - fields.findIndex(({ field }) => field === b[0])))
    expect(fields.find(({ field }) => field === 'country')!.parts).toMatchObject({ erp: { there: 3, filled: 2, missing: 1 }, crm: { there: 3, filled: 3, missing: 0 }, shop: { there: 3, filled: 3, missing: 0 } })
  })
  test('one field with each difference, by the name of the record', async () => {
    const { list, fields } = await look(thingOf(), { list: { field: 'country', kinds: ['different'], most: 10 } })
    expect(fields).toHaveLength(1)
    expect(list).toEqual({
      all: 2, items: [
        { key: ['C-0002'], label: 'Lind AG', said: 'different', values: ['FR', 'DE', 'AT'], counts: 'erp', newest: null }, { key: ['C-0003'], label: 'Kern KG', said: 'different', values: ['PL', null, 'AT'], counts: null, newest: null },
      ],
    })
  })
  test('the last change goes along where a system has it, by its own clock', () => {
    const columnsOf: ColumnsOf = (object) => [...all(object)!, ...(object === 'debtor' ? [{ name: 'AEDAT', kind: 'moment' as const }] : [])]
    const { of, parts } = whole(thingOf(), { columnsOf })!
    expect(of.parts.map(({ name, changed }) => [name, changed])).toEqual([['crm', null], ['erp', { at: parts[1]!.asks.columns.length - 1, zone: 'Europe/Berlin', isDay: false }], ['shop', null]])
    expect(parts[1]!.tables[0]!.fields).toMatchObject({ 'changed last': { column: 'AEDAT' } })
  })
  test('and where that system keeps the day as 20261104, when the map says so', () => {
    const columnsOf: ColumnsOf = (object) => [...all(object)!, ...(object === 'debtor' ? [{ name: 'AEDAT', kind: 'integer' as const }] : [])]
    const thing = thingOf()
    const withField = (field: object) => ({ ...thing, thing: { ...thing.thing!, parts: thing.thing!.parts.map((part) => (part.name !== 'erp' ? part : { ...part, table: { ...part.table, fields: { ...part.table.fields, changed_on: { column: 'aedat', ...field } as never } } })) } })
    const number = whole(withField({ type: 'integer' }), { columnsOf })!
    expect(number.of.parts[1]!.changed).toBeNull()
    const { of, parts } = whole(withField({ type: 'string', format: 'date', written: 'yyyymmdd' }), { columnsOf })!
    expect(of.parts[1]!.changed).toMatchObject({ isDay: true })
    expect(parts[1]!.tables[0]!.fields).toMatchObject({ 'changed last': { type: 'string', format: 'date', column: 'AEDAT', written: 'yyyymmdd' } })
  })
})

describe('where the map says which row of a system counts, the same one is counted that counts in an answer', () => {
  const erp = { object: 'debtor', key: 'kunnr', zeros: 'none', fields: { name: 'name1', since: 'created' } }
  const thingWith = (more: object) => askableOf(mapWith({ in: { crm: { object: 'account', key: 'no', strip: 'C-', zeros: 'none' }, erp: { ...erp, ...more } } }), Object.keys(OBJECTS), () => true, ['boss'], { things: ['customer'], connections: ['crm', 'erp'], elsewhere: {} }).tables.find(({ thing }) => thing)!
  const namesOf = async (more: object, debtors: Array<Record<string, string>>) => {
    const found = whole(thingWith(more), { list: { field: 'name', kinds: ['different', 'spelling'], most: 10 } })!
    const sources = await made({ debtors })
    const looking = new Looking(JSON.parse(JSON.stringify(found.of)) as typeof found.of)
    for (const [at, part] of found.parts.entries()) for (const row of await sources.ask(part, null)) looking.add(at, row)
    return looking.end().list!.items.map(({ values }) => values)
  }
  const old = { kunnr: '0099', new_no: '0002', name1: 'Lind before', country: 'DE', in_charge: 'Lind' }
  test('a row with a new number belongs to that one, and the row that has it itself goes before', async () => {
    expect(await namesOf({ moved_to: 'new_no' }, [old])).toEqual([['Lind AG', 'Lind before']])
    expect(await namesOf({ moved_to: 'new_no' }, [old, { kunnr: '0002', name1: 'Lind AG' }])).toEqual([])
    expect(await namesOf({}, [old])).toEqual([])
  })
  test('of several rows the first one by its day, also when a later one says more', async () => {
    const rows: Array<Record<string, string>> = [{ kunnr: '00002', name1: 'A later letter', country: 'DE', in_charge: 'Lind', created: '2021-05-07 10:01' }, { kunnr: '0002', name1: 'Lind AG', created: '2021-05-07 10:00' }]
    expect(await namesOf({ first_by: 'created' }, rows)).toEqual([])
    expect(await namesOf({}, rows)).toEqual([['Lind AG', 'A later letter']])
  })
  test('the same rows are asked for by their keys, and a system whose word about it is hidden is left out', () => {
    const thing = thingWith({ moved_to: 'new_no' })
    expect(whole(thing)!.keys.map(({ columns, moved }) => [columns, moved])).toEqual([[['t0.no'], undefined], [['t0.kunnr'], 't0.new_no']])
    expect(whole(thing, { columnsOf: (object) => all(object)!.filter(({ name }) => name !== 'new_no') })).toBeNull()
  })
})

describe('what is left out', () => {
  const names = (found: ReturnType<typeof whole>) => found?.of.fields.map(({ name }) => name) ?? null
  const without = (object: string, ...columns: string[]): ColumnsOf => (id) => all(id)!.filter(({ name }) => id !== object || !columns.includes(name))
  test('a system that is not there, a hidden column, and a table that nobody sees', () => {
    expect(names(whole(thingOf({ connections: ['crm'] })))).toBeNull()
    expect(names(whole(thingOf(), { columnsOf: without('debtor', 'name1') }))).not.toContain('name')
    // the country counts in the ERP, and it is hidden there: the other two are not held beside each other
    expect(names(whole(thingOf(), { columnsOf: without('debtor', 'country') }))).not.toContain('country')
    // without its key nobody finds a row of the ERP, which counts for most of them, and the CRM and the shop share nothing else
    expect(names(whole(thingOf(), { columnsOf: without('debtor', 'kunnr') }))).toBeNull()
  })
  test('without the part that leads there is no thing', () => {
    expect(whole(thingOf(), { columnsOf: without('account', 'no') })).toBeNull()
    expect(whole(thingOf(), { columnsOf: (id) => (id === 'account' ? null : all(id)) })).toBeNull()
  })
  test('a field whose leading part is not there for them counts as undecided in the numbers, and as somebody else\'s in an answer', () => {
    expect(whole(thingOf({ elsewhere: ['country'], leads: {} }))!.of.fields.find(({ name }) => name === 'country')).toEqual({ name: 'country', leads: { part: null } })
  })
})
