/**
 * A database that hides something from the account of a connection: rules let only some rows through, and a mask puts something else in the place of a value. It says neither in an answer, and the sum of
 * hidden amounts is a plain 0. So the description has to name it, a question that would count with such a value must not go out, and the map has to say it before anybody asks.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { tablesOf } from '@nexgile/agent-ontology/checks'
import { draftFromDatabase, type SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { hiddenIn, NotWritten, QUESTION_SQL, writeQuestion, type QuestionTable } from '@nexgile/agent-ontology/questions'
import { askableOf, checkQuestion, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { columnIn, FIGURES_TODAY } from '../../testing/figures.ts'
import type { MeaningsServer } from './meanings-tests.ts'

type Engine = Extract<SqlEngine, 'postgresql' | 'sqlserver' | 'oracle'>
/** `sales` has the masks and `calls` the rules for rows. `v_sales` and `v_calls` are views of them. Of `stock` nothing is hidden. */
const TABLES = ['sales', 'calls', 'stock', 'v_sales', 'v_calls'] as const
type Table = (typeof TABLES)[number]
const COLUMNS: Record<Table, string[]> = { sales: ['id', 'branch', 'total', 'paid_on', 'email'], calls: ['id', 'branch', 'minutes'], stock: ['id', 'branch', 'total'], v_sales: ['id', 'branch', 'total', 'email'], v_calls: ['id', 'branch', 'minutes'] }
export const MASKED = { sales: ['total', 'paid_on', 'email'], v_sales: ['total', 'email'] } as const

interface Row { id: number; branch: string; total: number; paid_on: string; email: string; minutes: number }
const ROWS: Row[] = Array.from({ length: 24 }, (_, at) => ({
  id: at + 1, branch: at % 3 === 0 ? 'south' : 'north', total: (at + 1) * 10.5, paid_on: `2026-12-${String(at + 1).padStart(2, '0')}`, email: `buyer${at % 5}@acme.test`, minutes: at + 1,
}))

const field = (more: Record<string, unknown>) => ({ agents_may: ['show', 'group', 'join'], ...more })
const FIELDS: Record<string, Record<string, unknown>> = {
  id: field({ type: 'integer' }), branch: field({ type: 'string' }), total: field({ type: 'string', format: 'decimal', agents_may: ['show', 'group', 'add_up'] }), paid_on: field({ type: 'string', format: 'date' }), email: field({ type: 'string' }),
  minutes: field({ type: 'integer', agents_may: ['show', 'add_up'] }),
}

export interface HidingPlace extends MeaningsServer {
  /** Hides it, and gives the address for an account that may only read. `of`: the place of a table or a column, as it stands in a statement. */
  hide(of: (name: string) => string): Promise<string>
  /** Gives the account the right to see all of it. The masks and the rules stay. */
  open(): Promise<unknown>
}

