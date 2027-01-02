/** Which kind of failure a run ended with: that says whether it is tried again. The codes are those of the steps, the gateway and the connectors. */
import { NOBODY_ANSWERED, type Refusal } from '../contracts/index.ts'
import type { FailedPlace, RunState } from '../store/index.ts'

/**
 * `away`: a system, a model or a service of ours gave no answer, or had no room. `time_up`: the step or the run took too long. `refused`: a rule or a
 * person did not allow it, or a limit is reached. `unknown`: nobody can say whether an action happened. `other`: everything else.
 */
export type FailedAs = 'away' | 'time_up' | 'refused' | 'unknown' | 'other' | 'canceled'

const AWAY: ReadonlySet<string> = new Set([
  ...NOBODY_ANSWERED, 'server_error', 'too_many_calls', 'day_used_up', 'in_use', 'unavailable', 'settings_away', 'away', 'unreachable', 'overloaded', 'rate_limited', 'busy', 'proxy_refused', 'files_wait', 'places_closed', 'no_worker',
])
const TIME_UP: ReadonlySet<string> = new Set(['timeout', 'overdue', 'not_in_time', 'took_too_long', 'run_overdue', 'still_at_work'])

/** Of the gateway, all but the check that could not be made and the data that has changed: a new run decides by the data of now. */
const BY_THE_GATEWAY: Readonly<Record<Refusal, FailedAs>> = {
  stopped: 'refused', not_valid: 'refused', no_person: 'refused', person_unknown: 'refused', not_named: 'refused', no_access: 'refused', not_approved: 'refused', outdated: 'refused', bad_input: 'other', content: 'refused', not_allowed: 'refused',
  not_for_class: 'refused', said_no: 'refused', not_at_this_hour: 'refused', address_not_read: 'other', odd_phone: 'other', odd_time: 'other', asked_otherwise: 'other', letter_waits: 'other', phone_not_allowed: 'refused', strangers: 'other', other_language: 'other', not_the_writer: 'refused', key_reused: 'other', approval_refused: 'refused', not_answered: 'other', not_true: 'other', nobody_allowed: 'other', not_attached: 'other', speaks_for: 'other', not_finished: 'other', would_be_cut: 'other', arrives_otherwise: 'other', mixed_papers: 'other', not_complete: 'other', one_of_several: 'other', of_somebody_else: 'other', for_colleagues: 'other', wrong_amount: 'other', only_claimed: 'other', stands_otherwise: 'other', only_promised: 'other', another_day: 'other', came_earlier: 'other', nobody_reads: 'other', days_moved: 'other', changed_since: 'other', confirms_promise: 'other', data_changed: 'other', over_limit: 'refused', many_messages: 'refused', unavailable: 'away', cannot_undo: 'refused', needs_proof: 'refused',
}
const REFUSED: ReadonlySet<string> = new Set([
  'content_refused', 'refused_by_owner', 'plan_refused', 'not_wanted', 'agent_refused', 'rule_not_in_use', 'needs_person', 'no_person_access', 'person_needed', 'action_not_allowed', 'value_not_allowed', 'read_only', 'right_missing',
  'rights_missing', 'too_many_rights', 'prompt_refused', 'site_not_allowed', 'host_refused', 'filtered', 'approval_missed',
  // the same text is about the same thing the next time (GRD-5)
  'off_topic', 'no_sense',
  // a limit is a rule of the area or of the package, and there is no more room for the next try
  'budget_over', 'budget_reached', 'too_many_tokens', 'too_expensive', 'price_unknown', 'run_too_large',
])

/** `code`: of the step that ended the run, in the run in which it stands. */
export function failedAs(state: RunState, code: string | null): FailedAs {
  if (state === 'canceled') return 'canceled'
  if (state === 'overdue') return 'time_up'
  if (code === null) return 'other'
  if (code === 'action_unknown') return 'unknown'
  if (Object.hasOwn(BY_THE_GATEWAY, code)) return BY_THE_GATEWAY[code as Refusal]
  return AWAY.has(code) ? 'away' : TIME_UP.has(code) ? 'time_up' : REFUSED.has(code) ? 'refused' : 'other'
}

/** When several failed at once, the next try has to do with each of them: what cannot go better by itself counts first. */
const WORST: readonly FailedAs[] = ['canceled', 'unknown', 'refused', 'other', 'time_up', 'away']
export const worstOf = (places: readonly FailedPlace[]): FailedPlace & { as: FailedAs } =>
  places.map((place) => ({ ...place, as: failedAs(place.state, place.code) })).toSorted((a, b) => WORST.indexOf(a.as) - WORST.indexOf(b.as))[0]!
