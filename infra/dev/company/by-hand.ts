/**
 * Numbers of Lumina Lamps that lie in several systems, counted by hand in what is true (`truth.ts`), for the tests of ACR-7 (#2462). No map, no query and no program of the product has a part in
 * it: each number goes through the orders, lines, letters or parcels once, and puts them into groups by itself.
 *
 * It counts what the systems say, and not more: a customer that only the ERP has is in no region, because only the CRM knows regions.
 */
import { dayInBerlin } from './answers.ts'
import { GROUP_CODES } from './erp.ts'
import { DAY_MINUTES, dayOf } from './numbers.ts'
import { type Claim, type Company, customerOf, GROUPS, micro, STATES } from './truth.ts'

export type Key = string | null
/** A group, and what it adds to a sum. The same group can come again and again. */
type Add = (keys: readonly Key[], value: bigint) => void
/** Exactly, as what is above and below the line. Null: nothing is divided, or by nothing. */
export type Worth = { over: bigint; under: bigint } | null
export type Counted = Map<string, Worth>

const ONE = 10_000n
const IN_GERMAN = { North: 'Nord', South: 'Süd', East: 'Ost', West: 'West' } as const
const add = <K>(all: Map<K, bigint>, key: K, value: bigint): void => { all.set(key, (all.get(key) ?? 0n) + value) }

/** The word of a day, with the calendar of JavaScript. */
function wordOf(day: number, as: string): string {
  const at = new Date(day * 86_400_000)
  const [year, month] = [at.getUTCFullYear(), at.getUTCMonth()]
  const two = (value: number): string => String(value).padStart(2, '0')
  switch (as) {
    case 'year': return String(year)
    case 'quarter': return `${year}-Q${Math.floor(month / 3) + 1}`
    case 'month': return `${year}-${two(month + 1)}`
    case 'day': return at.toISOString().slice(0, 10)
    // the week belongs to the year of its Thursday
    default: { const thursday = new Date((day + 3 - ((at.getUTCDay() + 6) % 7)) * 86_400_000); return `${thursday.getUTCFullYear()}-W${two(Math.floor((thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / (7 * 86_400_000)) + 1)}` }
  }
}
const DAYS: ReadonlySet<string> = new Set(['year', 'quarter', 'month', 'week', 'day'])
/** Of a row: its fields by the names of the map, and its day. */
interface Of { day: number | null; fields: (name: string) => Key }

export class ByHand {
  constructor(private readonly company: Company, private readonly today: string) {}

  private keys(splits: readonly string[], { day, fields }: Of): Key[] {
    return splits.map((one) => (DAYS.has(one) ? (day === null ? null : wordOf(day, one)) : fields(one)))
  }
  /** What the systems say about a customer. Null: nobody knows whose it is. */
  private customer(at: number | null, name: string): Key {
    if (at === null) return null
    const { known, town, country, branch, name: called } = this.company.customers[at]!
    // the ERP is right about countries, and the CRM about names, and alone has regions and branches
    if (name === 'customer.country') return known === 'crm' ? null : country
    if (known === 'erp') return null
    return name === 'customer.region' ? town.region : name === 'customer.branch' ? branch : name === 'customer.name' ? called.full : null
  }
  /** What a parcel or a return says of its order, and of its customer. Its region is the one of the customer in the CRM. */
  private parcel(order: number, name: string): Key {
    if (name === 'region.name') { const region = this.customer(this.company.orders.customer[order]!, 'customer.region'); return region === null ? null : IN_GERMAN[region as keyof typeof IN_GERMAN] }
    return name.startsWith('customer.') ? this.customer(this.company.orders.customer[order]!, name) : this.order(order, name)
  }
  /** What an order says, and its customer. Under the old number of a customer it is the same customer. */
  private order(n: number | null, name: string): Key {
    if (n === null) return null
    const { orders, customers } = this.company
    if (name === 'order.channel') return ['10', '20', '30'][orders.channel[n]!]!
    if (name === 'order.currency') return orders.dollars[n] ? 'USD' : 'EUR'
    if (name === 'region.name') return IN_GERMAN[customers[orders.customer[n]!]!.town.region]
    return this.customer(orders.customer[n]!, name)
  }
  private dayOfOrder(n: number): number { return Math.floor(this.company.orders.at[n]! / DAY_MINUTES) }
  /** In hundredths of a cent. */
  private euros(n: number, cents: number): bigint { return BigInt(micro(this.company, cents, this.company.orders.dollars[n]!, this.dayOfOrder(n))) }
  private isTest(n: number): boolean { return this.company.customers[this.company.orders.customer[n]!]!.isTest }

  private ofOrders(splits: readonly string[], run: (n: number, put: Add, keys: Key[]) => void, day: (n: number) => number | null = (n) => this.dayOfOrder(n), put: Add): void {
    for (let n = 0; n < this.company.orders.length; n++) if (!this.isTest(n)) run(n, put, this.keys(splits, { day: day(n), fields: (name) => this.order(n, name) }))
  }
  private sums(run: (put: Add) => void): Map<string, bigint> {
    const all = new Map<string, bigint>()
    run((keys, value) => add(all, JSON.stringify(keys), value))
    return all
  }
  private static counts = (state: number): boolean => STATES[state] !== 'cancelled'

