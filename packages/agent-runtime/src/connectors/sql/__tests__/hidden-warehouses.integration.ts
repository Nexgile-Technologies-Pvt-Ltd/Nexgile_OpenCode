/**
 * What a warehouse hides from the account of a connection, on the made-up ones (infra/dev/fake-warehouses). Each of them says something else of it: Snowflake names the mask of a column, and no rules for
 * rows. Databricks names both. Redshift says in the plan of a question that a table has rules. BigQuery says after a question whether it hid something, and then an answer made of it goes to nobody.
 * What a real server does is in `ontology-checks/__tests__/hidden-tests.ts`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { askableFor, askedOperation, type Asks } from '../../../gateway/asked.ts'
import type { JsonObject } from '../../../contracts/index.ts'
import { columnIn, FIGURES_TODAY } from '../../../testing/figures.ts'
import { askedShopOf, MIA, type AskedShop } from './asked-read-tests.ts'
import { openBigQueryShop, openDatabricksShop, openedOver, openRedshiftShop, openSnowflakeShop, startWarehouse } from './warehouses-world.ts'
import { callOf } from './world.ts'

const COLUMNS = { sales: ['id', 'branch', 'total', 'email'], calls: ['id', 'branch', 'minutes'] } as const
type Table = keyof typeof COLUMNS
const ROWS = Array.from({ length: 12 }, (_, at) => ({ id: at + 1, branch: at % 3 === 0 ? 'south' : 'north', total: (at + 1) * 10.5, email: `buyer${at % 5}@acme.test`, minutes: at + 1 }))
const NORTH = ROWS.filter(({ branch }) => branch === 'north').reduce((sum, { minutes }) => sum + minutes, 0)
const ALL = ROWS.reduce((sum, { minutes }) => sum + minutes, 0)
const TOTAL = ROWS.reduce((sum, { total }) => sum + total, 0)

const field = (more: Record<string, unknown>) => ({ agents_may: ['show', 'group', 'add_up'], ...more })
const FIELDS: Record<string, Record<string, unknown>> = {
  id: field({ type: 'integer', agents_may: ['show'] }), branch: field({ type: 'string', agents_may: ['show', 'group'] }), total: field({ type: 'string', format: 'decimal' }), email: field({ type: 'string', agents_may: ['show', 'group'] }), minutes: field({ type: 'integer' }),
}

interface Warehouse {
  system: Extract<SqlEngine, 'snowflake' | 'databricks' | 'bigquery' | 'redshift'>
  open(): Promise<AskedShop>
  /** Masks `total` and `email` of the sales, where it has masks that it names, and lets only the calls of the north through, where it has rules that it names. */
  hides: string[]
  /** What the description says. */
  says: { masked: string[]; rows: boolean }
  /** The sum of the sales, and that of the calls. */
  sales: { code: string } | { notes: RegExp | null }
  calls: { sum: number; notes: RegExp | null }
}
const MAYBE = /^The database has a rule \(a mask\).*"sales\.total", and does not say whether it did so/
const SOME_ROWS = /^The database has rules for the rows of "calls", and shows this connection only those/
const WAREHOUSES: Warehouse[] = [
  {
    system: 'snowflake', open: async () => { const fake = await startWarehouse.snowflake(); return askedShopOf(await openSnowflakeShop(fake), () => fake.close()) },
    hides: ['alter table "shop"."SALES" modify column "TOTAL" set masking policy rules.hide_number', 'alter table "shop"."SALES" modify column "EMAIL" set masking policy rules.hide_text'],
    says: { masked: ['total maybe', 'email maybe'], rows: false }, sales: { notes: MAYBE }, calls: { sum: ALL, notes: null },
  },
  {
    system: 'databricks', open: async () => { const fake = await startWarehouse.databricks(); return askedShopOf(await openDatabricksShop(fake), () => fake.close()) },
    hides: ['alter table shop.sales alter column total set mask rules.hide_number', 'alter table shop.sales alter column email set mask rules.hide_text', 'alter table shop.calls set row filter rules.only_north on (branch)'],
    says: { masked: ['total maybe', 'email maybe'], rows: true }, sales: { notes: MAYBE }, calls: { sum: ALL, notes: SOME_ROWS },
  },
  {
    system: 'redshift', open: async () => { const fake = await startWarehouse.redshift(); return askedShopOf(await openRedshiftShop(fake), () => fake.close()) },
    hides: ["create rls policy only_north with (branch varchar(10)) using (branch = 'north')", 'attach rls policy only_north on shop.calls to public', 'alter table shop.calls row level security on'],
    says: { masked: [], rows: true }, sales: { notes: null }, calls: { sum: NORTH, notes: SOME_ROWS },
  },
  {
    system: 'bigquery', open: async () => { const fake = await startWarehouse.bigquery(); return askedShopOf(await openBigQueryShop(fake), () => fake.close()) },
    hides: [
      ...['total', 'email'].map((column) => `alter table shop.sales alter column ${column} set options (data_policies = ["{'name':'projects/acme/locations/eu/dataPolicies/hide_${column}'}"])`),
      `create row access policy only_north on shop.calls grant to ("allAuthenticatedUsers") filter using (branch = 'north')`,
    ],
    says: { masked: ['total maybe', 'email maybe'], rows: false }, sales: { code: 'values_hidden' }, calls: { sum: NORTH, notes: SOME_ROWS },
  },
]

