/** What two lists of a source say about an entry of the company map. The same on real databases: `source-changes.integration.ts` of the Runtime. */
import { describe, expect, test } from 'bun:test'
import { newTables, sourceChanges, type DatabaseNeed, type SourceNow, type SourceTable } from '../index.ts'
import { needsFor } from './entries.ts'

const table = (place: string, columns: Record<string, string>, more: Partial<SourceTable> = {}): SourceTable => {
  const at = place.indexOf('.')
  return { schema: place.slice(0, at), name: place.slice(at + 1), kind: 'table', columns: Object.entries(columns).map(([name, type]) => ({ name, type })), ...more }
}
const source = (tables: SourceTable[], engine: SourceNow['engine'] = 'sqlserver'): SourceNow => ({ engine, tables })
const KNA1 = { KUNNR: 'nvarchar(10)', NAME1: 'nvarchar(35)', LAND1: 'nvarchar(3)', ERDAT: 'date', UMSATZ: 'decimal(13,2)', AENDERUNG: 'datetime2' }
const without = (columns: Record<string, string>, ...names: string[]) => Object.fromEntries(Object.entries(columns).filter(([name]) => !names.includes(name)))
/** The same columns, where some have another name, another type or something behind them. */
const changed = (columns: Record<string, string>, how: Record<string, Record<string, string>>) => Object.fromEntries(Object.entries(columns).flatMap(([name, type]) => (how[name] ? Object.entries(how[name]) : [[name, type]])))

const text = { type: 'string' }
const customer = { table: 'dbo.KNA1', key: ['number'], source: { kind: 'database', ref: 'erp' }, fields: { number: { ...text, column: 'KUNNR' }, name: { ...text, column: 'NAME1' }, country: { ...text, column: 'LAND1' }, turnover: { ...text, format: 'decimal', column: 'UMSATZ' }, changed_at: { ...text, format: 'date-time', column: 'AENDERUNG' } } }
const need = (entry: object = customer): DatabaseNeed => needsFor({ objects: { customer: entry } })[0] as DatabaseNeed
const look = (now: SourceTable[], { before = [table('dbo.KNA1', KNA1)], entry = customer, engine }: { before?: SourceTable[] | null; entry?: object; engine?: SourceNow['engine'] } = {}) =>
  sourceChanges(need(entry), before && source(before, engine), source(now, engine), 'object/customer')
const said = (...args: Parameters<typeof look>) => look(...args).map(({ effect, text: words, fits, isLikely }) => [effect, words, fits.map(({ column, table: { schema, name } }) => column ?? `${schema}.${name}`).join(' '), isLikely])

describe('nothing that an answer needs is another one', () => {
  const same: Array<[string, SourceTable[]]> = [
    ['nothing changed', [table('dbo.KNA1', KNA1)]],
    ['a new column', [table('dbo.KNA1', { ...KNA1, TELF1: 'nvarchar(16)' })]],
    ['a new column in the middle', [table('dbo.KNA1', changed(KNA1, { LAND1: { ORT01: 'nvarchar(35)', LAND1: 'nvarchar(3)' } }))]],
    ['another order', [table('dbo.KNA1', Object.fromEntries(Object.entries(KNA1).reverse()))]],
    ['a column that the entry does not name is gone', [table('dbo.KNA1', without(KNA1, 'ERDAT'))]],
    ['more room for a text and a number', [table('dbo.KNA1', { ...KNA1, NAME1: 'nvarchar(80)', UMSATZ: 'decimal(15,4)' })]],
    ['the same name in small letters, which is the same name there', [table('dbo.kna1', Object.fromEntries(Object.entries(KNA1).map(([name, type]) => [name.toLowerCase(), type])))]],
    ['a view in the place of the table', [table('dbo.KNA1', KNA1, { kind: 'view' })]],
    ['a new table', [table('dbo.KNA1', KNA1), table('dbo.RETURNS', { ID: 'int' })]],
  ]
  test.each(same)('%s', (_, now) => { expect(look(now)).toEqual([]) })
  test('and without an earlier look too', () => { for (const [, now] of same) expect(look(now, { before: null })).toEqual([]) })
  test('a type that nobody knows is asked about, and stops nothing at once', () => {
    expect(said([table('dbo.KNA1', { ...KNA1, NAME1: 'our_name' })]).map(([effect]) => effect)).toEqual(['maybe'])
  })
})

