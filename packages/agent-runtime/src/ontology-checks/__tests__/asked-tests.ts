/**
 * Whole questions (DAT-5) on a real server of each system: what a model writes is checked against the map, a program writes the query of this database, and
 * every line that comes back is held against an answer that was worked out here row by row, without any SQL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { DatabaseEngine } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL, writeQuestion, type QuestionTable, type WrittenQuestion } from '@nexgile/agent-ontology/questions'
import { askableOf, checkQuestion, rowsFor, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { answerOf, type AnswerTable } from '../../testing/answers.ts'
import { columnIn, FIGURE_TABLES, FIGURES_TODAY, FIGURES_ZONE, figureMap, figureRows, figureStatements, type FigureTable } from '../../testing/figures.ts'
import type { MeaningsServer } from './meanings-tests.ts'

const MAP = figureMap()
const TABLES = [...FIGURE_TABLES]
const ASKABLE = askableOf(MAP, TABLES, FIGURES_TODAY)
const MIA = { id: 'u-7', email: 'Mia@Acme.test' }

/** Everything that a query can say, one by one. */
const QUERIES = [
  // numbers of the company, by time and by thing
  'select turnover', "select turnover where during('last month')", "select date_trunc('month', order_day) as month, turnover from order where region = 'DACH' and during('this year', 'last year') group by 1 order by 1",
  "select date_trunc('month', order_day), turnover from order where during('this year to date', 'last year to date') and region = 'DACH' and region <> 'AT' group by 1",
  'select region, orders_on_time from order group by region order by 2', "select date_trunc('quarter', shipped_day) q, orders_on_time from order group by 1 having count(*) > 20 order by q desc",
  "select new_customers from customer where during('last year')", "select date_trunc('year', since), new_customers from customer group by 1", 'select reason, days_to_answer from complaint group by reason order by 2 desc, 1',
  'select turnover / count(*) as each, average_order from order', 'select turnover, average_order, orders_on_time from order group by state', 'select region, turnover from order group by region having turnover > 100000 order by turnover desc limit 3',
  // sums, counts and what is worked out of them
  'select sum(net_amount), avg(net_amount), min(net_amount), max(net_amount), count(*) from order', "select sum(net_amount) from order where region = 'XX' or order_no = 'nothing'", 'select avg(net_amount) from order where order_no = \'nothing\'',
  "select region, round(100 * sum(case when state = 'cancelled' then net_amount else 0 end) / sum(net_amount), 1) as share from order group by region order by share desc", "select count(*) filter (where state = 'open') as open, count(*) as every from order",
  'select count(distinct customer), count(distinct region), count(shipped_day) from order', 'select sum(net_amount) * 1.19 - 100 as gross, -sum(net_amount) from order', 'select sum(net_amount) / 0 from order',
  'select avg(days_between(order_day, shipped_day)) from order', 'select max(shipped_day - order_day), min(order_day), max(order_day) from order group by region', "select count(*) from order where state = 'shipped' and shipped_day > promised_day",
  // groups of every kind
  "select date_trunc('week', order_day), count(*) from order where order_day >= '2025-12-15' and order_day < '2026-02-01' group by 1", "select date_trunc('day', order_day), count(*) from order where order_day between '2026-03-25' and '2026-04-05' group by 1 order by 1",
  'select date(order_day), sum(net_amount) from order group by 1 order by 2 desc limit 7', 'select year(order_day), quarter(order_day), sum(net_amount) from order group by 1, 2', 'select month(order_day), count(*) from order group by 1 order by 1', 'select weekday(order_day), count(*) from order group by 1 order by 1',
  "select case when net_amount < 500 then 'small' when net_amount < 2000 then 'middle' else 'large' end as size, count(*), sum(net_amount) from order group by 1", 'select state, region, count(*) from order group by state, region order by 3 desc, 1, 2 limit 6',
  'select city, count(*) from customer group by city', 'select blocked, count(*) from customer group by blocked', 'select shipped_day, count(*) from order group by shipped_day order by 2 desc limit 1', 'select distinct region from order', 'select distinct region, state from order',
  // rows
  "select order_no, order_day, region, net_amount, state, shipped_day from order where state = 'open' order by net_amount desc limit 10", 'select name, city, since, blocked from customer where blocked = true', 'select name, list_price, weight, list_price / weight as each from product order by list_price',
  'select complaint_no, opened, closed, reason from complaint where closed is null', 'select order_no from order order by order_no limit 4', 'select order_no, days_between(order_day, shipped_day) as days from order where days_between(order_day, shipped_day) > 13',
  // conditions
  "select count(*) from order where region in ('DE', 'AT') and not state = 'cancelled'", "select count(*) from order where region not in ('DE', 'AT')", "select count(*) from order where shipped_day is null", "select count(*) from order where shipped_day is not null and shipped_day <= promised_day",
  "select count(*) from customer where name like '%gmbh%'", "select name from customer where name like 'O''N%'", "select name from customer where contains(name, '100%')", "select name from customer where starts_with(name, 'falke_')", "select name from customer where lower(name) = 'café zürich'", "select count(*) from customer where name like '%&%' or name like '%京%'",
  "select count(*) from customer where city is null", "select count(*) from customer where city <> 'Wien'", "select count(*) from customer where city = 'Wien' or (blocked and segment = 'web')", "select count(*) from order where year(order_day) = 2026 and month(order_day) in (1, 2)",
  "select count(*) from order where order_day = '2027-01-01'", "select count(*) from order where order_day = '2026-12-31'", "select count(*) from order where date_trunc('month', order_day) = '2026-12-01'", "select count(*) from order where order_day >= date_trunc('year', current_date)",
  "select count(*) from order where order_day >= current_date - interval '90 days'", 'select count(*) from order where net_amount between 100 and 200.5', 'select count(*) from product where list_price * 2 > weight + 150', 'select count(*) from product where not list_price / weight > 40', "select count(*) from order where during(order_day, 'last week')",
  // several tables
  'select c.segment, turnover from order o join customer c on o.customer = c.customer_no group by c.segment order by 2 desc', 'select c.name, count(*), turnover from order o join customer c on o.customer = c.customer_no group by c.name order by 3 desc limit 5',
  "select p.group, sum(l.pieces), sum(l.line_amount) from order_line l join product p on l.product = p.product_no join order o on l.order_no = o.order_no where o.state <> 'cancelled' and during(o.order_day, 'last year') group by p.group",
  "select p.name, pieces_sold from order_line l join product p on l.product = p.product_no group by p.name order by 2 desc, 1 limit 3", 'select currency, sum(amount), count(*) from invoice where paid_day is null group by currency', "select sum(amount) from invoice where currency = 'CHF' and paid_day is null and due_day < current_date",
  "select c.name, sum(i.amount) from invoice i join customer c on i.customer = c.customer_no where i.currency = 'EUR' and i.paid_day is null group by c.name order by 2 desc limit 5", 'select c.name, count(o.order_no) from customer c left join order o on o.customer = c.customer_no group by c.name order by 2, 1 limit 12',
  'select o.region, count(*) from complaint k join order o on k.about_no = o.order_no group by o.region', 'select p.name, count(*) from complaint k join product p on k.about_no = p.product_no group by p.name order by 2 desc, 1', "select k.reason, count(*), count(distinct o.order_no) from complaint k left join order o on k.about_no = o.order_no group by k.reason",
]

