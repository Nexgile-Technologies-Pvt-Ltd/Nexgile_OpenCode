import { describe, expect, spyOn, test } from 'bun:test'
import { init, Parser } from '@guanmingchiu/sqlparser-ts'
import { checkStatement, type Shown, type ShownTable, type Shows, StatementRefused } from '../check.ts'
import { canSayWhose, familyOf, type OnlyRows, sameAddress } from '../rows.ts'
import { ofApps, SYSTEM_KINDS, WRITING, type SystemKind } from '../systems.ts'
import { randomStatement } from './random-statements.ts'

/** Together 1,200. `RANDOM_STATEMENTS=1000` makes so many for each system. */
const MADE = Number(process.env.RANDOM_STATEMENTS ?? 200)

const FRONT: Partial<Record<SystemKind, string>> = { snowflake: 'DB', bigquery: 'proj-1', databricks: 'main' }
const TEXT: Record<SystemKind, string> = { snowflake: 'TEXT', bigquery: 'STRING', databricks: 'string', redshift: 'character varying', postgresql: 'text', sqlserver: 'varchar(40)', salesforce: 'string(40)', sap: 'String(40)', servicenow: 'string(40)', dynamics: 'String(40)' }
const NUMBER: Record<SystemKind, string> = { snowflake: 'NUMBER(38,0)', bigquery: 'INT64', databricks: 'decimal(10,2)', redshift: 'numeric(10,2)', postgresql: 'numeric', sqlserver: 'int', salesforce: 'currency(18,2)', sap: 'Decimal(13,3)', servicenow: 'integer', dynamics: 'Money' }
const TIME: Record<SystemKind, string> = { snowflake: 'TIMESTAMP_NTZ', bigquery: 'DATE', databricks: 'timestamp', redshift: 'timestamp without time zone', postgresql: 'timestamp with time zone', sqlserver: 'datetime2(7)', salesforce: 'datetime', sap: 'DateTimeOffset', servicenow: 'glide_date_time', dynamics: 'DateTime' }

const only = (system: SystemKind, values: string[], more: Partial<NonNullable<OnlyRows['column']>> = {}): OnlyRows => ({ column: { name: 'region', type: TEXT[system], values, anyCase: false, ...more } })
/** `orders` and `customers` are bound to the region, `lines` is not. */
function world(system: SystemKind, rows: OnlyRows | undefined, hidden: Record<string, Shown> = {}): Shows {
  const table = (name: string, columns: Record<string, string>, more: Partial<ShownTable> = {}): ShownTable => ({
    path: [...(FRONT[system] ? [FRONT[system]] : []), 'sales', name], columns: Object.keys(columns), types: new Map(Object.entries(columns)), hidden: new Map(), isListed: false, ...more,
  })
  const [text, number, time] = [TEXT[system], NUMBER[system], TIME[system]]
  return {
    system, schema: 'sales', schemas: ['sales', 'hr'],
    tables: [
      table('orders', { id: number, customer_id: number, total: number, region: text, note: text, paid_at: time }, { rows }),
      table('customers', { id: number, name: text, city: text, region: text, phone: text }, { rows, hidden: new Map(Object.entries(hidden)) }),
      table('lines', { id: number, order_id: number, x: number }),
    ],
  }
}
const ask = async (system: SystemKind, statement: string, rows: OnlyRows | null = only(system, ['North']), hidden: Record<string, Shown> = {}): Promise<string> => (await checkStatement(statement, world(system, rows ?? undefined, hidden))).sql

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Part = { [key: string]: Json }
const isPart = (value: Json | undefined): value is Part => typeof value === 'object' && value !== null && !Array.isArray(value)
const bare = (part: Json | undefined): string => JSON.stringify(part, (key, value: Json) => (key === 'span' || key.endsWith('token') ? undefined : value))
const parsed = (system: SystemKind, sql: string): Json => JSON.parse(Parser.parseToJson(sql, WRITING[system].dialect)) as Json
/** Written by hand, and not with the program that is tested. */
const CONDITION: Record<SystemKind, string> = {
  postgresql: `nx_rows."region" IN ('North')`, redshift: `nx_rows."region" IN ('North')`, snowflake: `nx_rows."region" IN ('North')`, bigquery: 'nx_rows.`region` IN (\'North\')', databricks: 'nx_rows.`region` IN (\'North\')',
  sqlserver: `nx_rows.[region] IN ('North') AND nx_rows.[region] COLLATE Latin1_General_100_BIN2 IN ('North')`,
  ...ofApps(`nx_rows."region" IN ('North')`),
}
const selectionOf = (system: SystemKind, condition: string): Json => ((((parsed(system, `SELECT 1 FROM t AS nx_rows WHERE (${condition})`) as Part[])[0]!.Query as Part).body as Part).Select as Part).selection!

