/**
 * Queries by chance, each of them asked in a real database. The number that is read out of it is worked out over the rows by itself, as the map would do it, and has to give the same for each
 * month: over views over views, with lines beside orders, with rates, and with a day that is cut in every way.
 */
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import type { Row } from '../../../bench/models/rows.ts'
import { worthOf } from '../../../bench/models/worth.ts'
import { functionsIn } from '../../from-models/formula.ts'
import { changed, column, columnName, columnsOf, write } from '../../from-models/tree.ts'
import type { Expr } from '@nexgile/agent-spec/expr'
import type { FoundNumber } from '../index.ts'
import { readIn } from './shop.ts'

class Chance {
  private at: number
  constructor(seed: number) { this.at = seed }
  below(most: number): number { this.at = (this.at * 48_271) % 2_147_483_647; return this.at % most }
  one<Of>(list: readonly Of[]): Of { return list[this.below(list.length)]! }
}
const next = new Chance(20_270_102)
const often = <Of>(value: Of): Of | null => (next.below(5) === 0 ? null : value)
const DAYS = ['2026-10-31', '2026-11-01', '2026-11-15', '2026-11-30', '2026-12-01', '2026-12-24', '2027-01-01']
const many = <Of>(count: number, one: (at: number) => Of): Of[] => Array.from({ length: count }, (_, at) => one(at))

const rows: Record<string, Row[]> = {
  customers: many(8, (at) => ({ id: `c${at}`, country: next.one(['DE', 'FR']), is_test: next.below(4) === 0, since: next.one(DAYS) })),
  products: many(5, (at) => ({ id: `p${at}`, cost: 1 + next.below(9), kind: next.one(['lamp', 'bulb']) })),
  orders: many(120, (at) => ({ id: `o${at}`, customer: `c${next.below(8)}`, state: next.one(['open', 'done', 'cancelled']), channel: often(next.one(['web', 'shop'])), currency: next.one(['EUR', 'USD', 'SEK']), amount: 1 + next.below(50), ordered_on: next.one(DAYS), shipped_on: often(next.one(DAYS)), promised_on: often(next.one(DAYS)), paid_at: null })),
  rates: ['2026-10-01', '2026-11-01', '2026-12-01', '2027-01-01'].map((month, at) => ({ currency: 'USD', month, rate: 0.5 + at / 8 })),
}
rows.lines = rows.orders!.flatMap((order) => many(1 + next.below(3), (at) => ({ order_id: order.id!, no: at, product: `p${next.below(5)}`, pieces: 1 + next.below(6), amount: 1 + next.below(20) })))
const database = new Database(':memory:')
for (const [name, all] of Object.entries(rows)) {
  database.run(`create table ${name} (${Object.keys(all[0]!).join(', ')})`)
  for (const row of all) database.query(`insert into ${name} values (${Object.keys(row).map(() => '?').join(', ')})`).run(...(Object.values(row) as string[]))
}

// ── what the map would say ───────────────────────────────────────────────────

