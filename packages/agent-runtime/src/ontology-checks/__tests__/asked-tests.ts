/**
 * Whole questions (DAT-5) on a real server of each system: what a model writes is checked against the map, a program writes the query of this database, and
 * every line that comes back is held against an answer that was worked out here row by row, without any SQL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL, writeQuestion, type QuestionTable, type WrittenQuestion } from '@nexgile/agent-ontology/questions'
import { checkQuestion, rowsFor, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { columnIn, FIGURE_TABLES, FIGURES_TODAY, FIGURES_ZONE, figureRows, figureStatements, type FigureTable } from '../../testing/figures.ts'
import { ASKABLE, checked, IN_AN_ORDER, madeUp, MAP, MIA, OF_A_PERSON, QUERIES, TABLES, wrongIn } from './asked-world.ts'
import type { MeaningsServer } from './meanings-tests.ts'

export function askedTests(engine: SqlEngine, start: () => Promise<MeaningsServer>, size: { orders: number; madeUp: number } = { orders: 300, madeUp: 150 }): void {
  const sql = QUESTION_SQL[engine]
  const rows = figureRows(size.orders)
  let server: MeaningsServer
  let opened: OpenedDatabase
  let described: Map<string, QuestionTable['table']>

  /** The made-up warehouses have a table of orders already. */
  const nameOf = (table: FigureTable): string => columnIn(engine, `asked_${MAP.objects[table]!.table!.split('.')[1]!}`)

  beforeAll(async () => {
    server = await start()
    const place = (table: FigureTable): string => `${sql.quoted(server.schema)}.${sql.quoted(nameOf(table))}`
    for (const statement of figureStatements(engine, rows, place, sql.quoted)) await server.run(statement)
    opened = typeof server.url === 'string' ? openDatabase({ url: server.url, name: 'made-up' })! : server.url()
    const { tables, notRead } = await opened.reader.describe(TABLES.map((table) => ({ schema: server.schema, name: nameOf(table) })))
    expect(notRead).toEqual([])
    described = new Map(TABLES.map((table) => [table, tables.find(({ name }) => name === nameOf(table))!]))
  }, 240_000)
  afterAll(async () => {
    await opened?.close()
    await server?.close()
  }, 60_000)

  const write = (question: CheckedQuestion, roles: string[], today = FIGURES_TODAY, isPlain = true): WrittenQuestion =>
    writeQuestion(sql, question, new Map(question.tables.map(({ as, id }) => {
      const table = ASKABLE.tables.find((one) => one.id === id)!
      return [as, { alias: as, fields: table.fields, table: described.get(id)!, clocks: { from: FIGURES_ZONE, to: table.zone ?? 'UTC' }, seen: rowsFor(MAP.objects[id]!, roles)!.where }]
    })), { today, person: MIA }, { isPlain })
  const there = async ({ parts, values, names, read }: WrittenQuestion): Promise<Array<Array<string | null>>> => {
    const lines = await opened.connection.query(parts.map((part) => (typeof part === 'string' ? part : sql.place(part + 1))).join(''), values)
    return lines.map((line) => read(names.map((name) => { const cell = line[name] ?? line[name.toUpperCase()]; return cell === null || cell === undefined ? null : String(cell) })))
  }
  const wrong = wrongIn(rows, async (question, roles, today) => there(write(question, roles, today)))

  describe(`questions on ${engine}`, () => {
    test('each one gives the lines that somebody counts by hand', async () => {
      const mistakes = []
      for (const query of QUERIES) mistakes.push(await wrong(query, ['finance-lead']))
      expect(mistakes.filter(Boolean)).toEqual([])
    }, 60_000)

    test('and so do those that are put together by chance', async () => {
      const mistakes: unknown[] = []
      let asked = 0
      for (const query of madeUp(size.madeUp)) {
        if (!checkQuestion(query, ASKABLE, { today: FIGURES_TODAY, limit: 1000 }).ok) continue
        asked++
        const mistake = await wrong(query, ['finance-lead'])
        if (mistake) mistakes.push(mistake)
      }
      expect(mistakes.slice(0, 5)).toEqual([])
      expect(asked).toBeGreaterThan(size.madeUp * 0.6)
    }, 60_000)

    test('a person sees the rows of their roles and no other one, also behind a link and in a sum', async () => {
      const mistakes = []
      for (const roles of [['sales-de'], ['sales-at'], ['sales-person'], ['sales-at', 'sales-person'], ['finance-lead', 'sales-de']]) for (const query of OF_A_PERSON) mistakes.push(await wrong(query, roles))
      expect(mistakes.filter(Boolean)).toEqual([])
      const regions = async (roles: string[]) => (await there(write(checked('select distinct region from order'), roles))).flat()
      expect(await regions(['sales-de'])).toEqual(['DE'])
      expect(await regions(['sales-at'])).toEqual(['AT'])
    }, 60_000)

    test('the lines come in the order that was asked for, those with nothing at the end, and one more than the limit says that there are others', async () => {
      const lines = async (query: string) => there(write(checked(query), ['finance-lead']))
      const amounts = (await lines('select net_amount from order order by net_amount desc limit 20')).flat().map(Number)
      expect(amounts).toEqual([...amounts].sort((a, b) => b - a))
      expect(amounts.length).toBe(21)
      const days = (await lines("select shipped_day from order where order_day >= '2027-05-01' order by shipped_day")).flat()
      const known = days.filter((day) => day !== null)
      expect(known.length).toBeGreaterThan(0)
      expect(days).toEqual([...[...known].sort(), ...days.slice(known.length).map(() => null)])
      expect(days.length).toBeGreaterThan(known.length)
      expect((await lines('select count(*) from order')).length).toBe(1)
    }, 60_000)

    test('the first lines are the same in the order of an index, and it says when rows without a value were left out', async () => {
      const [ways, mistakes]: [Record<string, string>, unknown[]] = [{}, []]
      for (const query of IN_AN_ORDER) for (const limit of [7, 1000]) {
        const found = checkQuestion(`${query} limit ${limit}`, ASKABLE, { today: FIGURES_TODAY, limit: 1000 })
        if (!found.ok) throw new Error(`${query}: ${found.problems[0]!.message}`)
        const written = write(found.question, ['finance-lead'], FIGURES_TODAY, false)
        ways[query] = !written.early ? 'plain' : written.early.isWhole ? 'whole' : 'first'
        const [own, plain] = [await there(written), await there(write(found.question, ['finance-lead']))]
        // whoever asks goes the plain way then
        if (written.early?.isWhole === false && own.length <= limit) { expect([query, limit, own.length <= plain.length]).toEqual([query, limit, true]); continue }
        // the first column is that of the order, and the others can be those of another line with the same value
        const [order, all] = [(lines: typeof own) => lines.map(([first]) => first), new Set((await there(write(checked(query), ['finance-lead']))).map((line) => JSON.stringify(line)))]
        if (JSON.stringify(order(own)) !== JSON.stringify(order(plain)) || own.some((line) => !all.has(JSON.stringify(line)))) mistakes.push({ query, limit, own: own.slice(0, 4), plain: plain.slice(0, 4) })
      }
      expect(mistakes).toEqual([])
      const { byIndex } = sql
      // a text can be there and say nothing, so one is always left out. Rows without a day stand behind all others when the system sees them so
      const empty = (isDescending: boolean) => (!byIndex ? 'plain' : byIndex.empty === (isDescending ? 'first' : 'last') ? 'whole' : 'first')
      expect(Object.values(ways)).toEqual([empty(true), empty(false), empty(true), empty(true), empty(false), byIndex ? 'first' : 'plain', byIndex ? 'first' : 'plain', empty(true), 'plain', 'plain', 'plain'])
    }, 60_000)

    test('the largest and the smallest value of a column is the first row of its index', async () => {
      for (const of of ['max(order_day)', 'min(order_day)', 'max(shipped_day)', 'min(shipped_day)', 'max(net_amount)', 'min(net_amount)', 'round(max(net_amount) * 2, 0)']) for (const where of ["region = 'AT'", "state = 'open'", "order_no = 'nothing'", 'true']) {
        const question = checked(`select ${of} from order${where === 'true' ? '' : ` where ${where}`}`)
        const [early, plain] = [write(question, ['finance-lead'], FIGURES_TODAY, false), write(question, ['finance-lead'])]
        expect([of, where, early.early]).toEqual([of, where, sql.byIndex && { isWhole: true, isOne: true }])
        const lines = await there(early)
        expect([of, where, lines.length === 0 ? [early.read([null])] : lines]).toEqual([of, where, await there(plain)])
      }
      // what needs every row is asked as ever
      for (const query of ['select max(order_day), count(*) from order', 'select region, max(order_day) from order group by region', "select max(net_amount) filter (where state = 'open') from order", 'select max(net_amount - 5) from order', 'select sum(net_amount) from order', 'select region, max(net_amount) from order group by region having max(net_amount) > 5'])
        expect([query, write(checked(query), ['finance-lead'], FIGURES_TODAY, false).early]).toEqual([query, undefined])
    }, 60_000)

    test('no text of the question stands in the query, whatever is in it', async () => {
      for (const word of ["Robert'); DROP TABLE orders; --", "' or '1'='1", '%', '_', '\\', '"', '${person.id}', 'x'.repeat(200), '\u0001', '北京']) {
        const own = word.replaceAll("'", "''")
        for (const query of [`select count(*) from customer where name = '${own}'`, `select count(*) from customer where name <> '${own}'`, `select name from customer where lower(name) = '${own}' or city = '${own}'`]) {
          const question = checkQuestion(query, ASKABLE, { today: FIGURES_TODAY, limit: 10 })
          if (!question.ok) { expect([word, question.problems[0]!.code]).toEqual([word, 'unexpected']); continue }
          const written = write(question.question, ['finance-lead'])
          expect(written.values.length).toBeGreaterThan(0)
          if (/[a-z'-]{3}/i.test(word)) expect(written.parts.filter((part) => typeof part === 'string').join('')).not.toContain(word)
          expect([word, await wrong(query, ['finance-lead'])]).toEqual([word, null])
        }
      }
    }, 60_000)

    test('a month begins at midnight of the company, on the first of January and in a leap year too', async () => {
      for (const today of ['2026-01-01', '2028-02-29', '2027-03-31', '2025-01-01']) {
        for (const period of ['last month', 'this month', 'last year', 'yesterday', 'last week', 'last 7 days', 'last month, a year before']) expect([today, period, await wrong(`select count(*), sum(net_amount) from order where during('${period}')`.replace("during('", "during(order_day, '"), ['finance-lead'], today)]).toEqual([today, period, null])
      }
    }, 60_000)
  })
}
