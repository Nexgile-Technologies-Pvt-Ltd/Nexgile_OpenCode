/** The choices of a draft hold for every row that a check of PostgreSQL lets in. `sqlserver.container.ts` tries the same on SQL Server. */
import { afterAll, beforeAll, test } from 'bun:test'
import type { OpenedDatabase } from '../../../sql-reader/index.ts'
import { openDatabase } from '../catalogue.ts'
import { tryMadeChecks } from './made-checks.ts'
import { openShop, type Shop } from './world.ts'

let shop: Shop
let opened: OpenedDatabase
beforeAll(async () => {
  shop = await openShop()
  await shop.admin.query("create extension if not exists citext; create collation shop.any_letters (provider = icu, locale = 'und-u-ks-level2', deterministic = false)")
  const url = new URL(process.env.TEST_DATABASE_URL!)
  url.pathname = `/${shop.settings.database}`
  opened = openDatabase({ url: url.href, name: 'checks' })!
})
afterAll(async () => {
  await opened?.close()
  await shop?.close()
})

const codeOf = (error: unknown): string => (error as { code?: string }).code ?? ''

test('the choices of a draft hold for every row that a check lets in', async () => {
  await tryMadeChecks({
    textTypes: ['text', 'varchar(5)', 'char(5)', 'citext', 'text collate shop.any_letters'],
    numberTypes: ['int', 'smallint', 'bigint', 'numeric(5,0)', 'numeric(5,1)', 'numeric'],
    name: (column) => `"${column.replaceAll('"', '""')}"`,
    madeOfText: (column) => [`lower(${column})`, `upper(${column})`, `trim(${column})`, `${column}::char(1)`, `${column}::varchar(1)`, `${column}::text`, `${column} || ''`, `coalesce(${column}, 'a')`, `${column} collate "C"`],
    madeOfNumber: (column) => [`abs(${column})`, `-${column}`, `${column}::numeric`, `${column}::text::int`, `${column} + 1`, `${column} % 2`, `${column}::bigint`],
    createTable: (table, column) => shop.admin.query(`create table ${table} (id serial primary key, ${column}); grant select on ${table} to ${shop.reader}`),
    insert: (table, column, value) => shop.admin.query(`insert into ${table} (${column}) values ($1)`, [value]),
    isNoCheck: (error) => /^(?:42|22)/.test(codeOf(error)),
    isNoValue: (error) => /^2[23]/.test(codeOf(error)),
  }, opened.reader, shop.connector)
}, 120_000)