describe('a column is gone', () => {
  test('and another one stands at its place, with its type: it is probably that one', () => {
    const [change, ...more] = look([table('dbo.KNA1', changed(KNA1, { LAND1: { COUNTRY: 'nvarchar(3)' } }))])
    expect(more).toEqual([])
    expect(change).toEqual({
      effect: 'broken', code: 'gone', place: 'dbo.KNA1.LAND1', table: { schema: 'dbo', name: 'KNA1' }, column: 'LAND1', was: 'nvarchar(3)', is: null, isLikely: true,
      fits: [{ table: { schema: 'dbo', name: 'KNA1' }, column: 'COUNTRY', isAtSamePlace: true, isSameType: true }],
      fact: 'The column "LAND1" of the table "dbo.KNA1" is gone.', text: 'The column "LAND1" of the table "dbo.KNA1" is gone. It is probably called "COUNTRY" now.',
    })
  })
  test('the new name has more room, and its sort is the same', () => {
    expect(said([table('dbo.KNA1', changed(KNA1, { LAND1: { COUNTRY: 'varchar(60)' } }))])).toEqual([['broken', expect.stringContaining('probably called "COUNTRY"'), 'COUNTRY', true]])
  })
  test('and nothing fits', () => {
    expect(said([table('dbo.KNA1', without(KNA1, 'LAND1'))])).toEqual([['broken', 'The column "LAND1" of the table "dbo.KNA1" is gone.', '', false]])
    // a number is no country
    expect(said([table('dbo.KNA1', changed(KNA1, { LAND1: { POINTS: 'int' } }))])).toEqual([['broken', 'The column "LAND1" of the table "dbo.KNA1" is gone.', '', false]])
  })
  test('two fit: a person says which, and the one with the same type comes first', () => {
    expect(said([table('dbo.KNA1', changed(KNA1, { LAND1: { REGION: 'nvarchar(40)', COUNTRY: 'nvarchar(3)' } }))])).toEqual([['broken', 'The column "LAND1" of the table "dbo.KNA1" is gone. It could be "COUNTRY" or "REGION" now.', 'COUNTRY REGION', false]])
  })
  test('two neighbours have new names: the first one is the first one', () => {
    expect(said([table('dbo.KNA1', changed(KNA1, { NAME1: { NAME: 'nvarchar(35)' }, LAND1: { COUNTRY: 'nvarchar(3)' } }))]).map(([, , fits, isLikely]) => [fits, isLikely])).toEqual([['NAME', true], ['COUNTRY', true]])
  })
  test('two are gone and one has come: nobody can tell which of them it is', () => {
    expect(said([table('dbo.KNA1', changed(without(KNA1, 'LAND1'), { NAME1: { CALLED: 'nvarchar(35)' } }))]).map(([, , fits, isLikely]) => [fits, isLikely])).toEqual([['CALLED', false], ['CALLED', false]])
  })
  test('made anew at the end of the table: it could be that one', () => {
    expect(said([table('dbo.KNA1', { ...without(KNA1, 'LAND1'), COUNTRY: 'nvarchar(3)' })])).toEqual([['broken', 'The column "LAND1" of the table "dbo.KNA1" is gone. It could be "COUNTRY" now.', 'COUNTRY', false]])
  })
  test('one that was always there is not its new name', () => {
    expect(said([table('dbo.KNA1', without(KNA1, 'LAND1'))], { before: [table('dbo.KNA1', { ...KNA1, ORT01: 'nvarchar(3)' })] })[0]![2]).toBe('')
  })
  test('the account may not read it any more: that is what it says, and no other name is offered', () => {
    const [change] = look([table('dbo.KNA1', changed(KNA1, { LAND1: { COUNTRY: 'nvarchar(3)' } }), { others: ['LAND1'] })])
    expect(change).toMatchObject({ effect: 'broken', isForbidden: true, fits: [], text: 'The account of the connection may not read the column "LAND1" of the table "dbo.KNA1" any more.' })
  })
  test('without an earlier look it is missing all the same, and nobody guesses', () => {
    expect(said([table('dbo.KNA1', changed(KNA1, { LAND1: { COUNTRY: 'nvarchar(3)' } }))], { before: null })).toEqual([['broken', 'The column "LAND1" of the table "dbo.KNA1" is gone.', '', false]])
  })
  test('where capitals count, another way to write it is another name', () => {
    const before = [table('dbo.KNA1', KNA1)]
    expect(said([table('dbo.KNA1', changed(KNA1, { LAND1: { land1: 'nvarchar(3)' } }))], { before, engine: 'postgresql' })).toEqual([['broken', expect.stringContaining('probably called "land1"'), 'land1', true]])
  })
})

describe('a column holds something else', () => {
  test('a number is a text now', () => {
    expect(look([table('dbo.KNA1', { ...KNA1, UMSATZ: 'nvarchar(20)' })])).toMatchObject([{ effect: 'broken', code: 'other_sort', column: 'UMSATZ', was: 'decimal(13,2)', is: 'nvarchar(20)', fits: [] }])
  })
  test('a time has a time zone now, so each day begins at another hour', () => {
    expect(look([table('dbo.KNA1', { ...KNA1, AENDERUNG: 'datetimeoffset' })])).toMatchObject([{ effect: 'broken', code: 'type', column: 'AENDERUNG', text: 'The column "AENDERUNG" of the table "dbo.KNA1" was datetime2 and is datetimeoffset now, so each day begins at another hour.' }])
    // another word for the same
    expect(look([table('dbo.KNA1', { ...KNA1, AENDERUNG: 'datetime' })])).toEqual([])
  })
})

