/**
 * The first of the two ways to every known answer: counted here, in what is true (`truth.ts`), without a database. The second one is the statement of the question
 * in `questions.yaml`. Neither knows the other. The rules stand in the handbook of the company (`papers/handbook.md`).
 */
import { berlinOf, DAY_MINUTES, dayOf } from './numbers.ts'
import type { Region } from './names.ts'
import { CHANNELS, type Company, type Customer, micro } from './truth.ts'

/** A name and a value, or one value without a name. */
export type Row = [name: string | null, value: number]

const LAST = '2026-12-31'
const MICRO = 1e6

/** The company as somebody sees it who may see the customers of some regions. */
export class Look {
  readonly #sees: readonly boolean[]
  constructor(readonly company: Company, regions: readonly Region[] | null = null) {
    this.#sees = company.customers.map(({ town }) => regions === null || regions.includes(town.region))
  }
  sees(customer: number): boolean { return this.#sees[customer]! }
  /** Customers that are seen and are no tests. */
  customers(): Array<Customer & { at: number }> { return this.company.customers.flatMap((one, at) => (this.sees(at) && !one.isTest ? [{ ...one, at }] : [])) }

  /** The first order of a day or later: the orders stand in the order of their time. */
  #firstOf(day: number): number {
    const { at, length } = this.company.orders
    let [low, high] = [0, length]
    while (low < high) { const middle = (low + high) >> 1; if (at[middle]! < day * DAY_MINUTES) low = middle + 1; else high = middle }
    return low
  }
  /** Every order that counts and was made from one day to another, both included. `euros` is in millionths. */
  sold(from: string, until: string, run: (euros: number, customer: Customer, order: number, day: number) => void): void {
    const { orders, customers } = this.company
    const end = this.#firstOf(dayOf(until) + 1)
    for (let n = this.#firstOf(dayOf(from)); n < end; n++) {
      const customer = customers[orders.customer[n]!]!
      if (orders.state[n] === 2 || customer.isTest || !this.sees(orders.customer[n]!)) continue
      const day = Math.floor(orders.at[n]! / DAY_MINUTES)
      run(micro(this.company, orders.cents[n]!, orders.dollars[n]!, day), customer, n, day)
    }
  }
  /** The lines of the same orders. */
  soldLines(from: string, until: string, run: (euros: number, product: number, pieces: number, customer: Customer, order: number, day: number) => void): void {
    const { orders, lines } = this.company
    this.sold(from, until, (_, customer, order, day) => {
      for (let line = orders.firstLine[order]!; line < orders.firstLine[order + 1]!; line++) run(micro(this.company, lines.cents[line]!, orders.dollars[order]!, day), lines.product[line]!, lines.pieces[line]!, customer, order, day)
    })
  }
  turnover(from: string, until: string, counts: (customer: Customer, order: number) => boolean = () => true): number {
    let sum = 0
    this.sold(from, until, (euros, customer, order) => { if (counts(customer, order)) sum += euros })
    return sum / MICRO
  }
  ordersIn(from: string, until: string, counts: (customer: Customer, order: number) => boolean = () => true): number {
    let many = 0
    this.sold(from, until, (_, customer, order) => { if (counts(customer, order)) many++ })
    return many
  }
  /** The numbers of those who bought. */
  buyers(from: string, until: string, counts: (customer: Customer) => boolean = () => true): Set<number> {
    const all = new Set<number>()
    this.sold(from, until, (_, customer) => { if (counts(customer)) all.add(customer.no) })
    return all
  }
  /** Euros by a name. */
  by(from: string, until: string, nameOf: (customer: Customer, order: number) => string): Row[] {
    const sums = new Map<string, number>()
    this.sold(from, until, (euros, customer, order) => { const name = nameOf(customer, order); sums.set(name, (sums.get(name) ?? 0) + euros) })
    return [...sums].map(([name, sum]) => [name, sum / MICRO])
  }
  #ofCustomers(from: string, until: string): Map<Customer, number> {
    const sums = new Map<Customer, number>()
    this.sold(from, until, (euros, customer) => void sums.set(customer, (sums.get(customer) ?? 0) + euros))
    return sums
  }
  largest(from: string, until: string, many: number): Row[] { return [...this.#ofCustomers(from, until)].sort((a, b) => b[1] - a[1]).slice(0, many).map(([customer, sum]) => [customer.name.full, sum / MICRO]) }
  /** Customers with a contract of a kind that runs on a day. */
  withContract(kind: string, day: string): Set<number> {
    const on = dayOf(day)
    return new Set(this.company.contracts.flatMap(({ customer, kind: one, begins, ends }) => (customer !== null && one === kind && begins <= on && (ends === null || ends >= on) && this.sees(customer) ? [this.company.customers[customer]!.no] : [])))
  }
  get seesEverything(): boolean { return this.#sees.every(Boolean) }
}

const one = (value: number): Row[] => [[null, value]]
const share = (part: number, whole: number): number => (100 * part) / whole
/** So many days that end with this one. */
const daysUntil = (day: string, many: number): string => new Date((dayOf(day) - many + 1) * 86_400_000).toISOString().slice(0, 10)
export const dayInBerlin = (utcMinutes: number): number => Math.floor(berlinOf(utcMinutes) / DAY_MINUTES)

export const ANSWERS: Readonly<Record<string, (look: Look) => Row[]>> = {
  'turnover-2026-by-country': (look) => look.by('2026-01-01', LAST, ({ country }) => country),
  'turnover-november': (look) => one(look.turnover('2026-11-01', '2026-11-30')),
  'turnover-fourth-quarter-by-region': (look) => look.by('2026-10-01', LAST, ({ town }) => town.region),
  'orders-december': (look) => one(look.ordersIn('2026-12-01', LAST)),
  'orders-third-quarter': (look) => one(look.ordersIn('2026-07-01', '2026-09-30')),
  'turnover-this-year-so-far': (look) => one(look.turnover('2026-01-01', LAST)),
  customers: (look) => one(look.buyers('2024-01-01', LAST, ({ left }) => left === null).size),
  'active-customers': (look) => one(look.buyers(daysUntil(LAST, 90), LAST).size),
  'active-customers-france': (look) => [LAST, '2025-12-31'].map((day) => [day, look.buyers(daysUntil(day, 90), day, ({ country }) => country === 'FR').size]),
  'five-largest-customers': (look) => look.largest('2026-01-01', LAST, 5),
  'largest-customers-2025': (look) => look.largest('2025-01-01', '2025-12-31', 3),
  'customers-who-ordered-in-2025': (look) => one(look.buyers('2025-01-01', '2025-12-31').size),
  'turnover-of-key-accounts': (look) => one(share(look.turnover('2026-01-01', LAST, ({ isKeyAccount }) => isKeyAccount), look.turnover('2026-01-01', LAST))),
  'turnover-by-branch': (look) => look.by('2026-07-01', LAST, ({ known, branch }) => (known === 'erp' ? 'unknown' : branch)),
  'average-order-december': (look) => one(look.turnover('2026-12-01', LAST) / look.ordersIn('2026-12-01', LAST)),
  'web-share-november': (look) => one(share(look.ordersIn('2026-11-01', '2026-11-30', (_, order) => CHANNELS[look.company.orders.channel[order]!] === 'web'), look.ordersIn('2026-11-01', '2026-11-30'))),
  'turnover-change-november': (look) => one(share(look.turnover('2026-11-01', '2026-11-30'), look.turnover('2026-10-01', '2026-10-31')) - 100),
  'orders-on-time-december': (look) => {
    const { shipped, promised } = look.company.orders
    const inDecember = (_: unknown, order: number): boolean => shipped[order]! >= dayOf('2026-12-01')
    // whatever left the house in December was ordered a few weeks before at most
    return one(share(look.ordersIn('2026-06-01', LAST, (customer, order) => inDecember(customer, order) && shipped[order]! <= promised[order]!), look.ordersIn('2026-06-01', LAST, inDecember)))
  },
  'margin-third-quarter': (look) => { let sum = 0; look.soldLines('2026-07-01', '2026-09-30', (euros, product, pieces) => { sum += euros - pieces * look.company.products[product]!.cost * 10_000 }); return one(sum / MICRO) },
  'turnover-by-product-group': (look) => { const sums = new Map<string, number>(); look.soldLines('2026-01-01', LAST, (euros, product) => { const { group } = look.company.products[product]!; sums.set(group, (sums.get(group) ?? 0) + euros) }); return [...sums].map(([name, sum]) => [name, sum / MICRO]) },
  'pieces-of-lamp-20': (look) => { let sum = 0; look.soldLines('2026-01-01', LAST, (_, product, pieces) => { if (product === 19) sum += pieces }); return one(sum) },
  'first-orders-fourth-quarter': (look) => { const before = look.buyers('2024-01-01', '2026-09-30'); return one([...look.buyers('2026-10-01', LAST)].filter((no) => !before.has(no)).length) },
  'service-contract-without-order': (look) => { const bought = look.buyers('2026-07-05', LAST); return one([...look.withContract('service', LAST)].filter((no) => !bought.has(no)).length) },
  'turnover-under-frame-contracts': (look) => { const frame = look.withContract('frame', LAST); return one(look.turnover('2026-10-01', LAST, ({ no }) => frame.has(no))) },
  'overdue-invoices': (look) => {
    const { invoices, orders, customers } = look.company
    let sum = 0
    for (let n = 0; n < invoices.length; n++) {
      const order = invoices.order[n]!
      const customer = orders.customer[order]!
      if (invoices.cancelled[n] || invoices.paid[n]! >= 0 || invoices.due[n]! >= dayOf(LAST) || customers[customer]!.isTest || !look.sees(customer)) continue
      sum += micro(look.company, orders.cents[order]!, orders.dollars[order]!, Math.floor(orders.at[order]! / DAY_MINUTES))
    }
    return one(sum / MICRO)
  },
  'left-customers-bought-2025': (look) => one(look.turnover('2025-01-01', '2025-12-31', ({ left }) => left !== null)),
  'accounts-that-never-ordered': (look) => { const bought = look.buyers('2024-01-01', LAST); return one(look.customers().filter(({ known, left, no }) => known !== 'erp' && left === null && !bought.has(no)).length) },
  'orders-on-30-september': (look) => one(look.ordersIn('2026-09-30', '2026-09-30')),

  'running-contracts': (look) => one(look.company.contracts.reduce((sum, { customer, begins, ends, monthly }) => (begins <= dayOf(LAST) && (ends === null || ends >= dayOf(LAST)) && (customer === null ? look.seesEverything : look.sees(customer)) ? sum + monthly : sum), 0) / 100),
  'products-on-sale': (look) => one(look.company.products.filter(({ until }) => until === null || until > dayOf(LAST)).length),
}
