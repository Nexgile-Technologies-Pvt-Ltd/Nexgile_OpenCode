/**
 * How good the drafts are, measured on the made-up company Stockly. What is right was written down by somebody else and before
 * (`STOCKLY_OBJECTS`, `STOCKLY_LINKS` in infra/dev/fake-business/stockly.ts), with the account of a reader who may not read every row.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EMPTY_MAP, type BusinessMap } from '@nexgile/agent-ontology/entry'
import { columnsPlace, draftFromDatabase, placeDrafts, type DatabaseDrafts, type PlacedDrafts, type TableListing } from '@nexgile/agent-ontology/from-sql'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { STOCKLY_LINKS, STOCKLY_OBJECTS, installStockly, stocklyUrl, type StocklyLink } from '../../../../../infra/dev/fake-business/stockly.ts'
import { openPostgres, type OpenedDatabase } from '../index.ts'

let database: TestDatabase
let opened: OpenedDatabase
let tables: TableListing[]
let drafts: DatabaseDrafts
let placed: PlacedDrafts

beforeAll(async () => {
  database = await createTestDatabase({ migrate: false, report: false })
  await installStockly(database.url)
  opened = openPostgres({ url: stocklyUrl(database.url, 'reader', true), name: 'stockly' })
  tables = await opened.reader.list()
  drafts = await draftFromDatabase({ reader: opened.reader, tables })
  placed = await placeDrafts(EMPTY_MAP, opened.reader, drafts, { kind: 'program', name: 'from-sql' }, '2026-12-25T00:00:00Z')
}, 60_000)
afterAll(async () => {
  await opened?.close()
  await database?.drop()
})

const plain = (table: string) => table.replaceAll('"', '')
const end = ({ table, columns }: StocklyLink['from']): string => { const [schema, name] = plain(table).split('.'); return columnsPlace({ schema: schema!, name: name!, columns }) }
const nameOf = (link: StocklyLink): string => `${end(link.from)} = ${end(link.to)}`
const RIGHT = new Map(STOCKLY_LINKS.map((link) => [nameOf(link), link]))
const contents = (map: BusinessMap, kind: string) => map.entries.filter((one) => one.kind === kind).map((one) => one.content)
const found = () => contents(placed.map, 'link').map((link) => (link.source as { place: string }).place)
const missing = (declared: boolean) => STOCKLY_LINKS.filter((link) => link.declared === declared && !link.implied).map(nameOf).filter((name) => !found().includes(name))

test('every table is an object with the key that is right, or asks for one; and one that the account may not read says so', () => {
  const objects = new Map(contents(placed.map, 'object').map((one) => [one.table, one]))
  expect([...objects.keys()].sort()).toEqual(STOCKLY_OBJECTS.map((one) => plain(one.table)).sort() as never)
  const unread = placed.map.entries.filter(({ open = [] }) => open.some(({ code }) => code === 'unreadable')).map(({ content }) => content.table)
  expect(unread).toEqual(STOCKLY_OBJECTS.filter((one) => one.hidden === 'table').map((one) => plain(one.table)) as never)
  for (const { table, key } of STOCKLY_OBJECTS) if (key && objects.has(plain(table))) expect({ table, key: objects.get(plain(table))!.key }).toEqual({ table, key })
  expect(STOCKLY_OBJECTS.filter((one) => !one.key).map((one) => objects.get(plain(one.table))?.key)).toEqual([undefined, undefined, undefined, undefined])
})

test('no draft is wrong: neither a link, nor a table or a column that is not there', () => {
  expect(found().filter((name) => !RIGHT.has(name))).toEqual([])
  const columns = new Map(drafts.tables.map((table) => [`${table.schema}.${table.name}`, table.columns.map((column) => column.name)]))
  for (const object of contents(placed.map, 'object')) for (const [field, { column = field }] of Object.entries(object.fields as Record<string, { column?: string }>)) expect(columns.get(object.table as string)).toContain(column)
  expect(placed.withoutEnd).toEqual([])
})

test('the 16 links with a key are found, and 13 of the 14 that the database does not declare', () => {
  expect([STOCKLY_LINKS.filter((link) => link.declared).length, STOCKLY_LINKS.filter((link) => !link.declared && !link.implied).length]).toEqual([16, 14])
  // One of them begins at the pay grades, which the account may not read. The database says it all the same
  expect(missing(true)).toEqual([])
  // It sees no row of the moves without a person, and an address is only a name until its values are seen
  expect(missing(false)).toEqual(['public.stock_moves.moved_by = public.staff.email'])
})

test('it asks what only a person can say', () => {
  expect(drafts.questions.map((question) => `${question.code} ${question.place}`).sort()).toEqual([
    'not_unique public.supplier_prices.vat_number',
    'number_or_order public.Inventur Zählung.order',
    'some_rows_only public.stock_moves',
    'unreadable public.payroll',
  ])
})

test('an account that sees every row finds the last one too', async () => {
  const owner = openPostgres({ url: database.url, name: 'stockly' })
  try {
    const all = await draftFromDatabase({ reader: owner.reader, tables })
    const names = all.links.map((link) => `${columnsPlace(link.from)} = ${columnsPlace(link.to)}`)
    expect(STOCKLY_LINKS.filter((link) => !link.implied).map(nameOf).filter((name) => !names.includes(name))).toEqual([])
    expect(names.filter((name) => !RIGHT.has(name))).toEqual([])
  } finally {
    await owner.close()
  }
})