describe('a table is gone', () => {
  const before = [table('dbo.KNA1', KNA1), table('dbo.LFA1', { LIFNR: 'nvarchar(10)' })]
  test('it waits for a second look, because a release can take it away for a while', () => {
    expect(look([before[1]!], { before })).toMatchObject([{ effect: 'broken', isWhole: true, column: null, table: { schema: 'dbo', name: 'KNA1' }, fits: [], text: 'The table "dbo.KNA1" is gone, or the account of the connection may not see it any more.' }])
  })
  test('a new one with the same columns is probably the same, also in another schema and in another order', () => {
    for (const place of ['dbo.CUSTOMER', 'erp.KNA1']) expect(said([before[1]!, table(place, Object.fromEntries(Object.entries(KNA1).reverse()))], { before })).toEqual([['broken', `The table "dbo.KNA1" is gone, or the account of the connection may not see it any more. It is probably called "${place}" now.`, place, true]])
  })
  test('a copy that was always there is not its new name, and of two new ones nobody knows', () => {
    const copy = table('dbo.KNA1_2025', KNA1)
    expect(said([...before.slice(1), copy], { before: [...before, copy] })[0]![2]).toBe('')
    expect(said([...before.slice(1), copy, table('dbo.CUSTOMER', KNA1)], { before })[0]!.slice(2)).toEqual(['dbo.KNA1_2025 dbo.CUSTOMER', false])
    // but the one with the same name is meant before the others
    expect(said([...before.slice(1), copy, table('erp.KNA1', KNA1)], { before })[0]!.slice(2)).toEqual(['erp.KNA1', true])
  })
  test('one that has lost a column can be it', () => {
    expect(said([before[1]!, table('dbo.CUSTOMER', without(KNA1, 'ERDAT'))], { before })[0]!.slice(2)).toEqual(['dbo.CUSTOMER', false])
    expect(said([before[1]!, table('dbo.OTHER', { A: 'int', KUNNR: 'nvarchar(10)' })], { before })[0]!.slice(2)).toEqual(['', false])
  })
  test('a table that is not where the entry says, and was never seen there', () => {
    expect(said([before[1]!], { before: null })).toEqual([['broken', 'The table "dbo.KNA1" is gone, or the account of the connection may not see it any more.', '', false]])
  })
})

test('names with a point, in quotes and with letters of other languages are found again', () => {
  const entry = { ...customer, table: '"Größen".[Kunden v1.2]', key: ['id'], fields: { id: { ...text, column: 'Nr.' }, place: { ...text, column: 'Straße 😀' } } }
  const before = [{ schema: 'Größen', name: 'Kunden v1.2', kind: 'table' as const, columns: [{ name: 'Nr.', type: 'int' }, { name: 'Straße 😀', type: 'nvarchar(50)' }, { name: 'مدينة', type: 'nvarchar(50)' }] }]
  const now = [{ ...before[0]!, columns: [before[0]!.columns[0]!, { name: '<b>Ort</b>', type: 'nvarchar(50)' }, before[0]!.columns[2]!] }]
  expect(look(before, { before, entry })).toEqual([])
  expect(look(now, { before, entry })).toMatchObject([{ column: 'Straße 😀', table: { schema: 'Größen', name: 'Kunden v1.2' }, isLikely: true, fits: [{ column: '<b>Ort</b>' }] }])
})

test('a table that is new, and one that somebody has made again', () => {
  const before = source([table('dbo.A', { id: 'int' })])
  expect(newTables(before, source([table('dbo.A', { id: 'int' }), table('dbo.RETURNS', { id: 'int' })]))).toEqual([{ schema: 'dbo', name: 'RETURNS' }])
  expect(newTables(before, source([]))).toEqual([])
})

test('a thousand entries of a source with five thousand tables take less than a second', () => {
  const tables = Array.from({ length: 5_000 }, (_, at) => table(`dbo.T${at}`, KNA1))
  const now = tables.map((one, at) => (at % 10 === 0 ? table(`dbo.T${at}`, changed(KNA1, { LAND1: { COUNTRY: 'nvarchar(3)' } })) : one))
  const [then, today] = [source(tables), source(now)]
  const began = performance.now()
  let found = 0
  for (let at = 0; at < 1_000; at++) found += sourceChanges(need({ ...customer, table: `dbo.T${at}` }), then, today, 'x').length
  expect(found).toBe(100)
  expect(performance.now() - began).toBeLessThan(1_000)
})
