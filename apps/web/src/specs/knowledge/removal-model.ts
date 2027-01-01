/**
 * The words and rules of files that are deleted because their original had to go (SRC-19), with no React so the tests read
 * them directly: the choices of a source's rule, and what a place of the report is.
 */
import { memberAllows, type KnowledgeFile, type KnowledgeRemoval, type MemberStanding } from '@nexgile/platform-client'
import { codeOf, detailString } from '../../shell/errors'
import type { SpecsProblem } from '../specs-errors'
import { knowledgeProblem } from './model'

/** The section's place on the page of the organisation's files. */
export const REMOVED_ANCHOR = 'removed'
export const REMOVED_PAGE = 20
/** How often the report is read again while a file is still being deleted. */
export const REMOVED_REFRESH_MS = 5_000

/** The choices of a source's rule: after how many days the copy of a file that is gone there goes; null: it stays. */
export const DELETE_AFTER_CHOICES: readonly number[] = [0, 7, 30, 60, 90]

/** The choices with the one that is set, which a script may have set to any day. */
export function deleteAfterChoices(current: number | null): number[] {
  return [...new Set([...DELETE_AFTER_CHOICES, ...(current === null ? [] : [current])])].sort((a, b) => a - b)
}

/** `line`: a sentence for everyone; `option`: a choice of the select; `ask`: the question before it is set. */
export function deleteAfterKey(days: number | null, form: 'line' | 'option' | 'ask' | 'announce'): string {
  if (days === null) return form === 'announce' ? 'specs.knowledge.removal.rule.announce.keep' : 'specs.knowledge.removal.rule.option.keep'
  const when = days === 0 ? 'atOnce' : 'after'
  return RULE_KEYS[form][when]
}
const RULE_KEYS = {
  line: { atOnce: 'specs.knowledge.removal.rule.line.atOnce', after: 'specs.knowledge.removal.rule.line.after' },
  option: { atOnce: 'specs.knowledge.removal.rule.option.atOnce', after: 'specs.knowledge.removal.rule.option.after' },
  ask: { atOnce: 'specs.knowledge.removal.rule.ask.atOnce', after: 'specs.knowledge.removal.rule.ask.after' },
  announce: { atOnce: 'specs.knowledge.removal.rule.announce.atOnce', after: 'specs.knowledge.removal.rule.announce.after' },
} as const

/** Who deletes for legal reasons and reads the report: the organisation's Owners and Admins. */
export const canEraseKnowledge = (who: MemberStanding): boolean => memberAllows(who, 'knowledge.erase')

/** A note written in the editor is a document, and goes as one. */
export const erasable = (file: Pick<KnowledgeFile, 'documentId'>): boolean => file.documentId === null

