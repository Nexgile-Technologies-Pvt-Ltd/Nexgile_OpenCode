/**
 * What the run with faults does (GTW-8), all of it from one seed: which agent orders what, which call gets which fault, and when a Runtime is
 * stopped. Each choice is made from the seed and the name of what it is for, so it does not matter in which order the calls arrive.
 */
import { createHash } from 'node:crypto'

/** Six actions: each effect, with a system that knows our key and with one that does not. */
export const ACTIONS = ['reversible-with-key', 'reversible-without', 'compensated-with-key', 'compensated-without', 'final-with-key', 'final-without'] as const
export type ActionId = (typeof ACTIONS)[number]
/** The action `final-without` opens a ticket in Servicely; the others book a refund in Ledgerly. */
export const isTicket = (action: ActionId): boolean => action === 'final-without'
export const hasKey = (action: ActionId): boolean => action.endsWith('-with-key')

/** For each case and each action that books money, in cents, and for each case the most tickets. */
export const MOST_CENTS = 55_000
export const MOST_TICKETS = 9

export interface Order {
  id: string
  action: ActionId
  caseKey: string
  cents: number
  /** An IBAN of its own, where the money goes. The area hides it: no agent of the Runtime sees it, and nothing may keep it where it can be read. */
  account: string
}

/** What one agent has to do: the orders, one after the other. The same order can come twice, because agents repeat themselves and each other. */
export interface Work {
  id: string
  orders: string[]
}
export interface Case {
  key: string
  works: Work[]
}

export interface HardStop {
  /** The stop comes with this call that changes something, counted from the first one. */
  atWrite: number
  /** So many milliseconds after it arrived. */
  afterMs: number
  /** Which of the Runtimes: a number from 0 to 1, or both of them. */
  which: number | 'both'
}

/** The database or the business systems are away for a time. */
export interface Outage {
  atWrite: number
  of: 'database' | 'systems'
  forMs: number
}

export interface Plan {
  seed: number
  orders: Map<string, Order>
  cases: Case[]
  stops: HardStop[]
  outages: Outage[]
}

export const ORDERS_OF_AGENT = 5
export const AGENTS_OF_CASE = 8
/** This share of the orders is given a second time in the same case. */
const TWICE = 0.04

/** A number from 0 to 1, always the same for the same names. */
export function chance(seed: number, ...names: Array<string | number>): number {
  return createHash('sha256').update(JSON.stringify([seed, ...names])).digest().readUInt32BE(0) / 2 ** 32
}

/** Finds the account of an order, wherever it stands. */
export const ACCOUNT = /DE\d{20}/

/** A made-up German account whose check digits are right, because only such a number is taken for an IBAN. */
export function accountOf(seed: number, order: number): string {
  // the last six digits name the order, so no two orders have the same
  const inner = `37040044${String(Math.floor(chance(seed, 'account', order) * 10_000)).padStart(4, '0')}${String(order).padStart(6, '0')}`
  return `DE${String(98n - (BigInt(`${inner}131400`) % 97n)).padStart(2, '0')}${inner}`
}
const pick = <T>(all: readonly T[], chosen: number): T => all[Math.floor(chosen * all.length)]!

export interface PlanOptions {
  seed: number
  /** How many orders, without those that come twice. */
  actions: number
  /** How many hard stops of a Runtime. */
  stops: number
  /** How often the database is away, and how often the business systems are. */
  databaseStops?: number
  systemStops?: number
}

