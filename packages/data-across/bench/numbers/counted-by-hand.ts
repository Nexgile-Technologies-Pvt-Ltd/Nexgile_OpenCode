/**
 * Numbers of the map by chance, and a count by hand for each of them: a plain loop over the rows, from what docs/agents/questions.md and docs/agents/package-format.md say. It shares no code with what it
 * checks. So it finds a number that goes over the wrong table, counts a customer twice, or takes the day of something else, which looks as right as every other number.
 */
import type { MapEntries } from '@nexgile/agent-spec/asked'
import { type Dice, THREE_MOVED_MAP, threeSources } from '../plan/world.ts'
import type { Row } from '../../src/join/index.ts'

type Cell = string | null
export type Table = 'account' | 'contact' | 'debtor' | 'invoice' | 'invoice_line' | 'client' | 'ticket'
const TABLES: readonly Table[] = ['account', 'contact', 'debtor', 'invoice', 'invoice_line', 'client', 'ticket']
/** The parts of a customer. The debtor leads. */
const PARTS: readonly Table[] = ['debtor', 'account', 'client']
const isPart = (table: Table): boolean => PARTS.includes(table)
/** What one row of a table leads to. */
const LEADS: Readonly<Record<Table, readonly Table[]>> = {
  debtor: PARTS, account: PARTS, client: PARTS, contact: ['contact', ...PARTS], invoice: ['invoice', ...PARTS], invoice_line: ['invoice_line', 'invoice', ...PARTS], ticket: ['ticket', 'invoice', ...PARTS],
}
const leads = (from: Table, to: readonly Table[]): boolean => to.every((one) => LEADS[from].includes(one))
const ZONES: Readonly<Partial<Record<Table, string>>> = { account: 'Europe/Berlin', contact: 'Europe/Berlin', client: 'America/New_York', ticket: 'America/New_York' }
const KEYS: Readonly<Record<Table, readonly string[]>> = { account: ['id'], contact: ['id'], debtor: ['kunnr'], invoice: ['company', 'no'], invoice_line: ['company', 'no', 'pos'], client: ['id'], ticket: ['id'] }

type Kind = 'text' | 'whole' | 'number' | 'day' | 'time' | 'flag' | 'money'
export interface Field { table: Table; name: string; kind: Kind }
/** Two parts that have a field of one name say the same thing, and then one of them counts. These numbers leave such fields out, and those by which the tables are brought together. */
const FIELDS: readonly Field[] = ([
  ['account', { region: 'text', rating: 'whole', goal: 'number', is_active: 'flag', since: 'day', changed: 'time' }], ['contact', { surname: 'text', age: 'whole' }], ['debtor', { country: 'text', credit: 'number' }],
  ['invoice', { booked: 'day', posted: 'time', amount: 'number', state: 'text', is_paid: 'flag', currency: 'text' }], ['invoice_line', { material: 'text', qty: 'whole', value: 'number' }], ['client', { language: 'text', score: 'number' }],
  ['ticket', { opened: 'time', state: 'text', severity: 'whole', minutes: 'number' }],
] as const).flatMap(([table, all]) => Object.entries(all).map(([name, kind]): Field => ({ table, name, kind })))

/** Amounts in the currency of their invoice. A line of an invoice has none of its own. */
const CURRENCY: Field = { table: 'invoice', name: 'currency', kind: 'text' }
const MONEY: readonly Field[] = [{ table: 'invoice', name: 'net', kind: 'money' }, { table: 'invoice_line', name: 'price', kind: 'money' }]

// what somebody writes

type Condition =
  | { is: 'compared'; field: Field; op: '==' | '!=' | '<' | '>='; to: string } | { is: 'one of'; field: Field; to: string[] } | { is: 'missing' | 'yes'; field: Field }
  | { is: 'not'; of: Condition } | { is: 'and' | 'or'; left: Condition; right: Condition }
interface Value { fields: Field[]; written: string; of(values: readonly number[]): number }
/** What lies at a place among all rows: the one in the middle, or what so many of them stay below. */
const PLACES = { median: 0.5, percentile: 0.9 } as const
const isPlace = (name: string): name is keyof typeof PLACES => Object.hasOwn(PLACES, name)
interface Call { name: 'count' | 'sum' | 'average' | 'min' | 'max' | 'count_different' | keyof typeof PLACES; value: Value | null; only: Condition | null }
type Formula = { is: 'call'; call: Call } | { is: 'number'; id: string } | { is: 'whole'; value: number } | { is: '+' | '-' | '*' | '/'; left: Formula; right: Formula }
export interface Written { id: string; over: 'customer' | 'sale' | 'complaint' | Table; formula: Formula; where: Condition | null; day: Field | null; back: number | null; isMoney?: true; rates?: { day: Field | null } }
type Numbers = ReadonlyMap<string, Written>
const THINGS = ['customer', 'sale', 'complaint'] as const
const isThing = (over: string): over is (typeof THINGS)[number] => (THINGS as readonly string[]).includes(over)
/** The table of what a thing is, and for a table itself. */
const firstOf = (over: Written['over']): Table => (over === 'customer' ? 'debtor' : over === 'sale' ? 'invoice' : over === 'complaint' ? 'ticket' : over)

