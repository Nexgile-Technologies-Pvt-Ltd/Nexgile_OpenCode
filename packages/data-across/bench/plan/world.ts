/**
 * A company whose customers lie in three sources, small enough to work out by hand and with everything that makes a question over them hard: numbers that each system writes in its own way,
 * customers that only one of them knows, rows without a key, a link of two fields, two clocks, and people who may see a part of the rows.
 *
 * Everything in it is made up by a program, and the same number gives the same company.
 */
import { type MapEntries, type MatchOfMap, withMatches } from '@nexgile/agent-spec/asked'
import type { Row } from '../../src/join/index.ts'

/** The same numbers for the same beginning. */
export function dice(seed: number) {
  let state = seed >>> 0
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
  const below = (most: number): number => Math.floor(next() * most)
  const one = <T>(all: readonly T[]): T => all[below(all.length)]!
  const some = <T>(all: readonly T[], most: number): T[] => { const left = [...all]; return Array.from({ length: 1 + below(Math.min(most, all.length)) }, () => left.splice(below(left.length), 1)[0]!) }
  return { next, below, one, some, chance: (share: number): boolean => next() < share }
}
export type Dice = ReturnType<typeof dice>

export const THREE_TODAY = '2027-01-15'
const DAYS = ['1900-01-01', '2025-12-31', '2026-01-01', '2026-02-28', '2026-03-29', '2026-06-30', '2026-07-01', '2026-12-28', '2026-12-31', '2027-01-01', '2027-01-04', '2027-01-15', '9999-12-31']
/** Just before and after midnight of each clock, and the nights in which the clocks change. */
const TIMES = ['2026-03-29 00:59:59', '2026-03-29 01:30:00', '2026-06-30 21:59:00', '2026-06-30 22:00:00', '2026-07-01 03:59:00', '2026-07-01 04:00:00', '2026-10-25 00:30:00', '2026-10-25 01:30:00', '2026-12-31 22:59:00', '2026-12-31 23:00:00', '2027-01-01 04:59:00', '2027-01-01 05:00:00', '2027-01-02 12:00:00']
export const REGIONS = ['North', 'South', 'west', 'West', "L'Aquila", 'a_b', '100%', "'; DROP TABLE x; --"]
export const STATES = ['open', 'Open', 'closed', 'waiting', '/* no */']
export const MATERIALS = ['Lamp', 'lamp', 'Cable', 'Tower light', 'Ärmel']

type Kind = 'text' | 'whole' | 'number' | 'day' | 'time' | 'flag'
interface Column { kind: Kind; may: string[]; also?: Record<string, unknown> }
const all = ['show', 'group', 'join']
const column = (kind: Kind, may: string[] = kind === 'whole' || kind === 'number' ? [...all, 'add_up'] : all, also?: Record<string, unknown>): Column => ({ kind, may, ...(also && { also }) })
const TYPES: Readonly<Record<Kind, Record<string, string>>> = {
  text: { type: 'string' }, whole: { type: 'integer' }, number: { type: 'string', format: 'decimal' }, day: { type: 'string', format: 'date' }, time: { type: 'string', format: 'date-time' }, flag: { type: 'boolean' },
}
const head = { state: 'approved', source: { kind: 'person', ref: 'The head of sales' }, owner: 'role:sales-head', valid: { from: '2020-01-01', until: null }, approved: { by: 'person:mia@acme.test', at: '2026-01-04T09:00:00Z', digest: `sha256:${'0'.repeat(64)}`, tested: true } } as const