const BY_KEY: Record<string, Record<string, [string, string]>> = { lines: { orders: ['order_id', 'id'], products: ['product', 'id'] }, orders: { customers: ['customer', 'id'] } }
/** A row with everything to which it leads, each column under the name of its table. */
function whole(table: string, row: Row, number: FoundNumber): Row {
  const { rates } = number
  const isChanged = (field: string) => rates?.amounts.some((amount) => amount.table === table && amount.field === field)
  const rate = rates && table === rates.of.table ? rows.rates!.findLast((one) => one.currency === row[rates.of.field] && String(one.month) <= String(row[rates.day.field]))?.rate ?? 1 : 1
  // a condition is about the amount as it is, and a sum about the changed one
  const own = Object.fromEntries(Object.entries(row).flatMap(([name, value]) => [[`${table}.${name}`, value], [`${table}.${name} changed`, isChanged(name) ? Number(value) * Number(rate) : value]]))
  return Object.assign(own, ...Object.entries(BY_KEY[table] ?? {}).map(([other, [from, to]]) => whole(other, rows[other]!.find((one) => one[to] === row[from])!, number)))
}
const named = ({ table, field }: { table: string; field: string }) => `${table}__${field}`
const wholes = new Map<string, Row[]>()
/** The value of a number for the rows of one time: each sum goes through the rows of its own table. */
function worth(number: FoundNumber, month: string | null): number | null {
  const monthOf = (day: unknown): string => String(day).slice(0, number.day?.unit === 'year' ? 4 : 7)
  const value = (expr: Expr): number | null => {
    if (expr.kind === 'literal') return Number(expr.value)
    if (expr.kind === 'minus') { const of = value(expr.of); return of === null ? null : -of }
    if (expr.kind === 'math') {
      const [left, right] = [value(expr.left), value(expr.right)]
      if (left === null || right === null) return null
      return expr.op === '+' ? left + right : expr.op === '-' ? left - right : expr.op === '*' ? left * right : right === 0 ? null : left / right
    }
    const [one] = functionsIn(expr)
    // what is counted once however often it stands there is looked for in the rows that have everything
    const used = one!.name === 'sum' || one!.name === 'average' ? [one!.args[0]!] : [...one!.args, number.where]
    const base = 'over' in one! && typeof one.over === 'string' ? one.over : ['lines', 'orders', 'customers'].find((table) => columnsOf(...used).some((name) => name.table === table || (table === 'lines' && name.table === 'products')))!
    const key = `${base} ${JSON.stringify(number.rates?.amounts)}`
    if (!wholes.has(key)) wholes.set(key, rows[base]!.map((row) => whole(base, row, number)))
    const all = wholes.get(key)!.filter((row) => month === null || monthOf(row[`${number.day!.column.table}.${number.day!.column.field}`]) === month)
    const isAmount = one!.name !== 'count' && one!.name !== 'count_different'
    const text = isAmount && expr.kind === 'call' ? write({ ...expr, args: [changed(expr.args[0]!, (part) => { const name = columnName(part); return name ? column(name.table, `${name.field}__changed`) : part }), ...expr.args.slice(1)] }, named) : write(expr, named)
    return worthOf({ formula: text, ...(number.where ? { where: write(number.where, named) } : {}) }, all, (field) => field.replace('__', '.').replace('__', ' '))
  }
  return value(number.formula)
}

// ── queries by chance ────────────────────────────────────────────────────────

interface Made { sql: string; views: Record<string, string> }
const condition = (has: readonly string[]): string => {
  const own = ["o.state <> 'cancelled'", "o.state in ('open', 'done')", "o.channel = 'web'", 'o.channel is null', "coalesce(o.channel, 'web') = 'web'", 'o.shipped_on is not null', 'o.shipped_on <= o.promised_on', 'o.amount > 10', "not (o.state = 'open' and o.amount < 9)"]
  const other = [...(has.includes('c') ? ["c.country = 'DE'", 'not c.is_test', 'c.is_test = 0'] : []), ...(has.includes('p') ? ["p.kind = 'lamp'", 'p.cost > 3'] : []), ...(has.includes('l') ? ['l.pieces > 2'] : [])]
  return next.one(other.length > 0 && next.below(2) ? other : own)
}
function formula(has: readonly string[]): string {
  const lines = ['sum(l.pieces)', 'sum(l.amount)', ...(has.includes('p') ? ['sum(l.pieces * p.cost)', 'sum(l.amount) - sum(l.pieces * p.cost)'] : [])]
  // an amount of an order beside its lines counts too often, and has to be refused
  const orders = ['sum(o.amount)', 'avg(o.amount)', 'max(o.amount)', 'count(distinct o.customer)', `sum(case when ${condition(has)} then 1 else 0 end)`, `100.0 * sum(case when ${condition(has)} then 1 else 0 end) / count(*)`, `sum(case when ${condition(has)} then o.amount end)`]
  const plain = has.includes('l') ? [...lines, ...lines, 'count(distinct o.id)', 'sum(o.amount)', `count(*) filter (where ${condition(has)})`] : [...orders, 'count(*)', ...(has.includes('r') ? ['sum(o.amount * coalesce(r.rate, 1))', "sum(case when o.currency = 'EUR' then o.amount else o.amount * coalesce(r.rate, 1) end)", 'sum(o.amount * coalesce(r.rate, 1)) - sum(o.amount)'] : [])]
  return next.one(plain)
}
const MONTHS = ["strftime('%Y-%m', o.ordered_on)", "strftime('%Y%m', o.ordered_on)"]
function made(): Made {
  const views: Record<string, string> = {}
  const has = next.one([['o'], ['o'], ['o', 'c'], ['l', 'o'], ['l', 'o', 'p'], ['l', 'o', 'p', 'c'], ['o', 'r'], ['o', 'r', 'c']])
  let orders = 'orders'
  // some of the conditions stand in a view below
  if (next.below(3) === 0) { views.v_orders = `select * from orders${next.below(2) ? " where state <> 'cancelled'" : ''}`; orders = 'v_orders' }
  const from = `${has.includes('l') ? (next.below(2) ? `lines l join ${orders} o on o.id = l.order_id` : `${orders} o join lines l on l.order_id = o.id`) : `${orders} o`}${has.includes('p') ? ' join products p on p.id = l.product' : ''}${has.includes('c') ? ` ${next.one(['join', 'left join'])} customers c on c.id = o.customer` : ''}${has.includes('r') ? " left join rates r on r.currency = o.currency and r.month = date(o.ordered_on, 'start of month')" : ''}`
  const where = next.below(3) ? ` where ${condition(has)}${next.below(2) ? ` and ${condition(has)}` : ''}` : ''
  const month = next.one(MONTHS)
  const inner = `select ${month} as m, ${formula(has)} as a, ${formula(has)} as b from ${from}${where} group by ${next.one(['1', month])}`
  switch (next.below(6)) {
    case 0: return { sql: `select ${formula(has)} as a, ${formula(has)} as b from ${from}${where}`, views }
    case 1: views.v_month = inner; return { sql: `select m, a, b, a - b as d from v_month${next.below(2) ? ' order by m' : ''}`, views }
    case 2: views.v_month = inner; return { sql: `select sum(a) as a, sum(b) as b, sum(a) / nullif(sum(b), 0) as d from v_month`, views }
    case 3: return { sql: `with x as (${inner}) select m, a, b from x`, views }
    case 4: return { sql: `select count(*) as a from (select o.customer from ${from}${where} group by o.customer) y`, views }
    default: return { sql: inner, views }
  }
}
const same = (left: number | null, right: number | null): boolean => (left === null || right === null ? left === right || (right === null && left === 0) : Math.abs(left - right) < 1e-6)