for (const { system, open, hides, says, sales, calls } of WAREHOUSES) {
  const nameOf = (name: string): string => columnIn(system, name)
  const objects = Object.fromEntries((['sales', 'calls'] as const).map((table) => [table, {
    id: table, title: table, key: ['id'], table: `shop.${nameOf(table)}`, fields: Object.fromEntries(COLUMNS[table].map((name) => [name, { ...FIELDS[name], column: nameOf(name) }])), questions: { connection: 'warehouse', time_zone: 'UTC', rows: [{ who: 'role:buyer', all: true }] },
  }]))
  const asks = { map: { objects, links: {}, numbers: {}, examples: {} }, ids: ['sales', 'calls'], limit: 100, given: null, others: {}, entries: [] } as unknown as Asks

  describe(`what ${system} hides from an account`, () => {
    let shop: AskedShop
    beforeAll(async () => {
      shop = await open()
      const types: Record<string, string> = { id: 'int', branch: system === 'bigquery' ? 'string' : 'varchar(10)', total: 'decimal(12, 2)', email: system === 'bigquery' ? 'string' : 'varchar(60)', minutes: 'int' }
      for (const table of ['sales', 'calls'] as Table[]) {
        const place = shop.t(`shop.${nameOf(table)}`)
        await shop.run(`create table ${place} (${COLUMNS[table].map((name) => `${shop.q(nameOf(name))} ${types[name]}`).join(', ')})`)
        await shop.run(`insert into ${place} values ${ROWS.map((row) => `(${COLUMNS[table].map((name) => { const value = row[name as keyof typeof row]; return typeof value === 'number' ? value : `'${value}'` }).join(', ')})`).join(', ')}`)
        await shop.grant(`shop.${nameOf(table)}`)
      }
      for (const statement of hides) await shop.run(statement)
    }, 120_000)
    afterAll(async () => { await shop?.close() }, 60_000)

    const ask = (query: string) => {
      const made = askedOperation(asks, askableFor(asks, new Set(), ['buyer'], FIGURES_TODAY), { true: query, shown: query }, { ...MIA, roles: ['buyer'] }, () => FIGURES_TODAY)
      if (!made.ok) throw new Error(made.message)
      return shop.connector.read({ ...callOf(made.operation as unknown as JsonObject, { query: 'not looked at here' }, { outputSchema: null }), connection: 'warehouse' })
    }
    const numberOf = async (query: string) => {
      const outcome = await ask(query)
      if (outcome.kind !== 'done') throw new Error(`${outcome.kind} ${outcome.code}: ${outcome.message}`)
      return { value: Number((outcome.output as { rows: string[][] }).rows[0]![0]), notes: outcome.notes ?? [] }
    }
    const isSaid = (notes: readonly string[], wanted: RegExp | null): void => { if (wanted === null) expect(notes.filter((note) => /rules for the rows|mask|hides/.test(note))).toEqual([]); else expect(notes).toContainEqual(expect.stringMatching(wanted)) }

    test('the description says what the warehouse says', async () => {
      const opened = openedOver(shop.connections.warehouse!)
      try {
        const { tables, notRead } = await opened.reader.describe([{ schema: 'shop', name: nameOf('sales') }, { schema: 'shop', name: nameOf('calls') }])
        expect(notRead).toEqual([])
        const of = (table: Table) => tables.find(({ name }) => name === nameOf(table))!
        const masked = (table: Table) => of(table).columns.flatMap(({ name, masked: how }) => (how === undefined ? [] : [`${name.toLowerCase()} ${how}`]))
        expect({ masked: masked('sales'), rows: of('calls').someRowsOnly ?? false }).toEqual(says)
        expect([masked('calls'), of('sales').someRowsOnly ?? false]).toEqual([[], false])
        // and the same out of the catalogue alone, as Cowork asks it. BigQuery says it after each question
        const light = await opened.reader.hides?.([{ schema: 'shop', name: nameOf('sales') }, { schema: 'shop', name: nameOf('gone') }, { schema: 'shop', name: nameOf('calls') }])
        expect(light?.map(({ someRows, masked: all }) => ({ rows: someRows, masked: all.map(({ name, masked: how }) => `${name.toLowerCase()} ${how}`) }))).toEqual(system === 'bigquery' ? undefined : [{ masked: says.masked, rows: false }, { masked: [], rows: false }, { masked: [], rows: says.rows }])
      } finally { await opened.close() }
    }, 60_000)

    test('a number that is made of a column with a mask says so, or is not given', async () => {
      if ('code' in sales) {
        for (const query of ['select sum(total) as n from sales', "select count(*) as n from sales where email = 'buyer1@acme.test'", 'select email, count(*) as n from sales group by email']) {
          expect(await ask(query), query).toMatchObject({ kind: 'refused', code: sales.code, message: expect.stringMatching(/does not show this connection what stands in "sales\.(total|email)"/) })
        }
        const shown = await ask('select id, email from sales')
        expect(shown).toMatchObject({ kind: 'done', notes: expect.arrayContaining([expect.stringContaining('hides what stands in "sales.email"')]) })
      } else {
        const { value, notes } = await numberOf('select sum(total) as n from sales')
        expect(value).toBe(TOTAL)
        isSaid(notes, sales.notes)
      }
      const plain = await numberOf('select count(*) as n from sales')
      expect(plain.value).toBe(ROWS.length)
      isSaid(plain.notes, null)
    }, 60_000)

    test('a number of a table with rules for its rows says so', async () => {
      const { value, notes } = await numberOf('select sum(minutes) as n from calls')
      expect(value).toBe(calls.sum)
      isSaid(notes, calls.notes)
    }, 60_000)
  })
}