/** Questions put together by chance, the same ones in each run. Some of them are refused, and most are not. */
function madeUp(count: number): string[] {
  let seed = 11_959
  const next = (below: number): number => { seed = (seed * 48_271) % 2_147_483_647; return seed % below }
  const of = <T>(all: readonly T[]): T => all[next(all.length)]!
  const some = <T>(all: readonly T[], most: number): T[] => all.filter(() => next(all.length) < most)
  const conditions = [
    "o.region = 'DACH'", "o.region <> 'DE'", "o.region in ('FR', 'IT', 'NL')", "o.state = 'shipped'", "o.state <> 'cancelled'", 'o.shipped_day is null', 'o.shipped_day <= o.promised_day', "during(o.order_day, 'last year')", "during(o.order_day, 'last quarter', 'last quarter, a year before')",
    'o.net_amount > 1000', 'o.net_amount * 2 < 1500', 'days_between(o.order_day, o.shipped_day) >= 7', "o.order_day < '2026-03-29'", 'weekday(o.order_day) > 5', "c.segment = 'key'", "c.segment <> 'web'", 'c.blocked', 'not c.blocked', 'c.city is not null', "c.name like '%e%'", "c.since >= '2025-06-01'", "(c.city = 'Bern' or o.region = 'CH')",
  ]
  const keys = ['o.region', 'o.state', 'c.segment', 'c.city', 'c.blocked', "date_trunc('month', o.order_day)", "date_trunc('quarter', o.shipped_day)", "date_trunc('week', c.since)", 'year(o.order_day)', "case when o.net_amount > 1500 then 'large' else 'small' end"]
  const numbers = ['count(*)', 'sum(o.net_amount)', 'turnover', 'avg(o.net_amount)', 'min(o.net_amount)', 'max(o.net_amount)', 'count(distinct o.customer)', 'orders_on_time', 'count(o.shipped_day)', "sum(case when o.state = 'open' then o.net_amount else 0 end)", 'avg(days_between(o.order_day, o.shipped_day))', 'sum(o.net_amount) / count(*)', 'round(turnover / count(distinct o.customer), 2)', 'max(o.shipped_day)']
  return Array.from({ length: count }, () => {
    const [by, asks, where] = [some(keys, 2), some(numbers, 3), some(conditions, 2)]
    if (asks.length === 0) asks.push(of(numbers))
    const items = [...by, ...asks]
    const having = next(4) === 0 ? ` having count(*) > ${next(30)}` : next(8) === 0 ? ' having not avg(o.net_amount) > 1200' : ''
    const order = next(2) === 0 ? ` order by ${by.length + 1}${of([' desc', ''])}${by.map((_, at) => `, ${at + 1}`).join('')}${next(2) === 0 ? ` limit ${1 + next(9)}` : ''}` : ''
    return `select ${items.join(', ')} from order o ${of(['join', 'left join'])} customer c on o.customer = c.customer_no${where.length > 0 ? ` where ${where.join(of([' and ', ' and ', ' or ']))}` : ''}${by.length > 0 ? ` group by ${by.map((_, at) => at + 1).join(', ')}` : ''}${having}${order}`
  })
}