export function planOf({ seed, actions, stops, databaseStops = 0, systemStops = 0 }: PlanOptions): Plan {
  const orders = new Map<string, Order>()
  const cases: Case[] = []
  const perCase = ORDERS_OF_AGENT * AGENTS_OF_CASE
  for (let n = 1; n <= actions; n++) {
    const id = `o-${String(n).padStart(6, '0')}`
    const caseKey = `c-${String(Math.ceil(n / perCase)).padStart(5, '0')}`
    orders.set(id, { id, action: pick(ACTIONS, chance(seed, 'action', id)), caseKey, cents: 1_000 + Math.floor(chance(seed, 'amount', id) * 9_000), account: accountOf(seed, n) })
    if (cases.at(-1)?.key !== caseKey) cases.push({ key: caseKey, works: [] })
    const { works } = cases.at(-1)!
    if (works.length === 0 || works.at(-1)!.orders.length === ORDERS_OF_AGENT) works.push({ id: `w-${caseKey.slice(2)}-${works.length + 1}`, orders: [] })
    works.at(-1)!.orders.push(id)
  }
  // half of them at once by the same agent, the others by one that works beside it
  for (const { id, caseKey } of orders.values()) {
    if (chance(seed, 'twice', id) >= TWICE) continue
    const { works } = cases[Number(caseKey.slice(2)) - 1]!
    const mine = works.find(({ orders: all }) => all.includes(id))!
    const other = works[(works.indexOf(mine) + 1) % works.length]!
    const at = chance(seed, 'who repeats', id) < 0.5 ? mine : other
    at.orders.splice(at === mine ? mine.orders.indexOf(id) + 1 : Math.floor(chance(seed, 'where', id) * (other.orders.length + 1)), 0, id)
  }
  // not at the very beginning and not at the very end: something has to be out
  const [first, last] = [Math.ceil(actions * 0.03), Math.floor(actions * 0.9)]
  const moment = (...names: Array<string | number>) => first + Math.floor(chance(seed, ...names) * (last - first))
  const outages = (of: Outage['of'], many: number): Outage[] =>
    Array.from({ length: many }, (_, n) => ({ atWrite: moment('outage', of, n), of, forMs: 200 + Math.floor(chance(seed, 'outage for', of, n) * 1_800) }))
  return {
    seed,
    orders,
    cases,
    stops: Array.from({ length: stops }, (_, n) => ({
      atWrite: moment('stop', n),
      afterMs: Math.floor(chance(seed, 'stop after', n) * 80),
      which: chance(seed, 'stop both', n) < 0.1 ? ('both' as const) : chance(seed, 'stop which', n),
    })).sort((a, b) => a.atWrite - b.atWrite),
    outages: [...outages('database', databaseStops), ...outages('systems', systemStops)].sort((a, b) => a.atWrite - b.atWrite),
  }
}

export type FaultKind = 'slow' | 'lost_answer' | 'late' | 'twice' | 'error_500' | 'limit_429' | 'wrong_shape'
export interface Fault {
  fault: FaultKind
  ms?: number
  after_ms?: number
  retry_after?: number
  as?: 'json' | 'text' | 'broken_json'
}
/** A call that changes something, or one that looks. */
export type Way = 'write' | 'look'

/** `late` and `twice` say something only about a call that changes something. */
const KINDS: Record<Way, readonly FaultKind[]> = {
  write: ['slow', 'lost_answer', 'late', 'twice', 'error_500', 'limit_429', 'wrong_shape'],
  look: ['slow', 'lost_answer', 'error_500', 'limit_429', 'wrong_shape'],
}
const SECOND = 1_000
const MINUTE = 60 * SECOND
/** The Runtime waits 70 seconds for an answer and 5 minutes for the late work. Some come later than both. */
const SLOW_MS = [SECOND, 10 * SECOND, 40 * SECOND, 90 * SECOND]
const LATE_MS = [5 * SECOND, 20 * SECOND, MINUTE, 3 * MINUTE, 8 * MINUTE, 12 * MINUTE]

/** The fault of the n-th call (from 1) for an order, or null. Times are those of the bench: they pass `speed` times faster. */
export function faultFor({ seed, share, speed }: { seed: number; share: number; speed: number }, orderId: string, way: Way, nth: number): Fault | null {
  const roll = (what: string) => chance(seed, 'fault', orderId, way, nth, what)
  if (roll('is one') >= share) return null
  const fault = pick(KINDS[way], roll('kind'))
  switch (fault) {
    case 'slow':
      return { fault, ms: Math.round(pick(SLOW_MS, roll('how long')) / speed) }
    case 'late':
      return { fault, after_ms: Math.round(pick(LATE_MS, roll('how long')) / speed) }
    case 'limit_429':
      // whole seconds of the machine, and one of them is long here
      return { fault, retry_after: roll('how long') < 0.9 ? 0 : 1 }
    case 'wrong_shape':
      return { fault, as: pick(['json', 'text', 'broken_json'] as const, roll('shape')) }
    default:
      return { fault }
  }
}
