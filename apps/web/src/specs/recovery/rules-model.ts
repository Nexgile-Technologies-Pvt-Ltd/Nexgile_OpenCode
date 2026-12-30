/**
 * OLD-3: the words of the rules that a run reads beside their code (docs/specs/rule-verdicts.md): where each one is and why, what
 * a reader said, which of them the page shows, and the sentences for what the API refuses. No React.
 */
import type { CodeVerdict, RuleVerdictCounts, RuleVerdictReason, RuleVerdictState, RuleVerdictVersion, RuleVerdictView } from '@nexgile/platform-client'
import { detailString, reasonOf } from '../../shell/errors'
import { recoveryProblem, type RecoveryProblem, type RuleShown } from './model'

export const RULE_SHOWN_KEYS = {
  person: 'specs.recovery.rules.show.person',
  to_accept: 'specs.recovery.rules.show.toAccept',
  agrees: 'specs.recovery.rules.show.agrees',
  open: 'specs.recovery.rules.show.open',
  decided: 'specs.recovery.rules.show.decided',
  skipped: 'specs.recovery.rules.show.skipped',
  all: 'specs.recovery.rules.show.all',
} as const satisfies Record<RuleShown, string>

/** The name of a filter. In a run that has ended nothing is being checked any more: those rules were not reached. */
export const shownKey = (shown: RuleShown, isOver: boolean): string => (shown === 'open' && isOver ? 'specs.recovery.rules.notReached' : RULE_SHOWN_KEYS[shown])

export const countOf = (counts: RuleVerdictCounts, shown: RuleShown): number => (shown === 'agrees' ? counts.agree : shown === 'to_accept' ? counts.toAccept : counts[shown])
/** What the list opens with where nobody chose: the rules that need somebody, those that wait for a decision first. */
export const firstShown = (counts: RuleVerdictCounts): RuleShown => (['person', 'to_accept'] as const).find((s) => countOf(counts, s) > 0) ?? 'person'
export const stateQuery = (shown: RuleShown): { state?: RuleVerdictState } => (shown === 'all' ? {} : { state: shown })

/** The rules of a run that somebody or nobody has to look at any more. */
export const rulesChecked = ({ all, open }: RuleVerdictCounts): number => all - open

const REASON_KEYS = {
  rounds: 'specs.recovery.rules.reason.rounds',
  cannot_tell: 'specs.recovery.rules.reason.cannotTell',
  no_answer: 'specs.recovery.rules.reason.noAnswer',
  confirmed: 'specs.recovery.rules.reason.confirmed',
  code_gone: 'specs.recovery.rules.reason.codeGone',
  created_meanwhile: 'specs.recovery.rules.reason.createdMeanwhile',
  not_placed: 'specs.recovery.rules.reason.notPlaced',
  changed_meanwhile: 'specs.recovery.rules.reason.changedMeanwhile',
  code_changed: 'specs.recovery.rules.reason.codeChanged',
  code_is_wrong: 'specs.recovery.rules.reason.codeIsWrong',
  no_evidence: 'specs.recovery.rules.reason.noEvidence',
  no_access: 'specs.recovery.rules.reason.noAccess',
  hidden: 'specs.recovery.rules.reason.hidden',
} as const satisfies Record<RuleVerdictReason, string>

const STATE_KEYS = {
  open: 'specs.recovery.rules.state.open',
  agrees: 'specs.recovery.rules.state.agrees',
  to_accept: 'specs.recovery.rules.state.toAccept',
  person: 'specs.recovery.rules.state.person',
  decided: 'specs.recovery.rules.state.decided',
  skipped: 'specs.recovery.rules.state.skipped',
} as const satisfies Record<RuleVerdictState, string>

/** Its words are not the first ones, so an agent wrote it again. */
export const isWrittenAgain = (rule: Pick<RuleVerdictView, 'versions' | 'text'>): boolean => rule.versions.length > 1 && rule.versions[0]!.text !== rule.text

/** Where a rule is, in a word or two. `isOver`: its run has ended, so nothing is being checked any more. */
export const ruleStateKey = (rule: Pick<RuleVerdictView, 'state' | 'versions' | 'text' | 'turnedDown' | 'changedSince'>, isOver = false): string =>
  rule.state === 'open' && isOver ? 'specs.recovery.rules.notReached' : rule.turnedDown ? 'specs.recovery.rules.state.turnedDown' : rule.changedSince ? 'specs.recovery.rules.state.changedSince' : rule.state === 'agrees' && isWrittenAgain(rule) ? 'specs.recovery.rules.state.writtenAgain' : STATE_KEYS[rule.state]
/** Why a person is asked or nobody reads it; what somebody decided needs no reason any more. */
export const ruleReasonKey = ({ state, reason }: Pick<RuleVerdictView, 'state' | 'reason'>): string | null => ((state === 'person' || state === 'skipped') && reason ? REASON_KEYS[reason] : null)

export const VERDICT_KEYS = {
  agrees: 'specs.recovery.rules.verdict.agrees',
  wrong: 'specs.recovery.rules.verdict.wrong',
  not_whole: 'specs.recovery.rules.verdict.notWhole',
  cannot_tell: 'specs.recovery.rules.verdict.cannotTell',
} as const satisfies Record<CodeVerdict, string>
export const verdictKey = (version: Pick<RuleVerdictVersion, 'verdict'>): string => (version.verdict === null ? 'specs.recovery.rules.verdict.none' : VERDICT_KEYS[version.verdict])

/** A person chooses here; the open point of a rule that people confirmed is decided on its own page. */
export const mayChoose = (rule: Pick<RuleVerdictView, 'state' | 'point'>): boolean => rule.state === 'person' && rule.point === null

/** What came of a person's choice. */
export function chosenKey(rule: Pick<RuleVerdictView, 'documentId' | 'suggested'>, version: number): string {
  if (version === 0) return 'specs.recovery.rules.chosen.stays'
  return rule.suggested ? 'specs.recovery.rules.chosen.suggested' : rule.documentId === null ? 'specs.recovery.rules.chosen.proposal' : 'specs.recovery.rules.chosen.done'
}

const REFUSAL_KEYS: Readonly<Record<string, string>> = {
  rule_verdict_state: 'specs.recovery.rules.error.state',
  rule_verdict_point: 'specs.recovery.rules.error.point',
  rule_verdict_waits_in_document: 'specs.recovery.rules.error.waitsInDocument',
}
/** Why its document takes no suggestion now; anything else has the general sentence. */
const NOT_PLACED_KEYS: Readonly<Record<string, string>> = {
  document_approved: 'specs.recovery.rules.error.approved',
  in_the_way: 'specs.recovery.rules.error.inTheWay',
}

export function rulesProblem(error: unknown): RecoveryProblem {
  const reason = reasonOf(error)
  if (reason && Object.hasOwn(REFUSAL_KEYS, reason)) return { key: REFUSAL_KEYS[reason]!, stale: true }
  if (reason === 'rule_verdict_not_placed') {
    const why = detailString(error, 'error')
    return { key: why && Object.hasOwn(NOT_PLACED_KEYS, why) ? NOT_PLACED_KEYS[why]! : 'specs.recovery.rules.error.notPlaced' }
  }
  return recoveryProblem(error)
}
