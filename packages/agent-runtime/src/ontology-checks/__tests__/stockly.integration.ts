/**
 * The checks of the map on the made-up company Stockly. What is wrong in its data was planted and written down by somebody else and before
 * (`STOCKLY_WRONG` in infra/dev/fake-business/stockly.ts). The account is that of a reader who may not read everything.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { checkMap, withResults, type CheckOptions, type Finding, type FindingCode, type Looks } from '@nexgile/agent-ontology/checks'
import { EMPTY_MAP, keyOf, type BusinessMap } from '@nexgile/agent-ontology/entry'
import { draftFromDatabase, placeDrafts } from '@nexgile/agent-ontology/from-sql'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { SQL } from 'bun'
import { installStockly, STOCKLY_DAY, STOCKLY_LINKS, STOCKLY_OBJECTS, STOCKLY_WRONG, stocklyUrl, type WrongKind } from '../../../../../infra/dev/fake-business/stockly.ts'
import { openPostgres, type OpenedDatabase } from '../../sql-reader/index.ts'

let database: TestDatabase
let admin: SQL
let reader: OpenedDatabase
let map: BusinessMap
let looks: Looks

const check = (one: OpenedDatabase, more: Partial<CheckOptions> = {}) => checkMap({ map, databases: new Map([['stockly', one]]), today: STOCKLY_DAY, ...more })

beforeAll(async () => {
  database = await createTestDatabase({ migrate: false, report: false })
  await installStockly(database.url)
  admin = new SQL(database.url, { max: 1 })
  reader = openPostgres({ url: stocklyUrl(database.url, 'reader', true), name: 'stockly' })
  const drafts = await draftFromDatabase({ reader: reader.reader, tables: await reader.reader.list() })
  ;({ map } = await placeDrafts(EMPTY_MAP, reader.reader, drafts, { kind: 'program', name: 'from-sql' }, '2026-12-25T00:00:00Z'))
  // what somebody who knows the company says about the table without a key
  const lines = map.entries.find(({ content }) => content.table === 'public.shipment_lines')!
  lines.content = { ...lines.content, key: ['shipment_id', 'line_no'] }
  looks = await check(reader)
}, 60_000)
afterAll(async () => {
  await reader?.close()
  await admin?.close()
  await database?.drop()
})

const KIND: Partial<Record<FindingCode, WrongKind>> = { no_partner: 'no_partner', several_partners: 'two_partners', key_twice: 'key_twice', mostly_empty: 'mostly_empty', always_same: 'always_same', stale: 'stale' }
const plain = (table: string) => table.replaceAll('"', '')
const tableOf = (id: string) => map.entries.find(({ kind, content }) => kind === 'object' && content.id === id)?.content
/** Every finding with the table that it is about. */
const findings = (all: Looks): (Finding & { table: string; entry: string })[] =>
  map.entries.flatMap((entry) => {
    const object = entry.kind === 'object' ? entry.content : tableOf((entry.content.from as { object: string }).object)!
    const columns = (names: string[]) => names.map((name) => (object.fields as Record<string, { column?: string }>)[name]?.column ?? name)
    return (all.get(keyOf(entry))?.results ?? []).flatMap((result) => (result.findings ?? []).map((one) => ({ ...one, fields: columns(one.fields), table: object.table as string, entry: keyOf(entry) })))
  })

test('each wrong thing that was planted is found, with its rows, and nothing else', () => {
  const found = findings(looks).filter(({ code }) => KIND[code]).map(({ code, table, fields, count, of }) => ({ kind: KIND[code], table, columns: fields, count, of }))
  const planted = STOCKLY_WRONG.map(({ kind, table, columns, count, of }) => ({ kind, table: plain(table), columns, count, of }))
  const inOrder = (list: { kind?: WrongKind; table: string; columns: string[] }[]) => list.map((one) => JSON.stringify(one)).sort()
  expect(inOrder(found)).toEqual(inOrder(planted))
})

