/**
 * A question over two sources (#2459, docs/agents/questions-across.md): a system of every kind in which the orders lie, and a PostgreSQL with the customers, their invoices and the complaints. Each
 * one gives the rows of its part piece by piece over its own connector, and the answer has the lines that somebody counts by hand. So no system writes a key, an amount or a day in a way of its own.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion, rowsFor } from '@nexgile/agent-spec/asked'
import type { BusinessObject } from '@nexgile/agent-spec/schema'
import type { JsonObject, RowsInto, ToolConnector, ToolOutcome } from '../../../contracts/index.ts'
import { answerOf, type AnswerTable } from '../../../own-tables/answer.ts'
import { columnIn, FIGURE_TABLES, FIGURES_TODAY, figureMap, type FigureRow, figureRows, type FigureRows, figureStatements, type FigureTable } from '../../../testing/figures.ts'
import { type Answered, askAcross, planOf } from '../../across/index.ts'
import type { AskedOperation } from '../operation.ts'
import type { AskedShop } from './asked-read-tests.ts'
import { callOf, openShop, type Shop } from './world.ts'

const MIA = { id: 'u-7', email: 'mia@acme.test' }
/** What lies in the system of the test. The others lie in the PostgreSQL. */
export const OF_ORDERS = ['order', 'order-line', 'product'] as const satisfies readonly FigureTable[]
const OF_CUSTOMERS = FIGURE_TABLES.filter((table) => !(OF_ORDERS as readonly string[]).includes(table))

export interface OrdersWorld {
  /** With the connection `warehouse` of the area `sales`. */
  connector: ToolConnector
  /** The objects of the orders, as they lie there. */
  objects: Record<(typeof OF_ORDERS)[number], BusinessObject>
  /** Puts one product more into it for every four that are there (`grown`). */
  grow(): Promise<unknown>
  close?(): Promise<unknown>
}
/** The products that `grow` adds: each of the first ones with its own name and group, and with a number that is made of four. */
export function grown(products: readonly FigureRow[]): FigureRow[] {
  const numbers = products.flatMap((b) => products.flatMap((c) => products.map((d) => `${b.product_no}${c.product_no}${d.product_no}`)))
  return products.flatMap((a) => numbers.map((number) => ({ ...a, product_no: `${a.product_no}${number}` })))
}
/** In a database that takes statements. The shop stays open. */
export async function ordersIn(shop: AskedShop, rows: FigureRows): Promise<OrdersWorld> {
  const { objects } = figureMap()
  const nameOf = (table: FigureTable): string => `shop.across_${table.replace('-', '_')}`
  for (const statement of figureStatements(shop.system, rows, (table) => shop.t(nameOf(table)), (name) => shop.q(name), OF_ORDERS)) await shop.run(statement)
  for (const table of OF_ORDERS) await shop.grant(nameOf(table))
  const [table, [key, ...others]] = [shop.t(nameOf('product')), Object.entries(objects.product!.fields).map(([name, { column }]) => shop.q(columnIn(shop.system, column ?? name)))]
  const grow = () => shop.run(`insert into ${table} (${[key, ...others].join(', ')}) select concat(concat(a.${key}, b.${key}), concat(c.${key}, d.${key})), ${others.map((name) => `a.${name}`).join(', ')} from ${table} a, ${table} b, ${table} c, ${table} d`)
  return { connector: shop.connector, grow, objects: Object.fromEntries(OF_ORDERS.map((table) => [table, { ...objects[table]!, table: nameOf(table) }])) as OrdersWorld['objects'] }
}

const MARK = `C-'; drop table shop.across_order; /* " \\ */ --`
/** Customers whose numbers are only the same when somebody does not look, and orders with what a column can hold at its ends. */
function withOddOnes(rows: FigureRows): FigureRows {
  const customer = (customer_no: string, name: string): FigureRow => ({ customer_no, name, segment: 'web', city: 'Zürich', since: '2026-01-31', blocked: false, contact: 'odd@customer.test' })
  const order = (at: number, more: FigureRow): FigureRow => ({
    order_no: `X-${at}`, order_day: '2027-05-03T22:30:00Z', customer: 'C-0001', sales_person: MIA.email, region: 'DE', net_amount: '1.00', state: 'open', promised_day: '2027-05-20', shipped_day: null, bank_account: null, ...more,
  })
  return {
    ...rows,
    customer: [...rows.customer, customer('c-0001', 'Small letters'), customer('Ä-1', 'Ümläut & Söhne'), customer('ä-1', "D'Angelo"), customer(MARK, `${MARK} GmbH`)],
    order: [
      ...rows.order, order(1, { customer: 'c-0001', net_amount: '0.00' }), order(2, { customer: 'Ä-1', net_amount: '-12.50', promised_day: '1900-01-01' }), order(3, { customer: 'ä-1', net_amount: '999999999999.99', promised_day: '9999-12-31' }),
      order(4, { customer: MARK, net_amount: '0.01' }), order(5, { customer: 'C-9999' }), order(6, { customer: null }), order(7, { customer: 'C-0001', region: 'AT', net_amount: '-0.01' }),
    ],
    'order-line': [...rows['order-line'], { order_no: 'X-4', line_no: 1, product: 'P-001', pieces: 1, line_amount: '0.01' }],
  }
}