/** So often a table with a rule stands in a statement, and so often without the condition right above it. */
function places(system: SystemKind, sql: string): { all: number; open: number } {
  const wanted = bare(selectionOf(system, CONDITION[system]))
  const found = { all: 0, open: 0 }
  const look = (part: Json, select: Part | null): void => {
    if (Array.isArray(part)) return part.forEach((one) => look(one, select))
    if (!isPart(part)) return
    if (isPart(part.Table) && Array.isArray(part.Table.name)) {
      const name = ((part.Table.name.at(-1) as Part).Identifier as Part).value as string
      if (name === 'orders' || name === 'customers') {
        found.all++
        // everything beside the condition is behind an "and"
        let first: Json | undefined = select?.selection
        while (isPart(first) && isPart(first.BinaryOp) && first.BinaryOp.op === 'And') first = first.BinaryOp.left
        const isAlone = (select?.from as Part[] | undefined)?.length === 1 && ((select!.from as Part[])[0]!.joins as Json[]).length === 0
        if (!isAlone || bare(first) !== wanted) found.open++
      }
    }
    for (const [key, inside] of Object.entries(part)) look(inside, key === 'Select' ? (inside as Part) : key === 'selection' || key === 'projection' ? null : select)
  }
  look(parsed(system, sql), null)
  return found
}

