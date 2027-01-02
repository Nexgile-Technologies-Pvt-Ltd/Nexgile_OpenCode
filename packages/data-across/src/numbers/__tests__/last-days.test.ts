/**
 * The stock of each day, asked over one source, over two, and as a number of the map (#2481): every query runs in a database, and each answer is held against one that is counted by hand here. No
 * answer adds up the days on which the same pallet stood there.
 */
import { describe, expect, test } from 'bun:test'
import { answerOf } from '@nexgile/agent-ontology/questions'
import { askableOf, type AskableTable, type CheckedQuestion, checkQuestion, objectsOf } from '@nexgile/agent-spec/asked'
import { dice } from '../../../bench/index.ts'
import type { Row } from '../../join/index.ts'
import { planQuestion } from '../../plan/index.ts'
import { MadeUpSources } from '../../run/__tests__/made-up-sources.ts'
import { runPlan } from '../../run/index.ts'
import { answerNumbers, isAcross } from '../index.ts'

const TODAY = '2026-12-15'
const head = { version: 1, status: 'approved' } as const
const titled = (id: string) => `${id.charAt(0).toUpperCase()}${id.slice(1)}s`
const object = (id: string, connection: string, key: string[], fields: Record<string, object>, more: object) => ({ ...head, id, title: titled(id), table: id, key, fields, questions: { connection }, ...more })
const thing = (id: string, parts: object) => ({ ...head, id, title: titled(id), in: parts })
/** A row of the first one leads to one of the other. */
const link = (id: string, from: string, field: string, to: string, toField: string) => ({ ...head, id, title: id, from: { object: from, fields: [field] }, to: { object: to, fields: [toField] }, many: 'from' })
const text = { type: 'string', agents_may: ['show', 'group', 'join'] } as const
const day = { ...text, format: 'date' } as const
const pieces = { type: 'integer', agents_may: ['show', 'add_up'] } as const
const money = { type: 'string', format: 'decimal', agents_may: ['show', 'add_up'] } as const

const stock = object('stock', 'erp', ['day', 'site', 'item_no'], { day, site: text, item_no: text, pieces_in_stock: pieces, stock_value: money }, {
  questions: { connection: 'erp', rows: [{ who: 'role:boss', all: true }, { who: 'role:south', where: 'site == "south"' }] },
})
const item = object('item', 'crm', ['item_no'], { item_no: text, family: text }, { questions: { connection: 'crm', rows: [{ who: 'role:boss', all: true }, { who: 'role:south', all: true }] } })
const sale = object('sale', 'crm', ['sale_no'], { sale_no: text, item_no: text, sold_on: day, sold: pieces }, { questions: { connection: 'crm', rows: [{ who: 'role:boss', all: true }, { who: 'role:south', all: true }] } })
const ALL = [{ who: 'role:boss', all: true }, { who: 'role:south', all: true }]
const balance = object('balance', 'erp', ['month_end', 'account_no'], { month_end: day, account_no: text, currency: { ...text, enum: ['EUR', 'USD'] }, balance: { ...money, currency_field: 'currency' } }, { questions: { connection: 'erp', rows: ALL } })
const rate = object('rate', 'crm', ['month', 'currency'], { month: day, currency: text, euros: money }, { rates: { currency: 'currency', since: 'month', rate: 'euros', into: 'EUR' }, questions: { connection: 'crm', rows: ALL } })
const whole = { type: 'integer', agents_may: ['show', 'group'] } as const
/** As a bookkeeping has it: the year and its period are two numbers. */
const ledger = object('ledger', 'erp', ['account_no', 'site', 'fiscal_year', 'period'], { account_no: text, site: text, fiscal_year: { ...whole, title: 'Fiscal year' }, period: { ...whole, title: 'Period' }, closing_balance: pieces, posted: pieces }, {
  questions: { connection: 'erp', rows: [{ who: 'role:boss', all: true }, { who: 'role:south', where: 'site == "south"' }] },
})
/** A copy of each order for each day. */
const copy = object('copy', 'erp', ['day', 'order_id'], { day, order_id: text, site: text, state: text, worth: pieces }, { table: 'shop.order_snapshots', title: 'Order snapshots',
  questions: { connection: 'erp', rows: [{ who: 'role:boss', all: true }, { who: 'role:south', where: 'site == "south"' }] },
})
const number = (id: string, formula: string, more: object = {}) => ({ version: 1, id, title: id, status: 'approved', formula, ...more })
const entries = {
  objects: { stock, item, sale, balance, rate, ledger, copy }, things: { account: thing('account', { erp: { object: 'balance', key: ['account_no'] } }), product: thing('product', { crm: { object: 'item', key: ['item_no'] } }) }, examples: {},
  links: { 'stock-item': link('stock-item', 'stock', 'item_no', 'item', 'item_no'), 'sale-item': link('sale-item', 'sale', 'item_no', 'item', 'item_no') },
  numbers: {
    'in-stock': number('in-stock', 'sum(pieces_in_stock)', { object: 'stock', day: 'day' }), usual: number('usual', 'average(pieces_in_stock)', { object: 'stock', day: 'day' }),
    'in-the-bank': number('in-the-bank', 'sum(closing_balance)', { object: 'ledger' }),
    owed: number('owed', 'sum(balance)', { thing: 'account', unit: 'EUR', day: 'month_end', rates: { object: 'rate' } }),
    sold: number('sold', 'sum(sold)', { object: 'sale', day: 'sold_on' }), reach: number('reach', 'in_stock / sold', { thing: 'product' }),
  },
} as unknown as Parameters<typeof askableOf>[0]