/** `hasMasks`: PostgreSQL has rules for rows, and no masks of its own. */
export function hiddenTests(engine: Engine, start: () => Promise<HidingPlace>, { hasMasks }: { hasMasks: boolean }): void {
  const sql = QUESTION_SQL[engine]
  const nameOf = (name: string): string => columnIn(engine, name)
  const objects = Object.fromEntries(TABLES.map((id) => [id, {
    id, title: id, key: ['id'], table: '', fields: Object.fromEntries(COLUMNS[id].map((name) => [name, { ...FIELDS[name], column: nameOf(name) }])), questions: { connection: 'c', time_zone: 'UTC', rows: [{ who: 'all', all: true }] },
  }]))
  const link = (from: Table, to: Table, by: string) => ({ title: `${from} to ${to}`, from: { object: from, fields: [by] }, to: { object: to, fields: [by] }, many: 'from' })
  const askable = askableOf({ objects, links: { a: link('stock', 'calls', 'id'), b: link('sales', 'stock', 'id'), c: link('v_sales', 'stock', 'id'), d: link('sales', 'v_sales', 'email') }, numbers: {}, examples: {} } as never, [...TABLES], () => true)
  const check = (query: string): CheckedQuestion => {
    const found = checkQuestion(query, askable, { today: FIGURES_TODAY, limit: 100 })
    if (!found.ok) throw new Error(`${query}: ${found.problems[0]!.message}`)
    return found.question
  }

  describe(`what a real ${engine} hides from an account`, () => {
    let server: HidingPlace
    let url: string
    let opened: OpenedDatabase
    let described: Map<string, QuestionTable['table']>
    const placeIn = (table: string) => ({ schema: server.schema, name: nameOf(table) })

    beforeAll(async () => {
      server = await start()
      const quoted = (name: string): string => sql.quoted(nameOf(name))
      const of = (name: string): string => `${sql.quoted(server.schema)}.${quoted(name)}`
      const types: Record<string, string> = { id: 'int not null primary key', branch: 'varchar(10)', total: 'decimal(12, 2)', paid_on: 'date', email: 'varchar(60)', minutes: 'int' }
      for (const table of ['sales', 'calls', 'stock'] as const) {
        await server.run(`create table ${of(table)} (${COLUMNS[table].map((name) => `${quoted(name)} ${types[name]}`).join(', ')})`)
        for (const row of ROWS) await server.run(`insert into ${of(table)} values (${COLUMNS[table].map((name) => { const value = row[name as keyof Row]; return typeof value === 'number' ? value : `${name === 'paid_on' && engine === 'oracle' ? 'date ' : ''}'${value}'` }).join(', ')})`)
      }
      const view = (name: 'v_sales' | 'v_calls', from: string): string => `create view ${of(name)}${engine === 'postgresql' ? ' with (security_invoker = true)' : ''} as select ${COLUMNS[name].map((column) => (column === 'total' ? `${quoted('total')} * 2 as ${quoted('total')}` : quoted(column))).join(', ')} from ${of(from)}`
      await server.run(view('v_sales', 'sales'))
      await server.run(view('v_calls', 'calls'))
      url = await server.hide(of)
      opened = openDatabase({ url, name: 'made-up' })!
      const { tables, notRead } = await opened.reader.describe(TABLES.map(placeIn))
      expect(notRead).toEqual([])
      described = new Map(TABLES.map((table) => [table, tables.find(({ name }) => name === nameOf(table))!]))
    }, 240_000)
    afterAll(async () => {
      await opened?.close()
      await server?.close()
    }, 60_000)

    const tablesIn = (question: CheckedQuestion) => new Map(question.tables.map(({ as, id }): [string, QuestionTable] => [as, { alias: as, fields: askable.tables.find((one) => one.id === id)!.fields, table: described.get(id)!, clocks: { from: 'UTC', to: 'UTC' }, seen: null }]))
    const ask = async (query: string): Promise<string[]> => {
      const question = check(query)
      const { parts, values, names, read } = writeQuestion(sql, question, tablesIn(question), { today: FIGURES_TODAY })
      const lines = await opened.connection.query(parts.map((part) => (typeof part === 'string' ? part : sql.place(part + 1))).join(''), values)
      return lines.map((line) => read(names.map((name) => { const value = line[name] ?? line[name.toUpperCase()]; return value === null || value === undefined ? null : String(value) })).join('|'))
    }
    const refused = (query: string): string => { const question = check(query); try { writeQuestion(sql, question, tablesIn(question), { today: FIGURES_TODAY }); return '' } catch (error) { if (error instanceof NotWritten) return error.message; throw error } }
    const notes = (query: string): string => { const question = check(query); return hiddenIn(question, tablesIn(question)).notes.join(' ') }
    const ids = (fits: (row: Row) => boolean): string[] => ROWS.filter(fits).map(({ id }) => String(id)).sort()

    const allHidden = (all: ReadonlyMap<string, QuestionTable['table']>) => Object.fromEntries(TABLES.map((table) => {
      const { columns, someRowsOnly = false } = all.get(table)!
      return [table, { rows: someRowsOnly, masked: columns.flatMap(({ name, masked }) => (masked === undefined ? [] : [`${name.toLowerCase()} ${masked}`])) }]
    }))

    test('the description names it, also behind a view, and nothing else', () => {
      const masked = (names: readonly string[]) => ({ rows: false, masked: hasMasks ? names.map((name) => `${name} shown`) : [] })
      expect(allHidden(described)).toEqual({ sales: masked(MASKED.sales), v_sales: masked(MASKED.v_sales), calls: { rows: true, masked: [] }, v_calls: { rows: true, masked: [] }, stock: { rows: false, masked: [] } })
    })

    test('the catalogue alone says the same, and of what a view works out that it can be so', async () => {
      const light = await opened.reader.hides?.(TABLES.map(placeIn))
      const masked = (names: readonly string[]) => ({ rows: false, masked: hasMasks ? names.map((name) => `${name} shown`) : [] })
      const found = light && Object.fromEntries(TABLES.map((table, at) => [table, { rows: light[at]!.someRows, masked: light[at]!.masked.map(({ name, masked: how }) => `${name.toLowerCase()} ${how}`) }]))
      expect(found).toEqual(engine === 'oracle' ? undefined : { sales: masked(MASKED.sales), v_sales: { rows: false, masked: hasMasks ? ['total maybe', 'email shown'] : [] }, calls: { rows: true, masked: [] }, v_calls: { rows: true, masked: [] }, stock: { rows: false, masked: [] } })
    })

    test('a number of a table with rules is about the rows that they let through, and says so', async () => {
      const minutes = ROWS.filter(({ branch }) => branch === 'north').reduce((sum, row) => sum + row.minutes, 0)
      for (const table of ['calls', 'v_calls']) {
        expect(await ask(`select sum(minutes) as n from ${table}`)).toEqual([String(minutes)])
        expect(notes(`select sum(minutes) as n from ${table}`)).toContain(`The database has rules for the rows of "${table}"`)
      }
      expect(await ask('select branch, count(*) as n from calls group by branch')).toEqual(['north|16'])
      expect(notes('select count(*) as n from stock')).toBe('')
      expect(notes('select count(*) as n from stock s join calls c on c.id = s.id')).toContain('the rows of "calls", and')
    }, 30_000)

    if (hasMasks) {
      test('an answer that is made of hidden values does not go out, because the database would say something wrong', async () => {
        const [line] = await opened.connection.query(`select sum(${sql.quoted(nameOf('total'))}) as n from ${sql.quoted(server.schema)}.${sql.quoted(nameOf('sales'))}`, [])
        expect(Number(Object.values(line!)[0])).toBe(0)
        for (const table of ['sales', 'v_sales']) {
          for (const query of [
            `select sum(total) as n from ${table}`, `select avg(total) as n from ${table}`, `select max(total) as n from ${table}`, `select count(distinct email) as n from ${table}`, `select email, count(*) as n from ${table} group by email`,
            `select sum(case when total > 50 then 1 else 0 end) as n from ${table}`, `select branch, count(*) as n from ${table} group by branch having sum(total) > 100`, `select id, total from ${table}`, `select total * 2 as twice from ${table}`,
            `select branch, count(*) as n from ${table} group by branch order by sum(total)`, `select distinct email from ${table}`, `select sum(s.total) as n from ${table} s join stock k on k.id = s.id`,
          ]) expect(refused(query), query).toMatch(new RegExp(`does not show this connection what stands in "${table}\\.(total|email)"`))
        }
        expect(refused('select max(paid_on) as n from sales')).toContain('"sales.paid_on"')
      }, 30_000)

      test('a condition goes by the real values, and what is there is counted right', async () => {
        expect((await ask('select id from sales where total > 100')).sort()).toEqual(ids(({ total }) => total > 100))
        expect((await ask("select id from sales where email = 'buyer2@acme.test'")).sort()).toEqual(ids(({ email }) => email === 'buyer2@acme.test'))
        expect((await ask("select id from sales where paid_on >= '2026-12-20'")).sort()).toEqual(ids(({ paid_on }) => paid_on >= '2026-12-20'))
        expect(await ask('select id from sales order by total desc limit 3')).toEqual(expect.arrayContaining(['24', '23', '22']))
        expect(await ask('select count(*) as n from sales s join v_sales v on v.email = s.email')).toEqual([String(ROWS.reduce((sum, { email }) => sum + ROWS.filter((other) => other.email === email).length, 0))])
        expect(await ask('select sum(total) as n from stock')).toEqual([String(ROWS.reduce((sum, { total }) => sum + total, 0))])
      }, 30_000)

      test('a hidden text may be shown, with a word about it', async () => {
        expect((await ask('select id, email from sales')).some((line) => line.includes('@acme.test'))).toBe(false)
        expect(notes('select id, email from sales')).toContain('hides what stands in "sales.email"')
        expect(notes('select branch, count(*) as n from sales group by branch')).toBe('')
      }, 30_000)
    }

    test('the check of the map says it, and fails where an agent would count with a hidden value', async () => {
      const inMap = TABLES.map((id) => ({ ...objects[id]!, table: `${server.schema}.${nameOf(id)}` }))
      const never = { ...inMap[0]!, id: 'never', fields: Object.fromEntries(Object.entries(inMap[0]!.fields).map(([name, one]) => [name, (MASKED.sales as readonly string[]).includes(name) ? { ...one, agents_may: 'never' } : one])) }
      const found = await tablesOf(opened.reader, [...inMap, never] as never)
      const said = Object.fromEntries([...found].map(([id, { result, table }]) => [id, [result.outcome, table !== null, ...(result.findings ?? []).map(({ code, fields }) => `${code} ${fields.join(', ')}`.trim())]]))
      expect(said).toEqual({
        sales: hasMasks ? ['failed', true, 'masked total, paid_on, email'] : ['passed', true], v_sales: hasMasks ? ['failed', true, 'masked total, email'] : ['passed', true], never: ['passed', true],
        calls: ['passed', true, 'some_rows'], v_calls: ['passed', true, 'some_rows'], stock: ['passed', true],
      })
    }, 30_000)

    test('a draft of the map asks about it', async () => {
      const tables = (await opened.reader.list()).filter(({ name }) => TABLES.some((table) => nameOf(table) === name))
      const { questions, tables: found } = await draftFromDatabase({ reader: opened.reader, tables })
      const asked = questions.filter(({ code }) => code === 'masked' || code === 'some_rows_only').map(({ code, place }) => `${code} ${place.split('.').at(-1)!.toLowerCase()}`).sort()
      expect(asked).toEqual([...(hasMasks ? ['masked sales', 'masked v_sales'] : []), 'some_rows_only calls', 'some_rows_only v_calls'])
      expect(found.length).toBe(TABLES.length)
    }, 60_000)

    // the last one, because it changes the account
    test('an account that may see all of it hears nothing of masks and rules', async () => {
      await server.open()
      const again = openDatabase({ url, name: 'made-up' })!
      try {
        const { tables } = await again.reader.describe(TABLES.map(placeIn))
        const nothing = { rows: false, masked: [] }
        expect(allHidden(new Map(TABLES.map((table) => [table, tables.find(({ name }) => name === nameOf(table))!])))).toEqual({ sales: nothing, v_sales: nothing, calls: nothing, v_calls: nothing, stock: nothing })
      } finally { await again.close() }
    }, 60_000)
  })
}