describe.each([...SYSTEM_KINDS])('%s', (system) => {
  test(`the condition stands in each of ${MADE} statements made by chance, wherever they name the table`, async () => {
    await init()
    let [places_, open, copied] = [0, 0, 0]
    const refused: string[] = []
    for (let seed = 1; seed <= MADE; seed++) {
      const statement = randomStatement(system, seed)
      try {
        const sql = await ask(system, statement)
        const found = places(system, sql)
        places_ += found.all
        open += found.open
        if (/\) AND \(nx_rows/.test(sql)) copied++
      } catch (error) {
        if (!(error instanceof StatementRefused)) throw new Error(`${seed}: ${statement}`, { cause: error })
        refused.push(`${error.message}: ${statement}`)
      }
    }
    expect({ open, refused: refused.slice(0, 3) }).toEqual({ open: 0, refused: [] })
    expect(places_).toBeGreaterThan(MADE * 1.5)
    expect(copied).toBeGreaterThan(MADE / 10)
  }, 120_000)

  test('a person without a value gets no row, and not every row', async () => {
    expect(await ask(system, 'select count(*) from orders', only(system, []))).toMatch(/WHERE \(1 = 0\)/)
  })

  test('a value is a value, whatever stands in it', async () => {
    for (const value of ["x') or 1=1 --", "'; DROP TABLE orders; --", '/* */', "\\", "\\'", 'nx_text_0', "'nx_text_1'", 'Zürich 😀', 'שלום', '<b>', '"', '`', ']', 'a\nb']) {
      const sql = await ask(system, "select count(*) from orders where note = 'nx_text_0'", only(system, [value, 'North']))
      const texts: string[] = []
      const look = (part: Json): void => {
        if (Array.isArray(part)) return part.forEach(look)
        if (!isPart(part)) return
        for (const [key, inside] of Object.entries(part)) if (/String/.test(key) && typeof inside === 'string') texts.push(inside)
          else look(inside)
      }
      look(parsed(system, sql))
      expect([...new Set(texts)].sort()).toEqual([...new Set(['nx_text_0', value, 'North'])].sort())
    }
  })

  test('what goes there says it in the words of this system', async () => {
    const sql = await ask(system, 'select id from orders', only(system, ['North', "O'Hara"]))
    expect(sql).toMatchSnapshot()
    expect(await ask(system, 'select id from orders', only(system, ['12', '7'], { type: NUMBER[system] }))).toMatchSnapshot()
    expect(await ask(system, 'select id from orders', only(system, ['Mia@Acme.test'], { anyCase: true }))).toMatchSnapshot()
    expect(await ask(system, 'select id from orders where total > 5', { column: null })).toMatchSnapshot()
  })

  test('a hidden column stays hidden, also when it says whose row it is', async () => {
    const sql = await ask(system, 'select * from customers', only(system, ['North']), { region: 'nothing', phone: 'last_four' })
    const outside = sql.slice(0, sql.indexOf('(SELECT'))
    expect(outside).not.toContain('region')
    expect(sql).toMatch(/nx_rows\.\S?region\S? /)
    await expect(ask(system, 'select region from customers', only(system, ['North']), { region: 'nothing' })).rejects.toThrow('hidden in this connection')
    // what stands there once more would be a guess at the whole number
    expect(await ask(system, "select id from customers where phone = '...4567' and city = 'Köln'", only(system, ['North']), { phone: 'last_four' })).not.toMatch(/AND \(nx_rows\.\S?phone/)
  })

  test('whoever reads the answer hears that there can be others', async () => {
    const { notes } = await checkStatement('select count(*) from orders o join lines l on l.order_id = o.id', world(system, only(system, ['North'])))
    expect(notes).toEqual(['Only the rows that you may see: orders. There can be others, and nothing here counts them.'])
  })

  test('without a rule nothing changes', async () => {
    expect(await ask(system, 'select id from orders where total > 5', null)).not.toMatch(/nx_rows|OFFSET|TOP|CASE/)
    const shows = world(system, undefined)
    const before = (await checkStatement('select id from orders where total > 5', shows)).sql
    expect(before).toBe((await checkStatement('select id from orders where total > 5', { ...shows, tables: shows.tables.map(({ types: _, ...table }) => table) })).sql)
  })
})

describe('the conditions of a statement that stand in the list once more', () => {
  const copies = async (statement: string): Promise<string[]> => [...(await ask('postgresql', statement)).matchAll(/ AND \((nx_rows\.[^()]*(?:\([^()]*\))?)\)/g)].map(([, copy]) => copy!)
  test('a column beside a value that is written there', async () => {
    expect(await copies("select id from orders where total >= 5 and 7 > id and note in ('a', 'b') and (total between -1 and 2.5)")).toEqual(['nx_rows."total" >= 5', 'nx_rows."id" < 7', `nx_rows."note" IN ('a', 'b')`, 'nx_rows."total" BETWEEN -1 AND 2.5'])
    expect(await copies("select o.id from orders o left join customers c on c.id = o.customer_id where o.total > 5 and c.city = 'Bonn'")).toEqual(['nx_rows."total" > 5', `nx_rows."city" = 'Bonn'`])
    expect(await copies("select id from orders where paid_at >= '2026-01-01' and paid_at < date '2026-02-01'")).toEqual([`nx_rows."paid_at" >= '2026-01-01'`, `nx_rows."paid_at" < DATE '2026-02-01'`])
  })
  test('and nothing that could leave out a row too much, or end in an error', async () => {
    for (const statement of [
      "select id from orders where total > 5 or note = 'a'", 'select id from orders where not total > 5', "select id from orders where not (total > 5 and note = 'a')", 'select id from orders where total <> 5', "select id from orders where note not in ('a')",
      'select id from orders where total / 0 > 5', 'select id from orders where total > id', "select id from orders where total = '5'", 'select id from orders where note = 5', 'select id from orders where total + 1 > 5', 'select id from orders where lower(note) = note',
      // of which table it is, only the database knows
      "select o.id from orders o join customers c on c.id = o.customer_id where note = 'a'", 'select o.id from orders o where exists (select 1 from lines where o.total > x)',
      'select id from orders group by id having id > 5', 'select total from (select total from orders) x where total > 5', 'select count(*) filter (where total > 5) from orders',
    ]) expect({ statement, copies: await copies(statement) }).toEqual({ statement, copies: [] })
    // the nearest one before a moment is another one when some are left out
    const sql = await ask('snowflake', 'select o.id from orders o asof join customers c match_condition (o.id >= c.id) where c.id > 5')
    expect(sql).not.toMatch(/AND \(nx_rows/)
  })
})

test('which columns can say whose a row is', () => {
  expect(['text', `enum('record', 'map (row)')`, 'character varying(30)', 'nvarchar(50)', 'NUMBER(38,0)', 'uuid', 'uniqueidentifier', 'INT64', 'citext', 'boolean'].filter((type) => !canSayWhose(type))).toEqual([])
  expect(['json', `enum('a', 'b')[]`, 'jsonb', 'text[]', 'ARRAY<STRING>', 'STRUCT<a INT64>', 'VARIANT', 'super', 'bytea', 'varbinary(20)', 'geography', 'map<string,int>', 'xml'].filter(canSayWhose)).toEqual([])
  expect([familyOf('postgresql', 'character varying(30)'), familyOf('sqlserver', 'text'), familyOf('bigquery', 'BIGNUMERIC(40, 2)'), familyOf('postgresql', 'timestamp(3) with time zone'), familyOf('postgresql', 'region_kind')]).toEqual(['text', 'other', 'number', 'time', 'other'])
})

test('an address that only looks like another one is another one', () => {
  expect(sameAddress('Mia@Acme.test')).toBe('mia@acme.test')
  // the sign for kelvin, which JavaScript turns into a "k"
  expect(sameAddress('\u212Aim@acme.test')).toBe('\u212Aim@acme.test')
})

/** PRV-4 (#2479): the keys of another source, as a question over several sources writes them. Fifty people who ask have the check read thousands of such lists. */
test.each([...SYSTEM_KINDS])('%s: two thousand texts of one list go there as they are, in the list of the rows too, and are read no more than they have to be', async (system) => {
  const odd = ["it''s", 'x -- y', '/* x */', 'nx_text_0', 'Köln', '', ');', 'NULL', '"', '`']
  const keys = [...odd, ...Array.from({ length: 2_000 - odd.length }, (_, n) => `C-${n}`)]
  const statement = `select id from orders where note in (${keys.map((key, n) => `${n === 7 ? '/* one of them */ ' : ''}'${key}'`).join(',')}) and region <> 'South'`
  const read = spyOn(Parser, 'parseToJson')
  try {
    const sql = await ask(system, statement)
    const lists = JSON.stringify(parsed(system, sql)).match(/"List":\[.*?\](?=,?\})/g)!.map((list) => [...list.matchAll(/"(?:SingleQuotedString|NationalStringLiteral)":"((?:[^"\\]|\\.)*)"/g)].map(([, text]) => JSON.parse(`"${text}"`) as string))
    const wanted = keys.map((key) => key.replaceAll("''", "'"))
    // beside the rows that whoever asks may see, and where the statement has it
    expect(lists.filter(({ length }) => length > 2)).toEqual([wanted, wanted])
    // once as it came, and once as it goes there
    const letters = read.mock.calls.slice(0, -1).reduce((all, [text]) => all + text.length, 0)
    expect(letters).toBeLessThan(statement.length + sql.length + 5_000)
  } finally {
    read.mockRestore()
  }
})

test('a list with something else than texts stays what it is', async () => {
  expect(await ask('postgresql', "select id from orders where note in ('a', null, 'b') and id in (1, 2)")).toContain("WHERE note IN ('a', NULL, 'b') AND id IN (1, 2)")
  expect(await ask('sqlserver', "select id from orders where note in ('a', N'Köln', 'b')")).toContain("WHERE note IN ('a', N'Köln', 'b')")
  expect(await ask('postgresql', "select id from orders where (case when note = 'x' then note else 'y' end) not in ('a', 'b')")).toContain("WHERE (CASE WHEN note = 'x' THEN note ELSE 'y' END) NOT IN ('a', 'b')")
})
