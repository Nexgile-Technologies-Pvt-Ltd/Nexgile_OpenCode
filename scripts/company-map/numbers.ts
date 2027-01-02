/**
 * The numbers that a draft proposes, held against those of the right map (DRF-2, #2447): a program works out both for the same days and compares what comes out. Two formulas that give the same for all
 * there is, for a month and for a quarter count the same, however they are written. What nobody in the right map has is listed for a person, and counts as neither right nor wrong.
 */
import type { CompanyMapDraftNumber, CompanyMapDraftQuestion } from '@nexgile/platform-client'
import { calledIn } from '@nexgile/agent-ontology/drafting/numbers'
import { entriesOf } from '../../infra/dev/company/right-map.ts'

type Days = { from: string; to: string } | null
/** Few at a time: a hundred questions at once wait for each other until they are too late. */
async function inTurn<T, R>(all: readonly T[], make: (one: T) => Promise<R>): Promise<R[]> {
  const made: R[] = []
  for (let at = 0; at < all.length; at += 3) made.push(...await Promise.all(all.slice(at, at + 3).map(make)))
  return made
}
/** The data ends on the last evening of 2026. The last one is the time of whoever calls somebody active. */
const TIMES: readonly Days[] = [null, { from: '2026-11-01', to: '2026-11-30' }, { from: '2026-07-01', to: '2026-09-30' }]
const NINETY: Days = { from: '2026-10-03', to: '2026-12-31' }
/** Made by hand in many ways, and a number of its own: nobody has to find it. */
export type ValueOf = (number: string, days: Days) => Promise<string | null>

/** What people of the company call each number, beside its title and its other words. Whoever proposes one of these names means this number. */
const CALLED: Readonly<Record<string, readonly string[]>> = {
  'active-customers': ['active customers'], 'average-order': ['average order', 'average order value', 'average order amount', 'average worth of an order', 'order value'], 'cancelled-orders': ['share of cancelled orders', 'cancelled orders share', 'cancellation rate'],
  'claims-per-1000-orders': ['claims for 1000 orders', 'claims per 1000 orders', 'claims per 1,000 orders'], claims: ['claims', 'number of claims'], 'contract-fees': ['contract fees', 'monthly contract fees', 'fees of running contracts', 'monthly fees'],
  customers: ['customers', 'number of customers'], 'days-on-the-way': ['days on the way', 'delivery days', 'delivery time', 'average delivery days', 'average delivery time', 'transit time', 'shipping time'], 'days-to-pay': ['days to pay', 'payment time', 'days until payment', 'average days to pay'],
  'hours-to-close': ['hours to close a claim', 'claim duration', 'claim hours', 'hours to close', 'claim handling time', 'average claim duration'], 'lost-parcels': ['lost parcels'], margin: ['margin', 'contribution margin'], 'new-customers': ['new customers'], 'open-claims': ['open claims'],
  'open-opportunities': ['open opportunities', 'worth of open opportunities', 'open opportunities amount'], 'orders-on-time': ['share of orders on time', 'on time share', 'on-time orders'], orders: ['orders', 'number of orders'],
  overdue: ['overdue', 'overdue amount', 'overdue invoice amount', 'amount overdue'], 'paid-late': ['invoices paid late', 'share of invoices paid late', 'paid late'], parcels: ['parcels', 'number of parcels', 'shipments'], 'pieces-sold': ['pieces sold', 'pieces ordered', 'order pieces'],
  'products-on-sale': ['products on sale'], 'returns-paid-back-on-time': ['returns paid back on time', 'refunds on time'], returns: ['returns', 'number of returns'], 'shipping-cost': ['shipping cost', 'shipping costs'], stars: ['stars', 'average stars', 'stars for claims', 'average claim stars', 'claim stars average', 'claim stars'],
  stock: ['stock', 'pieces in stock', 'stock pieces'], target: ['target', 'turnover target'], 'target-reached': ['share of the target that we reached', 'target reached'], turnover: ['turnover', 'sales', 'revenue'], 'won-opportunities': ['opportunities won', 'won opportunities'],
}
const isSameName = (one: string, other: string): boolean => calledIn(one, null).name === calledIn(other, null).name

export interface RightValues { id: string; title: string; values: (string | null)[]; ninety: string | null }
/** What each number of the right map gives. The world has the right map now. */
export async function rightValues(valueOf: ValueOf): Promise<RightValues[]> {
  return inTurn([...entriesOf('numbers').values()], async ({ id, title }) => {
    const [values, ninety] = await Promise.all([Promise.all(TIMES.map((days) => valueOf(id, days))), id === 'active-customers' ? valueOf(id, NINETY) : null])
    return { id, title, values, ninety }
  })
}