/** What a place of the report is. The list is open: a kind this page does not know reads as another text here. */
const PLACE_KINDS: Readonly<Record<string, string>> = {
  document: 'specs.knowledge.removal.places.document',
  suggestion: 'specs.knowledge.removal.places.suggestion',
  comment: 'specs.knowledge.removal.places.comment',
  drawing: 'specs.knowledge.removal.places.drawing',
  spec: 'specs.knowledge.removal.places.spec',
  chat: 'specs.knowledge.removal.places.chat',
  agent_job: 'specs.knowledge.removal.places.agentJob',
  work_item: 'specs.knowledge.removal.places.workItem',
  test_case: 'specs.knowledge.removal.places.testCase',
  test_run: 'specs.knowledge.removal.places.testRun',
  test_bug: 'specs.knowledge.removal.places.testBug',
  demand_list: 'specs.knowledge.removal.places.demandList',
  shared_requirement: 'specs.knowledge.removal.places.sharedRequirement',
  open_point: 'specs.knowledge.removal.places.openPoint',
  difference: 'specs.knowledge.removal.places.difference',
  old_spec_decision: 'specs.knowledge.removal.places.oldSpecDecision',
  rule_sample: 'specs.knowledge.removal.places.ruleSample',
  word_change: 'specs.knowledge.removal.places.wordChange',
  value_change: 'specs.knowledge.removal.places.valueChange',
  outside_action_list: 'specs.knowledge.removal.places.outsideActions',
  question_set: 'specs.knowledge.removal.places.questionSet',
  feedback_item: 'specs.knowledge.removal.places.feedbackItem',
  feedback_theme: 'specs.knowledge.removal.places.feedbackTheme',
  ticket: 'specs.knowledge.removal.places.ticket',
  term: 'specs.knowledge.removal.places.term',
  template: 'specs.knowledge.removal.places.template',
  parity_plan: 'specs.knowledge.removal.places.parityPlan',
  cutover_plan: 'specs.knowledge.removal.places.cutoverPlan',
  product_merge: 'specs.knowledge.removal.places.productMerge',
  lost_program: 'specs.knowledge.removal.places.lostProgram',
  platform_upgrade: 'specs.knowledge.removal.places.platformUpgrade',
  release: 'specs.knowledge.removal.places.release',
  automation: 'specs.knowledge.removal.places.automation',
  project: 'specs.knowledge.removal.places.project',
  project_request: 'specs.knowledge.removal.places.projectRequest',
  expert_interview: 'specs.knowledge.removal.places.expertInterview',
  urgent_fix: 'specs.knowledge.removal.places.urgentFix',
  change_request: 'specs.knowledge.removal.places.changeRequest',
  finding: 'specs.knowledge.removal.places.finding',
  skill: 'specs.knowledge.removal.places.skill',
  studio_project: 'specs.knowledge.removal.places.studioProject',
  studio_store: 'specs.knowledge.removal.places.studioStore',
  company_map: 'specs.knowledge.removal.places.companyMap',
  studio_given: 'specs.knowledge.removal.places.studioGiven',
  studio_text: 'specs.knowledge.removal.places.studioText',
  studio_judge: 'specs.knowledge.removal.places.studioJudge',
  studio_decision_table: 'specs.knowledge.removal.places.studioDecisionTable',
  studio_outside_agent: 'specs.knowledge.removal.places.studioOutsideAgent',
  quality_question: 'specs.knowledge.removal.places.qualityQuestion',
  topic: 'specs.knowledge.removal.places.topic',
  knowledge_file: 'specs.knowledge.removal.places.knowledgeFile',
}
export const placeKindKey = (kind: string): string => (Object.hasOwn(PLACE_KINDS, kind) ? PLACE_KINDS[kind]! : 'specs.knowledge.removal.places.other')

/** Why a file was removed. */
export function removalReason(removal: Pick<KnowledgeRemoval, 'reason' | 'source' | 'afterDays' | 'withFileId'>): { key: string; values?: Record<string, unknown> } {
  if (removal.reason === 'legal') return { key: 'specs.knowledge.removal.report.legal' }
  if (removal.reason !== 'source') return { key: 'specs.knowledge.removal.report.removed' }
  if (removal.withFileId !== null) return { key: 'specs.knowledge.removal.report.attached' }
  return removal.source ? { key: 'specs.knowledge.removal.report.goneAt', values: { source: removal.source.name } } : { key: 'specs.knowledge.removal.report.gone' }
}

/** Where the words of a removed file still stand, in one sentence. */
export function placesWords(removal: Pick<KnowledgeRemoval, 'placesState' | 'placeCount'>): { key: string; count?: number } {
  if (removal.placesState === 'waiting') return { key: 'specs.knowledge.removal.report.placesWaiting' }
  if (removal.placesState === 'unknown') return { key: 'specs.knowledge.removal.report.placesUnknown' }
  if (removal.placeCount === 0) return { key: 'specs.knowledge.removal.report.placesNone' }
  return { key: removal.placesState === 'partly' ? 'specs.knowledge.removal.report.placesMore' : 'specs.knowledge.removal.report.places', count: removal.placeCount }
}

/** A refusal of a legal deletion or of the report. */
export function removalProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'feature_disabled') return { key: 'specs.knowledge.removal.errors.off' }
  if (code === 'not_found') return { key: 'specs.knowledge.removal.errors.gone', gone: true }
  if (code === 'conflict' && detailString(error, 'reason') === 'note_is_document') return { key: 'specs.knowledge.removal.errors.note' }
  return knowledgeProblem(error)
}