interface Table { title: string; connection: string; zone?: string; key: string[]; columns: Record<string, Column>; rows?: unknown[] }
const everybody = [{ who: 'role:boss', all: true }]
const TABLES: Readonly<Record<string, Table>> = {
  account: {
    title: 'Account', connection: 'crm', zone: 'Europe/Berlin', key: ['id'], rows: [...everybody, { who: 'role:sales', where: 'region != "West" and not is_missing(number)' }, { who: 'role:support', all: true }],
    columns: { id: column('text'), number: column('text'), name: column('text'), region: column('text'), rating: column('whole'), goal: column('number'), is_active: column('flag'), since: column('day'), changed: column('time') },
  },
  contact: { title: 'Contact', connection: 'crm', zone: 'Europe/Berlin', key: ['id'], columns: { id: column('text'), account_id: column('text'), surname: column('text'), age: column('whole') } },
  debtor: { title: 'Debtor', connection: 'erp', key: ['kunnr'], columns: { kunnr: column('text'), name: column('text'), country: column('text'), credit: column('number') } },
  invoice: {
    title: 'Invoice', connection: 'erp', key: ['company', 'no'], rows: [...everybody, { who: 'role:sales', where: 'state != "waiting"' }],
    columns: { company: column('text'), no: column('whole', all), kunnr: column('text'), booked: column('day'), posted: column('time'), amount: column('number'), state: column('text'), is_paid: column('flag') },
  },
  invoice_line: { title: 'Line of an invoice', connection: 'erp', key: ['company', 'no', 'pos'], columns: { company: column('text'), no: column('whole', all), pos: column('whole'), material: column('text'), qty: column('whole'), value: column('number') } },
  client: {
    title: 'Client', connection: 'support', zone: 'America/New_York', key: ['id'], rows: [...everybody, { who: 'role:sales', where: 'language != "fr"' }],
    columns: { id: column('whole', all), language: column('text'), score: column('number') },
  },
  ticket: {
    title: 'Ticket', connection: 'support', zone: 'America/New_York', key: ['id'],
    columns: { id: column('whole'), client_no: column('text'), opened: column('time'), state: column('text'), severity: column('whole'), minutes: column('number'), company: column('text'), invoice_no: column('whole', all), surname: column('text') },
  },
}
export type TableId = keyof typeof TABLES

/** The map of this company. */
export const THREE_MAP: MapEntries = {
  objects: Object.fromEntries(Object.entries(TABLES).map(([id, { title, connection, zone, key, columns, rows }]) => [id, {
    ...head, id, title, table: id, key, questions: { connection, ...(zone && { time_zone: zone }), rows: rows ?? [...everybody, { who: 'role:sales', all: true }, { who: 'role:support', all: true }] },
    fields: Object.fromEntries(Object.entries(columns).map(([name, { kind, may, also }]) => [name, { ...TYPES[kind], title: name, agents_may: may, ...also }])),
  }])) as unknown as MapEntries['objects'],
  things: {
    customer: {
      ...head, id: 'customer', title: 'Customer', leading: 'erp', leads: { name: 'crm' },
      in: {
        // 0000000012, and C-0012 in the CRM, and the number 12 in the support
        erp: { object: 'debtor', key: 'kunnr', zeros: 'none' },
        crm: { object: 'account', key: 'number', strip: 'C-', zeros: 'none', capitals: true },
        support: { object: 'client', key: 'id' },
      },
    },
  } as unknown as NonNullable<MapEntries['things']>,
  links: Object.fromEntries([
    { id: 'contact-account', from: { object: 'contact', fields: ['account_id'] }, to: { object: 'account', fields: ['id'] }, many: 'from' },
    { id: 'invoice-debtor', from: { object: 'invoice', fields: ['kunnr'] }, to: { object: 'debtor', fields: ['kunnr'] }, many: 'from' },
    { id: 'line-invoice', from: { object: 'invoice_line', fields: ['company', 'no'] }, to: { object: 'invoice', fields: ['company', 'no'] }, many: 'from' },
    { id: 'ticket-customer', from: { object: 'ticket', fields: ['client_no'], key_rule: { only: 'digits', zeros: 'none' } }, to: { thing: 'customer' }, many: 'from' },
    // two fields, in two sources
    { id: 'ticket-invoice', from: { object: 'ticket', fields: ['company', 'invoice_no'] }, to: { object: 'invoice', fields: ['company', 'no'] }, many: 'from' },
    { id: 'ticket-contact', from: { object: 'ticket', fields: ['surname'] }, to: { object: 'contact', fields: ['surname'] }, many: 'both' },
  ].map((link) => [link.id, { ...head, title: 'belongs to', ...link }])) as unknown as MapEntries['links'],
  numbers: {
    turnover: { ...head, id: 'turnover', title: 'Turnover', object: 'invoice', formula: 'sum(amount)', where: 'state != "closed"', day: 'booked' },
    handling: { ...head, id: 'handling', title: 'Handling time', object: 'ticket', formula: 'sum(minutes) / count()' },
  } as unknown as MapEntries['numbers'],
  examples: {},
}
export const THREE_OBJECTS = Object.keys(TABLES)
export const THREE_ACROSS = { things: ['customer'], connections: ['crm', 'erp', 'support'] }

