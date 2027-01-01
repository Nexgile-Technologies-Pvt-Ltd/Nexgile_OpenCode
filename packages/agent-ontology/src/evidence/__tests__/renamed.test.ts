/** "It is the same": the entry says the new name, and nothing else about it is different. */
import { describe, expect, test } from 'bun:test'
import { sourceChanges, withNewPlace, type DatabaseNeed, type Renamed, type SourceNow } from '../index.ts'
import { HEAD, needsFor } from './entries.ts'

const KNA1 = { schema: 'dbo', name: 'KNA1' }
const column = (from: string, to: string, table = KNA1): Renamed => ({ from: { table, column: from }, to: { table, column: to } })
const table = (to: { schema: string; name: string }): Renamed => ({ from: { table: KNA1, column: null }, to: { table: to, column: null } })
const text = { type: 'string' }
const customer = { ...HEAD, id: 'customer', table: 'dbo.KNA1', key: ['number'], source: { kind: 'database', ref: 'erp', place: 'dbo.KNA1' }, fields: { number: { ...text, column: 'KUNNR', title: 'Number' }, LAND1: text, name: { ...text, column: 'NAME1' } } }
const say = (content: object, renamed: Renamed, engine: SourceNow['engine'] = 'sqlserver') => withNewPlace(content as Record<string, unknown>, renamed, engine)

describe('a column has another name', () => {
  test('its field keeps its own name, so numbers and links go on', () => {
    expect(say(customer, column('KUNNR', 'CUSTOMER_NO'))).toEqual({ ...customer, fields: { ...customer.fields, number: { ...text, title: 'Number', column: 'CUSTOMER_NO' } } })
    expect(say(customer, column('LAND1', 'COUNTRY'))).toEqual({ ...customer, fields: { ...customer.fields, LAND1: { ...text, column: 'COUNTRY' } } })
    // the order of the fields is the one that people gave them
    expect(Object.keys(say(customer, column('KUNNR', 'X'))!.fields as object)).toEqual(['number', 'LAND1', 'name'])
  })
  test('a column that is called like its field needs no word about it', () => {
    expect(say(customer, column('NAME1', 'name'))!.fields).toEqual({ ...customer.fields, name: text })
  })
  test('the entry of another table, or one that does not name it, stays as it is', () => {
    expect(say(customer, column('KUNNR', 'X', { schema: 'dbo', name: 'LFA1' }))).toBeNull()
    expect(say(customer, column('ERDAT', 'X'))).toBeNull()
    expect(say({ ...HEAD, object: 'customer', formula: 'count(*)', source: { kind: 'person', ref: 'Mia' } }, column('KUNNR', 'X'))).toBeNull()
  })
  test('capitals count where the database counts them', () => {
    expect(say(customer, column('kunnr', 'X'))).not.toBeNull()
    expect(say(customer, column('kunnr', 'X'), 'postgresql')).toBeNull()
  })
  test('a source that names the column, and both sides of a link', () => {
    const number = { ...HEAD, source: [{ kind: 'database', ref: 'erp', place: 'dbo.KNA1.LAND1' }, { kind: 'person', ref: 'dbo.KNA1.LAND1' }] }
    expect(say(number, column('LAND1', 'COUNTRY'))!.source).toEqual([{ kind: 'database', ref: 'erp', place: 'dbo.KNA1.COUNTRY' }, { kind: 'person', ref: 'dbo.KNA1.LAND1' }])
    const link = { ...HEAD, source: { kind: 'database', ref: 'erp', place: 'dbo.VBAK.KUNNR -> dbo.KNA1.KUNNR' } }
    expect(say(link, column('KUNNR', 'NO.'))!.source).toEqual({ kind: 'database', ref: 'erp', place: 'dbo.VBAK.KUNNR -> dbo.KNA1."NO."' })
  })
  test('everything that a read says about it', () => {
    const read = { ...HEAD, source: { kind: 'person', ref: 'Mia' }, connection: 'erp', call: { table: 'dbo.KNA1', columns: { id: 'KUNNR', name: 'NAME1' }, where: [{ column: 'KUNNR', equals: '${input.id}' }, { column: 'LAND1', equals: 'KUNNR' }], order: [{ column: 'KUNNR', direction: 'up' }], person: { column: 'KUNNR' }, limit: 5 } }
    expect(say(read, column('KUNNR', 'NO'))!.call).toEqual({ table: 'dbo.KNA1', columns: { id: 'NO', name: 'NAME1' }, where: [{ column: 'NO', equals: '${input.id}' }, { column: 'LAND1', equals: 'KUNNR' }], order: [{ column: 'NO', direction: 'up' }], person: { column: 'NO' }, limit: 5 })
  })
  test('a query that a person wrote is theirs to change', () => {
    expect(say({ ...HEAD, source: { kind: 'person', ref: 'Mia' }, connection: 'erp', call: { query: 'select KUNNR from dbo.KNA1', limit: 1 } }, column('KUNNR', 'X'))).toBeNull()
  })
})