interface StockRow { day: string; site: string; item_no: string; pieces_in_stock: number; stock_value: string }
const SITES = ['north', 'south', 'east']
const ITEMS = ['L-1', 'L-2', 'L-3', 'L-4']
const FAMILY: Record<string, string> = { 'L-1': 'lamps', 'L-2': 'lamps', 'L-3': 'shades', 'L-4': 'shades' }
/** Some days are left out, one site stops early, and somebody has written down a day that is still to come. */
function made(seed: number): { stock: StockRow[]; sale: Row[] } {
  const { below, chance } = dice(seed)
  const days = ['2026-10-05', '2026-10-30', '2026-10-31', '2026-11-02', '2026-11-27', '2026-11-29', '2026-12-01', '2026-12-13', '2026-12-31'].filter((one) => one > TODAY || chance(0.85))
  const rows = days.flatMap((one) => SITES.flatMap((site) => (site === 'south' && one > '2026-12-05' ? [] : ITEMS.flatMap((item_no) => (chance(0.1) ? [] : [{ day: one, site, item_no, pieces_in_stock: below(50), stock_value: `${below(900)}.${10 + below(89)}` }])))))
  const sales = Array.from({ length: 30 }, (_, at): Row => [`S-${at}`, ITEMS[below(4)]!, `2026-${10 + below(3)}-0${1 + below(9)}`, String(1 + below(9))])
  return { stock: rows, sale: sales }
}
/** Two accounts at the end of three months, one of them in dollars, and a dollar is worth something else in each month. */
const BALANCES: Row[] = [['2026-09-30', 'A', 'EUR', '100'], ['2026-09-30', 'B', 'USD', '200'], ['2026-10-31', 'A', 'EUR', '110'], ['2026-10-31', 'B', 'USD', '220'], ['2026-11-30', 'A', 'EUR', '120'], ['2026-11-30', 'B', 'USD', '240']]
const RATES: Row[] = [['2026-09-01', 'USD', '0.9'], ['2026-10-01', 'USD', '0.8'], ['2026-11-01', 'USD', '0.5']]
interface LedgerRow { account_no: string; site: string; fiscal_year: number; period: number; closing_balance: number; posted: number }
/** The south closes one period later, and some rows are missing. */
function booked(seed: number): LedgerRow[] {
  const { below, chance } = dice(seed + 100)
  return [[2025, 11], [2025, 12], [2026, 1], [2026, 2], [2026, 9], [2026, 10]].flatMap(([fiscal_year, period]) => SITES.flatMap((site) => (period === 10 && site !== 'south' ? [] : ['1200', '1210', '1800'].flatMap((account_no) =>
    (chance(0.1) ? [] : [{ account_no, site, fiscal_year: fiscal_year!, period: period!, closing_balance: below(900) - 100, posted: below(90) }])))))
}
const ofLastPeriod = (rows: readonly LedgerRow[]): LedgerRow[] => { const at = (one: LedgerRow): number => one.fiscal_year * 100 + one.period; const last = Math.max(...rows.map(at)); return rows.filter((one) => at(one) === last) }
const total = (rows: readonly LedgerRow[], of: 'closing_balance' | 'posted' = 'closing_balance'): string | null => (rows.length === 0 ? null : String(rows.reduce((all, one) => all + one[of], 0)))
const each = (rows: readonly LedgerRow[], key: (row: LedgerRow) => string, value: (rows: LedgerRow[]) => string | null): Array<Array<string | null>> => [...Map.groupBy(rows, key)].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, own]) => [name, value(own)])
interface CopyRow { day: string; order_id: string; site: string; state: string; worth: number }
/** Orders come, are paid and go, and the last two days are missing for the south. */
function copied(seed: number): CopyRow[] {
  const { below, chance } = dice(seed + 200)
  const orders = Array.from({ length: 12 }, (_, n) => ({ order_id: `O-${n}`, site: SITES[n % SITES.length]!, worth: 10 + below(90), from: below(5), paid: 2 + below(8), until: chance(0.3) ? 6 : 99 }))
  return ['2026-10-30', '2026-10-31', '2026-11-02', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'].flatMap((day, at) => orders.flatMap(({ from, paid, until, ...one }) =>
    (at < from || at > until || (one.site === 'south' && at > 5) ? [] : [{ ...one, day, state: at >= paid ? 'paid' : 'open' }])))
}
const ofLastCopy = (rows: readonly CopyRow[]): CopyRow[] => { const last = rows.map((one) => one.day).sort().at(-1); return rows.filter((one) => one.day === last) }
const worth = (rows: readonly CopyRow[]): string => String(rows.reduce((all, one) => all + one.worth, 0))
const COPIES: ReadonlyArray<[query: string, byHand: (rows: readonly CopyRow[]) => Array<Array<string | null>>]> = [
  ['SELECT count(*) FROM copy', (rows) => [[String(ofLastCopy(rows).length)]]],
  ["SELECT count(*), sum(worth) FROM copy WHERE state = 'open'", (rows) => { const open = ofLastCopy(rows).filter((one) => one.state === 'open'); return [[String(open.length), worth(open)]] }],
  ['SELECT state, count(*), sum(worth) FROM copy GROUP BY state ORDER BY 1', (rows) => [...Map.groupBy(ofLastCopy(rows), (one) => one.state)].sort(([a], [b]) => (a < b ? -1 : 1)).map(([state, own]) => [state, String(own.length), worth(own)])],
  ["SELECT order_id FROM copy WHERE state = 'paid' ORDER BY order_id", (rows) => ofLastCopy(rows).filter((one) => one.state === 'paid').map((one) => [one.order_id]).sort(([a], [b]) => (a! < b! ? -1 : 1))],
  ["SELECT count(*) FROM copy WHERE during(day, '2026-11')", (rows) => [[String(ofLastCopy(rows.filter((one) => one.day.startsWith('2026-11'))).length)]]],
  ['SELECT day, count(*) FROM copy GROUP BY day ORDER BY 1', (rows) => [...Map.groupBy(rows, (one) => one.day)].sort(([a], [b]) => (a < b ? -1 : 1)).map(([at, own]) => [at, String(own.length)])],
  ["SELECT count(*) FROM copy WHERE order_id = 'O-3' AND state = 'open'", (rows) => [[String(rows.filter((one) => one.order_id === 'O-3' && one.state === 'open').length)]]],
]
const LEDGER: ReadonlyArray<[query: string, byHand: (rows: readonly LedgerRow[]) => Array<Array<string | null>>]> = [
  ['SELECT sum(closing_balance) FROM ledger', (rows) => [[total(ofLastPeriod(rows))]]],
  ['SELECT in_the_bank FROM ledger', (rows) => [[total(ofLastPeriod(rows))]]],
  ['SELECT account_no, sum(closing_balance) FROM ledger GROUP BY account_no ORDER BY 1', (rows) => each(ofLastPeriod(rows), (one) => one.account_no, total)],
  ['SELECT sum(closing_balance) FROM ledger WHERE fiscal_year = 2026 AND period <= 9', (rows) => [[total(ofLastPeriod(rows.filter((one) => one.fiscal_year === 2026 && one.period <= 9)))]]],
  ['SELECT fiscal_year, sum(closing_balance) FROM ledger GROUP BY fiscal_year ORDER BY 1', (rows) => each(rows, (one) => String(one.fiscal_year), (own) => total(ofLastPeriod(own)))],
  ['SELECT sum(closing_balance), sum(posted) FROM ledger WHERE fiscal_year = 2026', (rows) => { const own = rows.filter((one) => one.fiscal_year === 2026); return [[total(ofLastPeriod(own)), total(own, 'posted')]] }],
  ['SELECT site, sum(closing_balance), sum(posted) FROM ledger GROUP BY site ORDER BY 1', (rows) => [...Map.groupBy(rows, (one) => one.site)].sort(([a], [b]) => (a < b ? -1 : 1)).map(([site, own]) => [site, total(ofLastPeriod(rows).filter((one) => one.site === site)), total(own, 'posted')])],
  ['SELECT sum(closing_balance) FROM ledger WHERE fiscal_year = 2026 AND period = 1', (rows) => [[total(rows.filter((one) => one.fiscal_year === 2026 && one.period === 1))]]],
  ['SELECT max(closing_balance) FROM ledger', (rows) => [[String(Math.max(...rows.map((one) => one.closing_balance)))]]],
]
const lastOf = (rows: readonly StockRow[]): string | undefined => rows.map((one) => one.day).sort().at(-1)
const onLast = (rows: readonly StockRow[]): StockRow[] => rows.filter((one) => one.day === lastOf(rows))
const month = (one: StockRow): string => one.day.slice(0, 7)
const sum = (rows: readonly StockRow[]): string => String(rows.reduce((all, one) => all + one.pieces_in_stock, 0))
/** One line for each value, in its order. Without a row there is none. */
const by = (rows: readonly StockRow[], key: (row: StockRow) => string, value: (rows: StockRow[]) => string | null = sum): Array<Array<string | null>> =>
  [...Map.groupBy(rows, key)].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, own]) => [name, value(own)])