  orders(splits: readonly string[], value: (n: number) => bigint = () => 1n, day?: (n: number) => number | null): Map<string, bigint> {
    return this.sums((put) => this.ofOrders(splits, (n, to, keys) => { if (ByHand.counts(this.company.orders.state[n]!)) to(keys, value(n)) }, day, put))
  }
  turnover(splits: readonly string[]): Map<string, bigint> { return this.orders(splits, (n) => this.euros(n, this.company.orders.cents[n]!)) }
  /** All orders, or the cancelled ones among them. */
  everyOrder(splits: readonly string[], isCancelled: boolean): Map<string, bigint> {
    return this.sums((put) => this.ofOrders(splits, (n, to, keys) => to(keys, !isCancelled || !ByHand.counts(this.company.orders.state[n]!) ? 1n : 0n), undefined, put))
  }
  onTime(splits: readonly string[], isOnTime: boolean): Map<string, bigint> {
    const { shipped, promised } = this.company.orders
    return this.orders(splits, (n) => (!isOnTime || (shipped[n]! >= 0 && shipped[n]! <= promised[n]!) ? 1n : 0n), (n) => (shipped[n]! < 0 ? null : shipped[n]!))
  }
  /** `last`: with an order in so many days up to the last one, and that one is the first of them. Without it: at any time. */
  activeCustomers(splits: readonly string[], last = Number.POSITIVE_INFINITY): Map<string, bigint> {
    const seen = new Set<string>()
    const { orders } = this.company
    const first = dayOf(this.today) - last
    return this.sums((put) => this.ofOrders(splits, (n, to, keys) => {
      if (!ByHand.counts(orders.state[n]!) || this.dayOfOrder(n) <= first) return
      // one with two numbers stands there twice
      const one = JSON.stringify([keys, orders.customer[n]])
      if (!seen.has(one)) { seen.add(one); to(keys, 1n) }
    }, undefined, put))
  }
  /** The lines of the orders that count: how many pieces, what they cost us, or what the customer pays for them. */
  lines(splits: readonly string[], value: (pieces: number, product: number, line: number, order: number) => bigint = (pieces) => BigInt(pieces)): Map<string, bigint> {
    const { orders, lines, products } = this.company
    return this.sums((put) => {
      for (let n = 0; n < orders.length; n++) {
        if (this.isTest(n) || !ByHand.counts(orders.state[n]!)) continue
        for (let line = orders.firstLine[n]!; line < orders.firstLine[n + 1]!; line++) {
          const product = lines.product[line]!
          put(this.keys(splits, { day: this.dayOfOrder(n), fields: (name) => (name === 'product.group' ? GROUP_CODES[GROUPS.indexOf(products[product]!.group)]! : this.order(n, name)) }), value(lines.pieces[line]!, product, line, n))
        }
      }
    })
  }
  sold(splits: readonly string[]): Map<string, bigint> { return this.lines(splits, (_pieces, _product, line, order) => this.euros(order, this.company.lines.cents[line]!)) }
  cost(splits: readonly string[]): Map<string, bigint> { return this.lines(splits, (pieces, product) => BigInt(pieces * this.company.products[product]!.cost) * ONE) }

  private invoices(splits: readonly string[], day: (at: number) => number | null, value: (at: number, order: number) => bigint | null): Map<string, bigint> {
    const { invoices } = this.company
    return this.sums((put) => {
      for (let at = 0; at < invoices.length; at++) {
        const order = invoices.order[at]!
        if (invoices.cancelled[at] || this.isTest(order)) continue
        const own = value(at, order)
        if (own !== null) put(this.keys(splits, { day: day(at), fields: (name) => this.order(order, name) }), own)
      }
    })
  }
  overdue(splits: readonly string[]): Map<string, bigint> {
    const { paid, due } = this.company.invoices
    return this.invoices(splits, () => null, (at, order) => (paid[at]! < 0 && due[at]! < dayOf(this.today) ? this.euros(order, this.company.orders.cents[order]!) : null))
  }
  /** The largest limit in each group, of those whom the ERP knows. */
  highestLimit(splits: readonly string[]): Map<string, bigint> {
    const all = new Map<string, bigint>()
    for (const [at, { known, creditLimit }] of this.company.customers.entries()) {
      if (known === 'crm') continue
      const key = JSON.stringify(this.keys(splits, { day: null, fields: (name) => this.customer(at, name) }))
      const limit = BigInt(creditLimit) * ONE
      if (limit > (all.get(key) ?? -1n)) all.set(key, limit)
    }
    return all
  }
  paid(splits: readonly string[], isLate: boolean): Map<string, bigint> {
    const { paid, due } = this.company.invoices
    return this.invoices(splits, (at) => paid[at]!, (at) => (paid[at]! < 0 ? null : !isLate || paid[at]! > due[at]! ? 1n : 0n))
  }
  /** The days that somebody took to pay, or how many invoices that were. */
  payment(splits: readonly string[], isDays: boolean): Map<string, bigint> {
    const { paid, issued } = this.company.invoices
    return this.invoices(splits, (at) => issued[at]!, (at) => (paid[at]! < 0 ? null : isDays ? BigInt(paid[at]! - issued[at]!) : 1n))
  }

