/**
 * The first of the two ways to every known answer: counted here, in what is true (`truth.ts`), without a database. The second one is the statement of the question
 * in `questions.yaml`. Neither knows the other. The rules stand in the handbook of the company (`papers/handbook.md`).
 */
import { berlinOf, DAY_MINUTES, dayOf } from './numbers.ts'
import type { Region } from './names.ts'
import { CHANNELS, type Claim, type Client, type Company, type Customer, customerOf, micro, type Opportunity, type Return, type Shipment, SITES, stockOf } from './truth.ts'

/** A name and a value, or one value without a name. */
export type Row = [name: string | null, value: number]

const LAST = '2026-12-31'
const MICRO = 1e6

/** What a program found out about records without a number, or with a wrong one: the customer of a client of Support, by the number of the client, and of an account of Salesforce, by whose it is. */
export interface Found { clients: ReadonlyMap<number, number>; sellers: ReadonlyMap<number, number> }
/** The company as somebody sees it who may see the customers of some regions. */
export class Look {
  readonly #sees: readonly boolean[]
  /** The customer of each client of Support, as far as it is known. */
  readonly #ofClient: ReadonlyArray<number | null>
  /** The same for the account of Salesforce of each customer. */
  readonly #ofSellers: ReadonlyMap<number, number>
  constructor(readonly company: Company, readonly regions: readonly Region[] | null = null, readonly match: 'all' | 'number' | Found = 'all') {
    this.#sees = company.customers.map(({ town }) => regions === null || regions.includes(town.region))
    const [by, found] = typeof match === 'string' ? [match, null] as const : ['number', match] as const
    this.#ofClient = company.clients.map((client) => found?.clients.get(client.id) ?? customerOf(company, client, by))
    this.#ofSellers = new Map(company.salesforce.flatMap(({ customer, hasNumber }) => { const theirs = found?.sellers.get(customer) ?? (hasNumber || by === 'all' ? customer : null); return theirs === null ? [] : [[customer, theirs]] }))
  }
  /** Clients of Support of whom nobody knows which customer they are. */
  strangers(): number { return this.#ofClient.filter((customer) => customer === null).length }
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
  get seesEverything(): boolean { return this.regions === null }

  /** Each claim of these days, by the day of its first letter. Without a customer, when nobody knows whose it is: only who sees everything gets those. */
  claims(run: (claim: Claim, customer: Customer | null, client: Client, day: number) => void, from = '2024-01-01', until = LAST): void {
    const { claims, clients, customers } = this.company
    const [first, last] = [dayOf(from), dayOf(until)]
    for (const claim of claims) {
      const customer = this.#ofClient[claim.client]!
      const day = dayInBerlin(claim.letters[0]!)
      if (day >= first && day <= last && (customer === null ? this.seesEverything : this.sees(customer))) run(claim, customer === null ? null : customers[customer]!, clients[claim.client]!, day)
    }
  }
  /** The order that a claim names, when somebody sees it. A client with the number of another customer can name one that they do not. */
  orderOf({ order }: Claim): number | null { return order !== null && this.sees(this.company.orders.customer[order]!) ? order : null }
  /** So many claims by a name. Null: it does not count. */
  claimsBy(from: string, until: string, nameOf: (claim: Claim, customer: Customer | null, day: number) => string | null): Row[] {
    const many = new Map<string, number>()
    this.claims((claim, customer, _, day) => { const name = nameOf(claim, customer, day); if (name !== null) many.set(name, (many.get(name) ?? 0) + 1) }, from, until)
    return [...many]
  }
  claimsIn(from: string, until: string, counts: (claim: Claim, customer: Customer | null, day: number) => boolean = () => true): number {
    return this.claimsBy(from, until, (claim, customer, day) => (counts(claim, customer, day) ? 'yes' : null))[0]?.[1] ?? 0
  }
  /** The numbers of the customers with such a claim. */
  claimants(counts: (claim: Claim, customer: Customer) => boolean = () => true, from = '2024-01-01', until = LAST): Set<number> {
    const all = new Set<number>()
    this.claims((claim, customer) => { if (customer !== null && counts(claim, customer)) all.add(customer.no) }, from, until)
    return all
  }
  /** Whoever somebody of us called from one day to another. */
  called(from: string, until: string): Set<number> {
    return new Set(this.company.calls.flatMap(({ customer, at }) => (dayInBerlin(at) >= dayOf(from) && dayInBerlin(at) <= dayOf(until) ? [this.company.customers[customer]!.no] : [])))
  }
  opportunities(counts: (one: Opportunity, customer: Customer) => boolean): Array<{ euros: number; customer: Customer }> {
    return this.company.opportunities.flatMap((one) => {
      const at = this.#ofSellers.get(one.customer)
      if (at === undefined || !this.sees(at)) return []
      const customer = this.company.customers[at]!
      return counts(one, customer) ? [{ euros: one.cents / 100, customer }] : []
    })
  }
  /** What the accounts in Salesforce that nobody has matched with a customer are worth. Only who sees everything gets it. */
  worthOfNobody(counts: (one: Opportunity) => boolean): number {
    return this.match === 'all' || !this.seesEverything ? 0 : this.company.opportunities.reduce((sum, one) => (!this.#ofSellers.has(one.customer) && counts(one) ? sum + one.cents / 100 : sum), 0)
  }
  /** Every parcel, also those to our own test accounts: what a carrier gets and what leaves a site counts them, and the lead of logistics says so in the right map. */
  parcels(run: (parcel: Shipment, customer: Customer, sent: number, arrived: number | null) => void): void {
    const { shipments, orders, customers } = this.company
    for (const parcel of shipments) {
      const at = orders.customer[parcel.order]!
      const customer = customers[at]!
      if (this.sees(at)) run(parcel, customer, dayInBerlin(parcel.sent), parcel.arrived === null ? null : dayInBerlin(parcel.arrived))
    }
  }
  returns(run: (one: Return, customer: Customer, arrived: number) => void): void {
    const { returns, orders, customers } = this.company
    for (const one of returns) { const at = orders.customer[one.order]!; if (this.sees(at)) run(one, customers[at]!, dayInBerlin(one.arrived)) }
  }
  /** What an order is worth, in millionths of a euro. */
  worth(order: number): number { const { cents, dollars, at } = this.company.orders; return micro(this.company, cents[order]!, dollars[order]!, Math.floor(at[order]! / DAY_MINUTES)) }
  /** Every invoice that was not cancelled. */
  invoices(run: (one: { order: number; issued: number; due: number; /** -1: not yet. */ paid: number }, customer: Customer) => void): void {
    const { invoices, orders, customers } = this.company
    for (let n = 0; n < invoices.length; n++) {
      const order = invoices.order[n]!
      const at = orders.customer[order]!
      if (!invoices.cancelled[n] && !customers[at]!.isTest && this.sees(at)) run({ order, issued: invoices.issued[n]!, due: invoices.due[n]!, paid: invoices.paid[n]! }, customers[at]!)
    }
  }
  /** Customers with an invoice that should have been paid. */
  owing(): Set<number> { const all = new Set<number>(); this.invoices(({ due, paid }, { no }) => { if (paid < 0 && due < dayOf(LAST)) all.add(no) }); return all }
  target(from: string, until: string, region?: string): number { return this.company.targets.reduce((sum, one) => (one.month >= from && one.month <= until && (region === undefined ? this.regions?.includes(one.region) ?? true : one.region === region) ? sum + one.euros : sum), 0) }
}
/** Counts or adds up by a name. */
class Sums {
  readonly #all = new Map<string, number>()
  add(name: string, value = 1): void { this.#all.set(name, (this.#all.get(name) ?? 0) + value) }
  get(name: string): number { return this.#all.get(name) ?? 0 }
  rows(made: (value: number, name: string) => number = (value) => value): Row[] { return [...this.#all].map(([name, value]) => [name, made(value, name)]) }
  largest(many: number): Row[] { return this.rows().sort(([a, x], [b, y]) => y - x || (a! < b! ? -1 : 1)).slice(0, many) }
  /** And those that share the last place with one of them. */
  largestWithShared(many: number): Row[] { const last = this.largest(many).at(-1)?.[1] ?? 0; return this.largest(this.#all.size).filter(([, value]) => value >= last) }
}
const claimsByProduct = (look: Look): Sums => { const sums = new Sums(); look.claims(({ product }) => { if (product !== null) sums.add(look.company.products[product]!.name) }, '2026-01-01', LAST); return sums }
const parcelsOfDecember = (look: Look, nameOf: (customer: Customer) => string): Row[] => { const sums = new Sums(); look.parcels((_, customer, sent) => { if (isIn(sent, '2026-12-01', LAST)) sums.add(nameOf(customer)) }); return sums.rows() }
const isIn = (day: number | null, from: string, until: string): boolean => day !== null && day >= dayOf(from) && day <= dayOf(until)
const isOpen = ({ stage }: Opportunity): boolean => !stage.startsWith('Closed')
const isWon = (from: string, until: string) => ({ stage, closes }: Opportunity): boolean => stage === 'Closed Won' && isIn(closes, from, until)
const total = (all: ReadonlyArray<{ euros: number }>): number => all.reduce((sum, { euros }) => sum + euros, 0)
const totalBy = (all: ReadonlyArray<{ euros: number; customer: Customer }>, nameOf: (customer: Customer) => string): Sums => { const sums = new Sums(); for (const { euros, customer } of all) sums.add(nameOf(customer), euros); return sums }
const branchOf = ({ known, branch }: Customer): string => (known === 'erp' ? 'unknown' : branch)
/** The region as the CRM has it, which leads for it: of the 12 customers that stand in the ERP alone it has none. */
const regionInCrm = ({ known, town }: Customer): string => (known === 'erp' ? '' : town.region)
/** What the ERP calls them. It has the only list of the regions, so it is what the map knows as their name; the CRM writes them in English. */
const IN_ERP: Readonly<Record<string, string>> = { North: 'Nord', South: 'Süd', East: 'Ost', West: 'West' }
/** Those of them that the CRM knows. */
const inCrm = (look: Look, customers: Iterable<number>): number[] => { const known = new Set(look.customers().filter((one) => one.known !== 'erp').map(({ no }) => no)); return [...customers].filter((no) => known.has(no)) }
const loyal = (look: Look): number[] => { const [first, second, third] = ['2024', '2025', '2026'].map((year) => look.buyers(`${year}-01-01`, `${year}-12-31`)); return [...first!].filter((no) => second!.has(no) && third!.has(no)) }
function servedFromTwo(look: Look, isWanted: (customer: Customer) => boolean = () => true): number {
  const sites = new Map<number, Set<string>>()
  look.parcels(({ site }, customer, sent) => { if (!customer.isTest && isWanted(customer) && isIn(sent, '2026-07-01', LAST)) sites.set(customer.no, (sites.get(customer.no) ?? new Set()).add(site)) })
  return [...sites.values()].filter(({ size }) => size > 1).length
}
const withoutName = (rows: readonly Row[]): Row[] => rows.map(([name, value]) => [name === '' ? null : name, value])
const average = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length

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

  'over-credit-limit': (look) => { const owed = new Map<Customer, number>(); look.invoices(({ order, paid }, customer) => { if (paid < 0) owed.set(customer, (owed.get(customer) ?? 0) + look.worth(order)) }); return one([...owed].filter(([{ creditLimit }, sum]) => sum > creditLimit * 10_000).length) },
  'invoices-paid-late-fourth-quarter': (look) => { let [late, all] = [0, 0]; look.invoices(({ due, paid }) => { if (isIn(paid, '2026-10-01', LAST)) { all++; if (paid > due) late++ } }); return one(share(late, all)) },
  'days-to-pay-third-quarter': (look) => { const days: number[] = []; look.invoices(({ issued, paid }) => { if (paid >= 0 && isIn(issued, '2026-07-01', '2026-09-30')) days.push(paid - issued) }); return one(average(days)) },
  'cancelled-share-by-channel': (look) => {
    const { orders, customers } = look.company
    const [all, cancelled] = [new Sums(), new Sums()]
    for (let n = 0; n < orders.length; n++) {
      const customer = orders.customer[n]!
      if (customers[customer]!.isTest || !look.sees(customer) || !isIn(Math.floor(orders.at[n]! / DAY_MINUTES), '2026-01-01', LAST)) continue
      const channel = CHANNELS[orders.channel[n]!]!
      all.add(channel)
      if (orders.state[n] === 2) cancelled.add(channel)
    }
    return all.rows((many, channel) => share(cancelled.get(channel), many))
  },
  'loyal-customers': (look) => one(loyal(look).length),

  'claims-2026-by-region': (look) => look.claimsBy('2026-01-01', LAST, (_, customer) => customer?.town.region ?? 'unknown'),
  'claims-of-key-accounts': (look) => one(look.claimsIn('2026-01-01', LAST, (_, customer) => customer?.isKeyAccount === true)),
  'customers-with-open-claims': (look) => one(look.claimants(({ closed }) => closed === null).size),
  'three-customers-with-most-claims': (look) => { const sums = new Sums(); look.claims((_, customer) => { if (customer) sums.add(customer.name.full) }, '2026-01-01', LAST); return sums.largest(3) },
  'claims-by-branch-fourth-quarter': (look) => look.claimsBy('2026-10-01', LAST, (_, customer) => (customer ? branchOf(customer) : 'unknown')),
  'open-claims-of-left-customers': (look) => one(look.claimsIn('2024-01-01', LAST, ({ closed }, customer) => closed === null && customer !== null && customer.left !== null)),
  'stars-by-branch': (look) => { const [stars, many] = [new Sums(), new Sums()]; look.claims((claim, customer) => { if (customer && claim.stars !== null) { stars.add(branchOf(customer), claim.stars); many.add(branchOf(customer)) } }, '2026-01-01', LAST); return stars.rows((sum, branch) => sum / many.get(branch)) },
  'claims-of-service-contracts': (look) => { const service = look.withContract('service', LAST); return one(look.claimsIn('2026-01-01', LAST, (_, customer) => customer !== null && service.has(customer.no))) },
  'hours-to-close-2026': (look) => { const hours: number[] = []; look.claims(({ letters, closed }, customer) => { if (customer?.isKeyAccount && closed !== null) hours.push((closed - letters[0]!) / 60) }, '2026-01-01', LAST); return one(average(hours)) },
  'clients-nobody-knows': (look) => one(look.strangers()),
  'open-claim-and-no-call': (look) => { const called = look.called(daysUntil(LAST, 90), LAST); return one([...look.claimants(({ closed }) => closed === null)].filter((no) => !called.has(no)).length) },

  'claims-2026-by-country': (look) => look.claimsBy('2026-01-01', LAST, (_, customer) => customer?.country ?? null),
  'claims-2026-by-product-group': (look) => look.claimsBy('2026-01-01', LAST, ({ product }) => (product === null ? null : look.company.products[product]!.group)),
  'three-products-with-most-claims': (look) => claimsByProduct(look).largest(3),
  'claims-with-unpaid-invoice': (look) => { const unpaid = new Set<number>(); look.invoices(({ order, paid }) => { if (paid < 0) unpaid.add(order) }); return one(look.claimsIn('2026-01-01', LAST, ({ order }) => order !== null && unpaid.has(order))) },
  'claims-without-order': (look) => one(look.claimsIn('2024-01-01', LAST, ({ order }) => order === null)),
  'claims-really-too-late': (look) => { const { shipped, promised } = look.company.orders; return one(look.claimsIn('2026-01-01', LAST, (claim) => { const order = look.orderOf(claim); return claim.reason === 'too late' && order !== null && shipped[order]! > promised[order]! })) },
  'value-of-orders-with-open-claims': (look) => { const all = new Set<number>(); look.claims((claim) => { const order = look.orderOf(claim); if (order !== null && claim.closed === null) all.add(order) }); return one([...all].reduce((sum, order) => sum + look.worth(order), 0) / MICRO) },
  'claims-within-two-weeks': (look) => one(look.claimsIn('2026-01-01', LAST, (claim, _, day) => { const order = look.orderOf(claim); return order !== null && day - look.company.orders.shipped[order]! <= 14 })),

  'won-2026-by-branch': (look) => totalBy(look.opportunities(isWon('2026-01-01', LAST)), branchOf).rows(),
  'open-opportunities-key-accounts': (look) => one(total(look.opportunities((each, { isKeyAccount }) => isKeyAccount && isOpen(each)))),
  'open-opportunities-by-region': (look) => totalBy(look.opportunities(isOpen), ({ town }) => town.region).rows(),
  'won-of-left-customers': (look) => one(total(look.opportunities((each, { left }) => left !== null && isWon('2026-01-01', LAST)(each)))),
  'three-largest-open-opportunities': (look) => totalBy(look.opportunities(isOpen), ({ name }) => name.full).largest(3),
  'open-opportunity-and-service-contract': (look) => { const service = look.withContract('service', LAST); return one(new Set(look.opportunities((each, { no }) => isOpen(each) && service.has(no)).map(({ customer }) => customer.no)).size) },
  'open-opportunity-without-call': (look) => { const called = look.called(daysUntil(LAST, 90), LAST); return one(new Set(look.opportunities((each, { no }) => isOpen(each) && !called.has(no)).map(({ customer }) => customer.no)).size) },
  'won-2026-by-country': (look) => totalBy(look.opportunities(isWon('2026-01-01', LAST)), ({ country }) => country).rows(),
  'opportunities-over-credit-limit': (look) => { const sums = new Map<Customer, number>(); for (const { euros, customer } of look.opportunities(isOpen)) sums.set(customer, (sums.get(customer) ?? 0) + euros); return one([...sums].filter(([{ creditLimit }, sum]) => sum * 100 > creditLimit).length) },
  'open-opportunities-of-late-payers': (look) => { const owing = look.owing(); return one(total(look.opportunities((each, { no }) => isOpen(each) && owing.has(no)))) },

  'shipping-cost-by-branch-fourth-quarter': (look) => { const sums = new Sums(); look.parcels(({ cents }, customer, sent) => { if (isIn(sent, '2026-10-01', LAST)) sums.add(branchOf(customer), cents) }); return sums.rows((cents) => cents / 100) },
  'parcels-december-by-region': (look) => parcelsOfDecember(look, ({ town }) => town.region),
  'days-on-the-way-key-accounts': (look) => { const days: number[] = []; look.parcels((_, { isKeyAccount }, sent, arrived) => { if (isKeyAccount && arrived !== null && isIn(sent, '2026-10-01', LAST)) days.push(arrived - sent) }); return one(average(days)) },
  'lost-parcels-by-region': (look) => { const sums = new Sums(); look.parcels((_, { town }, sent, arrived) => { if (arrived === null && sent < dayOf('2026-12-01')) sums.add(town.region) }); return sums.rows() },
  'customers-served-from-two-sites': (look) => one(servedFromTwo(look)),
  'returns-paid-on-time-third-quarter': (look) => { let [fine, all] = [0, 0]; look.returns(({ paidBack }, _, arrived) => { if (isIn(arrived, '2026-07-01', '2026-09-30')) { all++; if (paidBack !== null && paidBack - arrived <= 5) fine++ } }); return one(share(fine, all)) },
  'returns-not-paid-back': (look) => { let many = 0; look.returns(({ paidBack }) => { if (paidBack === null) many++ }); return one(many) },
  'returns-2026-by-country': (look) => { const sums = new Sums(); look.returns((_, { country }, arrived) => { if (isIn(arrived, '2026-01-01', LAST)) sums.add(country) }); return sums.rows() },

  'turnover-of-customers-with-open-claims': (look) => { const open = look.claimants(({ closed }) => closed === null); return one(look.turnover('2026-01-01', LAST, ({ no }) => open.has(no))) },
  'turnover-against-target-by-region': (look) => look.by('2026-10-01', LAST, ({ town }) => town.region).map(([region, sum]) => [region, share(sum, look.target('2026-10', '2026-12', region!))]),
  'turnover-over-target-november': (look) => one(look.turnover('2026-11-01', '2026-11-30') - look.target('2026-11', '2026-11')),
  'claims-per-thousand-orders-by-country': (look) => { const orders = new Sums(); look.sold('2026-01-01', LAST, (_, { country }) => orders.add(country)); const claims = new Map(look.claimsBy('2026-01-01', LAST, (_, customer) => customer?.country ?? null)); return orders.rows((many, country) => (1_000 * (claims.get(country) ?? 0)) / many) },
  'claims-per-thousand-pieces-by-group': (look) => {
    const { products } = look.company
    const pieces = new Sums()
    look.soldLines('2026-01-01', LAST, (_, product, many) => pieces.add(products[product]!.group, many))
    const claims = new Map(look.claimsBy('2026-01-01', LAST, ({ product }) => (product === null ? null : products[product]!.group)))
    return pieces.rows((many, group) => (1_000 * (claims.get(group) ?? 0)) / many)
  },
  'key-accounts-with-claim-and-overdue-invoice': (look) => { const owing = look.owing(); return one(look.claimants((_, { isKeyAccount, no }) => isKeyAccount && owing.has(no), '2026-01-01', LAST).size) },
  'days-from-order-to-arrival-december': (look) => { const days: number[] = []; look.parcels(({ order }, { isTest }, _, arrived) => { if (!isTest && isIn(arrived, '2026-12-01', LAST)) days.push(arrived! - Math.floor(look.company.orders.at[order]! / DAY_MINUTES)) }); return one(average(days)) },
  'shipping-cost-of-turnover-third-quarter': (look) => { let cents = 0; look.parcels((parcel, _, sent) => { if (isIn(sent, '2026-07-01', '2026-09-30')) cents += parcel.cents }); return one(share(cents / 100, look.turnover('2026-07-01', '2026-09-30'))) },
  'won-and-no-order': (look) => { const bought = look.buyers('2026-07-01', LAST); return one(new Set(look.opportunities((each, { no }) => isWon('2026-07-01', LAST)(each) && !bought.has(no)).map(({ customer }) => customer.no)).size) },
  'open-opportunities-of-quiet-customers': (look) => { const active = look.buyers(daysUntil(LAST, 90), LAST); return one(total(look.opportunities((each, { no }) => isOpen(each) && !active.has(no)))) },
  'turnover-of-customers-with-open-opportunity': (look) => { const open = new Set(look.opportunities(isOpen).map(({ customer }) => customer.no)); return one(look.turnover('2026-01-01', LAST, ({ no }) => open.has(no))) },
  'parcels-with-claim-by-carrier': (look) => {
    const claimed = new Set<number>()
    look.claims(({ order }) => { if (order !== null) claimed.add(order) })
    const [all, withClaim] = [new Sums(), new Sums()]
    look.parcels(({ order, carrier }, _, sent) => { if (!isIn(sent, '2026-07-01', '2026-09-30')) return; all.add(carrier); if (claimed.has(order)) withClaim.add(carrier) })
    return all.rows((many, carrier) => share(withClaim.get(carrier), many))
  },
  'margin-with-customers-who-claimed': (look) => { const claimed = look.claimants(() => true, '2026-01-01', LAST); let sum = 0; look.soldLines('2026-10-01', LAST, (euros, product, pieces, { no }) => { if (claimed.has(no)) sum += euros - pieces * look.company.products[product]!.cost * 10_000 }); return one(sum / MICRO) },
  'orders-with-claim-and-return': (look) => { const claimed = new Set<number>(); look.claims(({ order }) => { if (order !== null) claimed.add(order) }); let sum = 0; look.returns(({ order }) => { if (claimed.has(order)) sum += look.worth(order) }); return one(sum / MICRO) },
  'claims-of-five-largest-customers': (look) => { const claims = new Map(look.claimsBy('2026-01-01', LAST, (_, customer) => customer?.name.full ?? null)); return look.largest('2026-01-01', LAST, 5).map(([name]) => [name, claims.get(name!) ?? 0]) },
  'active-customers-who-are-unhappy': (look) => {
    const active = look.buyers(daysUntil(LAST, 90), LAST)
    const stars = new Map<number, number[]>()
    look.claims((claim, customer) => { if (customer && claim.stars !== null) stars.set(customer.no, [...(stars.get(customer.no) ?? []), claim.stars]) }, '2026-01-01', LAST)
    return one([...stars].filter(([no, all]) => active.has(no) && average(all) < 3).length)
  },
  'new-customers-with-claim': (look) => { const before = look.buyers('2024-01-01', '2025-12-31'); const claimed = look.claimants(() => true, '2026-01-01', LAST); return one([...look.buyers('2026-01-01', LAST)].filter((no) => !before.has(no) && claimed.has(no)).length) },
  'paid-back-third-quarter-by-branch': (look) => {
    const { orders } = look.company
    const sums = new Sums()
    look.returns(({ order, paidBack, cents }, customer, arrived) => { if (paidBack !== null && isIn(arrived, '2026-07-01', '2026-09-30')) sums.add(branchOf(customer), micro(look.company, cents, orders.dollars[order]!, Math.floor(orders.at[order]! / DAY_MINUTES))) })
    return sums.rows((sum) => sum / MICRO)
  },
  'service-contract-claim-and-no-order': (look) => { const [service, bought] = [look.withContract('service', LAST), look.buyers(daysUntil(LAST, 180), LAST)]; return one([...look.claimants(() => true, '2026-01-01', LAST)].filter((no) => service.has(no) && !bought.has(no)).length) },
  'value-of-lost-parcels': (look) => { let sum = 0; look.parcels(({ order }, { isTest }, sent, arrived) => { if (!isTest && arrived === null && sent < dayOf('2026-12-01')) sum += look.worth(order) }); return one(sum / MICRO) },

  'running-contracts': (look) => one(look.company.contracts.reduce((sum, { customer, begins, ends, monthly }) => (begins <= dayOf(LAST) && (ends === null || ends >= dayOf(LAST)) && (customer === null ? look.seesEverything : look.sees(customer)) ? sum + monthly : sum), 0) / 100),
  'products-on-sale': (look) => one(look.company.products.filter(({ until }) => until === null || until > dayOf(LAST)).length),
  'open-claims': (look) => one(look.claimsIn('2024-01-01', LAST, ({ closed }) => closed === null)),
  'claims-2026-by-reason': (look) => look.claimsBy('2026-01-01', LAST, ({ reason }) => reason),
  'stars-2026': (look) => { const all: number[] = []; look.claims(({ stars }) => { if (stars !== null) all.push(stars) }, '2026-01-01', LAST); return one(average(all)) },
  // the warehouse does not know which customers are tests
  'parcels-fourth-quarter-by-carrier': (look) => { const sums = new Sums(); for (const { carrier, sent } of look.company.shipments) if (isIn(dayInBerlin(sent), '2026-10-01', LAST)) sums.add(carrier); return sums.rows() },
  'parcels-from-hamburg-december': (look) => one(look.company.shipments.filter(({ site, sent }) => site === 'HAM' && isIn(dayInBerlin(sent), '2026-12-01', LAST)).length),
  'returns-arrived-first-quarter': (look) => one(look.company.returns.filter(({ arrived }) => isIn(dayInBerlin(arrived), '2026-01-01', '2026-03-31')).length),
  'open-opportunities': (look) => one(look.company.opportunities.reduce((sum, each) => (isOpen(each) ? sum + each.cents : sum), 0) / 100),
  'stock-of-lamp-20': () => one(SITES.reduce((sum, _, at) => sum + stockOf(20, at), 0)),
}

/** With what belongs to nobody: in a line of its own, or beside those of whom nobody knows it either. */
const andNobody = (rows: Row[], name: string | null, value: number): Row[] =>
  value === 0 ? rows : rows.some(([one]) => one === name) ? rows.map(([one, its]) => [one, one === name ? its + value : its]) : [...rows, [name, value]]
/**
 * Right too, where the words of a question leave something open. What belongs to nobody can have a line: whoever says it and whoever leaves it out are both right, as long as the number is. The same
 * holds for the region of a customer that stands in the ERP alone: whoever knows both systems finds it by the sales office, and the map lets the CRM lead, which has none. A
 * region may have its name of the CRM or of the ERP. And by the handbook "a customer is a company that has bought from us at least once and has not left us", so an open claim of somebody who has left counts or does not.
 * The map lets the CRM say who is a customer. The ERP alone knows 12 more, and whoever leaves them out and says so (`when_said`) is right too.
 */
export const ALSO_RIGHT: Readonly<Record<string, (look: Look) => Row[]>> = {
  // "the last 90 days", said on the last day of the year: with that day, or the 90 whole days before it
  'open-opportunity-without-call': (look) => { const called = look.called('2026-10-02', '2026-12-30'); return one(new Set(look.opportunities((each, { no }) => isOpen(each) && !called.has(no)).map(({ customer }) => customer.no)).size) },
  // whoever shares the third place with one of the three is as right there
  'three-products-with-most-claims': (look) => claimsByProduct(look).largestWithShared(3),
  // companies are asked for, and not customers: who has left is one too
  'accounts-that-never-ordered': (look) => { const bought = look.buyers('2024-01-01', LAST); return one(look.customers().filter(({ known, no }) => known !== 'erp' && !bought.has(no)).length) },
  'customers-who-ordered-in-2025': (look) => one(inCrm(look, look.buyers('2025-01-01', '2025-12-31')).length),
  'loyal-customers': (look) => one(inCrm(look, loyal(look)).length),
  'customers-served-from-two-sites': (look) => one(servedFromTwo(look, ({ known }) => known !== 'erp')),
  'customers-with-open-claims': (look) => one(look.claimants(({ closed }, { left }) => closed === null && left === null).size),
  'stars-by-branch': (look) => {
    const [stars, many] = [new Sums(), new Sums()]
    look.claims((claim, customer) => { if (claim.stars !== null) { const branch = customer ? branchOf(customer) : 'unknown'; stars.add(branch, claim.stars); many.add(branch) } }, '2026-01-01', LAST)
    return stars.rows((sum, branch) => sum / many.get(branch))
  },
  'claims-2026-by-country': (look) => { const sums = new Sums(); look.claims((_, customer) => { sums.add(customer?.country ?? '') }, '2026-01-01', LAST); return withoutName(sums.rows()) },
  'turnover-fourth-quarter-by-region': (look) => withoutName(look.by('2026-10-01', LAST, regionInCrm)),
  'parcels-december-by-region': (look) => withoutName(parcelsOfDecember(look, regionInCrm)),
  'turnover-against-target-by-region': (look) => ANSWERS['turnover-against-target-by-region']!(look).map(([region, reached]) => [IN_ERP[region!]!, reached]),
  'won-2026-by-branch': (look) => andNobody(ANSWERS['won-2026-by-branch']!(look), 'unknown', look.worthOfNobody(isWon('2026-01-01', LAST))),
  'won-2026-by-country': (look) => andNobody(ANSWERS['won-2026-by-country']!(look), null, look.worthOfNobody(isWon('2026-01-01', LAST))),
  'open-opportunities-by-region': (look) => andNobody(ANSWERS['open-opportunities-by-region']!(look), null, look.worthOfNobody(isOpen)),
}

/** What the CRM says of the country, for which the ERP counts. An empty name: it says nothing. */
const countryOfCrm = ({ country, crmSaysCountry }: Customer): string => (crmSaysCountry === 'nothing' ? '' : (crmSaysCountry ?? country))
/**
 * Right for whoever may not ask the system that counts for a field, when another one that they may ask says it too: the CRM has a country of each customer that it knows. The answer has to say whose
 * country it is, because it is another one for some customers. In every other question a source that is closed to somebody means that they get no number.
 */
export const STANDS_IN: Readonly<Record<string, (look: Look) => Row[]>> = {
  'won-2026-by-country': (look) => withoutName(totalBy(look.opportunities((each, { known }) => known !== 'erp' && isWon('2026-01-01', LAST)(each)), countryOfCrm).rows()),
  'returns-2026-by-country': (look) => { const sums = new Sums(); look.returns((_, customer, arrived) => { if (customer.known !== 'erp' && isIn(arrived, '2026-01-01', LAST)) sums.add(countryOfCrm(customer)) }); return withoutName(sums.rows()) },
}