describe('what is right about the company', () => {
  test('of each link as many rows find a partner as somebody counted by hand', () => {
    const counted = new Map(STOCKLY_LINKS.map(({ from, to, found, of, twice }) => [`${plain(from.table)}.${from.columns.join()} ${plain(to.table)}.${to.columns.join()}`, { found, rows: of, several: twice }]))
    let compared = 0
    for (const entry of map.entries) {
      if (entry.kind !== 'link') continue
      const [from, to] = (['from', 'to'] as const).map((side) => { const { object, fields } = entry.content[side] as { object: string; fields: string[] }; const content = tableOf(object)!; return `${content.table as string}.${fields.map((name) => (content.fields as Record<string, { column?: string }>)[name]?.column ?? name).join()}` })
      const { link } = looks.get(keyOf(entry))!
      // the account sees no row of the moves of stock, and the table of changes of prices is empty
      if (link!.rows === null) continue
      expect({ [`${from} ${to}`]: link }).toEqual({ [`${from} ${to}`]: counted.get(`${from} ${to}`) } as never)
      compared++
    }
    expect(compared).toBeGreaterThan(30)
  })

  test('the newest row of each table, where a column says it', () => {
    const newest = Object.fromEntries(map.entries.filter(({ kind }) => kind === 'object').map((entry) => [entry.content.table, looks.get(keyOf(entry))!.object!.newest?.day]))
    const there = STOCKLY_OBJECTS.filter(({ table }) => plain(table) in newest && table !== 'public.stock_moves')
    expect(there.map(({ table }) => [table, newest[plain(table)]])).toEqual(there.map(({ table, newest: day }) => [table, day]) as never)
  })
})

describe('the state of an entry', () => {
  const stateOf = (result: BusinessMap) => Object.fromEntries(result.entries.map((entry) => [keyOf(entry), entry.state]))
  const by = { kind: 'program', name: 'checks' } as const

  test('is "tested" only when every check has passed. One that could not run is no pass', async () => {
    const after = await withResults(map, looks, by, '2026-12-25T10:00:00Z')
    for (const entry of after.entries) {
      const { results } = looks.get(keyOf(entry))!
      expect(entry.checks).toMatchObject({ at: '2026-12-25T10:00:00Z', by, results: results.map(({ name, outcome }) => ({ name, outcome })) })
      expect({ [keyOf(entry)]: entry.state }).toEqual({ [keyOf(entry)]: results.every(({ outcome }) => outcome === 'passed') ? 'tested' : 'draft' })
    }
    expect(Object.entries(stateOf(after)).filter(([, state]) => state === 'draft').map(([key]) => key).sort()).toEqual([
      // no key, a key that is there twice, a column or a table that the account may not read, no rows
      'link/payroll-staff', 'link/price-change-product', 'link/stock-move-stock-level', 'link/stock-move-warehouse',
      'object/lagpl', 'object/low-stock', 'object/payroll', 'object/price-change', 'object/shipment-line-2', 'object/stock', 'object/stock-move', 'object/supplier',
    ])
  })

  test('a link that is right for 99 of 100 rows has passed, and says which rows are not', async () => {
    const after = await withResults(map, looks, by, '2026-12-25T10:00:00Z')
    const link = after.entries.find((entry) => keyOf(entry) === 'link/shipment-line-2-shipment-2')!
    expect(link.state).toBe('tested')
    // which of the three stands first is a matter of how the database sorts capital letters
    const [, start, rows] = /^(.* such as )(.*)\.$/.exec(link.checks!.results[0]!.note!)!
    expect(link.checks!.results[0]).toMatchObject({ name: 'partner', outcome: 'passed' })
    expect(start).toBe('3 of 300 rows (1%) find no partner, such as ')
    expect(rows!.split('; ').sort()).toEqual(['shipment_id "SH-000900", line_no "1"', 'shipment_id "SH-000901", line_no "2"', 'shipment_id "sh-000050", line_no "3"'])
  })

  test('stays as it was for an entry that somebody has changed meanwhile, that nobody checked, and that a person has approved', async () => {
    const [changed, approved] = ['object/category', 'object/product'].map((key) => map.entries.find((entry) => keyOf(entry) === key)!)
    const now: BusinessMap = { ...map, entries: map.entries.map((entry) => (entry === approved ? { ...entry, state: 'approved' } : entry === changed ? { ...entry, content: { ...entry.content, title: 'Group' } } : entry)) }
    const some = new Map([...looks].filter(([key]) => key !== 'object/warehouse'))
    const after = await withResults(now, some, by, '2026-12-25T10:00:00Z')
    const get = (key: string) => after.entries.find((entry) => keyOf(entry) === key)!
    for (const key of ['object/warehouse', 'object/category']) expect([get(key).state, get(key).checks]).toEqual(['draft', undefined])
    expect([get('object/product').state, get('object/product').checks?.results.length]).toEqual(['approved', 4])
  })
})