const upToToday = (rows: readonly StockRow[]): StockRow[] => rows.filter((one) => one.day <= TODAY)
const november = (rows: readonly StockRow[]): StockRow[] => rows.filter((one) => month(one) === '2026-11')

const QUESTIONS: ReadonlyArray<[query: string, byHand: (rows: readonly StockRow[]) => Array<Array<string | null>>]> = [
  ['SELECT sum(pieces_in_stock) FROM stock', (rows) => [[sum(onLast(upToToday(rows)))]]],
  ['SELECT in_stock FROM stock', (rows) => [[sum(onLast(upToToday(rows)))]]],
  ['SELECT site, sum(pieces_in_stock) FROM stock GROUP BY site ORDER BY site', (rows) => by(onLast(upToToday(rows)), (one) => one.site)],
  ["SELECT site, in_stock FROM stock WHERE during(day, '2026-11') GROUP BY site ORDER BY site", (rows) => by(onLast(november(rows)), (one) => one.site)],
  ["SELECT date_trunc('month', day) AS m, sum(pieces_in_stock) FROM stock WHERE day <= today() GROUP BY 1 ORDER BY 1", (rows) => by(upToToday(rows), month, (own) => sum(onLast(own)))],
  ["SELECT i.family, sum(s.pieces_in_stock) FROM stock s JOIN item i ON s.item_no = i.item_no WHERE during(s.day, '2026-11') GROUP BY i.family ORDER BY 1", (rows) => by(onLast(november(rows)), (one) => FAMILY[one.item_no]!)],
  ["SELECT sum(pieces_in_stock), sum(pieces_in_stock) FILTER (WHERE during(day, '2026-11')), count(DISTINCT item_no), count(DISTINCT day) FROM stock WHERE day <= today()", (rows) => {
    const own = upToToday(rows)
    return [[sum(onLast(own)), sum(onLast(november(own))), String(new Set(own.map((one) => one.item_no)).size), String(new Set(own.map((one) => one.day)).size)]]
  }],
  ["SELECT site, sum(pieces_in_stock), count(DISTINCT day) FROM stock WHERE during(day, '2026-11') GROUP BY site ORDER BY site", (rows) =>
    [...Map.groupBy(november(rows), (one) => one.site)].sort(([a], [b]) => (a < b ? -1 : 1)).map(([site, own]) => [site, sum(own.filter((one) => one.day === lastOf(november(rows)))), String(new Set(own.map((one) => one.day)).size)])],
  ['SELECT max(pieces_in_stock) FROM stock', (rows) => [[String(Math.max(...rows.map((one) => one.pieces_in_stock)))]]],
  ["SELECT day, sum(pieces_in_stock) FROM stock WHERE during(day, '2026-11') GROUP BY day ORDER BY day", (rows) => by(november(rows), (one) => one.day)],
]