/**
 * The same company, in which numbers changed: a debtor and a client can have a new number, and an account of the CRM too. Of several accounts with one number the first one counts. The rows of
 * `withMoves` belong to this map.
 */
export const THREE_MOVED_MAP: MapEntries = ((): MapEntries => {
  const own = structuredClone(THREE_MAP) as { objects: Record<string, { fields: Record<string, unknown> }>; things: Record<string, { in: Record<string, object> }> }
  for (const [id, name, { kind, may }] of [['debtor', 'new_no', column('text')], ['account', 'merged_into', column('text')], ['account', 'entered', column('time', ['show', 'group'])], ['client', 'now_id', column('whole', all)]] as const) own.objects[id]!.fields[name] = { ...TYPES[kind], title: name, nullable: true, agents_may: may }
  const parts = own.things.customer!.in
  Object.assign(parts.erp!, { moved_to: 'new_no' })
  Object.assign(parts.crm!, { moved_to: 'merged_into', first_by: 'entered' })
  Object.assign(parts.support!, { moved_to: 'now_id' })
  return own as unknown as MapEntries
})()
/** Some rows get a new number: one that is there, one that is not, one of a row that moved itself, or their own. And some accounts get the number of another one. */
export function withMoves(rows: Readonly<Record<string, readonly Row[]>>, seed: number): Record<string, Row[]> {
  const { one, below, chance } = dice(seed + 77)
  const to = (): number => 1 + below(28)
  return {
    ...Object.fromEntries(Object.entries(rows).map(([id, all]) => [id, [...all]])),
    debtor: rows.debtor!.map((row) => [...row, chance(0.25) ? one([String(to()).padStart(10, '0'), String(to()), '', row[0]!]) : null]),
    account: rows.account!.map((row) => [row[0]!, chance(0.2) ? `C-${to()}` : row[1]!, ...row.slice(2), chance(0.25) ? one([`c-00${to()}`, String(to()), 'C-']) : null, chance(0.15) ? null : one(TIMES)]),
    client: rows.client!.map((row) => [...row, chance(0.25) ? String(to()) : null]),
  }
}

/**
 * The same company, in which matches know partners of records by their name. `leading: 'erp'`: the number of a debtor is the key of its record too, and only who moved has another one. `'crm'`: an
 * account has an id of its own, and its number is another field. `isOnly`: Support has no number of the others at all, and the map names the match in place of a rule.
 */
export function pairedMap(leading: 'erp' | 'crm', isOnly: boolean): { map: MapEntries; matches: MatchOfMap[] } {
  const own = structuredClone(THREE_MOVED_MAP) as unknown as { objects: MapEntries['objects']; things: Record<string, { leading: string; in: Record<string, object> }> }
  const [first, other] = leading === 'erp' ? ['debtor', 'account'] : ['account', 'debtor']
  const matches = [{ id: 'client-first', title: 'Clients', from: { object: 'client' }, to: { object: first! } }, { id: 'first-other', title: 'The others', from: { object: first! }, to: { object: other! } }]
  own.things.customer!.leading = leading
  if (isOnly) own.things.customer!.in.support = { object: 'client', key: 'id', match: 'client-first' }
  return { map: { ...own, things: withMatches(own.things as unknown as NonNullable<MapEntries['things']>, matches, own.objects) } as MapEntries, matches }
}
/**
 * The same company, in which a contact is a thing: a person of the CRM, and the ticket in Support with the same surname. So a thing names a record of a customer (`account_id`), and with `leading:
 * 'support'` not even in the part that leads. `rows`: those of `withMoves`, in the tables of this map.
 */
export function namingMap(leading: 'crm' | 'support'): MapEntries {
  const own = structuredClone(THREE_MOVED_MAP) as unknown as { objects: Record<string, { id: string }>; things: Record<string, unknown>; links: Record<string, { from: { object?: string }; to: { object?: string } }> }
  own.objects.person = { ...own.objects.contact!, id: 'person' }
  delete own.objects.contact
  // a link of the map to a thing goes before the one that names a record
  delete own.links['ticket-customer']
  for (const { from, to } of Object.values(own.links)) for (const end of [from, to]) if (end.object === 'contact') end.object = 'person'
  own.things.contact = { ...head, id: 'contact', title: 'Contact', leading, in: { crm: { object: 'person', key: 'surname', capitals: true, first_by: 'age' }, support: { object: 'ticket', key: 'surname', capitals: true, first_by: 'opened' } } }
  return own as unknown as MapEntries
}
export const NAMING_ACROSS = { ...THREE_ACROSS, things: ['customer', 'contact'] }
export const NAMING_OBJECTS = THREE_OBJECTS.map((id) => (id === 'contact' ? 'person' : id))