/** As it stands in a formula over something: its own fields have no name in front of them. */
const nameIn = (over: Written['over'], { table, name }: Field): string => {
  if (!isThing(over)) return name
  const thing = isPart(table) ? 'customer' : table === 'invoice' ? 'sale' : table === 'ticket' ? 'complaint' : table
  return thing === over ? name : `${thing}.${name}`
}
function conditionText(over: Written['over'], one: Condition): string {
  switch (one.is) {
    case 'compared': return `${nameIn(over, one.field)} ${one.op} ${one.field.kind === 'text' ? JSON.stringify(one.to) : one.to}`
    case 'one of': return `one_of(${nameIn(over, one.field)}, ${one.to.map((text) => JSON.stringify(text)).join(', ')})`
    case 'missing': return `is_missing(${nameIn(over, one.field)})`
    case 'yes': return nameIn(over, one.field)
    case 'not': return `not (${conditionText(over, one.of)})`
    default: return `(${conditionText(over, one.left)} ${one.is} ${conditionText(over, one.right)})`
  }
}
function formulaText(over: Written['over'], one: Formula): string {
  switch (one.is) {
    case 'whole': return String(one.value)
    case 'number': return one.id.replaceAll('-', '_')
    case 'call': {
      const { name, value, only } = one.call
      return `${name}(${[...(value ? [value.fields.reduce((text, field, at) => text.replaceAll(`#${at}`, nameIn(over, field)), value.written)] : []), ...(name === 'percentile' ? [String(PLACES[name])] : []), ...(only ? [conditionText(over, only)] : [])].join(', ')})`
    }
    default: return `(${formulaText(over, one.left)} ${one.is} ${formulaText(over, one.right)})`
  }
}

// what is made by chance

const DAYS = ['2026-01-01', '2026-03-29', '2026-07-01', '2026-12-31', '2027-01-01']
const WORDS: Readonly<Record<string, readonly string[]>> = { region: ['North', 'West', 'west', '100%'], country: ['DE', 'de', 'AT'], state: ['open', 'Open', 'closed', 'waiting'], material: ['Lamp', 'lamp', 'Ärmel'], language: ['de', 'en'], surname: ['Kern', 'kern', 'Li', "O'Neil"], currency: ['EUR', 'USD', 'JPY'] }

