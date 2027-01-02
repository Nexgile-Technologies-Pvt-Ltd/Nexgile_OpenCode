/**
 * What a person reads when the server refused for a reason that no page has words of its own for: `specsProblem` and `agentProblem` ask here
 * before they say that something is not possible "as things are now". `__tests__/refusal-words.test.ts` reads the server's code and is red
 * when it gives a reason that nothing in the app knows.
 */
import { budgetWords } from '../budgets/refusal'
import { formatNumber } from '../format'
import { codeOf, detailNumber, detailsOf, detailString, reasonOf, statusOf } from '../shell/errors'

/** Where a try a moment later may work. */
const SOON: ReadonlySet<string> = new Set(['scope_changing', 'object_not_ready', 'at_work', 'disk_full', 'no_changes'])

export const REFUSAL_KEYS: Readonly<Record<string, string>> = {
  // the disk of the database or of the files is full: everything can be read, and nothing can be saved
  disk_full: 'web.common.noRoom',
  // the database can only be read for a while: another server takes its place, or its provider has stopped it
  no_changes: 'web.common.noChanges',
  // its place was deleted between the look at it and the writing
  gone_meanwhile: 'specs.refusals.goneMeanwhile',
  // a document, a feature, a file
  feature_retired: 'specs.refusals.featureRetired',
  has_criteria: 'specs.refusals.hasCriteria',
  landed: 'specs.refusals.changeLanded',
  kept: 'specs.refusals.versionKept',
  no_overview: 'specs.refusals.noOverview',
  object_not_ready: 'specs.refusals.fileNotReady',
  scope_changing: 'specs.refusals.scopeChanging',
  // the repositories of the project
  imported: 'specs.refusals.repositoryImported',
  repository_unread: 'specs.refusals.repositoryUnread',
  // work items
  not_canceled: 'specs.refusals.notCanceled',
  phase_gone: 'specs.refusals.phaseGone',
  // the work that is already done
  one_left: 'specs.pastWork.refused.oneLeft',
  reading_state: 'specs.pastWork.refused.readingState',
  // where the code and the documents differ, open points
  at_work: 'specs.refusals.agentAtWork',
  nothing_rests: 'specs.refusals.nothingRests',
  nothing_to_change: 'specs.refusals.nothingToChange',
  nothing_to_do: 'specs.refusals.nothingToDo',
  point_not_wrong: 'specs.refusals.pointNotWrong',
  // what the agent is asked for
  no_open_items: 'specs.agent.check.errors.noOpenItems',
  not_linked: 'specs.refusals.featureNotLinked',
  form_waits: 'specs.refusals.formWaits',
  nothing_to_form: 'specs.refusals.nothingToForm',
  // meetings
  no_other_place: 'specs.refusals.noOtherPlace',
  point_taken: 'specs.refusals.pointTaken',
  not_read: 'specs.refusals.meetingNotRead',
  nothing_to_ask: 'specs.refusals.nothingToAsk',
  private: 'specs.knowledge.meeting.not.private',
  // somebody from outside the organisation
  question_set: 'specs.refusals.endsWithQuestions',
  // an old system: what is dropped, its proofs, its switching off
  closing_confirmed: 'specs.refusals.closingConfirmed',
  closing_proof: 'specs.refusals.closingProof',
  not_the_second_person: 'specs.refusals.notTheSecondPerson',
  nothing_measured: 'specs.refusals.nothingMeasured',
  project_read_only: 'specs.refusals.projectReadOnly',
  second_person_needed: 'specs.refusals.secondPersonNeeded',
}

/** The sentence of the reason that the server gave, or null when it has none here. */
export function refusalWords(error: unknown): { key: string; retryable?: true } | null {
  const reason = reasonOf(error)
  if (!reason || !Object.hasOwn(REFUSAL_KEYS, reason)) return null
  return { key: REFUSAL_KEYS[reason]!, ...(SOON.has(reason) ? { retryable: true as const } : {}) }
}

