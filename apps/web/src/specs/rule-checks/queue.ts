/**
 * RUL-3: a person's queue of rules, apart from React and requests. The first item is the rule on the screen.
 *
 * - An answer takes its rule off at once, so that the next one can be read; it is counted once the server has it.
 * - An answer that was not stored brings its rule back with what the person had chosen and typed, and why. When it comes
 *   back while they write about another rule it waits behind that one.
 * - A read of the list can be older than an answer that was stored meanwhile (`since`): those rules stay off.
 * - The numbers of a read that met an answer on its way may have it already or not. They are left alone, and asked for again
 *   once nothing is on its way (`recount`): counted here as well, the answer would count twice.
 * - The rule on the screen stays there when a read has others before it, and gets its new words.
 */
import type { AnsweredRuleCheck, AnswerRuleCheckBody, MyRuleChecks, RuleCheck } from '@nexgile/platform-client'
import type { SpecsProblem } from '../specs-errors'

export interface Returned {
  body: AnswerRuleCheckBody
  problem: SpecsProblem
}

/** What the page says of the last thing that happened. */
export type QueueNote =
  /** `proposal`: what the agent read in the code, where the question was which words are right now (RUL-7). */
  | { kind: 'stored'; check: RuleCheck; proposal: RuleCheck['proposal']; confirmed: boolean; passedTo: AnsweredRuleCheck['passedTo']; notSuggested: AnsweredRuleCheck['notSuggested'] }
  /** The rule left the queue without an answer: its line is gone, somebody confirmed it, or it waits for another person now. */
  | { kind: 'gone'; check: RuleCheck }

export interface Queue {
  items: readonly RuleCheck[]
  /** Answers on their way, by the id of the check. */
  sending: ReadonlyMap<string, RuleCheck>
  returned: ReadonlyMap<string, Returned>
  counts: MyRuleChecks['counts']
  /** OLD-5: samples of rules that wait for the person somewhere else. */
  samples: MyRuleChecks['samples']
  note: QueueNote | null
  /** When each answer was stored, as `clock` counts. */
  stored: ReadonlyMap<string, number>
  clock: number
  /** The numbers of the last read could not be used. */
  recount: boolean
}

export const emptyQueue: Queue = { items: [], sending: new Map(), returned: new Map(), counts: { waiting: 0, answered: 0 }, samples: [], note: null, stored: new Map(), clock: 0, recount: false }

const without = <T>(map: ReadonlyMap<string, T>, id: string): Map<string, T> => {
  const next = new Map(map)
  next.delete(id)
  return next
}

/**
 * The list as the server has it. `since` is the queue's `clock` when the read began, `first` the rule that was on the
 * screen then: the server has it on the page as long as it waits.
 */
export function loaded(queue: Queue, page: Pick<MyRuleChecks, 'items' | 'counts' | 'samples'>, since: number, first: string | null): Queue {
  // an answer from another device can come while the server puts the list together: the rule is on it then with its answer, and waits no more
  const fresh = page.items.filter((c) => c.answer === null && !queue.sending.has(c.id) && (queue.stored.get(c.id) ?? -1) <= since)
  const byId = new Map(fresh.map((c) => [c.id, c]))
  const [shown] = queue.items
  const whole = page.items.length >= page.counts.waiting
  // one that is changed again is not on the list of those that wait; one that came to the screen meanwhile may be past the end of the page
  const stays = shown && (byId.get(shown.id) ?? (shown.answer !== null || (!whole && shown.id !== first) ? shown : null))
  const rest = fresh.filter((c) => c.id !== stays?.id)
  const counted = queue.clock === since && queue.sending.size === 0
  return {
    ...queue,
    items: stays ? [stays, ...rest] : rest,
    counts: counted ? page.counts : queue.counts,
    recount: !counted,
    samples: page.samples,
    note: shown && !stays ? { kind: 'gone', check: shown } : queue.note,
  }
}

export function answered(queue: Queue, check: RuleCheck): Queue {
  return { ...queue, items: queue.items.filter((c) => c.id !== check.id), sending: new Map(queue.sending).set(check.id, check), returned: without(queue.returned, check.id), note: null }
}

export function stored(queue: Queue, before: RuleCheck, answer: AnsweredRuleCheck): Queue {
  const first = before.answer === null ? 1 : 0
  const clock = queue.clock + 1
  return {
    ...queue,
    sending: without(queue.sending, before.id),
    counts: { waiting: Math.max(0, queue.counts.waiting - first), answered: queue.counts.answered + first },
    note: { kind: 'stored', check: answer.check, proposal: before.proposal, confirmed: answer.confirmed, passedTo: answer.passedTo, notSuggested: answer.notSuggested },
    stored: new Map(queue.stored).set(before.id, clock),
    clock,
  }
}

/** Not stored: the rule is back, in front unless the person writes about another one (`writing`). */
export function returned(queue: Queue, check: RuleCheck, back: Returned, writing: boolean): Queue {
  const at = writing && queue.items.length > 0 ? 1 : 0
  return { ...queue, items: [...queue.items.slice(0, at), check, ...queue.items.slice(at)], sending: without(queue.sending, check.id), returned: new Map(queue.returned).set(check.id, back), note: null }
}

/** The check is no longer the person's, or its rule left the text. */
export function gone(queue: Queue, check: RuleCheck): Queue {
  const clock = queue.clock + 1
  return { ...queue, items: queue.items.filter((c) => c.id !== check.id), sending: without(queue.sending, check.id), returned: without(queue.returned, check.id), note: { kind: 'gone', check }, stored: new Map(queue.stored).set(check.id, clock), clock }
}

/** An answer that is stored is on the screen again, to be changed. */
export function reopened(queue: Queue, check: RuleCheck): Queue {
  return { ...queue, items: [check, ...queue.items.filter((c) => c.id !== check.id)], note: null }
}

/** ...and stays as it is after all. */
export function kept(queue: Queue, id: string): Queue {
  return { ...queue, items: queue.items.filter((c) => c.id !== id || c.answer === null), returned: without(queue.returned, id) }
}

/** Fewer than this many rules at hand: the next ones are read. */
export const REFILL_BELOW = 6
export const needsMore = (queue: Queue): boolean => queue.items.length < REFILL_BELOW && queue.counts.waiting - queue.sending.size > queue.items.filter((c) => c.answer === null).length
/** The numbers can be read now. */
export const needsCount = (queue: Queue): boolean => queue.recount && queue.sending.size === 0