/** Pairs by chance: a record has one partner at most, several have the same one, and some have none. */
export function pairsByChance(rows: Readonly<Record<string, readonly Row[]>>, matches: readonly MatchOfMap[], seed: number): Record<string, Array<{ from: string; to: string }>> {
  const { one, chance } = dice(seed + 777)
  return Object.fromEntries(matches.map(({ id, from, to }) => [id, rows[from.object]!.flatMap((row) => (chance(0.4) ? [{ from: row[0]!, to: one(rows[to.object]!)[0]! }] : []))]))
}

/** The rows of each table, with its fields in the order of the map. Times are those of UTC. */
export function threeSources(seed: number, size = 120): Record<string, Row[]> {
  const roll = dice(seed)
  const { one, below, chance } = roll
  const or = (share: number, value: string): string | null => (chance(share) ? null : value)
  const number = (most: number): string | null => or(0.1, (below(most * 100) / 100 - most / 5).toFixed(one([0, 1, 2])))
  const day = (): string | null => or(0.1, one(DAYS))
  const time = (): string | null => or(0.1, one(TIMES))
  const customers = Math.max(3, Math.round(size / 5))
  const debtors = Array.from({ length: customers }, (_, at) => at + 1).filter(() => !chance(0.1))
  const accounts = Array.from({ length: customers + 4 }, (_, at) => at + 1).filter(() => !chance(0.15))
  const clients = Array.from({ length: customers + 2 }, (_, at) => at + 1).filter(() => !chance(0.3))
  const kunnr = (at: number): string => String(at).padStart(10, '0')
  const invoices = Array.from({ length: size }, (_, at) => ({ company: one(['10', '20']), no: 90_000 + Math.floor(at / 2), at }))
    .filter(({ company, no }, at, all) => all.findIndex((other) => other.company === company && other.no === no) === at)
  const surnames = ['Öz', 'Kern', 'kern', 'Li', "O'Neil", 'Weiß']
  return {
    account: accounts.map((at) => [`A${at}`, chance(0.08) ? null : one([`C-${String(at).padStart(4, '0')}`, `c-${at}`, String(at)]), `${one(['Lumina', 'lumina', 'Nord'])} ${at % 7}`, or(0.1, one(REGIONS)), or(0.1, String(below(6))), number(9_000), or(0.1, String(chance(0.6))), day(), time()]),
    contact: Array.from({ length: Math.round(size / 3) }, (_, at) => [`P${at}`, or(0.05, `A${1 + below(customers + 5)}`), one(surnames), or(0.1, String(18 + below(60)))]),
    debtor: debtors.map((at) => [kunnr(at), `Debtor ${at % 5}`, or(0.1, one(['DE', 'AT', 'de'])), number(50_000)]),
    invoice: invoices.map(({ company, no }) => [company, String(no), or(0.05, kunnr(1 + below(customers + 2))), day(), time(), number(2_000), or(0.1, one(STATES)), or(0.1, String(chance(0.5)))]),
    invoice_line: invoices.flatMap(({ company, no }) => Array.from({ length: below(4) }, (_, at): Row => [company, String(no), String(at + 1), or(0.1, one(MATERIALS)), or(0.1, String(below(40) - 4)), number(600)])),
    client: clients.map((at) => [String(at), or(0.1, one(['de', 'en', 'fr'])), number(10)]),
    ticket: Array.from({ length: Math.round(size * 0.8) }, (_, at): Row => {
      const invoice = one(invoices)
      const [company, no] = chance(0.1) ? [null, String(invoice.no)] : chance(0.1) ? [invoice.company, null] : chance(0.2) ? [null, null] : [invoice.company, String(invoice.no)]
      return [String(at + 1), chance(0.08) ? null : one([`#${1 + below(customers + 3)}`, `00${1 + below(customers)}`, '', 'none']), time(), or(0.1, one(STATES)), or(0.1, String(below(5))), number(300), company, no, or(0.1, one(surnames))]
    }),
  }
}