const QUERIES = [
  'select c.segment, turnover from order o join customer c on o.customer = c.customer_no group by c.segment',
  'select c.name, count(*), sum(o.net_amount) from order o left join customer c on o.customer = c.customer_no group by c.name',
  "select o.order_no, c.customer_no, c.name, o.net_amount, o.promised_day, o.order_day from order o join customer c on o.customer = c.customer_no where o.order_no like 'X-%' order by o.order_no",
  "select c.name, sum(i.amount) from invoice i join customer c on i.customer = c.customer_no where i.currency = 'EUR' and i.paid_day is null and exists (select 1 from order o where o.customer = c.customer_no and o.region = 'FR') group by c.name order by 2 desc nulls last, 1 limit 10",
  "select name from customer c where exists (select 1 from order o where o.customer = c.customer_no and o.state = 'cancelled') order by 1",
  "select name, city from customer c where not exists (select 1 from order o where o.customer = c.customer_no and o.order_day >= '2027-01-01')",
  "select order_no from order where order_no in (select about_no from complaint where about = 'order' and reason = 'broken') order by 1 desc limit 20",
  "select c.name, count(*) from complaint k join order o on k.about_no = o.order_no join customer c on o.customer = c.customer_no where k.about = 'order' and k.reason = 'late' group by c.name",
  "select p.group, c.segment, sum(l.pieces), max(l.line_amount) from order_line l join order o on l.order_no = o.order_no join product p on l.product = p.product_no join customer c on o.customer = c.customer_no where c.city = 'Zürich' group by 1, 2",
  "select date_trunc('month', o.order_day) as month, count(distinct c.customer_no) from order o join customer c on o.customer = c.customer_no where during(o.order_day, 'this year') group by 1 order by 1",
  // one source has all of it, and gives the first rows by an index. There are fewer than somebody wants, so it is asked once more, without the index
  "select order_day, order_no, state from order where state = 'cancelled' order by order_day desc limit 900",
  'select o.order_no, p.name, o.promised_day from order o join order_line l on l.order_no = o.order_no join product p on l.product = p.product_no where l.pieces > 3 order by o.promised_day desc limit 990',
  'select name, city from customer order by name limit 900', 'select max(shipped_day) from order',
  `select c.name, o.net_amount from customer c join order o on o.customer = c.customer_no where c.customer_no = '${MARK.replaceAll("'", "''")}'`,
]
const ACROSS = { things: [], connections: ['warehouse', 'crm'] }
const LIMIT = 1_000