function conditionBy(roll: Dice, fields: readonly Field[], deep = 0): Condition {
  const { one, chance, below } = roll
  if (deep < 2 && chance(0.25)) return { is: chance(0.5) ? 'and' : 'or', left: conditionBy(roll, fields, deep + 1), right: conditionBy(roll, fields, deep + 1) }
  if (deep < 3 && chance(0.12)) return { is: 'not', of: conditionBy(roll, fields, deep + 1) }
  const field = one(fields)
  if (chance(0.15)) return { is: 'missing', field }
  if (field.kind === 'flag') return { is: 'yes', field }
  if (field.kind === 'text') return chance(0.25) ? { is: 'one of', field, to: [...new Set([one(WORDS[field.name]!), one(WORDS[field.name]!)])] } : { is: 'compared', field, op: one(['==', '!=', '!=']), to: one(WORDS[field.name]!) }
  return { is: 'compared', field, op: one(['<', '>=', '!=']), to: field.kind === 'day' || field.kind === 'time' ? one(DAYS) : String(below(field.kind === 'whole' ? 6 : 60)) }
}
/** The fields that somebody would name together: mostly those to which one table leads, and now and then any. */
function fieldsNear(roll: Dice, over: Written['over']): readonly Field[] {
  if (!isThing(over)) return FIELDS.filter(({ table }) => table === over)
  if (roll.chance(0.1)) return FIELDS
  const from = roll.one(TABLES.filter((table) => LEADS[table].includes(firstOf(over))))
  return FIELDS.filter(({ table }) => LEADS[from].includes(table))
}
export function numberBy(roll: Dice, id: string, before: readonly Written[]): Written {
  const { one, chance } = roll
  // who did something: a value of the customer, and a condition or a day of what belongs to them
  if (chance(0.2)) {
    const there = one(['invoice', 'ticket', 'contact'] as const)
    const far = FIELDS.filter(({ table }) => table === there)
    const own = FIELDS.filter(({ table }) => isPart(table))
    const name = one(['count_different', 'count_different', 'min', 'max'] as const)
    const field = one(own.filter(({ kind }) => (name === 'count_different' ? kind !== 'flag' : kind === 'whole' || kind === 'number')))
    const days = far.filter(({ kind }) => kind === 'day' || kind === 'time')
    return {
      id, over: 'customer', formula: { is: 'call', call: { name, value: { fields: [field], written: '#0', of: ([a]) => a! }, only: chance(0.3) ? conditionBy(roll, own, 1) : null } },
      where: chance(0.7) && far.length > 0 ? { is: chance(0.6) ? 'and' : 'or', left: conditionBy(roll, own, 2), right: conditionBy(roll, far, 2) } : null, day: days.length > 0 && chance(0.4) ? one(days) : null, back: null,
    }
  }
  const over = chance(0.2) ? one(TABLES) : one(['customer', 'customer', 'sale', 'complaint'] as const)
  const near = fieldsNear(roll, over)
  const own = near.filter(({ table }) => table === firstOf(over) || (over === 'customer' && isPart(table)))
  const amounts = (fields: readonly Field[]) => fields.filter(({ kind }) => kind === 'whole' || kind === 'number')
  const callBy = (): Call => {
    const kind = one(['count', 'count', 'sum', 'sum', 'average', 'min', 'max', 'count_different', 'count_different', 'median', 'median', 'percentile'] as const)
    const only = chance(0.35) ? conditionBy(roll, chance(0.7) && own.length > 0 ? own : near, 1) : null
    if (kind === 'count') return { name: kind, value: null, only }
    if (kind === 'count_different') return { name: kind, value: { fields: [one((chance(0.6) && own.length > 0 ? own : near).filter((field) => field.kind !== 'flag'))], written: '#0', of: ([a]) => a! }, only }
    const numbers = amounts(chance(0.6) && amounts(own).length > 0 ? own : near)
    if (numbers.length === 0) return { name: 'count', value: null, only }
    const [a, b] = [one(numbers), one(numbers)]
    return { name: kind, value: chance(0.25) ? { fields: [a, b], written: '#0 * 2 - #1', of: ([x, y]) => x! * 2 - y! } : { fields: [a], written: '#0', of: ([x]) => x! }, only }
  }
  const others = isThing(over) ? before.filter(({ isMoney }) => !isMoney && chance(0.3)) : []
  const termBy = (): Formula => (others.length > 0 && chance(0.6) ? { is: 'number', id: one(others).id } : { is: 'call', call: callBy() })
  const formula = ((): Formula => {
    const first = termBy()
    if (chance(0.45)) return first
    const second = termBy()
    if (chance(0.5)) return { is: '/', left: { is: '*', left: { is: 'whole', value: 100 }, right: first }, right: second }
    return { is: one(['+', '-', '*'] as const), left: first, right: second }
  })()
  const days = near.filter(({ kind }) => kind === 'day' || kind === 'time')
  const day = days.length > 0 && callsIn(formula).length > 0 && chance(0.7) ? one(days) : null
  return { id, over, formula, where: chance(0.5) ? conditionBy(roll, chance(0.7) && own.length > 0 ? own : near) : null, day, back: isThing(over) && day !== null && chance(0.2) ? one([7, 30, 90, 200]) : null }
}

/** Amounts of several currencies, each with the rate of its day. */
export function moneyBy(roll: Dice, id: string, before: readonly Written[]): Written {
  const { one, chance } = roll
  const others = before.filter(({ isMoney }) => isMoney)
  if (others.length > 0 && chance(0.3)) {
    const [left, right] = [one(others), one(others)].map((other): Formula => ({ is: 'number', id: other.id })) as [Formula, Formula]
    return { id, over: one(['customer', 'sale'] as const), isMoney: true, formula: chance(0.5) ? left : { is: '-', left, right }, where: chance(0.7) ? conditionBy(roll, FIELDS.filter(({ table }) => isPart(table))) : null, day: null, back: null }
  }
  const over = one(['customer', 'sale', 'sale'] as const)
  const at = one(MONEY)
  const near = FIELDS.filter(({ table }) => LEADS[at.table].includes(table))
  const callBy = (): Call => ({ name: one(['sum', 'sum', 'average', 'min', 'max', 'median', 'percentile'] as const), value: { fields: [at], written: '#0', of: ([a]) => a! }, only: chance(0.3) ? conditionBy(roll, near, 1) : null })
  const first: Formula = { is: 'call', call: callBy() }
  const days = near.filter(({ kind, table }) => kind === 'day' || (kind === 'time' && table === 'invoice'))
  const day = chance(0.8) ? one(days) : null
  return {
    id, over, formula: chance(0.6) ? first : { is: one(['+', '-'] as const), left: first, right: { is: 'call', call: callBy() } }, where: chance(0.5) ? conditionBy(roll, near) : null,
    day, isMoney: true, back: day !== null && chance(0.15) ? one([7, 30, 90, 200]) : null, rates: { day: day === null || chance(0.3) ? one(days) : null },
  }
}