/** What there can be no more of (`details.limit` of 422 `limit_reached`), with the number and what to do. */
export const LIMIT_KEYS: Readonly<Record<string, string>> = {
  comments_per_item: 'specs.refusals.limits.commentsOfItem',
  comments_per_thread: 'specs.refusals.limits.repliesOfComment',
  design_categories_per_project: 'specs.designCategories.full',
  design_documents_per_project: 'specs.refusals.limits.designs',
  documents_per_project: 'specs.refusals.limits.documents',
  features_per_project: 'specs.refusals.limits.features',
  features_per_spec: 'specs.refusals.limits.featuresOfSpec',
  folders_per_project: 'specs.refusals.limits.folders',
  goals_per_requirement: 'specs.refusals.limits.goalsOfRequirement',
  members_per_project: 'specs.refusals.limits.members',
  needs_per_requirement: 'specs.refusals.limits.needsOfRequirement',
  own_cases_per_list: 'specs.refusals.limits.ownCases',
  past_work_phases: 'specs.refusals.limits.pastPhases',
  phases_per_project: 'specs.refusals.limits.phases',
  project_documents_per_project: 'specs.refusals.limits.projectDocuments',
  projects_per_org: 'specs.refusals.limits.projects',
  rehearsals_per_spec: 'specs.refusals.limits.rehearsals',
  repositories_per_project: 'specs.refusals.limits.repositories',
  rule_changes_per_spec: 'specs.refusals.limits.ruleChanges',
  saved_views_per_person: 'specs.refusals.limits.ownViews',
  shared_views_per_project: 'specs.refusals.limits.sharedViews',
  shares_per_document: 'specs.refusals.limits.shares',
  skills_per_project: 'specs.refusals.limits.skills',
  specs_per_project: 'specs.refusals.limits.specs',
  threads_per_document: 'specs.refusals.limits.commentsOfDocument',
  transition_features_per_step: 'specs.refusals.limits.featuresOfStep',
  work_items_per_project: 'specs.refusals.limits.workItems',
}

/** Limits of a size: the server counts bytes, and the page says KB. */
export const SIZE_KEYS: Readonly<Record<string, string>> = {
  document_bytes: 'specs.refusals.limits.documentSize',
  template_bytes: 'specs.refusals.limits.templateSize',
}

/** Which limit is reached, or null: then the page says that one is. */
export function limitWords(error: unknown): { key: string; values: Record<string, string> } | null {
  if (codeOf(error) !== 'limit_reached') return null
  const limit = detailString(error, 'limit')
  const max = detailNumber(error, 'max')
  if (!limit || max === undefined) return null
  if (Object.hasOwn(LIMIT_KEYS, limit)) return { key: LIMIT_KEYS[limit]!, values: { max: formatNumber(max) } }
  return Object.hasOwn(SIZE_KEYS, limit) ? { key: SIZE_KEYS[limit]!, values: { size: formatNumber(Math.floor(max / 1024)) } } : null
}

/** Limits of the organisation's plan and of its budget (`details.limitKey` of 402 `quota_exceeded`). */
export const PLAN_KEYS: Readonly<Record<string, string>> = {
  'storage.bytes.max': 'specs.refusals.limits.storage',
  'specs.agent_jobs.daily': 'specs.agent.errors.jobsDaily',
  'specs.agent.daily_cost': 'specs.agent.errors.dailyCost',
}

/**
 * The day's cost of the agent is not reached: what runs now holds the rest of it until it ends, as when many people ask at the same
 * time. So nobody is told to come back tomorrow. Null for every other refusal.
 */
export function heldDayWords(error: unknown): { key: string } | null {
  const details = detailsOf(error)
  if (details.held !== true || details.limitKey !== 'specs.agent.daily_cost') return null
  return { key: details.raisable === true ? 'specs.agent.errors.dailyCostHeldRaisable' : 'specs.agent.errors.dailyCostHeld' }
}

/** A limit in money that is not the day's cost of the agent simply reached: a budget (CTL-1), or that day's cost while what runs holds the rest of it. */
export const moneyWords = (error: unknown): { key: string; values?: Record<string, string> } | null => budgetWords(error) ?? heldDayWords(error)

/** What the plan does not allow any more, or null for another refusal. */
export function planWords(error: unknown): { key: string; values?: Record<string, string> } | null {
  if (codeOf(error) !== 'quota_exceeded' && statusOf(error) !== 402) return null
  const money = moneyWords(error)
  if (money) return money
  const limit = detailString(error, 'limitKey') ?? ''
  return { key: Object.hasOwn(PLAN_KEYS, limit) ? PLAN_KEYS[limit]! : 'specs.refusals.limits.plan' }
}