  /** Each claim once, with the day of its first letter. `value`: what it adds, or null for one that does not count. */
  claims(splits: readonly string[], value: (claim: Claim) => bigint | null = () => 1n): Map<string, bigint> {
    const { claims, clients, products } = this.company
    const keysOf = (claim: Claim, letter: number): Key[] => {
      const customer = customerOf(this.company, clients[claim.client]!, 'number')
      return this.keys(splits, { day: dayInBerlin(letter), fields: (name) => (name === 'claim.reason' ? claim.reason : name === 'product.group' ? (claim.product === null ? null : GROUP_CODES[GROUPS.indexOf(products[claim.product]!.group)]!) : name.startsWith('customer.') ? this.customer(customer, name) : this.order(claim.order, name)) })
    }
    return this.sums((put) => { for (const claim of claims) { const adds = value(claim); if (adds !== null) put(keysOf(claim, claim.letters[0]!), adds) } })
  }
  /** Of the closed ones: the minutes from the first letter until then, or how many there are. */
  closed(splits: readonly string[], isMinutes: boolean): Map<string, bigint> {
    return this.claims(splits, ({ letters, closed }) => (closed === null ? null : isMinutes ? BigInt(closed - letters[0]!) : 1n))
  }
  /** What they cost, in cents, or how many there are. */
  parcels(splits: readonly string[], isCost: boolean): Map<string, bigint> {
    return this.sums((put) => {
      for (const { order, carrier, site, sent, cents } of this.company.shipments) {
        put(this.keys(splits, { day: dayInBerlin(sent), fields: (name) => (name === 'parcel.carrier' ? carrier : name === 'parcel.site' ? site : this.parcel(order, name)) }), isCost ? BigInt(cents) : 1n)
      }
    })
  }
  returns(splits: readonly string[], counts: (days: number | null) => boolean): Map<string, bigint> {
    return this.sums((put) => {
      for (const { order, arrived, paidBack } of this.company.returns) {
        const day = dayInBerlin(arrived)
        put(this.keys(splits, { day, fields: (name) => this.parcel(order, name) }), counts(paidBack === null ? null : paidBack - day) ? 1n : 0n)
      }
    })
  }
  /** The money that went back for the goods that arrived, in the currency of the order and with the rate of its month. */
  paidBack(splits: readonly string[]): Map<string, bigint> {
    return this.sums((put) => {
      for (const { order, arrived, paidBack, cents } of this.company.returns) {
        if (paidBack !== null) put(this.keys(splits, { day: dayInBerlin(arrived), fields: (name) => this.parcel(order, name) }), this.euros(order, cents))
      }
    })
  }
  /** The first day in each system. */
  firsts(): Record<'orders' | 'claims' | 'parcels' | 'returns' | 'targets', number> {
    const { claims, shipments, returns, targets } = this.company
    const first = (days: readonly number[]): number => days.reduce((least, day) => Math.min(least, day), Number.POSITIVE_INFINITY)
    return {
      orders: first(Array.from({ length: this.company.orders.length }, (_, n) => this.dayOfOrder(n))), claims: first(claims.map(({ letters }) => dayInBerlin(letters[0]!))),
      parcels: first(shipments.map(({ sent }) => dayInBerlin(sent))), returns: first(returns.map(({ arrived }) => dayInBerlin(arrived))), targets: first(targets.map(({ month }) => dayOf(`${month}-01`))),
    }
  }
  /** In euros. */
  targets(splits: readonly string[]): Map<string, bigint> {
    return this.sums((put) => { for (const { month, region, euros } of this.company.targets) put(this.keys(splits, { day: dayOf(`${month}-01`), fields: (name) => (name === 'region.name' ? IN_GERMAN[region] : null) }), BigInt(euros)) })
  }
}

/** `by` groups of several sums: what one of them does not have is 0 there. */
export function worked(sums: ReadonlyArray<ReadonlyMap<string, bigint>>, formula: (values: bigint[]) => { over: bigint; under: bigint }): Counted {
  const all: Counted = new Map()
  for (const key of new Set(sums.flatMap((one) => [...one.keys()]))) {
    const { over, under } = formula(sums.map((one) => one.get(key) ?? 0n))
    all.set(key, under === 0n ? null : { over, under })
  }
  return all
}

/** Before the first day of one of its sources a number of several of them is none, and not 0. The day is the last key. */
export function sinceWhen(counted: Counted, splits: readonly string[], firsts: readonly number[]): Counted {
  const by = splits.at(-1)
  if (by === undefined || !DAYS.has(by)) return counted
  const begins = wordOf(Math.max(...firsts), by)
  return new Map([...counted].map(([key, value]) => { const word = (JSON.parse(key) as Key[]).at(-1); return [key, typeof word === 'string' && word < begins ? null : value] }))
}
