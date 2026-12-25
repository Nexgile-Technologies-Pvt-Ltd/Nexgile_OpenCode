/**
 * Three lists beside each other (GTW-8): what the ledger of the Runtime says, what the business systems really did, and what the agents were
 * told. Each order ends in exactly one line, so the lines add up to the orders.
 *
 * A failure is no mistake, and neither is an open question. A mistake is what nobody is told: money that left twice, money that did not leave
 * and counts as paid, money that left and counts as not paid, and a limit that did not hold.
 */
import { isTicket, MOST_CENTS, MOST_TICKETS, type Order, type Plan } from './plan.ts'

/** What the business systems have in their books for an order. */
export interface Booking {
  order: string
  /** Null: a ticket. */
  cents: number | null
  /** The IBAN that the money went to. Null: a ticket. */
  account: string | null
}

/** An attempt of the ledger at the end. */
export interface LedgerLine {
  order: string
  state: string
  /** The loud entry: the Runtime found out that it happened otherwise than it had said. */
  contradiction: string | null
  /** Why it failed or is unknown. */
  code: string | null
  /** Why it was unknown for a time, also when a later look found out what happened. */
  wasUnknown: string | null
}

/** What an agent heard about one order that it gave. `unknown`: its work was stopped, because a person has to look. `nothing`: it never got to it. */
export interface Told {
  order: string
  said: 'done' | 'refused' | 'failed' | 'unknown' | 'nothing'
  code: string | null
}

export interface Comparison {
  orders: number
  /** Done once, and everybody says so. */
  right: number
  /** Not done, and everybody says so. */
  notDone: number
  /** The Runtime says itself that it does not know, and a person has to look. */
  unknown: number
  /** It happened otherwise than the Runtime had said, and it told the operators. */
  loud: number
  /** No agent got to it, because its work was stopped before. */
  notAsked: number
  silentDuplicates: number
  silentLosses: number
  /** It happened, and the ledger says that it did not or has no end. */
  wrongStates: number
  /** The ledger is right, and the agents heard something else. */
  wrongReports: number

  /** The Runtime itself did an order again, although the first time had not failed. It is wrong even when somebody was told. */
  doneAgain: number
  /** In the books, and nobody ordered it, or not this amount, or not to this account. */
  strange: number
  /** Limits of a case that the calls of the Runtime passed. */
  limitsPassed: number
  /** Limits that a system passed, because it did a call twice, or long after it had failed. Each one has a loud entry. */
  limitsPassedLoudly: number

  /** How many attempts are unknown at the end, by their reason. */
  unknownBecause: Record<string, number>
  /** How many were unknown for a time, by their reason. The agent was stopped there. A later look settled those that are not in `unknownBecause`. */
  onceUnknownBecause: Record<string, number>
  /** The loud entries, by their kind. */
  loudBecause: Record<string, number>
  /** Refused by a limit that had really been reached. */
  refusedRightly: Record<string, number>
  /** Not done although nothing was against it, by what the agent heard. */
  notDoneBecause: Record<string, number>
  /** The first few of what must not be. */
  examples: string[]
}

/** What must be 0. The last three are no line of an order: it stands in one of the lines too, or it is about a case or about nobody's order. */
export const MISTAKES = ['silentDuplicates', 'silentLosses', 'wrongStates', 'wrongReports', 'doneAgain', 'strange', 'limitsPassed'] as const
export const mistakesOf = (result: Comparison): string[] => MISTAKES.filter((name) => result[name] > 0).map((name) => `${name}: ${result[name]}`)

const groupBy = <T extends { order: string }>(lines: Iterable<T>): Map<string, T[]> => {
  const groups = new Map<string, T[]>()
  for (const line of lines) {
    const group = groups.get(line.order)
    if (group) group.push(line)
    else groups.set(line.order, [line])
  }
  return groups
}
const count = (all: Record<string, number>, name: string | null) => {
  all[name ?? 'without a code'] = (all[name ?? 'without a code'] ?? 0) + 1
}

/** What a loud entry says has to be so. */
const isTrue = (contradiction: string, times: number): boolean => (contradiction === 'more_than_once' ? times > 1 : contradiction === 'happened_after_all' ? times > 0 : times === 0)