export function askedTests(engine: DatabaseEngine, start: () => Promise<MeaningsServer>, size: { orders: number; madeUp: number } = { orders: 300, madeUp: 150 }): void {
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

  const checked = (query: string, today = FIGURES_TODAY, limit = 1000): CheckedQuestion => {
    const found = checkQuestion(query, ASKABLE, { today, limit })
    if (!found.ok) throw new Error(`${query}\n${found.problems.map(({ message }) => message).join('\n')}`)
    return found.question
  }
  const write = (question: CheckedQuestion, roles: string[], today = FIGURES_TODAY): WrittenQuestion =>
    writeQuestion(sql, question, new Map(question.tables.map(({ as, id }) => {
      const table = ASKABLE.tables.find((one) => one.id === id)!
      return [as, { alias: as, fields: table.fields, table: described.get(id)!, clocks: { from: FIGURES_ZONE, to: table.zone ?? 'UTC' }, seen: rowsFor(MAP.objects[id]!, roles)!.where }]
    })), { today, person: MIA })
  const there = async ({ parts, values, names, read }: WrittenQuestion): Promise<Array<Array<string | null>>> => {
    const lines = await opened.connection.query(parts.map((part) => (typeof part === 'string' ? part : sql.place(part + 1))).join(''), values)
    return lines.map((line) => read(names.map((name) => { const cell = line[name] ?? line[name.toUpperCase()]; return cell === null || cell === undefined ? null : String(cell) })))
  }
  const here = (question: CheckedQuestion, roles: string[], today = FIGURES_TODAY) =>
    answerOf(question, (id): AnswerTable => ({ fields: MAP.objects[id]!.fields, rows: rows[id as FigureTable], zone: MAP.objects[id]!.questions!.time_zone ?? 'UTC', seen: rowsFor(MAP.objects[id]!, roles)!.where }), { today, person: MIA })
  /** Two systems sort letters in two ways, so lines are compared in their order only when numbers and days alone make it. */
  const isSorted = (question: CheckedQuestion): boolean => question.order.length > 0 && question.order.every(({ by }) => !('key' in by) || question.keys[by.key]!.kind !== 'field')
  /** What is cut off after so many lines depends on the order of letters too. */
  const isCut = (question: CheckedQuestion, lines: unknown[]): boolean => lines.length > question.limit && !isSorted(question)
  const wrong = async (query: string, roles: string[], today = FIGURES_TODAY): Promise<unknown> => {
    const question = checked(query, today)
    let answer: unknown[]
    try { answer = await there(write(question, roles, today)) } catch (error) { return { query, there: (error as Error).message } }
    const wanted = here(question, roles, today)
    if (isCut(question, wanted)) return answer.length === wanted.length ? null : { query, there: answer.length, here: wanted.length }
    // lines that are the same for the order can change their places, and the keys at its end are texts
    const way = (lines: unknown[]) => lines.map((line) => JSON.stringify(line)).sort()
    return JSON.stringify(way(answer)) === JSON.stringify(way(wanted)) ? null : { query, there: answer.slice(0, 4), here: wanted.slice(0, 4), lines: [answer.length, wanted.length] }
  }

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
      const asked = ['select region, count(*), sum(net_amount) from order group by region', 'select turnover', 'select order_no from order order by net_amount desc limit 500', 'select c.name, turnover from order o join customer c on o.customer = c.customer_no group by c.name', 'select c.name, count(o.order_no) from customer c left join order o on o.customer = c.customer_no group by c.name']
      for (const roles of [['sales-de'], ['sales-at'], ['sales-person'], ['sales-at', 'sales-person'], ['finance-lead', 'sales-de']]) for (const query of asked) mistakes.push(await wrong(query, roles))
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