test('no check changes anything, also with an account that may', async () => {
  const writer = openPostgres({ url: stocklyUrl(database.url, 'writer', true), name: 'stockly' })
  const all = async () => {
    const tables = (await admin`select n.nspname || '.' || quote_ident(c.relname) as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'archive') and c.relkind = 'r' order by 1`) as { name: string }[]
    const rows: Record<string, string> = {}
    for (const { name } of tables) rows[name] = ((await admin.unsafe(`select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as digest from ${name} t`)) as { digest: string }[])[0]!.digest
    return rows
  }
  try {
    const before = await all()
    expect((await check(writer)).size).toBe(map.entries.length)
    expect(await all()).toEqual(before)
    expect(Object.keys(before)).toHaveLength(20)
  } finally {
    await writer.close()
  }
})

test('a table that the account may not read is not checked, and a column that is gone is told', async () => {
  const text = { type: 'string' }
  const object = (id: string, table: string, fields: object, key: string[]) => ({ kind: 'object' as const, content: { id, title: id, table, fields: fields as never, key, source: { kind: 'database' as const, ref: 'stockly' } }, state: 'draft' as const, writtenBy: { kind: 'program' as const, name: 'test' }, writtenAt: '2026-12-25T00:00:00Z' })
  const own: BusinessMap = {
    entries: [object('pay', 'public.payroll', { email: text }, ['email']), object('product', 'products', { sku: text, colour: text, list_price: { type: 'boolean' } }, ['sku']), object('nowhere', 'public.nothing', { id: text }, ['id'])],
    removed: [],
  }
  const link = { kind: 'link' as const, content: { id: 'pay-product', title: 'x', from: { object: 'pay', fields: ['email'] }, to: { object: 'product', fields: ['sku'] }, many: 'from', source: { kind: 'database' as const, ref: 'stockly' } }, state: 'draft' as const, writtenBy: { kind: 'program' as const, name: 'test' }, writtenAt: '2026-12-25T00:00:00Z' }
  const found = await check(reader, { map: { ...own, entries: [...own.entries, link] } })
  expect(Object.fromEntries([...found].map(([key, { results }]) => [key, results]))).toEqual({
    'object/pay': [{ name: 'table', outcome: 'not_run', note: 'The account of the connection may not read the table "public.payroll".' }],
    'object/product': [{ name: 'table', outcome: 'failed', note: 'The column "colour" of the table "public.products" is not there. The entry has a true or false for the column "list_price" of the table "public.products", and there it is "decimal".' }],
    'object/nowhere': [{ name: 'table', outcome: 'failed', note: 'The table "public.nothing" is not there.' }],
    'link/pay-product': [{ name: 'partner', outcome: 'not_run', note: '"pay" cannot be looked at. The account of the connection may not read the table "public.payroll".' }],
  })
})
