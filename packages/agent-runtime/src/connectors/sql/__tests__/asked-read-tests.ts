/**
 * A question that a model asks (DAT-5), through the connector as the gateway asks it: the tree goes in, and the lines come back that somebody counts by hand
 * (`own-tables/answer.ts`). The same for every system. What each part of a query becomes is held against more questions in `ontology-checks/__tests__/asked-tests.ts`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { CheckedQuestion } from '@nexgile/agent-spec/asked'
import { rowsFor } from '@nexgile/agent-spec/asked'
import type { JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import { askableFor, askedOperation, type Asks } from '../../../gateway/asked.ts'
import { answerOf, type AnswerTable } from '../../../own-tables/answer.ts'
import { columnIn, FIGURE_TABLES, FIGURES_TODAY, FIGURES_ZONE, figureMap, figureRows, figureStatements, type FigureTable, tableStatements } from '../../../testing/figures.ts'
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import type { SqlConnection, SqlConnector } from '../index.ts'
import type { AskedOperation } from '../operation.ts'
import { acrossReadTests, ordersIn } from './across-read-tests.ts'
import type { SystemShop } from './systems-world.ts'
import { callOf, openShop as openPostgres } from './world.ts'

export interface AskedShop {
  system: SqlEngine
  connector: SqlConnector
  /** A test adds its own. */
  connections: Record<string, SqlConnection>
  run(statement: string): Promise<unknown>
  /** A table as it stands in a statement, and a name of a column. */
  t(table: string): string
  q(name: string): string
  /** Lets the account of the connection read it. */
  grant(table: string): Promise<unknown>
  rename(table: string, name: string): string
  close(): Promise<void>
}

export const MIA = { id: 'u-7', email: 'Mia@Acme.test' }
const QUERIES = [
  'select turnover', "select date_trunc('month', order_day) as month, turnover from order where region = 'DACH' and during('this year', 'last year') group by 1 order by 1", 'select region, orders_on_time, average_order from order group by region order by 2',
  "select c.segment, count(*), sum(net_amount) from order o join customer c on o.customer = c.customer_no where c.name <> 'O''Neill Pumps' group by c.segment order by 3 desc", 'select order_no, order_day, net_amount, state, shipped_day from order order by net_amount desc limit 7',
  "select name, city, since, blocked from customer where blocked and name like '%o%'", "select reason, count(*) from complaint where opened >= '2026-01-01' group by reason order by 2 desc, 1", 'select sum(net_amount) from order where order_no = \'nothing\'', "select count(*) from customer where city is null or city = 'Zürich'",
]
/**
 * Two hundred moments (PRV-8): twenty around each midnight in Berlin of both nights in which a clock changes there and in New York, and of the ends of a month, a quarter and a year. The same ones
 * are counted in Cowork (`clocks.integration.ts` of apps/platform-api).
 */
const MOMENTS = ['2025-12-31T23:00Z', '2026-03-07T23:00Z', '2026-03-28T23:00Z', '2026-03-29T22:00Z', '2026-03-31T22:00Z', '2026-06-30T22:00Z', '2026-10-24T22:00Z', '2026-10-25T23:00Z', '2026-10-31T23:00Z', '2026-12-31T23:00Z'].flatMap((midnight) =>
  [-421, -361, -301, -121, -61, -60, -31, -1, 0, 1, 59, 60, 61, 119, 120, 150, 210, 299, 301, 421].map((minute) => Date.parse(midnight) + minute * 60_000))