/** `put`: makes the tables of the orders in the system, with these rows. */
export function acrossReadTests(system: string, put: (rows: FigureRows) => Promise<OrdersWorld>, orders = 300): void {
  describe(`a question over ${system} and a PostgreSQL`, () => {
    const rows = withOddOnes(figureRows(orders))
    const map = figureMap()
    let [world, crm] = [undefined as unknown as OrdersWorld, undefined as unknown as Shop]
    let objects: Record<string, BusinessObject>
    beforeAll(async () => {
      crm = await openShop()
      const place = (table: FigureTable): string => `shop."across_${table}"`
      for (const statement of figureStatements('postgresql', rows, place, (name) => `"${name}"`, OF_CUSTOMERS)) await crm.admin.query(statement)
      for (const table of OF_CUSTOMERS) await crm.admin.query(`grant select on ${place(table)} to ${crm.reader}`)
      crm.connections.crm = crm.connections.warehouse!
      world = await put(rows)
      objects = Object.fromEntries(FIGURE_TABLES.map((table): [string, BusinessObject] => {
        const isHere = (OF_CUSTOMERS as readonly string[]).includes(table)
        const object = isHere ? { ...map.objects[table]!, table: `shop.across_${table}` } : world.objects[table as keyof OrdersWorld['objects']]
        return [table, { ...object, questions: { ...map.objects[table]!.questions!, connection: isHere ? 'crm' : 'warehouse' } }]
      }))
    }, 300_000)
    afterAll(async () => { await world?.close?.(); await crm?.close() }, 60_000)

    const connectorOf = (connection: string): ToolConnector => (connection === 'crm' ? crm.connector : world.connector)
    const reads = (connection: string, operation: AskedOperation, rowsInto: RowsInto, signal: AbortSignal): Promise<ToolOutcome> =>
      connectorOf(connection).read({ ...callOf(operation as unknown as JsonObject, { query: 'not looked at here' }, { outputSchema: null, timeoutMs: 60_000, rowsInto }), connection }, signal)
    const sent: Array<[connection: string, operation: AskedOperation]> = []
    const checked = (query: string, roles: readonly string[]) => {
      const askable = askableOf({ objects, links: map.links, numbers: map.numbers, examples: map.examples }, [...FIGURE_TABLES], FIGURES_TODAY, roles, ACROSS)
      const found = checkQuestion(query, askable, { today: FIGURES_TODAY, limit: LIMIT })
      if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
      return { question: found.question, tables: askable.tables }
    }
    /** `isLarge`: each table says that it has millions of rows, and then no system that can choose them is asked for all. */
    async function ask(query: string, { roles = ['finance-lead'], signal = AbortSignal.timeout(120_000), isLarge = false, taking }: { roles?: readonly string[]; signal?: AbortSignal; isLarge?: boolean; taking?: (into: RowsInto, connection: string) => RowsInto } = {}): Promise<Answered> {
      const { question, tables } = checked(query, roles)
      const all = { question, tables, matches: {}, asker: { ...MIA, roles: [...roles] }, limit: LIMIT, others: () => ({}), seesAll: () => true, outputSchema: null }
      const planned = planOf(all)
      if (!planned.ok) throw new Error(planned.message)
      return askAcross(all, planned.plan, {
        about: async (connection, tables, ends) => {
          const about = await connectorOf(connection).forParts!({ areaId: 'sales', connection, timeoutMs: 30_000, tables: tables as unknown as JsonObject[] }, ends)
          return 'kind' in about || !isLarge ? about : { ...about, rows: new Map([...about.rows].map(([id]) => [id, 5_000_000])) }
        },
        ask: (connection, _part, operation, into, ends) => { sent.push([connection, operation]); return reads(connection, operation, taking?.(into, connection) ?? into, ends) },
      }, { signal })
    }
    const byHand = (query: string, roles: readonly string[]) =>
      answerOf(checked(query, roles).question, (id): AnswerTable => ({ fields: map.objects[id]!.fields, rows: rows[id as FigureTable], zone: map.objects[id]!.questions!.time_zone ?? 'UTC', seen: rowsFor(map.objects[id]!, roles)!.where }), { today: FIGURES_TODAY, person: MIA })
    const linesOf = (outcome: ToolOutcome): unknown[] => (outcome.kind === 'done' ? (outcome.output as { rows: unknown[] }).rows : [`${outcome.code}: ${outcome.message}`])
    const sorted = (lines: unknown[]): string[] => lines.map((line) => JSON.stringify(line)).sort()

    test('has the lines that somebody counts by hand, for each role, with keys that are only nearly the same and values at their ends', async () => {
      let several = 0
      for (const roles of [['finance-lead'], ['sales-de', 'care'], ['sales-person', 'care']]) {
        for (const query of QUERIES) {
          // whoever may not see a table has no question about it
          const tables = FIGURE_TABLES.filter((table) => rowsFor(map.objects[table]!, roles) === null)
          if (tables.some((table) => new RegExp(`\\b${table.replace('-', '_')}\\b`).test(query))) continue
          const { outcome, told } = await ask(query, { roles })
          expect([roles, query, sorted(linesOf(outcome))]).toEqual([roles, query, sorted(byHand(query, roles))])
          if (new Set(told!.parts.map(({ connection }) => connection)).size > 1) several++
          for (const { connection, rows: count, readBytes } of told!.parts) expect([connection, Number.isInteger(count), readBytes === null || readBytes >= 0]).toEqual([connection, true, true])
        }
      }
      expect(several).toBeGreaterThan(8)
    }, 300_000)

    test('the orders that have no customer there are counted, and the answer says it (#2461)', async () => {
      const counted = async (query: string) => { const { outcome, told } = await ask(query); return { outcome, partners: told.partners } }
      const of = { connection: 'warehouse', object: 'order' }
      const turnover = await counted(QUERIES[0]!)
      // one with a number that no customer has, and one without any. Small letters, an accent and a blank make no partner
      expect(turnover.partners).toMatchObject([{ kind: 'lost', of, partner: { connection: 'crm', object: 'customer' }, rows: rows.order.filter(({ state }) => state !== 'cancelled').length, without: 2, keys: 1, level: 'below', why: null }])
      expect((turnover.outcome as { notes: string[] }).notes.join(' ')).toContain('have no "Customers" in the connection "crm", so they are not in this answer.')
      expect((await counted(QUERIES[1]!)).partners).toMatchObject([{ kind: 'empty', of, rows: rows.order.length, without: 2, keys: 1, level: 'below' }])
    }, 120_000)

    test('the keys of the PostgreSQL go to it as values, and no statement holds one', async () => {
      sent.length = 0
      const { outcome, told } = await ask(QUERIES.at(-1)!, { isLarge: true })
      expect(linesOf(outcome)).toEqual([[`${MARK} GmbH`, '0.01']])
      const [, operation] = sent.find(([connection]) => connection === 'warehouse')!
      expect(operation.part!.among!.keys).toEqual([MARK])
      expect(told!.parts.find(({ connection }) => connection === 'warehouse')).toMatchObject({ rows: 1, times: 1, keys: { count: 1 } })
      const again = await reads('warehouse', operation, { mostBytes: 1_000_000, take: () => {} }, AbortSignal.timeout(30_000))
      const { sql } = (again as Extract<ToolOutcome, { kind: 'done' }>).asked!
      expect(sql).toMatch(/^(select |db\.)/)
      expect(sql).not.toContain('drop table')
    }, 120_000)

    test('whoever takes its rows slowly gets them all once, and somebody who ends the question gets none and leaves no work behind', async () => {
      const taken: number[] = []
      const query = QUERIES[1]!
      const { outcome } = await ask(query, { taking: (into, connection) => (connection === 'crm' ? into : { mostBytes: into.mostBytes, take: async (piece) => { taken.push(piece.length); const room = into.take(piece); await Bun.sleep(1); await room } }) })
      expect(sorted(linesOf(outcome))).toEqual(sorted(byHand(query, ['finance-lead'])))
      expect(taken.length).toBeGreaterThan(0)

      const ends = new AbortController()
      const ended = await ask(query, { signal: ends.signal, taking: (into, connection) => (connection === 'crm' ? into : { mostBytes: into.mostBytes, take: (piece) => { ends.abort(); return into.take(piece) } }) })
      expect([ended.outcome.kind, (ended.outcome as { code: string }).code, ended.told!.rows]).toEqual(['not_known', 'canceled', null])
      // and the next one comes through over the same connection
      expect((await ask(query)).outcome.kind).toBe('done')
    }, 120_000)

    test('many thousands of rows come in pieces, each of them once, and the system waits while nobody has room for more', async () => {
      await world.grow()
      const all = [...rows.product, ...grown(rows.product)]
      const wanted = [...Map.groupBy(all, ({ group }) => group)].map(([group, own]) => [group, String(own.length)])
      let [pieces, taken, open, mostOpen] = [0, 0, 0, 0]
      const { outcome, told } = await ask("select p.group, count(distinct p.product_no) from product p left join complaint k on k.about_no = p.product_no and k.about = 'product' group by p.group", {
        taking: (into, connection) => (connection === 'crm' ? into : {
          mostBytes: into.mostBytes,
          async take(piece) {
            pieces++
            taken += piece.length
            mostOpen = Math.max(mostOpen, ++open)
            const room = into.take(piece)
            await Bun.sleep(3)
            await room
            open--
          },
        }),
      })
      expect(sorted(linesOf(outcome))).toEqual(sorted(wanted))
      expect([taken, told!.parts.find(({ connection }) => connection === 'warehouse')!.rows]).toEqual([all.length, all.length])
      expect(pieces).toBeGreaterThan(5)
      // what a driver has read already comes on, and after that it reads no more until there is room
      expect(mostOpen).toBeLessThan(pieces)
    }, 300_000)

    test('more bytes than one part may have are refused with a sentence, and no row goes on after that', async () => {
      const { question, tables } = checked(QUERIES[1]!, ['finance-lead'])
      const planned = planOf({ question, tables })
      const part = planned.ok ? planned.plan.parts.find(({ connection }) => connection === 'warehouse')! : null
      sent.length = 0
      await ask(QUERIES[1]!)
      const operation = sent.find(([connection]) => connection === part!.connection)![1]
      let bytes = 0
      const outcome = await reads('warehouse', operation, { mostBytes: 200, take: (piece) => { for (const row of piece) for (const cell of row) bytes += cell?.length ?? 0 } }, AbortSignal.timeout(30_000))
      expect(outcome).toMatchObject({ kind: 'refused', code: 'too_large' })
      expect(bytes).toBeLessThanOrEqual(200)
    }, 60_000)
  })
}