export interface NumberCount {
  /** The numbers of the right map that are there and count the same. */
  right: string[]
  /** They count the same rows, and belong to another day or to none. */
  otherDay: string[]
  /** They have the name of one of the right map and give something else. */
  wrong: string[]
  missing: string[]
  /** Beside those: nobody in the right map has them. */
  others: string[]
  /** Numbers that a person is asked about, and that nobody answered. */
  asks: number
  of: number
}
/** Over years of orders the right one may have no value, because nobody knows the rate of a dollar before this year: then the months say it alone. */
const isNear = (one: string | null, other: string | null): boolean => one !== null && other !== null && Math.abs(Number(one) - Number(other)) <= 1e-6 * Math.max(1, Math.abs(Number(other)))
type Proposed = Pick<CompanyMapDraftNumber, 'id' | 'title' | 'state' | 'formula' | 'where' | 'day' | 'entry'>
/** What the agent calls it, and its id: that one is in English in a draft of any language. */
const namesOf = ({ id, title }: Pick<Proposed, 'id' | 'title'>): string[] => [title, id.split(' ').at(-1)!.replaceAll('-', ' ')]
export async function countNumbers(proposed: readonly Proposed[], right: readonly RightValues[], valueOf: ValueOf): Promise<NumberCount> {
  const own = proposed.filter(({ state, entry }) => state === 'proposed' && entry !== null)
  const values = new Map(await inTurn(own, async (one) => [one.id, await Promise.all(TIMES.map((days) => (days !== null && one.day === null ? null : valueOf(one.entry!.id, days))))] as const))
  const count: NumberCount = { right: [], otherDay: [], wrong: [], missing: [], others: [], asks: proposed.filter(({ state }) => state === 'asks').length, of: right.length }
  const used = new Set<string>()
  const said = ({ title, formula, where, day }: Proposed, all: readonly (string | null)[]): string => `${title}: ${formula}${where ? ` where ${where}` : ''}${day ? ` by ${day}` : ''} = ${all.map((one) => one ?? '-').join(', ')}`
  // two of them can give the same, such as the turnover of the orders and of their lines: each gets the one that is called like it
  const isCalled = ({ id, title }: Pick<RightValues, 'id' | 'title'>, one: Proposed): boolean => [title, ...(CALLED[id] ?? [])].some((name) => namesOf(one).some((other) => isSameName(name, other)))
  const calledFirst = right.toSorted((a, b) => Number(own.some((one) => isCalled(b, one))) - Number(own.some((one) => isCalled(a, one))))
  for (const { id, title, values: [all, ...months], ninety } of calledFirst) {
    const isInTimes = (one: Proposed): boolean => months.every((month, at) => month !== null && isNear(values.get(one.id)![at + 1] ?? null, month))
    // what has no day belongs to no time, and a number with a day is asked for a time: one that gives the same there is the same
    const same = own.filter((one) => !used.has(one.id) && (isInTimes(one) || isNear(values.get(one.id)![0] ?? null, all ?? null) || isNear(values.get(one.id)![0] ?? null, ninety))).toSorted((a, b) => Number(isCalled({ id, title }, b)) - Number(isCalled({ id, title }, a)))
    const whole = same.find((one) => one.day === null || months.every((month, at) => isNear(values.get(one.id)![at + 1] ?? null, month) || (month === null && values.get(one.id)![at + 1] === null))) ?? same.find((one) => months.every((month) => month === null) && one.day !== null)
    const found = whole ?? same[0]
    if (found) {
      used.add(found.id)
      count[whole ? 'right' : 'otherDay'].push(whole ? id : `${id}: ${said(found, values.get(found.id)!)}, and not ${[all, ...months].join(', ')}`)
      continue
    }
    const named = own.find((one) => !used.has(one.id) && isCalled({ id, title }, one))
    if (named) { used.add(named.id); count.wrong.push(`${id}: ${said(named, values.get(named.id)!)}, and not ${[all, ...months].map((one) => one ?? '-').join(', ')}`) } else count.missing.push(id)
  }
  count.others = own.filter((one) => !used.has(one.id)).map((one) => said(one, values.get(one.id)!))
  return count
}
/** As somebody who knows the company: of the numbers of one name the one that gives what the right one gives for the same month. Null: none of them, or nobody can see it. */
export function knowsNumber(ids: readonly string[], numbers: readonly CompanyMapDraftNumber[], right: readonly RightValues[]): number | null {
  const own = ids.map((id) => numbers.find((one) => one.id === id))
  const names = own.flatMap((one) => (one ? namesOf(one) : []))
  const meant = right.filter(({ id, title }) => [title, ...(CALLED[id] ?? [])].some((name) => names.some((other) => isSameName(name, other))))
  const at = own.findIndex((one) => one?.tried?.value != null && meant.some(({ values: [all, november] }) => isNear(one.tried!.value, one.tried!.from === null ? all! : november!)))
  return at < 0 ? null : at
}
/** As the person who is in charge of these numbers: what the right map leaves out of them does not count. Null: they are in no right map, so nobody knows. */
export function knowsRows({ rows, numbers: ids }: Pick<CompanyMapDraftQuestion, 'rows' | 'numbers'>, numbers: readonly CompanyMapDraftNumber[]): 'out' | 'in' | null {
  const names = ids.flatMap((id) => { const one = numbers.find((number) => number.id === id); return one ? namesOf(one) : [] })
  const meant = [...entriesOf('numbers').values()].filter(({ id, title }) => [title, ...(CALLED[id] ?? [])].some((name) => names.some((other) => isSameName(name, other))))
  const leavesOut = (where: string): boolean => (rows!.values === null ? /\bis_test\b/.test(where) : rows!.values.some((value) => where.includes(`"${value}"`)) || /\bcancelled\b/.test(where))
  const out = meant.filter(({ where }) => typeof where === 'string' && leavesOut(where)).length
  return meant.length === 0 ? null : 2 * out >= meant.length ? 'out' : 'in'
}
