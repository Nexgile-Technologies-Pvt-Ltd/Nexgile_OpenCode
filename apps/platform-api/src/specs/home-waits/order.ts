/**
 * The order of "Waits for you" on a project's home (SHL-3), and the word on each button. Pure: `WAIT_TABLE` is the one place that
 * says how heavy a kind is, and docs/specs/getting-started.md says the same for people.
 *
 * The heaviest first: what is urgent or overdue, then what somebody else cannot go on without, then what says two different things,
 * then what is not finished on a page, then what was only proposed. Of the same weight, the one that waits longest; but what a page says
 * itself (PGE-6) has the same order here as beside the page (`rankOf`).
 */
import { HOME_PAGE_ALERTS, PROJECT_WAIT_WEIGHTS, type HomePageAlert, type LongRunNeed, type PastWorkNeed, type ProjectWait, type ProjectWaitAction, type ProjectWaitKind, type ProjectWaitWeight } from '@nexgile/platform-client'

interface Said {
  weight: ProjectWaitWeight
  action: ProjectWaitAction
}

export const WAIT_TABLE: Readonly<Record<ProjectWaitKind, Said>> = {
  urgent_fix: { weight: 'urgent', action: 'settle' },
  late_items: { weight: 'urgent', action: 'finish' },
  approval: { weight: 'stops_others', action: 'review' },
  comment: { weight: 'stops_others', action: 'answer' },
  blocked_item: { weight: 'stops_others', action: 'unblock' },
  automation_call: { weight: 'stops_others', action: 'decide' },
  question_set: { weight: 'stops_others', action: 'answer' },
  sent_page: { weight: 'stops_others', action: 'read' },
  rule_check: { weight: 'stops_others', action: 'answer' },
  rule_sample: { weight: 'stops_others', action: 'answer' },
  expert_question: { weight: 'stops_others', action: 'answer' },
  restricted_text: { weight: 'stops_others', action: 'decide' },
  contract_clause: { weight: 'stops_others', action: 'read' },
  open_point: { weight: 'stops_others', action: 'decide' },
  refused_feedback: { weight: 'stops_others', action: 'decide' },
  difference: { weight: 'differs', action: 'decide' },
  wrong_code: { weight: 'differs', action: 'begin' },
  reworded_item: { weight: 'differs', action: 'read' },
  meeting: { weight: 'proposed', action: 'review' },
  chat_question: { weight: 'unfinished', action: 'answer' },
  page_alert: { weight: 'unfinished', action: 'read' },
  old_system: { weight: 'unfinished', action: 'go_on' },
  long_run: { weight: 'unfinished', action: 'go_on' },
  past_work: { weight: 'proposed', action: 'read' },
  written_page: { weight: 'proposed', action: 'read' },
  suggestion: { weight: 'proposed', action: 'review' },
  proposed_point: { weight: 'proposed', action: 'review' },
  status_proposal: { weight: 'proposed', action: 'review' },
  skill_proposal: { weight: 'proposed', action: 'read' },
}

/** What makes one entry of a kind another than the rest of it. */
export interface Special {
  /** Its last day is over, it stops waiting within a day, or its work item has the priority Urgent. */
  isUrgent?: boolean
  /** A comment in which the agent says what is wrong: nobody waits for an answer. */
  isFlag?: boolean
  /** A difference between two documents, without any code. */
  isBetweenDocuments?: boolean
  /** Nothing to answer is left, only what was made of the answers. */
  isOnlyToRead?: boolean
  /** The person says what they know, and somebody else decides. */
  isToAnswer?: boolean
  /** Somebody who may not do it themselves asked for it. */
  isAsked?: boolean
  /** Nobody has it yet: the person says who does it. */
  isNobodys?: boolean
}

export function weighed(kind: ProjectWaitKind, is: Special = {}): Said {
  const { weight, action } = WAIT_TABLE[kind]
  return {
    weight: is.isUrgent ? 'urgent' : is.isAsked ? 'stops_others' : is.isFlag ? 'differs' : weight,
    action: is.isFlag || is.isBetweenDocuments ? 'settle' : is.isOnlyToRead ? 'read' : is.isToAnswer ? 'answer' : is.isNobodys ? 'assign' : action,
  }
}

const ALERT_ACTIONS: Readonly<Record<HomePageAlert, ProjectWaitAction>> = { value_elsewhere: 'read', untested: 'draft_tests', source_changed: 'read', summary_behind: 'read', design_behind: 'read', work_behind: 'read', ready: 'ask_approval' }
const RUN_ACTIONS: Readonly<Record<LongRunNeed, ProjectWaitAction>> = { tree: 'decide', go_on: 'go_on', pages: 'read', decisions: 'decide' }
export const weighedRun = (needs: LongRunNeed): Said => ({ ...weighed('long_run'), action: RUN_ACTIONS[needs] })

/** Finished items are a proposal; a reading that stands still is not finished. */
export const weighedPast = (needs: PastWorkNeed): Said => (needs === 'items' ? weighed('past_work') : { weight: 'unfinished', action: 'go_on' })

export const weighedAlert = (alert: HomePageAlert): Said => ({ ...weighed('page_alert'), action: ALERT_ACTIONS[alert] })

/** What the order needs of an entry. */
export type Placed = Pick<ProjectWait, 'weight' | 'since' | 'id'> &
  Partial<Pick<Extract<ProjectWait, { kind: 'difference' }>, 'sides'> & Pick<Extract<ProjectWait, { kind: 'page_alert' }>, 'alert'> & Pick<Extract<ProjectWait, { kind: 'chat_question' }>, 'chatId'> & Pick<Extract<ProjectWait, { kind: 'long_run' }>, 'runId'> & Pick<Extract<ProjectWait, { kind: 'wrong_code' }>, 'isMine' | 'priority'>>

/**
 * Its place among those of the same weight: code that was decided to be wrong and whose work has the priority High (or Urgent), a difference with the code and
 * the other code that is wrong, one between two pages, a flag or an item whose requirement changed; a question of the agent, the alerts of a page in their order, an old system or the reading of the past that is paused.
 * A long run is before all of these: it is the whole product that waits.
 */
function rankOf(wait: Placed): number {
  if (wait.alert !== undefined) return HOME_PAGE_ALERTS.indexOf(wait.alert) + 1
  if (wait.weight === 'unfinished') return wait.runId !== undefined ? -1 : wait.chatId === undefined ? HOME_PAGE_ALERTS.length + 1 : 0
  if (wait.weight !== 'differs') return 0
  if (wait.isMine !== undefined) return wait.priority === 'high' || wait.priority === 'urgent' ? 0 : 1
  return wait.sides === undefined ? 3 : wait.sides.some((s) => s.kind === 'code') ? 1 : 2
}

/** The place of an entry in the list; equal for no two of them. */
export type WaitPlace = readonly [weight: number, rank: number, since: string, id: string]
export const placeOf = (wait: Placed): WaitPlace => [PROJECT_WAIT_WEIGHTS.indexOf(wait.weight), rankOf(wait), wait.since, wait.id]

export function comparePlaces(a: WaitPlace, b: WaitPlace): number {
  if (a[0] !== b[0]) return a[0] - b[0]
  if (a[1] !== b[1]) return a[1] - b[1]
  if (a[2] !== b[2]) return a[2] < b[2] ? -1 : 1
  return a[3] === b[3] ? 0 : a[3] < b[3] ? -1 : 1
}

export const inOrder = <T extends Placed>(waits: readonly T[]): T[] => [...waits].sort((a, b) => comparePlaces(placeOf(a), placeOf(b)))
