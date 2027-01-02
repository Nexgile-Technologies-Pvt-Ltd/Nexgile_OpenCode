/** Tables that say for each day how something stood (#2481): nobody adds their days up, and an answer says which day counts. */
import { describe, expect, test } from 'bun:test'
import { company, number, object } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { askableOf, checkQuestion, factsOf, LAST_DAY, ON_LAST_DAY, standingOf, tellTables } from '../index.ts'
import type { Expr } from '../../expr/index.ts'

const text = { type: 'string', agents_may: ['show', 'group', 'join'] } as const
const day = { ...text, format: 'date' } as const
const time = { ...text, format: 'date-time' } as const
const amount = { type: 'string', format: 'decimal', agents_may: ['show', 'add_up'] } as const
const whole = { type: 'integer', agents_may: ['show', 'group', 'add_up'] } as const

describe('which tables say how something stood', () => {
  const table = (name: string, key: string[], fields: Record<string, object>, title = name) => ({ name, title, key, fields }) as unknown as Parameters<typeof standingOf>[0]
  const amountsOf = (one: Parameters<typeof standingOf>[0]): string => { const found = standingOf(one); return found ? `${found.day}: ${found.amounts.join(', ')}` : 'none' }
  test.each([
    ['the name of the table says it', table('container_levels', ['day', 'site'], { day, site: text, containers: whole }), 'day: containers'],
    ['the name of the column says it, and others came in on that day', table('daily', ['day', 'product'], { day, product: text, on_hand: whole, received: whole, sold: whole }), 'day: on_hand'],
    ['a stock, beside what moved it', table('stock_by_day', ['day', 'product'], { day, product: text, pieces: whole, qty_in: whole, stock_received: whole, value_at_cost: amount, stock_value_at_cost: amount, unit_price: amount }), 'day: pieces, stock_value_at_cost'],
    ['one row for each day', table('cash', ['day'], { day, balance: amount }), 'day: balance'],
    ['a key of its own, and a day for the whole table', table('inventory', ['id'], { id: whole, snapshot_date: day, product: text, pieces: whole, last_sold_on: day }), 'snapshot_date: pieces'],
    ['a list without a key', table('balances', [], { month_end: day, account: text, balance: amount }), 'month_end: balance'],
    ['added up since January', table('sales', ['month', 'region'], { month: day, region: text, revenue: amount, revenue_ytd: amount }), 'month: revenue_ytd'],
    ['a backlog of orders', table('kpi', ['day', 'site'], { day, site: text, open_orders_backlog: whole, orders: whole }), 'day: open_orders_backlog'],
    ['German, written together', table('bestand', ['tag', 'artikel'], { tag: day, artikel: text, lagerbestand: whole, bestandsveraenderung: whole, zugaenge: whole }, 'Lagerbestände'), 'tag: lagerbestand'],
    ['French', table('comptes', ['jour', 'compte'], { jour: day, compte: text, solde: amount, entrees: amount }), 'jour: solde'],
    ['Spanish', table('existencias_diarias', ['dia', 'articulo'], { dia: day, articulo: text, piezas: whole, ventas: whole }), 'dia: piezas'],
    ['Italian', table('conti', ['giorno', 'conto'], { giorno: day, conto: text, saldo: amount }), 'giorno: saldo'],
    ['Japanese, in the titles', table('t_zaiko', ['hizuke', 'hinmoku'], { hizuke: day, hinmoku: text, suryo: { ...whole, title: '在庫数' }, nyuko: { ...whole, title: '入庫数' } }), 'hizuke: suryo'],
    ['Korean', table('jaego', ['ilja', 'pummok'], { ilja: day, pummok: text, suryang: { ...whole, title: '재고 수량' }, ipgo: { ...whole, title: '입고 수량' } }), 'ilja: suryang'],
    ['Chinese', table('kucun', ['riqi', 'wuliao'], { riqi: day, wuliao: text, shuliang: { ...whole, title: '库存数量' } }), 'riqi: shuliang'],
  ])('%s', (_, one, found) => expect(amountsOf(one)).toBe(found))
  test.each([
    ['what was sold on each day', table('daily_sales', ['day', 'store'], { day, store: text, revenue: amount, pieces: whole })],
    ['how the stock moved', table('stock_movements', ['day', 'product'], { day, product: text, quantity: whole })],
    ['prices of shares', table('stock_prices', ['day', 'symbol'], { day, symbol: text, close: amount, volume: whole })],
    ['hours of the staff', table('staff_hours', ['day', 'person'], { day, person: text, hours: amount })],
    ['tickets by level of service', table('service_levels', ['day', 'team'], { day, team: text, met: whole })],
    ['exams that somebody has passed', table('pruefungen', ['tag', 'kurs_nr'], { tag: day, kurs_nr: text, bestanden: whole })],
    ['how it stands now, without a day', table('stock', ['site', 'product'], { site: text, product: text, pieces: whole, counted_on: day })],
    ['several readings of one day', table('tank_levels', ['read_at', 'tank'], { read_at: time, tank: text, level: whole })],
    ['orders with a day and a number of their own', table('orders', ['order_no'], { order_no: text, ordered_on: day, stock: whole })],
    ['a row that holds from a day until another one', table('stock_targets', ['product', 'valid_from'], { product: text, valid_from: day, valid_to: day, stock: whole })],
    ['two days in the key', table('stock_plan', ['planned_on', 'day'], { planned_on: day, day, stock: whole })],
    ['an amount that nobody may add up', table('stock_levels', ['day', 'site'], { day, site: text, level: { ...whole, agents_may: ['show'] } })],
  ])('not %s', (_, one) => expect(amountsOf(one)).toBe('none'))
})