describe('a table has another name', () => {
  test('the entry and its source name the new one', () => {
    expect(say({ ...customer, source: { kind: 'database', ref: 'erp', place: 'dbo.KNA1.LAND1 = dbo.T005.LAND1' } }, table({ schema: 'erp', name: 'CUSTOMER' }))).toEqual({ ...customer, table: 'erp.CUSTOMER', source: { kind: 'database', ref: 'erp', place: 'erp.CUSTOMER.LAND1 = dbo.T005.LAND1' } })
  })
  test('a name with a point or a quote in it is found again', () => {
    const odd = { schema: 'Größen', name: 'Kunden "v1.2"' }
    const entry = say(customer, table(odd))!
    expect(entry.table).toBe('Größen."Kunden ""v1.2"""')
    const now: SourceNow = { engine: 'sqlserver', tables: [{ ...odd, kind: 'table', columns: ['KUNNR', 'LAND1', 'NAME1'].map((name) => ({ name, type: 'nvarchar(10)' })) }] }
    expect(sourceChanges(needsFor({ objects: { customer: entry } })[0] as DatabaseNeed, null, now, 'x')).toEqual([])
  })
})

test('what was found as a likely name makes the entry right again', () => {
  const columns = (names: string[]) => names.map((name) => ({ name, type: 'nvarchar(10)' }))
  const before: SourceNow = { engine: 'sqlserver', tables: [{ ...KNA1, kind: 'table', columns: columns(['KUNNR', 'NAME1', 'LAND1', 'ORT01']) }] }
  const now: SourceNow = { engine: 'sqlserver', tables: [{ schema: 'erp', name: 'CUSTOMER', kind: 'table', columns: columns(['KUNNR', 'NAME1', 'LAND1', 'ORT01']) }] }
  const later: SourceNow = { engine: 'sqlserver', tables: [{ schema: 'erp', name: 'CUSTOMER', kind: 'table', columns: columns(['KUNNR', 'NAME1', 'COUNTRY', 'ORT01']) }] }
  const look = (entry: object, then: SourceNow, is: SourceNow) => sourceChanges(needsFor({ objects: { customer: entry } })[0] as DatabaseNeed, then, is, 'x')
  const repair = (entry: object, [change]: ReturnType<typeof look>) => say(entry, { from: { table: change!.table, column: change!.column }, to: change!.fits[0]! })!
  const moved = look(customer, before, now)
  expect(moved).toMatchObject([{ isLikely: true }])
  const first = repair(customer, moved)
  expect(look(first, now, now)).toEqual([])
  const again = look(first, now, later)
  expect(again).toMatchObject([{ isLikely: true, column: 'LAND1' }])
  const second = repair(first, again)
  expect(look(second, later, later)).toEqual([])
  expect(second).toMatchObject({ table: 'erp.CUSTOMER', fields: { LAND1: { column: 'COUNTRY' } } })
})