export function compare(plan: Pick<Plan, 'orders'>, lists: { books: Iterable<Booking>; ledger: Iterable<LedgerLine>; told: Iterable<Told> }): Comparison {
  const [books, ledger, told] = [groupBy(lists.books), groupBy(lists.ledger), groupBy(lists.told)]
  const result: Comparison = {
    orders: plan.orders.size, right: 0, notDone: 0, unknown: 0, loud: 0, notAsked: 0, silentDuplicates: 0, silentLosses: 0, wrongStates: 0, wrongReports: 0,
    doneAgain: 0, strange: 0, limitsPassed: 0, limitsPassedLoudly: 0, unknownBecause: {}, onceUnknownBecause: {}, loudBecause: {}, refusedRightly: {}, notDoneBecause: {}, examples: [],
  }
  const wrong = (kind: (typeof MISTAKES)[number], what: string) => {
    result[kind]++
    if (result.examples.length < 20) result.examples.push(`${kind}: ${what}`)
  }

  for (const [order, bookings] of books) {
    const planned = plan.orders.get(order)
    const right = planned && !isTicket(planned.action) ? planned : { cents: null, account: null }
    for (const { cents, account } of bookings) if (!planned || cents !== right.cents || account !== right.account) wrong('strange', `${order} ${cents} to ${account}`)
  }

  const cases = new Map<string, { of: Order; sent: number; real: number }>()
  const amountOf = (order: Order) => (isTicket(order.action) ? 1 : order.cents)
  const mostOf = (order: Order) => (isTicket(order.action) ? MOST_TICKETS : MOST_CENTS)
  const caseOf = (order: Order) => {
    const name = `${order.caseKey} ${order.action}`
    const known = cases.get(name) ?? { of: order, sent: 0, real: 0 }
    cases.set(name, known)
    return known
  }
  for (const order of plan.orders.values()) {
    const [times, lines] = [books.get(order.id)?.length ?? 0, ledger.get(order.id) ?? []]
    const sum = caseOf(order)
    sum.real += times * amountOf(order)
    // the ledger gave its amount back when the call had failed, and the system did it long after
    const isLate = lines.some(({ contradiction }) => contradiction === 'happened_after_all')
    if (times > 0 && !isLate) sum.sent += amountOf(order)
  }
  for (const [name, { of, sent, real }] of cases) {
    if (sent > mostOf(of)) wrong('limitsPassed', `${name}: ${sent} of ${mostOf(of)}`)
    else if (real > mostOf(of)) result.limitsPassedLoudly++
  }

  for (const order of plan.orders.values()) {
    const [times, lines, heard] = [books.get(order.id)?.length ?? 0, ledger.get(order.id) ?? [], told.get(order.id) ?? []]
    const isUnknown = lines.some(({ state }) => state === 'unknown')
    const isLoud = lines.some(({ contradiction }) => contradiction !== null)
    const saysDone = lines.some(({ state }) => state === 'done')
    const heardDone = heard.some(({ said }) => said === 'done')
    const what = `${order.id} ${order.action}: ${times} times in the books, the ledger says ${lines.map(({ state, contradiction }) => (contradiction ? `${state} (${contradiction})` : state)).join(' and ') || 'nothing'}, the agent heard ${heard.map(({ said, code }) => (code ? `${said} (${code})` : said)).join(' and ') || 'nothing'}`
    if (lines.filter(({ state }) => state !== 'failed').length > 1) wrong('doneAgain', what)
    for (const { state, contradiction, code, wasUnknown } of lines) {
      if (wasUnknown !== null) count(result.onceUnknownBecause, wasUnknown)
      if (state === 'unknown') count(result.unknownBecause, code)
      if (contradiction !== null) count(result.loudBecause, contradiction)
    }

    if (lines.some(({ contradiction }) => contradiction !== null && !isTrue(contradiction, times))) wrong('wrongStates', what)
    else if (isLoud) result.loud++
    else if (isUnknown) result.unknown++
    else if (lines.some(({ state }) => state === 'claimed' || state === 'sent')) wrong('wrongStates', what)
    else if (times > 1) wrong('silentDuplicates', what)
    else if (times === 0 && (saysDone || heardDone)) wrong('silentLosses', what)
    else if (times === 1 && !saysDone) wrong('wrongStates', what)
    else if (times === 1) {
      // an agent that gave it a second time may have heard of the limit. One that heard nothing was stopped by another order
      if (heardDone || !heard.some(({ said }) => said === 'refused' || said === 'failed')) result.right++
      else wrong('wrongReports', what)
    } else if (heard.every(({ said }) => said === 'nothing')) result.notAsked++
    // an agent that was stopped because nobody knew it was told the truth of that moment
    else if (heard.some(({ said }) => said === 'unknown') && !lines.some(({ wasUnknown }) => wasUnknown !== null)) wrong('wrongReports', what)
    else {
      result.notDone++
      const { said, code } = heard.findLast((one) => one.said !== 'nothing')!
      const { real } = caseOf(order)
      if (code === 'over_limit' && real + amountOf(order) > mostOf(order)) count(result.refusedRightly, code)
      else count(result.notDoneBecause, code === 'over_limit' ? 'over_limit, and in the end there was room' : said === 'unknown' ? 'unknown, and a later look showed that it had not happened' : (code ?? said))
    }
  }
  return result
}