const map = company()
map.objects['stock-level'] = object('stock-level', 'erp', ['day', 'site', 'product_no'], { day, site: text, product_no: text, pieces: whole, sold: whole, value: { ...amount, currency: 'EUR' } })
map.links['stock-article'] = { ...map.links['line-article']!, id: 'stock-article', from: { object: 'stock-level', fields: ['product_no'] } } as never
map.numbers['stock'] = number('stock', { title: 'Stock', object: 'stock-level', formula: 'sum(pieces)', day: 'day' })
map.numbers['average-stock'] = number('average-stock', { title: 'Average stock', object: 'stock-level', formula: 'sum(pieces) / count_different(day)', day: 'day' })
const over = askableOf({ ...map, examples: {} } as MapForNumbers & { examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
const checked = (query: string) => {
  const found = checkQuestion(query, over, { today: '2026-12-31', limit: 100 })
  if (!found.ok) throw new Error(found.problems.map(({ message }) => message).join(' '))
  return found.question
}
/** The tree in few words. */
const say = (expr: Expr): string => {
  switch (expr.kind) {
    case 'reference': return (expr.reference as { path: string[] }).path[0]!
    case 'literal': return String(expr.value)
    case 'call': return `${expr.name}(${expr.args.map(say).join(', ')})`
    case 'not': case 'minus': return `${expr.kind} ${say(expr.of)}`
    case 'logic': return `(${say(expr.left)} ${expr.op} ${say(expr.right)})`
    default: return `${say(expr.left)} ${expr.op} ${say(expr.right)}`
  }
}
const lastIn = (query: string) => {
  const { where, columns, chosen = [], notes } = checked(query)
  const formulas = columns.flatMap(({ from }) => ('formula' in from ? [say(from.formula)] : []))
  return { where: where && say(where), formulas, chosen: chosen.map((one) => one.where && say(one.where)), says: notes.filter((one) => one.startsWith(LAST_DAY)) }
}
const NOTE = `${LAST_DAY} "Stock levels" says how it stood on one day, so the days are not added up.`
const [ALL, EACH] = [`${NOTE} The last day that there is counts.`, `${NOTE} In each line its last day counts.`]
const TODAY = `${ON_LAST_DAY}(t0.day, , t0.day <= 2026-12-31)`

test('a model reads before its query that the days are not added up', () => {
  expect(tellTables(over, ['How much stock is there?']).text).toContain("Each row says how it stood on one day, so nobody adds pieces, value up over several of them. A sum takes the last day of the time that you ask for by itself, and the last one of each month with GROUP BY date_trunc('month', day). So for how it is now name no time. For the average over the days write sum(pieces) / count(DISTINCT day).")
})

describe('the last day counts', () => {
  test.each<[string, string, { where: string | null; formulas: string[]; chosen?: string[]; says: string[] }]>([
    ['how much there is', 'SELECT sum(pieces) FROM stock_level', { where: TODAY, formulas: ['sum(t0.pieces)'], says: [ALL] }],
    ['at each site, and in the order of it', 'SELECT site, sum(pieces) AS n FROM stock_level GROUP BY site ORDER BY n DESC', { where: TODAY, formulas: ['sum(t0.pieces)'], says: [ALL] }],
    ['a number of the company', 'SELECT stock() FROM stock_level', { where: TODAY, formulas: ['sum(t0.pieces)'], says: [ALL] }],
    ['in November', "SELECT sum(pieces) FROM stock_level WHERE during(day, '2026-11')", { where: `((t0.day >= 2026-11-01 and t0.day <= 2026-11-30) and ${ON_LAST_DAY}(t0.day, , (t0.day >= 2026-11-01 and t0.day <= 2026-11-30)))`, formulas: ['sum(t0.pieces)'], says: [ALL] }],
    ['of each month', "SELECT date_trunc('month', day), sum(pieces) FROM stock_level GROUP BY 1", { where: `${ON_LAST_DAY}(t0.day, month, t0.day <= 2026-12-31)`, formulas: ['sum(t0.pieces)'], says: [EACH] }],
    ['beside what was sold', "SELECT sum(pieces), sum(sold) FROM stock_level WHERE during(day, '2026-11')", { where: '(t0.day >= 2026-11-01 and t0.day <= 2026-11-30)', formulas: [`sum(t0.pieces, ${ON_LAST_DAY}(t0.day, , (t0.day >= 2026-11-01 and t0.day <= 2026-11-30)))`, 'sum(t0.sold)'], says: [ALL] }],
    ['two months beside each other', "SELECT sum(pieces) FILTER (WHERE during(day, '2026-11')) AS a, sum(pieces) FILTER (WHERE during(day, '2026-10')) AS b FROM stock_level",
      { where: null, formulas: [`sum(t0.pieces, ((t0.day >= 2026-11-01 and t0.day <= 2026-11-30) and ${ON_LAST_DAY}(t0.day, , (t0.day >= 2026-11-01 and t0.day <= 2026-11-30))))`, `sum(t0.pieces, ((t0.day >= 2026-10-01 and t0.day <= 2026-10-31) and ${ON_LAST_DAY}(t0.day, , (t0.day >= 2026-10-01 and t0.day <= 2026-10-31))))`], says: [ALL] }],
    ['how many products have run out', 'SELECT count(*) FROM stock_level WHERE pieces = 0', { where: `(t0.pieces == 0 and ${TODAY})`, formulas: ['count()'], says: [ALL] }],
    ['which products have run out', 'SELECT DISTINCT product_no FROM stock_level WHERE pieces = 0', { where: `(t0.pieces == 0 and ${TODAY})`, formulas: [], says: [ALL] }],
    ['a list that shows no day', 'SELECT site, product_no, pieces FROM stock_level', { where: TODAY, formulas: [], says: [ALL] }],
    ['products of which there is none', 'SELECT count(*) FROM article a WHERE EXISTS (SELECT 1 FROM stock_level s WHERE s.product_no = a.product_no AND s.pieces = 0)', { where: null, formulas: ['count()'], chosen: [`(t1.pieces == 0 and ${ON_LAST_DAY}(t1.day, , t1.day <= 2026-12-31))`], says: [ALL] }],
  ])('%s', (_, query, found) => expect(lastIn(query)).toEqual({ chosen: [], ...found }))

  test.each([
    ['one day', "SELECT sum(pieces) FROM stock_level WHERE day = '2026-11-30'"],
    ['each day', 'SELECT day, sum(pieces) FROM stock_level GROUP BY day'],
    ['what was sold', 'SELECT sum(sold) FROM stock_level'],
    ['the average over the days', 'SELECT sum(pieces) / count(DISTINCT day) FROM stock_level'],
    ['the same as a number of the company', 'SELECT average_stock() FROM stock_level'],
    ['the average over the 30 days of a month', "SELECT sum(pieces) / 30.0 FROM stock_level WHERE during(day, '2026-11')"],
    ['the highest one', 'SELECT max(pieces) FROM stock_level'],
    ['the days on which a product had run out', "SELECT count(*) FROM stock_level WHERE pieces = 0 AND product_no = 'A' AND site = 'B'"],
    ['the same of each product', 'SELECT site, product_no, count(*) FROM stock_level WHERE pieces = 0 GROUP BY 1, 2'],
    ['the number of the days', 'SELECT count(DISTINCT day) FROM stock_level WHERE pieces = 0'],
    ['what had run out in November', "SELECT DISTINCT product_no FROM stock_level WHERE pieces = 0 AND during(day, '2026-11')"],
    ['a list that shows the day', 'SELECT day, pieces FROM stock_level'],
    ['another table', 'SELECT sum(pieces) FROM order_line'],
  ])('not of %s', (_, query) => { const { where, formulas, says } = lastIn(query); expect(says).toEqual([]); expect(`${where} ${formulas.join()}`).not.toContain(ON_LAST_DAY) })

  test('in thousands it is the same, and not an average', () => expect(lastIn('SELECT sum(pieces) / 1000.0 FROM stock_level').says).toEqual([ALL]))
  test('times that are made with CASE have no last day that somebody knows, and the query hears what to write', () => {
    const found = checkQuestion("SELECT CASE WHEN during(day, '2026-11') THEN 'now' ELSE 'before' END, sum(pieces) FROM stock_level GROUP BY 1", over, { today: '2026-12-31', limit: 100 })
    expect(found.ok ? [] : found.problems.map(({ message }) => message)).toEqual(["stock_level says how it stood on each day, and these times are made with CASE, so nobody knows the last day of each. Take a column for each of them: sum(pieces) FILTER (WHERE during('…'))."])
  })
  test('nobody adds the months up, and the sites are', () => {
    const facts = (query: string, rows: string[][]) => factsOf(checked(query), rows, false).filter((one) => one.includes('added up') || one.includes('together') || one.includes('comes to') || /\b60\b/.test(one))
    expect(facts("SELECT date_trunc('month', day), sum(pieces) AS n FROM stock_level GROUP BY 1", [['2026-10', '10'], ['2026-11', '20'], ['2026-12', '30']])).toEqual([])
    expect(facts('SELECT site, sum(pieces) AS n FROM stock_level GROUP BY 1', [['A', '10'], ['B', '20'], ['C', '30']]).length).toBe(1)
  })
})