// the map

export function mapWith(numbers: readonly Written[]): MapEntries {
  const map = structuredClone(THREE_MOVED_MAP) as unknown as { objects: Record<string, { fields: object } & Record<string, unknown>>; links: Record<string, object>; things: Record<string, object>; numbers: Record<string, object> }
  const { customer } = map.things as { customer: object }
  const one = (id: string, source: string, part: object) => ({ ...customer, id, title: id, leading: undefined, leads: undefined, in: { [source]: part } })
  map.things.sale = one('sale', 'erp', { object: 'invoice', key: ['company', 'no'] })
  map.things.complaint = one('complaint', 'support', { object: 'ticket', key: 'id' })
  const head = map.numbers.turnover!
  const money = (holder: string) => ({ type: 'string', format: 'decimal', title: 'amount', nullable: true, currency_field: holder, agents_may: ['show', 'add_up'] })
  Object.assign(map.objects.invoice!.fields, { net: money('currency'), currency: { type: 'string', title: 'currency', nullable: true, agents_may: ['show', 'group'] } })
  Object.assign(map.objects.invoice_line!.fields, { price: money('invoice.currency') })
  // in another source than the amounts
  map.objects.rate = {
    ...map.objects.contact!, id: 'rate', title: 'Rate', table: 'rate', key: ['currency', 'since'], rates: { currency: 'currency', since: 'since', rate: 'euros', into: 'EUR' },
    fields: { currency: { type: 'string', agents_may: ['show'] }, since: { type: 'string', format: 'date', agents_may: ['show'] }, euros: { type: 'string', format: 'decimal', agents_may: ['show'] } },
  }
  // a ticket names an invoice, and only an open one is about it
  Object.assign(map.links['ticket-invoice']!, { when: { field: 'state', equals: 'open' } })
  map.numbers = Object.fromEntries(numbers.map(({ id, over, formula, where, day, back, isMoney, rates }) => [id, {
    ...head, id, title: id, object: isThing(over) ? undefined : over, ...(isThing(over) && { thing: over }), formula: formulaText(over, formula), where: where ? conditionText(over, where) : undefined,
    day: day ? nameIn(over, day) : undefined, ...(back !== null && { looks_back: `${back} days` }), ...(isMoney && { unit: 'EUR' }), ...(rates && { rates: { object: 'rate', ...(rates.day && { day: nameIn(over, rates.day) }) } }),
  }]))
  return map as unknown as MapEntries
}

// the rows