const clocks = new Map<string, Intl.DateTimeFormat>()
const wall = (at: number, timeZone: string): string => {
  if (!clocks.has(timeZone)) clocks.set(timeZone, new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' }))
  return clocks.get(timeZone)!.format(at)
}
/** As an answer writes the day, the week, the month, the quarter or the year of a day. */
const PERIODS: Record<string, (day: string) => string> = {
  day: (day) => day,
  // the week belongs to the year of its Thursday
  week: (day) => { const thursday = new Date(`${day}T00:00Z`); thursday.setUTCDate(thursday.getUTCDate() + 3 - ((thursday.getUTCDay() + 6) % 7)); const year = thursday.getUTCFullYear(); return `${year}-W${String(1 + Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / 604_800_000)).padStart(2, '0')}` },
  month: (day) => day.slice(0, 7), quarter: (day) => `${day.slice(0, 4)}-Q${Math.ceil(Number(day.slice(5, 7)) / 3)}`, year: (day) => day.slice(0, 4),
}
/** They say before a question how much it would read. */
const SAYS_BEFORE: readonly SqlEngine[] = ['postgresql', 'mysql', 'mariadb', 'snowflake', 'bigquery']

export function askedReadTests(system: SqlEngine, openShop: () => Promise<AskedShop>, orders = 300): void {
  const rows = figureRows(orders)
  const nameOf = (table: FigureTable): string => `asked_${table.replace('-', '_')}s`
  const map = figureMap()
  const objects = Object.fromEntries(FIGURE_TABLES.map((table) => [table, { ...map.objects[table]!, table: `shop.${nameOf(table)}` }]))
  const asks: Asks = { map: { objects, links: map.links, numbers: map.numbers, examples: map.examples }, ids: [...FIGURE_TABLES], limit: 1000, given: null, others: {}, entries: [] }
  /** Where a table gets large in a moment. The made-up warehouses have tests of their own for what a question costs. */
  const grows = system === 'postgresql' || system === 'mysql' || system === 'mariadb'
  let shop: AskedShop

  const operationOf = (query: string, roles = ['finance-lead'], own: Partial<Asks> = {}): AskedOperation => {
    const all = { ...asks, ...own }
    const made = askedOperation(all, askableFor(all, new Set(), roles, '2027-06-01'), { true: query, shown: query }, { ...MIA, roles }, () => FIGURES_TODAY)
    if (!made.ok) throw new Error(made.message)
    return made.operation
  }
  const ask = (operation: AskedOperation, connection = 'warehouse'): Promise<ToolOutcome> => shop.connector.read({ ...callOf(operation as unknown as JsonObject, { query: 'not looked at here' }, { outputSchema: null }), connection })
  const done = async (operation: AskedOperation, connection?: string): Promise<Extract<ToolOutcome, { kind: 'done' }>> => {
    const outcome = await ask(operation, connection)
    if (outcome.kind !== 'done') throw new Error(`${outcome.kind} ${outcome.code}: ${outcome.message}`)
    return outcome
  }
  const linesOf = ({ output }: Extract<ToolOutcome, { kind: 'done' }>) => (output as { rows: Array<Array<string | null>> }).rows
  const byHand = (question: CheckedQuestion, roles = ['finance-lead']) =>
    answerOf(question, (id): AnswerTable => ({ fields: objects[id]!.fields, rows: rows[id as FigureTable], zone: objects[id]!.questions!.time_zone ?? 'UTC', seen: rowsFor(objects[id]!, roles)!.where }), { today: FIGURES_TODAY, person: MIA })
  const sorted = (lines: unknown[]) => lines.map((line) => JSON.stringify(line)).sort()

  describe(`a question that a model asks ${system}`, () => {
    // around these tests alone: on one server, the shop of the other tests of the file has the same name
    beforeAll(async () => {
      shop = await openShop()
      for (const statement of figureStatements(system, rows, (table) => shop.t(`shop.${nameOf(table)}`), (name) => shop.q(name))) await shop.run(statement)
      for (const table of FIGURE_TABLES) await shop.grant(`shop.${nameOf(table)}`)
    }, 240_000)
    afterAll(() => shop?.close(), 60_000)

    test('has the lines that somebody counts by hand, and says what was asked and how long it took', async () => {
      for (const query of QUERIES) {
        const operation = operationOf(query)
        const outcome = await done(operation)
        const wanted = byHand(operation.asks).slice(0, operation.asks.limit)
        expect([query, sorted(linesOf(outcome))]).toEqual([query, sorted(wanted)])
        const { asked, used } = outcome
        expect(asked!.system).toBe(system)
        expect(asked!.sql).toStartWith('select ')
        expect(asked!.mostBytes).toBe(SAYS_BEFORE.includes(system) ? 500_000_000 : null)
        // what somebody wrote into the question is beside the query, and never in it
        for (const text of ['DACH', 'Neill', 'nothing', 'Zürich']) if (query.includes(text)) { expect(asked!.sql).not.toContain(text); if (text !== 'DACH') expect(asked!.values.join()).toContain(text) }
        expect(used!.ms).toBeGreaterThanOrEqual(0)
        if (SAYS_BEFORE.includes(system)) expect(used!.statedBytes).toBeNumber()
        expect(outcome.version).toBeNull()
      }
    }, 90_000)

    test('its columns say what they are, and one line more than the limit is only told', async () => {
      const { output, more } = await done(operationOf("select date_trunc('month', order_day) as month, turnover, avg(net_amount) as mean from order group by 1 order by 1 limit 3"))
      expect((output as JsonObject).columns).toEqual([
        { title: 'month', kind: 'month' }, { title: 'Turnover', kind: 'number', unit: 'EUR', number: 'turnover', how: 'sum' }, { title: 'mean', kind: 'number', unit: 'EUR', how: 'average' },
      ])
      expect([linesOf({ output } as never).length, more, (output as JsonObject).more]).toEqual([3, true, true])
      const all = await done(operationOf('select region, count(*) from order group by region'))
      expect([all.more, 'more' in (all.output as JsonObject)]).toEqual([false, false])
    }, 60_000)

    test('gives the rows of the roles, also behind a link and in a sum', async () => {
      for (const roles of [['sales-de'], ['sales-person'], ['sales-at', 'sales-person']]) {
        for (const query of ['select region, count(*), sum(net_amount) from order group by region', 'select c.name, turnover from order o join customer c on o.customer = c.customer_no group by c.name']) {
          const operation = operationOf(query, roles)
          expect([roles, sorted(linesOf(await done(operation)))]).toEqual([roles, sorted(byHand(operation.asks, roles))])
        }
      }
    }, 60_000)

    test('over the account of a person it has the rows that the map gives their roles, and no word about the person is missing in the call', async () => {
      const over = (operation: AskedOperation) =>
        shop.connector.read({ ...callOf(operation as unknown as JsonObject, { query: 'not looked at here' }, { outputSchema: null, forPerson: 'mia@acme.test' }), connection: 'warehouse' })
      for (const roles of [['finance-lead'], ['sales-person']]) {
        const operation = operationOf('select region, count(*), sum(net_amount) from order group by region', roles)
        const outcome = await over(operation)
        expect(outcome).toMatchObject({ kind: 'done' })
        expect([roles, sorted(linesOf(outcome as Extract<ToolOutcome, { kind: 'done' }>))]).toEqual([roles, sorted(byHand(operation.asks, roles))])
        // whoever says that the database has rules of its own hears that it has none for this account
        expect(await over({ ...operation, person: 'row_rules' })).toMatchObject({ kind: 'refused', code: 'no_row_rules' })
      }
    }, 60_000)

    test('says that a time without a zone was taken as UTC, as long as the connection does not say which one is meant', async () => {
      const { settings, password } = shop.connections.warehouse!
      for (const time_zone of ['UTC', 'America/New_York']) shop.connections[time_zone] = { settings: { ...settings, time_zone }, password }
      const query = "select date_trunc('day', closed), count(*) from complaint where closed is not null group by 1 order by 1"
      const { time_zone: _, ...without } = settings
      shop.connections.silent = { settings: without, password }
      const [silent, utc, other] = [await done(operationOf(query), 'silent'), await done(operationOf(query), 'UTC'), await done(operationOf(query), 'America/New_York')]
      const NOTE = /^Times without a zone: ".+" of "complaint"\. The connection does not say which one is meant, so they are taken as UTC\.$/
      expect([silent.notes, utc.notes, other.notes]).toEqual([[expect.stringMatching(NOTE)], [], []])
      expect(linesOf(silent)).toEqual(linesOf(utc))
      // five or six hours later some of them are of the next day
      expect(linesOf(other)).not.toEqual(linesOf(utc))
      // one with a zone says for itself which moment it is
      expect((await done(operationOf("select count(*) from order where order_day >= '2026-01-01'"), 'silent')).notes.filter((note) => NOTE.test(note))).toEqual([])
    }, 60_000)

    test('counts a time by the clock that the connection says, for the day of the company: in both nights in which a clock changes, and at the end of a month, a quarter and a year', async () => {
      const [BERLIN, NEW_YORK] = ['Europe/Berlin', 'America/New_York']
      const complaint = objects.complaint!
      const key = complaint.key[0]!
      // "opened" is written by a system in Berlin, and "closed" by one in New York. Each day is one of Berlin
      const moment = { ...complaint, title: 'Moment', table: 'shop.asked_moments', fields: Object.fromEntries([key, 'opened', 'closed'].map((name) => [name, complaint.fields[name]!])), questions: { ...complaint.questions!, time_zone: BERLIN } }
      const own = { map: { ...asks.map, objects: { ...objects, moment } }, ids: [...asks.ids, 'moment'] }
      const lines = MOMENTS.map((at, index) => ({ [key]: index + 1, opened: wall(at, BERLIN), closed: wall(at, NEW_YORK) }))
      for (const statement of tableStatements(system, moment.fields, lines, shop.t('shop.asked_moments'), (name) => shop.q(name))) await shop.run(statement)
      await shop.grant('shop.asked_moments')
      const { settings, password } = shop.connections.warehouse!
      for (const [column, time_zone] of [['opened', BERLIN], ['closed', NEW_YORK]] as const) {
        shop.connections[time_zone] = { settings: { ...settings, time_zone }, password }
        for (const [unit, nameOfDay] of Object.entries(PERIODS)) {
          const operation = operationOf(`select date_trunc('${unit}', ${column}), count(*) from moment group by 1 order by 1`, undefined, own)
          const made = [...Map.groupBy(MOMENTS, (at) => nameOfDay(wall(at, BERLIN).slice(0, 10)))].map(([name, all]) => [name, String(all.length)]).sort(([one], [other]) => (one! < other! ? -1 : 1))
          expect([column, unit, linesOf(await done(operation, time_zone))]).toEqual([column, unit, made])
        }
      }
    }, 60_000)

    test('the days of a hundred years: in the night after each change of a clock in New York or in Berlin, a day of Berlin begins with its first minute', async () => {
      const [BERLIN, NEW_YORK] = ['Europe/Berlin', 'America/New_York']
      const complaint = objects.complaint!
      const key = complaint.key[0]!
      const midnights: number[] = []
      const ahead = (at: number): number => Date.parse(`${wall(at, BERLIN)}Z`) - Date.parse(`${wall(at, NEW_YORK)}Z`)
      for (let day = Date.UTC(1917, 0, 2), before = 0; day < Date.UTC(2037, 0, 1); day += 86_400_000) {
        const midnight = day - (Date.parse(`${wall(day, BERLIN)}Z`) - day)
        const now = ahead(midnight)
        if (now !== before) midnights.push(midnight)
        before = now
      }
      expect(midnights.length).toBeGreaterThan(300)
      const moments = midnights.flatMap((at) => [at - 60_000, at])
      const century = { ...complaint, title: 'Century', table: 'shop.asked_century', fields: Object.fromEntries([key, 'opened', 'closed'].map((name) => [name, complaint.fields[name]!])), questions: { ...complaint.questions!, time_zone: BERLIN } }
      const own = { map: { ...asks.map, objects: { ...objects, century } }, ids: [...asks.ids, 'century'] }
      // "opened" has a row in one of two halves, so that an answer has room for its days. What is asked of "closed" goes over all years
      const lines = moments.map((at, index) => ({ [key]: index + 1, opened: index % 4 < 2 ? '2020-01-15 12:00:00' : '2021-01-15 12:00:00', closed: wall(at, NEW_YORK) }))
      for (const statement of tableStatements(system, century.fields, lines, shop.t('shop.asked_century'), (name) => shop.q(name))) await shop.run(statement)
      await shop.grant('shop.asked_century')
      const { settings, password } = shop.connections.warehouse!
      shop.connections.century = { settings: { ...settings, time_zone: NEW_YORK }, password }
      const found: Array<Array<string | null>> = []
      for (const year of [2020, 2021]) found.push(...linesOf(await done(operationOf(`select date_trunc('day', closed), count(*) from century where opened >= '${year}-01-01' and opened < '${year + 1}-01-01' group by 1 order by 1`, undefined, own), 'century')))
      const made = (half: number) => [...Map.groupBy(moments.filter((_, index) => index % 4 < 2 === (half === 0)), (at) => wall(at, BERLIN).slice(0, 10))].map(([day, all]) => [day, String(all.length)])
      expect(found).toEqual([...made(0), ...made(1)])
    }, 90_000)

    test('the connection can allow fewer lines, and then there are more', async () => {
      const { settings, password } = shop.connections.warehouse!
      shop.connections.few = { settings: { ...settings, most_rows: 5 }, password }
      const outcome = await done(operationOf('select order_no from order order by order_no'), 'few')
      expect([linesOf(outcome).length, outcome.more, outcome.asked!.values.includes('6')]).toEqual([5, true, false])
    }, 60_000)

    test('a table that has changed since is looked at again, and one that is not as the map says is not asked', async () => {
      const query = 'select count(*) from product'
      const [table, name] = [`shop.${nameOf('product')}`, nameOf('product')]
      const [[before]] = linesOf(await done(operationOf(query))) as [[string]]
      await shop.run(shop.rename(table, 'asked_elsewhere'))
      const gone = await ask(operationOf(query))
      expect(gone).toMatchObject({ kind: 'refused', code: 'map_outdated' })
      expect((gone as { message: string }).message).toStartWith('The table of "product" is not as the business map describes it, so nobody can ask about it now.')
      expect((gone as { message: string }).message).not.toContain('asked_elsewhere')
      await shop.run(shop.rename('shop.asked_elsewhere', name))
      expect(linesOf(await done(operationOf(query)))).toEqual([[before!]])
    }, 60_000)

    test.skipIf(!grows)('a question that would read more than the connection allows is not asked, and it says what makes it smaller', async () => {
      const { settings, password } = shop.connections.warehouse!
      shop.connections.small = { settings: { ...settings, most_megabytes: 1 }, password }
      expect(linesOf(await done(operationOf('select count(*) from order'), 'small'))).toEqual([[String(orders)]])
      const [table, names] = [shop.t(`shop.${nameOf('product')}`), Object.entries(objects.product!.fields).map(([name, field]) => shop.q((field as { column?: string }).column ?? name)).join(', ')]
      const [key] = names.split(', ') as [string]
      await shop.run(`insert into ${table} (${names}) select concat(a.${key}, b.${key}, c.${key}, d.${key}), ${names.split(', ').slice(1).map((name) => `a.${name}`).join(', ')} from ${table} a, ${table} b, ${table} c, ${table} d`)
      await shop.run(`analyze ${system === 'postgresql' ? '' : 'table '}${table}`)
      const outcome = await ask(operationOf("select count(*) from product where name = 'Pump 10'"), 'small')
      expect(outcome).toMatchObject({ kind: 'refused', code: 'too_expensive' })
      expect((outcome as { message: string }).message).toMatch(/ says that this question would read \d[\d.]* MB, and the connection allows 1 MB for one question\. It was not asked\. .* It gets smaller with a time, such as the last month or with one group of rows instead of all of them\.$/)
      // nothing has gone to the database, so the record says nothing of a query
      expect(outcome.asked).toBeUndefined()
      const { used } = await done(operationOf("select count(*) from product where name = 'Pump 10'"))
      expect(used!.statedBytes).toBeGreaterThan(1_000_000)
      if (system === 'postgresql') expect(used!.readBytes).toBe(used!.statedBytes!)
    }, 60_000)

    test.skipIf(!grows)('of very many rows an index gives the first ones, also where the whole table is more than the connection allows', async () => {
      const [table, price] = [shop.t(`shop.${nameOf('product')}`), shop.q((objects.product!.fields.list_price as { column?: string }).column ?? 'list_price')]
      const dearest = operationOf('select list_price, product_no from product order by list_price desc limit 5')
      expect(await ask(dearest, 'small')).toMatchObject({ kind: 'refused', code: 'too_expensive' })
      await shop.run(`create index by_price on ${table} (${price})`)
      await shop.run(`analyze ${system === 'postgresql' ? '' : 'table '}${table}`)
      const outcome = await done(dearest, 'small')
      expect([outcome.more, linesOf(outcome).map(([price]) => price)]).toEqual([true, Array.from({ length: 5 }, () => byHand(dearest.asks)[0]![0])])
      expect(outcome.used!.statedBytes).toBeLessThan(1_000_000)
    }, 60_000)

    test('the first lines of an order are followed by those without a value, and by all of them when there is room', async () => {
      for (const query of ['desc', 'asc'].map((way) => `select shipped_day, order_no from order where order_day >= '2027-01-01' order by shipped_day ${way}`).concat('select city, customer_no from customer order by city')) for (const limit of [3, 1000]) {
        const operation = operationOf(`${query} limit ${limit}`)
        const [lines, wanted] = [linesOf(await done(operation)), byHand(operation.asks).slice(0, limit)]
        if (limit === 1000) expect([query, sorted(lines), wanted.at(-1)![0]]).toEqual([query, sorted(wanted), null])
        // where capitals and accents stand in the order of a text, says the database
        if (!query.includes('city')) expect([query, limit, lines.map(([first]) => first)]).toEqual([query, limit, wanted.map(([first]) => first!)])
      }
    }, 60_000)

    test.skipIf(system !== 'postgresql')('where the way of an index takes too long, there is time for the other one', async () => {
      const [table, name] = [`shop.${nameOf('complaint')}`, nameOf('complaint')]
      const operation = operationOf('select opened, complaint_no from complaint order by opened desc limit 5')
      await shop.run(shop.rename(table, 'asked_slow'))
      // as with a condition that fits nearly no row: each row that is looked at in this order takes its time
      await shop.run(`create view ${shop.t(table)} as select * from ${shop.t('shop.asked_slow')} where not exists (select 1 from pg_cursors where statement like '%in_order%') or pg_sleep(0.3) is not null`)
      await shop.grant(table)
      const began = performance.now()
      const outcome = await done(operation)
      expect(linesOf(outcome).map(([first]) => first)).toEqual(byHand(operation.asks).slice(0, 5).map(([first]) => first!))
      expect(outcome.asked!.sql).not.toContain('in_order')
      expect(performance.now() - began).toBeGreaterThan(2_400)
      await shop.run(`drop view ${shop.t(table)}`)
      await shop.run(shop.rename('shop.asked_slow', name))
      expect((await done(operation)).asked!.sql).toContain('in_order')
    }, 60_000)

    acrossReadTests(system, (own) => ordersIn(shop, own))
  })
}

/** A shop of the common frame, on a server that goes with it. */
export const askedShopOf = (shop: SystemShop, stop: () => Promise<unknown>): AskedShop => ({
  system: shop.system, connector: shop.connector, connections: shop.connections as AskedShop['connections'], q: shop.q, t: shop.t, run: (statement) => shop.run(statement), grant: (table) => shop.grant(table), rename: shop.rename,
  close: async () => { await shop.close(); await stop() },
})
/** A PostgreSQL of this machine. */
export const openPostgresAsked = async (): Promise<AskedShop> => {
  const shop = await openPostgres()
  const q = (name: string) => `"${name}"`
  const t = (table: string) => table.split('.').map(q).join('.')
  return {
    system: 'postgresql', connector: shop.connector, connections: shop.connections, q, t, run: (statement) => shop.admin.query(statement), grant: (table) => shop.admin.query(`grant select on ${t(table)} to ${shop.reader}`),
    rename: (table, name) => `alter table ${t(table)} rename to ${q(name)}`, close: () => shop.close(),
  }
}
