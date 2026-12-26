/**
 * Many business systems never write `null`: what nobody has filled in is a text without a letter there. The checks and the drafts of the map
 * have to say the same about such a table as about one with `null` in the same places (#1640).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { checkMap, type EntryLook } from '@nexgile/agent-ontology/checks'
import type { EntryContent, MapEntry } from '@nexgile/agent-ontology/entry'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { SQL } from 'bun'
import { openPostgres, type OpenedDatabase } from '../../sql-reader/index.ts'
import { companyScript, DAY, draftsAndChecks } from './blank-company.ts'

interface Side { database: TestDatabase; admin: SQL; opened: OpenedDatabase }
/** One database with `null`, and one with blank texts. */
const sides: Side[] = []
beforeAll(async () => {
  for (let at = 0; at < 2; at++) {
    const database = await createTestDatabase({ migrate: false, report: false })
    sides.push({ database, admin: new SQL(database.url, { max: 1 }), opened: openPostgres({ url: database.url, name: 'erp' }) })
  }
}, 60_000)
afterAll(async () => {
  for (const { database, admin, opened } of sides) { await opened.close(); await admin.close(); await database.drop() }
})

const checks = async ({ opened }: Side, entries: MapEntry[]): Promise<Record<string, EntryLook>> => Object.fromEntries(await checkMap({ map: { entries, removed: [] }, databases: new Map([['erp', { reader: opened.reader, rows: opened.rows }]]), today: DAY }))
const says = ({ results }: EntryLook) => results.map(({ name, outcome, note }) => `${name}: ${outcome}${note === undefined ? '' : `. ${note}`}`)

const text = { type: 'string' }
const maybe = { type: 'string', nullable: true }
const entry = (kind: 'object' | 'link', content: EntryContent): MapEntry => ({ kind, content: { source: { kind: 'database', ref: 'erp' }, ...content }, state: 'draft', writtenBy: { kind: 'program', name: 'test' }, writtenAt: `${DAY}T00:00:00Z` })
const object = (id: string, table: string, key: string[], fields: Record<string, object>) => entry('object', { id, title: id, table, key, fields })
const link = (id: string, from: string, field: string, to: string, key: string, more: object = {}) => entry('link', { id, title: id, from: { object: from, fields: [field] }, to: { object: to, fields: [key] }, many: 'from', ...more })

test('what nobody has filled in leads nowhere wrong, is no second one of a key, and is empty as a part of a key; a zero is a value', async () => {
  const { admin } = sides[1]!
  await admin.unsafe(`
    drop schema public cascade; create schema public;
    create table partners (partner_code varchar(10) primary key, name varchar(50) not null);
    insert into partners select 'P' || n, 'Partner ' || n from generate_series(1, 300) n;
    create table orders (order_no varchar(10) primary key, payer varchar(10) not null default '', return_of char(10) not null default '', shelf varchar(4) not null default '', place int not null default 0);
    insert into orders select 'O' || n, case when n % 5 = 0 then 'P' || 1 + n % 290 else repeat(' ', n % 3) end, case when n % 50 = 0 then 'O' || n - 1 else '' end, case when n <= 40 then '0' else '' end, 0 from generate_series(1, 1000) n;
    create table labels (label varchar(10), kind int not null, made_for varchar(10)); insert into labels select case when n > 3 then 'L' || n else repeat(' ', n - 1) end, n, 'O' || n from generate_series(1, 30) n;
    create table shelves (shelf varchar(4) primary key, place int unique not null); insert into shelves select n::text, n from generate_series(1, 9) n; analyze`)
  const found = await checks(sides[1]!, [
    object('partner', 'partners', ['partner_code'], { partner_code: text, name: text }),
    object('order', 'orders', ['order_no'], { order_no: text, payer: maybe, return_of: maybe, shelf: maybe, place: { type: 'integer' } }),
    object('label', 'labels', ['label'], { label: maybe, kind: { type: 'integer' }, made_for: text }),
    object('label-of-kind', 'labels', ['kind', 'label'], { label: maybe, kind: { type: 'integer' } }),
    object('shelf', 'shelves', ['shelf'], { shelf: text, place: { type: 'integer' } }),
    link('payer', 'order', 'payer', 'partner', 'partner_code'),
    link('return', 'order', 'return_of', 'order', 'order_no', { many: 'none' }),
    link('shelf-of-order', 'order', 'shelf', 'shelf', 'shelf'),
    link('place-of-order', 'order', 'place', 'shelf', 'place'),
  ])
  expect(says(found['object/order']!)).toEqual(['table: passed', 'key: passed', 'fields: passed. "return_of" is empty in 980 of 1,000 rows. "shelf" is empty in 960 of 1,000 rows.'])
  expect([says(found['link/payer']!), found['link/payer']!.link]).toEqual([['partner: passed', 'how many: passed'], { rows: 200, found: 200, several: 0 }] as never)
  expect([says(found['link/return']!), found['link/return']!.link]).toEqual([['partner: passed', 'how many: passed'], { rows: 20, found: 20, several: 0 }] as never)
  expect(says(found['object/label']!)[1]).toBe('key: failed. "label" is empty in 3 of 30 rows, and a key is never empty.')
  expect(says(found['object/label-of-kind']!)[1]).toBe('key: failed. One of "kind" and "label" is empty in 3 of 30 rows, and a key is never empty.')
  // the text "0" and the number 0 are written down by somebody
  expect(says(found['link/shelf-of-order']!)[0]).toStartWith('partner: failed. 40 of 40 rows (100%) find no partner, such as order_no "O1", shelf "0"')
  expect(says(found['link/place-of-order']!)[0]).toStartWith('partner: failed. 1,000 of 1,000 rows (100%) find no partner, such as order_no "O1", place "0"')
}, 60_000)

describe('a table with blank texts and one with nothing in the same places', () => {
  const seeds = Array.from({ length: Number(process.env.BLANK_SEEDS ?? 12) }, (_, index) => 1640 + index)
  test.each(seeds)('get the same drafts and the same results from the checks, tables %d', async (seed) => {
    const seen = []
    for (const [at, { admin, opened }] of sides.entries()) {
      await admin.unsafe(`drop schema public cascade; create schema public; ${companyScript(seed, ['varchar(12)', 'text', 'char(12)'], at === 1)} analyze`)
      seen.push(await draftsAndChecks(opened, await opened.reader.list()))
    }
    expect(seen[1]).toEqual(seen[0]!)
    expect(Object.keys(seen[0]!.checks).length).toBeGreaterThan(2)
  }, 60_000)
})