test('2,500 queries give for each month what the number gives that is read out of them', () => {
  const wrong: string[] = []
  const reasons = new Map<string, number>()
  let [asked, compared] = [0, 0]
  for (let at = 0; at < 2_500; at++) {
    const { sql, views } = made()
    const found = readIn(sql, { dialect: 'sqlite', views })
    for (const name of Object.keys(views)) database.run(`create temp view ${name} as ${views[name]!}`)
    // a division of two whole numbers drops what is behind the point here, and in the map nothing is dropped
    const answer = database.query(sql.replace(/sum\(a\) \/ nullif/g, '1.0 * sum(a) / nullif')).all() as Record<string, number | string | null>[]
    for (const name of Object.keys(views)) database.run(`drop view ${name}`)
    if (found.refused) { reasons.set(found.refused.code, (reasons.get(found.refused.code) ?? 0) + 1); continue }
    for (const column of found.columns) {
      if (column.is === 'left') reasons.set(column.why.code, (reasons.get(column.why.code) ?? 0) + 1)
      if (column.is !== 'number') continue
      asked++
      for (const row of answer) {
        const month = 'm' in row ? String(row.m).replace(/^(\d{4})(\d\d)$/, '$1-$2') : null
        const [ours, theirs] = [worth(column.number, month), row[column.name] as number | null]
        // the sum of nothing is no value there and 0 in the map, and what is worked out with it too
        if (column.name === 'd' && (row.a === null || row.b === null)) continue
        compared++
        if (!same(ours, theirs)) { wrong.push(`${JSON.stringify(views)}\n  ${sql}\n  ${column.name} ${month}: ${write(column.number.formula, named)}${column.number.where ? ` where ${write(column.number.where, named)}` : ''} gives ${ours} and not ${theirs}`); break }
      }
    }
  }
  expect(wrong.slice(0, 4)).toEqual([])
  expect(asked).toBeGreaterThan(3_000)
  expect(compared).toBeGreaterThan(8_000)
  // an average of months, an amount that is changed here and not there, an order beside its lines, and conditions that no row fits
  expect([...reasons.keys()].toSorted()).toEqual(['by_group', 'changes_values', 'counts_twice', 'not_readable'])
}, 60_000)
