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
const number = (id: string, formula: string, more: object = {}) => ({ version: 1, id, title: id, status: 'approved', formula, ...more })
const entries = {
  objects: { stock, item, sale, balance, rate }, things: { account: thing('account', { erp: { object: 'balance', key: ['account_no'] } }), product: thing('product', { crm: { object: 'item', key: ['item_no'] } }) }, examples: {},
  links: { 'stock-item': link('stock-item', 'stock', 'item_no', 'item', 'item_no'), 'sale-item': link('sale-item', 'sale', 'item_no', 'item', 'item_no') },
  numbers: {
    'in-stock': number('in-stock', 'sum(pieces_in_stock)', { object: 'stock', day: 'day' }), usual: number('usual', 'average(pieces_in_stock)', { object: 'stock', day: 'day' }),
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
  const askable = askableOf(entries, ['stock', 'item', 'sale', 'balance', 'rate'], () => true, [role], { things: ['product', 'account'], connections: ['crm', 'erp'] })
  const company = async (seed: number) => {
    const all = made(seed)
    const seen = role === 'south' ? all.stock.filter((one) => one.site === 'south') : all.stock
    const rows: Record<string, Row[]> = { stock: all.stock.map((one) => [one.day, one.site, one.item_no, String(one.pieces_in_stock), one.stock_value]), item: ITEMS.map((one) => [one, FAMILY[one]!]), sale: all.sale, balance: BALANCES, rate: RATES }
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
    return { seen, rows, objects, ask, sources }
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