for (const role of ['boss', 'south'] as const) describe(`the stock of each day, for the ${role}`, () => {
  const askable = askableOf(entries, ['stock', 'item', 'sale', 'balance', 'rate', 'ledger', 'copy'], () => true, [role], { things: ['product', 'account'], connections: ['crm', 'erp'] })
  const company = async (seed: number) => {
    const all = made(seed)
    const ledgers = booked(seed)
    const copies = copied(seed)
    const seen = role === 'south' ? all.stock.filter((one) => one.site === 'south') : all.stock
    const rows: Record<string, Row[]> = { stock: all.stock.map((one) => [one.day, one.site, one.item_no, String(one.pieces_in_stock), one.stock_value]), item: ITEMS.map((one) => [one, FAMILY[one]!]), sale: all.sale, balance: BALANCES, rate: RATES, ledger: ledgers.map((one) => [one.account_no, one.site, String(one.fiscal_year), String(one.period), String(one.closing_balance), String(one.posted)]), copy: copies.map((one) => [one.day, one.order_id, one.site, one.state, String(one.worth)]) }
    const objects = [...objectsOf(askable.tables).values()]
    const sources = await MadeUpSources.with(objects.map(({ id, fields }) => ({ id, fields, rows: rows[id]! })))
    const run = async (question: CheckedQuestion, tables: readonly AskableTable[]): Promise<{ rows: readonly Row[]; more: boolean }> => {
      const plan = planQuestion({ question, tables, rowsOf: (id) => rows[id]?.length ?? null })
      if (!plan.ok) throw new Error(plan.message)
      if (plan.plan.last === null) { const found = await sources.ask(plan.plan.parts[0]!, null); return { rows: found.slice(0, question.limit), more: found.length > question.limit } }
      const found = await runPlan(plan.plan, sources.source(), { asker: { id: 'u-1', email: 'mia@acme.test' } })
      if (!found.ok) throw new Error(found.message)
      return found.answer
    }
    const ask = async (query: string) => {
      const checked = checkQuestion(query, askable, { today: TODAY, limit: 100 })
      if (!checked.ok) throw new Error(`${query}: ${checked.problems.map(({ message }) => message).join(' ')}`)
      const { question } = checked
      if (isAcross(question)) { const answer = await answerNumbers(question, askable, run); return { rows: answer.rows, notes: answer.notes, question } }
      return { rows: (await run(question, askable.tables)).rows, notes: question.notes, question }
    }
    return { seen, rows, objects, ask, sources, ledgers: role === 'south' ? ledgers.filter((one) => one.site === 'south') : ledgers, copies: role === 'south' ? copies.filter((one) => one.site === 'south') : copies }
  }
  const plain = (rows: readonly Row[]) => rows.map((row) => row.map((value) => (value !== null && /^-?\d+\.0+$/.test(value) ? value.slice(0, value.indexOf('.')) : value)))

  test.each(QUESTIONS)('%s', async (query, byHand) => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const { seen, rows, objects, ask } = await company(seed)
      const { rows: came, question } = await ask(query)
      expect([seed, plain(came)]).toEqual([seed, byHand(seen)])
      // the program that says in other tests what is right knows it too
      const fields = new Map(objects.map((one) => [one.id, one]))
      const said = answerOf(question, (id) => ({ fields: fields.get(id)!.fields, rows: rows[id]!.map((row) => Object.fromEntries(Object.keys(fields.get(id)!.fields).map((name, at) => [name, row[at]!]))), zone: 'UTC', seen: fields.get(id)!.seen!.where }) as never, { today: TODAY, person: { id: 'u-1', email: 'mia@acme.test' } } as never)
      expect([seed, plain(said)]).toEqual([seed, byHand(seen)])
    }
  })

  test.each(LEDGER)('%s', async (query, byHand) => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const { ledgers, rows, objects, ask } = await company(seed)
      const { rows: came, question } = await ask(query)
      const whole = (all: readonly Row[]) => plain(all).map((row) => row.map((value) => value ?? null))
      // a site without a row in the last period has nothing, or 0 beside what was booked there
      const known = byHand(ledgers).map((row) => row.map((value) => value ?? null))
      const nothing = (all: ReadonlyArray<ReadonlyArray<string | null>>) => all.map((row) => row.map((value) => (value === '0' ? null : value)))
      expect([seed, nothing(whole(came))]).toEqual([seed, nothing(known)])
      const fields = new Map(objects.map((one) => [one.id, one]))
      const said = answerOf(question, (id) => ({ fields: fields.get(id)!.fields, rows: rows[id]!.map((row) => Object.fromEntries(Object.keys(fields.get(id)!.fields).map((name, at) => [name, row[at]!]))), zone: 'UTC', seen: fields.get(id)!.seen!.where }) as never, { today: TODAY, person: null } as never)
      expect([seed, nothing(whole(said))]).toEqual([seed, nothing(known)])
    }
  })

  test.each(COPIES)('%s', async (query, byHand) => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const { copies, rows, objects, ask } = await company(seed)
      const { rows: came, question } = await ask(query)
      const nothing = (all: ReadonlyArray<ReadonlyArray<string | null>>) => all.map((row) => row.map((value) => (value === '0' ? null : (value ?? null))))
      expect([seed, nothing(plain(came))]).toEqual([seed, nothing(byHand(copies))])
      const fields = new Map(objects.map((one) => [one.id, one]))
      const said = answerOf(question, (id) => ({ fields: fields.get(id)!.fields, rows: rows[id]!.map((row) => Object.fromEntries(Object.keys(fields.get(id)!.fields).map((name, at) => [name, row[at]!]))), zone: 'UTC', seen: fields.get(id)!.seen!.where }) as never, { today: TODAY, person: null } as never)
      expect([seed, nothing(plain(said))]).toEqual([seed, nothing(byHand(copies))])
    }
  })

  test('a number over two sources takes the last day of its stock, and says so', async () => {
    const { seen, ask } = await company(1)
    const inStock = Number(sum(onLast(november(seen))))
    const { rows, notes } = await ask("SELECT in_stock, reach WHERE during('2026-11')")
    expect(Number(rows[0]![0])).toBe(inStock)
    const sold = (await ask("SELECT sold() FROM sale WHERE during(sold_on, '2026-11')")).rows[0]![0]
    expect(Number(rows[0]![1])).toBeCloseTo(inStock / Number(sold), 3)
    expect(notes).toContain('Each row of "Stocks" says how it stood on one day, so the days are not added up. The last day that there is counts.')
    const families = await ask("SELECT product.family, in_stock, reach FROM product WHERE during('2026-11') GROUP BY product.family ORDER BY 1")
    expect(families.rows.map(([family, value]) => [family, Number(value)])).toEqual(by(onLast(november(seen)), (one) => FAMILY[one.item_no]!).map(([family, value]) => [family, Number(value)]))
  })
  test('a balance in two currencies is the one of the last day, at the rate of that day', async () => {
    const { ask } = await company(1)
    const numbersOf = async (query: string) => (await ask(query)).rows.map((row) => row.map((value) => (value !== null && /^[\d.]+$/.test(value) ? Number(value) : value)))
    expect(await numbersOf('SELECT owed')).toEqual([[120 + 240 * 0.5]])
    expect(await numbersOf("SELECT owed WHERE during('2026-09 to 2026-10')")).toEqual([[110 + 220 * 0.8]])
    expect(await numbersOf("SELECT date_trunc('month'), owed WHERE during('2026') GROUP BY 1 ORDER BY 1")).toEqual([['2026-09', 100 + 200 * 0.9], ['2026-10', 110 + 220 * 0.8], ['2026-11', 120 + 240 * 0.5]])
    expect((await ask('SELECT owed')).notes).toContain('Each row of "Balances" says how it stood on one day, so the days are not added up. The last day that there is counts.')
  })
  test('an average of the stock goes over all days', async () => {
    const { seen, ask } = await company(2)
    const own = november(seen)
    const { rows, notes } = await ask("SELECT usual, reach WHERE during('2026-11')")
    expect(Number(rows[0]![0])).toBeCloseTo(own.reduce((all, one) => all + one.pieces_in_stock, 0) / own.length, 4)
    expect(notes.filter((one) => one.startsWith('Each row of'))).toHaveLength(1)
  })
})