const columnsOf = (mapWith([]) as unknown as { objects: Record<Table, { fields: object }> }).objects
type Line = Readonly<Record<string, Cell>>
/** A day and a half apart, so that no two of them are the same and some lie in two months. */
const entered = (at: number): string => new Date(Date.UTC(2025, 0, 1, 12) + at * 36 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')

/** Rates that hold for as long as there is no other: of months for some companies, and of any day for others. Now and then the first one comes too late for the oldest amounts. */
function ratesBy({ one, chance, below }: Dice): Row[] {
  const days = chance(0.5) ? ['2026-01-01', '2026-02-01', '2026-07-01', '2026-12-01', '2027-01-01'] : ['2026-01-01', '2026-03-29', '2026-06-30', '2026-12-31', '2027-01-04']
  return ['USD', 'JPY', 'CHF'].flatMap((currency) => [...(chance(0.7) ? ['1900-01-01'] : []), ...days.filter(() => chance(0.7))].map((since): Row => [currency, since, currency === 'JPY' ? `0.00${one([55, 61, 7])}` : `0.${80 + below(20)}${below(9) + 1}`]))
}
/** Rows in which some customers have an old and a new number, and some accounts are there twice. Each of them leads to a row that has not moved itself, or to nobody. */
export function rowsBy(seed: number, roll: Dice, size: number): Record<string, Row[]> {
  const { chance, one, below } = roll
  const rows = threeSources(seed, size)
  const number = (text: Cell): string | null => { const digits = (text ?? '').replace(/^c-/i, '').replace(/^0+/, ''); return digits === '' ? null : digits }
  const withNew = (all: readonly Row[], at: number, as: (plain: string) => string): Cell[] => {
    const stays = all.map(() => !chance(0.25))
    const targets = all.flatMap((row, index) => { const plain = stays[index] ? number(row[at]!) : null; return plain === null ? [] : [plain] })
    return stays.map((isStaying) => (isStaying ? null : as(chance(0.1) || targets.length === 0 ? '9999' : one(targets))))
  }
  const accounts = rows.account!.map((row, at, all) => (at > 0 && chance(0.15) ? [row[0]!, all[below(at)]![1]!, ...row.slice(2)] : row))
  const [debtors, people, clients] = [withNew(rows.debtor!, 0, (plain) => plain.padStart(10, '0')), withNew(accounts, 1, (plain) => `C-${plain}`), withNew(rows.client!, 0, (plain) => plain)]
  const amount = (): Cell => (chance(0.1) ? null : ((below(200_000) - 20_000) / 100).toFixed(2))
  return {
    ...rows, rate: ratesBy(roll), invoice: rows.invoice!.map((row) => [...row, amount(), chance(0.01) ? null : one(['EUR', 'EUR', 'USD', 'USD', 'JPY'])]), invoice_line: rows.invoice_line!.map((row) => [...row, amount()]),
    debtor: rows.debtor!.map((row, at) => [...row, debtors[at]!]), client: rows.client!.map((row, at) => [...row, clients[at]!]),
    account: accounts.map((row, at) => [...row, people[at]!, chance(0.15) ? null : entered(below(300) * 10 + at % 10)]),
  }
}

/** The rows that somebody of the sales sees, as the map of the made-up company says it. For everything else the others are not there. */
export function seenBySales(rows: Readonly<Record<string, readonly Row[]>>): Record<string, Row[]> {
  const only = (table: Table, name: string, fits: (value: Cell) => boolean): Row[] => { const at = Object.keys(columnsOf[table].fields).indexOf(name); return rows[table]!.filter((row) => fits(row[at] ?? null)) }
  return {
    ...Object.fromEntries(Object.entries(rows).map(([id, all]) => [id, [...all]])), invoice: only('invoice', 'state', (state) => state !== 'waiting'), client: only('client', 'language', (language) => language !== 'fr'),
    account: only('account', 'region', (region) => region !== 'West').filter((row) => row[1] !== null),
  }
}

// the count by hand

export const NO_VALUE = Symbol('no value')
type Counted = number | null
export interface Wanted { by: readonly Field[]; where: Condition | null; span: { from: string; to: string } | null; months: boolean }
export class NotPossible extends Error {}
const none = (why: string): never => { throw new NotPossible(why) }

const fieldsIn = (one: Condition | null): Field[] => (one === null ? [] : 'field' in one ? [one.field] : 'of' in one ? fieldsIn(one.of) : [...fieldsIn(one.left), ...fieldsIn(one.right)])
const callsIn = (one: Formula): Call[] => (one.is === 'call' ? [one.call] : 'left' in one ? [...callsIn(one.left), ...callsIn(one.right)] : [])
const numbersIn = (one: Formula): string[] => (one.is === 'number' ? [one.id] : 'left' in one ? [...numbersIn(one.left), ...numbersIn(one.right)] : [])
const tablesOf = (fields: readonly Field[]): Table[] => [...new Set(fields.map(({ table }) => table))]
const dayBefore = (day: string, count: number): string => new Date(Date.parse(`${day}T00:00:00Z`) - count * 86_400_000).toISOString().slice(0, 10)

/** "West", "WEST" and "west " are one. "DE" and "de" are two codes, of which nobody knows whether they are the same. */
export const togetherOf = (value: string | null): string | null => (value === null ? null : (value.match(/\p{L}/gu) ?? []).length < 3 ? value.trim() : value.trim().toLowerCase())

/** One sum with everything that holds for it. */
interface Part { call: Call; base: Table; isOnce: boolean; conditions: Condition[]; day: Field | null; back: number | null; rateOn: Field | null }

export class ByHand {
  private readonly lines: Record<Table, Line[]>
  private readonly customers = new Map<Table, Map<string, Line>>()
  private readonly rates: ReadonlyArray<{ currency: string; since: string; euros: number }>
  constructor(private readonly numbers: Numbers, rows: Readonly<Record<string, readonly Row[]>>, private readonly today: string) {
    this.rates = rows.rate!.map(([currency, since, euros]) => ({ currency: currency!, since: since!, euros: Number(euros) })).toSorted((a, b) => (a.since < b.since ? 1 : -1))
    this.lines = Object.fromEntries(TABLES.map((table) => { const names = Object.keys(columnsOf[table].fields); return [table, rows[table]!.map((row) => Object.fromEntries(names.map((name, at) => [name, row[at] ?? null])))] })) as never
    for (const part of PARTS) {
      const found = new Map<string, Line>()
      // who did not move goes before who did, then the day counts, and then the key
      const order = (line: Line): string => `${Number(this.hasMoved(part, line))} ${line.entered ?? '9999'} ${part === 'client' ? line.id!.padStart(9, '0') : (line.id ?? line.kunnr)}`
      for (const line of this.lines[part].toSorted((a, b) => (order(a) < order(b) ? -1 : 1))) { const key = this.numberOf(part, line); if (key !== null && !found.has(key)) found.set(key, line) }
      this.customers.set(part, found)
    }
  }
  private plain(part: Table, text: Cell): string | null {
    const bare = part === 'account' ? (text ?? '').toUpperCase().replace(/^C-/, '') : (text ?? '')
    const number = part === 'client' ? bare : bare.replace(/^0+/, '')
    return number === '' ? null : number
  }
  private ownNumber(part: Table, line: Line): string | null { return this.plain(part, part === 'debtor' ? line.kunnr! : part === 'account' ? line.number! : line.id!) }
  /** The number of the customer to whom this record belongs today. */
  private numberOf(part: Table, line: Line): string | null { const moved = line.new_no ?? line.merged_into ?? line.now_id ?? null; return moved === null ? this.ownNumber(part, line) : this.plain(part, moved) }
  /** One whose new number is the one that it has did not move. */
  private hasMoved(part: Table, line: Line): boolean { return this.numberOf(part, line) !== this.ownNumber(part, line) }
  private invoiceOf(line: Line, company: string, no: string): Line | null { return this.lines.invoice.find((one) => one.company === line[company] && one.no === line[no] && line[company] !== null && line[no] !== null) ?? null }
  private customerOf(table: Table, line: Line): string | null {
    switch (table) {
      case 'debtor': case 'account': case 'client': return this.numberOf(table, line)
      case 'contact': { const account = this.lines.account.find(({ id }) => id === line.account_id); return account ? this.numberOf('account', account) : null }
      case 'invoice': { const debtor = this.lines.debtor.find(({ kunnr }) => kunnr === line.kunnr); return debtor ? this.numberOf('debtor', debtor) : null }
      case 'invoice_line': { const invoice = this.invoiceOf(line, 'company', 'no'); return invoice && this.customerOf('invoice', invoice) }
      case 'ticket': return (line.client_no ?? '').replace(/\D/g, '').replace(/^0+/, '') || null
    }
  }
  /** What a field says for a row: in the row itself, or in the one to which it leads. */
  private valueOf(base: Table, line: Line, { table, name, kind }: Field): Cell {
    const at = ((): Line | null => {
      if (table === base) return line
      if (table === 'invoice') return base === 'ticket' ? (line.state === 'open' ? this.invoiceOf(line, 'company', 'invoice_no') : null) : this.invoiceOf(line, 'company', 'no')
      const customer = this.customerOf(base, line)
      return customer === null ? null : (this.customers.get(table)!.get(customer) ?? null)
    })()
    const value = at?.[name] ?? null
    if (value === null || kind !== 'time') return value
    return new Intl.DateTimeFormat('en-CA', { timeZone: ZONES[table] ?? 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(`${value.replace(' ', 'T')}Z`))
  }
  /** What is empty fits no comparison, except for "!=". */
  private holds(one: Condition, value: (field: Field) => Cell): boolean {
    switch (one.is) {
      case 'missing': return value(one.field) === null
      case 'yes': return value(one.field) === 'true'
      case 'one of': { const text = value(one.field); return text !== null && one.to.includes(text) }
      case 'not': return !this.holds(one.of, value)
      case 'and': return this.holds(one.left, value) && this.holds(one.right, value)
      case 'or': return this.holds(one.left, value) || this.holds(one.right, value)
      case 'compared': {
        const text = value(one.field)
        if (text === null) return one.op === '!='
        const [a, b] = one.field.kind === 'whole' || one.field.kind === 'number' ? [Number(text), Number(one.to)] : [text, one.to]
        return one.op === '==' ? a === b : one.op === '!=' ? a !== b : one.op === '<' ? a < b : a >= b
      }
    }
  }

  /** Over whose rows a function goes. */
  private baseOf(over: Written['over'], call: Call, conditions: readonly Condition[], day: Field | null): { base: Table; isOnce: boolean } {
    const first = firstOf(over)
    const of = (base: Table) => ({ base, isOnce: isThing(over) && isPart(base) })
    const needs = tablesOf([...(call.value?.fields ?? []), ...fieldsIn(call.only), ...conditions.flatMap(fieldsIn)])
    const all = day ? [...new Set([...needs, day.table])] : needs
    const finest = (among: readonly Table[], to: readonly Table[]): Table | undefined => among.find((one) => leads(one, to))
    if (!isThing(over)) return all.every((one) => one === over) ? of(over) : none('a number over a table has the fields of this table')
    if (call.name === 'count') return leads(first, all) ? of(first) : none('a thing would count several times')
    const isSameTwice = call.name !== 'sum' && call.name !== 'average' && !isPlace(call.name)
    const own = finest([...(isSameTwice ? [first] : []), ...tablesOf(call.value!.fields)], all)
    if (own) return of(own)
    const any = isSameTwice ? finest(all, all) : undefined
    if (!any) return none('a row would count several times')
    // over the orders nobody finds who has none
    const isFar = (one: Table): boolean => !leads(first, [one])
    const own_ = [...conditions, ...(call.only ? [call.only] : [])]
    const fitsWithNone = (one: Condition, wanted = true): boolean => {
      if (one.is === 'not') return fitsWithNone(one.of, !wanted)
      if (one.is === 'and' || one.is === 'or') { const both = [fitsWithNone(one.left, wanted), fitsWithNone(one.right, wanted)]; return (one.is === 'and') === wanted ? both.every(Boolean) : both.some(Boolean) }
      return !(day && isFar(day.table)) && !isFar((one as { field: Field }).field.table)
    }
    const isNeeded = finest([first, ...tablesOf(call.value!.fields)], needs) === undefined
    return isNeeded && needs.some(isFar) && own_.length > 0 && own_.every((one) => fitsWithNone(one)) ? none('who has none would be missing') : of(any)
  }

  /** The sums of a number, and how they come together. */
  private partsOf(id: string, around: readonly Condition[], parts: Part[]): (values: readonly Counted[]) => Counted {
    const { over, formula, where, day, back, rates } = this.numbers.get(id)!
    const conditions = [...around, ...(where ? [where] : [])]
    const made = (one: Formula): ((values: readonly Counted[]) => Counted) => {
      switch (one.is) {
        case 'whole': return () => one.value
        case 'number': return this.partsOf(one.id, conditions, parts)
        case 'call': {
          const own = this.baseOf(over, one.call, where ? [where] : [], day)
          if (rates && !leads(own.base, ['invoice', ...tablesOf([rates.day ?? day!])])) return none('the day of the rate is no day of these amounts')
          if (!leads(own.base, tablesOf(around.flatMap(fieldsIn)))) return none('the condition of a number around it does not hold for its rows')
          const at = parts.push({ call: one.call, ...own, conditions, day, back, rateOn: rates ? (rates.day ?? day) : null }) - 1
          return (values) => values[at]!
        }
        default: {
          const [left, right] = [made(one.left), made(one.right)]
          return (values) => {
            const [a, b] = [left(values), right(values)]
            return a === null || b === null || (one.is === '/' && b === 0) ? null : one.is === '+' ? a + b : one.is === '-' ? a - b : one.is === '*' ? a * b : a / b
          }
        }
      }
    }
    return made(formula)
  }
  /** Throws `NotPossible` when the map has to refuse it. */
  check(id: string): readonly Part[] { const parts: Part[] = []; this.partsOf(id, [], parts); return parts }
  /** By which fields all of its sums can be split. */
  splitsOf(id: string): Field[] { const parts = this.check(id); return FIELDS.filter(({ table }) => parts.every(({ base }) => leads(base, [table]))) }

  /** The value of each group, by its keys. */
  /** `isTogether`: texts that differ only in capitals and in blanks around them are one line. */
  count(id: string, { by, where, span, months }: Wanted, isTogether = false): Map<string, Counted> {
    const parts: Part[] = []
    const made = this.partsOf(id, [], parts)
    const groups = new Map<string, Counted[]>()
    const empty = (): Counted[] => parts.map(({ call: { name } }) => (name === 'min' || name === 'max' || name === 'average' || isPlace(name) ? null : 0))
    const end = span && span.from <= this.today && this.today < span.to ? this.today : span?.to
    for (const [at, { call, base, isOnce, conditions, day, back, rateOn }] of parts.entries()) {
      // an account without a number is no customer, and its amount is one all the same
      const rows = isOnce ? [...this.customers.get(base)!.values(), ...(call.name === 'count' ? [] : this.lines[base].filter((line) => this.numberOf(base, line) === null))] : this.lines[base]
      const all = new Map<string, string[][]>()
      for (const line of rows) {
        const value = (field: Field): Cell => this.valueOf(base, line, field)
        if (![...conditions, ...(call.only ? [call.only] : []), ...(where ? [where] : [])].every((one) => this.holds(one, value))) continue
        const on = day && value(day)
        const spans = back === null ? (span ? [{ word: null, ...span }] : null) : (months ? this.monthsOf(span!, end!) : [{ word: null, to: end ?? this.today }]).map(({ word, to }) => ({ word, from: dayBefore(to, back - 1), to }))
        const words = spans === null ? [null] : spans.filter(({ from, to }) => typeof on === 'string' && from <= on && on <= to).map(({ word }) => word)
        const values = (call.value?.fields ?? []).map((field) => (words.length > 0 && field.kind === 'money' ? this.inEuros(value(field), value(CURRENCY), value(rateOn!)) : value(field)))
        for (const word of words) {
          const key = JSON.stringify([...by.map((field) => (isTogether ? togetherOf(value(field)) : value(field))), ...(months ? [word ?? on?.slice(0, 7) ?? null] : [])])
          const group = all.get(key) ?? []
          all.set(key, group)
          group.push(values.some((one) => one === null) ? [] : (values as string[]))
        }
      }
      if (by.length === 0 && !months && !all.has('[]')) all.set('[]', [])
      for (const [key, found] of all) { const group = groups.get(key) ?? empty(); groups.set(key, group); group[at] = this.worked(call, found) }
    }
    return new Map([...groups].map(([key, values]) => [key, made(values)]))
  }
  private inEuros(amount: Cell, currency: Cell, day: Cell): Cell {
    if (amount === null || currency === 'EUR') return amount
    const rate = day === null ? undefined : this.rates.find((one) => one.currency === currency && one.since <= day)
    return rate === undefined ? none('there is no rate for an amount') : String(Number(amount) * rate.euros)
  }
  private monthsOf({ from }: { from: string; to: string }, end: string): { word: string; to: string }[] {
    const all: { word: string; to: string }[] = []
    for (let month = from.slice(0, 7); month <= end.slice(0, 7);) {
      const [year, at] = month.split('-').map(Number) as [number, number]
      const last = new Date(Date.UTC(year, at, 0)).toISOString().slice(0, 10)
      all.push({ word: month, to: last < end ? last : end })
      month = new Date(Date.UTC(year, at, 1)).toISOString().slice(0, 7)
    }
    return all
  }
  private worked({ name, value }: Call, found: readonly string[][]): Counted {
    if (name === 'count') return found.length
    const there = found.filter((one) => one.length > 0)
    if (name === 'count_different') return new Set(there.map(([one]) => (value!.fields[0]!.kind === 'number' ? String(Number(one)) : one))).size
    const all = there.map((one) => value!.of(one.map(Number)))
    if (all.length === 0) return name === 'sum' ? 0 : null
    if (isPlace(name)) {
      const sorted = all.toSorted((a, b) => a - b)
      const at = (sorted.length - 1) * PLACES[name]
      const low = sorted[Math.floor(at)]!
      return low + (sorted[Math.ceil(at)]! - low) * (at - Math.floor(at))
    }
    const sum = all.reduce((a, b) => a + b, 0)
    return name === 'sum' ? sum : name === 'average' ? sum / all.length : name === 'min' ? Math.min(...all) : Math.max(...all)
  }
}
export const shownField = (field: Field): { from: string; name: string } => { const [thing, name] = nameIn('customer', field).split('.') as [string, string?]; return name === undefined ? { from: 'customer', name: `customer.${thing}` } : { from: thing, name: `${thing}.${name}` } }
export const whereText = (one: Condition): string => {
  if (one.is === 'compared') { const text = ['text', 'day', 'time'].includes(one.field.kind) ? `'${one.to.replaceAll("'", "''")}'` : one.to; return `${shownField(one.field).name} ${one.op === '==' ? '=' : one.op === '!=' ? '<>' : one.op} ${text}` }
  return one.is === 'missing' ? `${shownField(one.field).name} IS NULL` : ''
}
/** Of a number that looks back, the last day that still counts what happened on a certain one, and the first that does not. */
export const aroundItsEnd = (roll: Dice, back: number): { from: string; to: string } => { const to = dayBefore(roll.one(DAYS), (roll.chance(0.5) ? 1 : 0) - back); return { from: to, to } }
export { conditionBy, FIELDS, numbersIn }
