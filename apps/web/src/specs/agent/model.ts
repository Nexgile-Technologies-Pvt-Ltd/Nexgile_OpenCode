/**
 * What the agent's buttons and job panel show (SAG-01 step 8), without React: which document an agent job may target,
 * when the buttons show, the passage Ask agent sends (quoted as SPC-04 and the server's `findQuote` read the document),
 * the job's status, error and cost words, and the sentence of a refused request.
 *
 * The words are `specs.agent.*` keys, never the API's English `message` (PLT-01).
 */
import { formatDollars } from '../../format'
import { AGENT_JOB_ERRORS, AGENT_JOB_LIMITS, ERROR_CODES, isFinalAgentJobStatus, type AgentJob, type AgentJobSelection, type AgentJobStatus, type AgentJobTarget, type Suggestion } from '@nexgile/platform-client'
import { codeOf, detailNumber, detailsOf, detailString, isHandledBySession, reasonOf, retryAfterOf, statusOf } from '../../shell/errors'
import { personalDataErrorKey } from '../personal-data/model'
import { moneyWords, refusalWords } from '../refusal-words'
import { specsProblem } from '../specs-errors'
import type { SpecDocumentContext } from '../editor/registries'

/** The side panel tab of the job panel. */
export const AGENT_PANEL_ID = 'agent'

/** The spec documents an agent drafts; a project's steering documents by name. */
const SPEC_TARGETS = new Set<string>(['requirements', 'bugfix', 'design', 'tasks'])
const STEERING_NAMES = new Set<string>(['product', 'tech', 'structure'])

/** The job target of the open document, or null when the agent cannot work on it (another project document). */
export function agentTargetOf(ctx: Pick<SpecDocumentContext, 'kind' | 'specId' | 'name'>): AgentJobTarget | null {
  if (ctx.specId) return SPEC_TARGETS.has(ctx.kind) ? (ctx.kind as AgentJobTarget) : null
  if (ctx.kind === 'steering' && ctx.name && STEERING_NAMES.has(ctx.name)) return `steering-${ctx.name}` as AgentJobTarget
  return null
}

/** Draft with agent, Refine with agent and Ask agent show to people who may edit, while they are not only viewing. */
export function agentActionsShown(ctx: Pick<SpecDocumentContext, 'kind' | 'specId' | 'name' | 'allowed' | 'mode'>): boolean {
  return ctx.mode !== 'viewing' && ctx.allowed.includes('document.edit') && agentTargetOf(ctx) !== null
}

/** The body fields that name the target: `specId` for a spec's document, `documentId` for a steering document. */
export function targetBody(ctx: Pick<SpecDocumentContext, 'kind' | 'specId' | 'name' | 'documentId'>): { target: AgentJobTarget; specId?: string; documentId?: string } | null {
  const target = agentTargetOf(ctx)
  if (!target) return null
  return ctx.specId ? { target, specId: ctx.specId } : { target, documentId: ctx.documentId }
}

// ── the passage of Ask agent ────────────────────────────────────────────────

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff

/** The last `max` UTF-16 units of `s`, never starting inside a surrogate pair. */
export function lastChars(s: string, max: number): string {
  if (s.length <= max) return s
  let out = s.slice(s.length - max)
  if (out.length > 0 && isLow(out.charCodeAt(0))) out = out.slice(1)
  return out
}

/** The first `max` UTF-16 units of `s`, never ending inside a surrogate pair. */
export function firstChars(s: string, max: number): string {
  if (s.length <= max) return s
  let out = s.slice(0, max)
  if (out.length > 0 && isHigh(out.charCodeAt(out.length - 1))) out = out.slice(0, -1)
  return out
}

/** What a quote is read from: a ProseMirror document (only what is used here, so that no page needs the editor for it). */
export interface QuotableDoc {
  resolve(pos: number): { start(): number; end(): number }
  nodesBetween(from: number, to: number, f: (node: QuotableNode, pos: number) => boolean | void): void
}
interface QuotableNode {
  isText: boolean
  isTextblock: boolean
  isLeaf: boolean
  isBlock: boolean
  text?: string | undefined
  type: { name: string }
  attrs: Readonly<Record<string, unknown>>
  marks: ReadonlyArray<{ type: { name: string } }>
}

/** Words or a block that a waiting suggestion adds: they are not in the document yet, and the agent never reads them there. */
const waits = (node: QuotableNode) => node.marks.some((m) => m.type.name === 'suggestionInsert') || String(node.attrs.suggestion ?? '').startsWith('insert:')

/** The text of a range as the document has it, its blocks on lines of their own, without what waiting suggestions add. */
function writtenText(doc: QuotableDoc, from: number, to: number, leafText: (leaf: QuotableNode) => string, keepWaiting = false): string {
  let text = ''
  let isFirst = true
  doc.nodesBetween(from, to, (node, pos) => {
    if (!keepWaiting && waits(node)) return false
    const own = node.isText ? node.text!.slice(Math.max(from, pos) - pos, to - pos) : node.isLeaf ? leafText(node) : ''
    if (node.isTextblock || (node.isBlock && node.isLeaf && own)) {
      if (!isFirst) text += '\n'
      isFirst = false
    }
    text += own
    return true
  })
  return text
}

/** An inline leaf as the server's quote text has it (spec-editor's `docText`): a line break is a newline, others U+FFFC. */
const leafText = (leaf: { type: { name: string } }) => (leaf.type.name === 'hardBreak' ? '\n' : '￼')

/** `waiting`: nothing is selected but words that a waiting suggestion adds. */
export type SelectionQuote = { ok: true; selection: AgentJobSelection } | { ok: false; reason: 'empty' | 'tooLong' | 'waiting' }

/**
 * AGT-4.3: a selection's whole text for Add to chat (up to the chat's 64 KB of passages, checked by the box): blocks on
 * lines of their own, a hard break as a line break, and nothing for an image or another leaf without text. Words that a
 * waiting suggestion adds go only when nothing else is selected: beside the words they replace they would read as one text.
 */
export function selectionText(doc: QuotableDoc, range: { from: number; to: number }): string {
  const [from, to] = [Math.min(range.from, range.to), Math.max(range.from, range.to)]
  const leaf = (node: QuotableNode) => (node.type.name === 'hardBreak' ? '\n' : '')
  const written = writtenText(doc, from, to, leaf)
  return written.trim() ? written : writtenText(doc, from, to, leaf, true)
}

/**
 * The selected passage as Ask agent sends it: its text (textblocks joined by a newline, as the server reads the
 * document, which has none of what waiting suggestions add) with up to 64 characters before and after it in its blocks, as SPC-04 quotes a suggestion. A passage over
 * 2,000 characters is refused, not cut: the agent would work on another passage than the one selected.
 */
export function selectionQuote(doc: QuotableDoc, range: { from: number; to: number }): SelectionQuote {
  const from = Math.min(range.from, range.to)
  const to = Math.max(range.from, range.to)
  const exact = writtenText(doc, from, to, leafText)
  if (exact.trim() === '') return { ok: false, reason: writtenText(doc, from, to, leafText, true).trim() === '' ? 'empty' : 'waiting' }
  if (exact.length > AGENT_JOB_LIMITS.selectionExactChars) return { ok: false, reason: 'tooLong' }
  const before = writtenText(doc, doc.resolve(from).start(), from, leafText)
  const after = writtenText(doc, to, doc.resolve(to).end(), leafText)
  const prefix = lastChars(before, AGENT_JOB_LIMITS.selectionContextChars)
  const suffix = firstChars(after, AGENT_JOB_LIMITS.selectionContextChars)
  return { ok: true, selection: { exact, ...(prefix ? { prefix } : {}), ...(suffix ? { suffix } : {}) } }
}

// ── the job ─────────────────────────────────────────────────────────────────

export const STATUS_KEYS: Readonly<Record<AgentJobStatus, string>> = {
  queued: 'specs.agent.status.queued',
  dispatched: 'specs.agent.status.dispatched',
  running: 'specs.agent.status.running',
  succeeded: 'specs.agent.status.succeeded',
  failed: 'specs.agent.status.failed',
  canceled: 'specs.agent.status.canceled',
  refused: 'specs.agent.status.refused',
}

export const KIND_KEYS: Readonly<Record<string, string>> = {
  draft: 'specs.agent.panel.kindDraft',
  refine: 'specs.agent.panel.kindRefine',
  // SAG-08: an analysis is a job of its document too (its rewrites are the run's suggestions)
  analyze_requirements: 'specs.agent.panel.kindAnalyze',
  // DOC-1.2: a finished spec's update of a feature document it changes (the job is the feature document's)
  feature_update: 'specs.agent.panel.kindFeatureUpdate',
  // DPH-1: the rules of a page of a feature become requirements with criteria
  requirement_form: 'specs.agent.panel.kindRequirementForm',
  // RUL-7: the agent reads what changed in the code of a feature
  feature_recheck: 'specs.agent.panel.kindFeatureRecheck',
  // RPO-15: the agent reads what a fork of the product does differently
  fork_difference: 'specs.agent.panel.kindForkDifference',
  // RUL-6: the agent reads the code of a feature again without seeing its rules
  feature_second_look: 'specs.agent.panel.kindSecondLook',
  // RPO-16: the agent compares the rules of features in several projects
  compare_features: 'specs.agent.panel.kindCompareFeatures',
  // RUL-9: the agent compares old specs with today's documents
  compare_old_specs: 'specs.agent.panel.kindCompareOldSpecs',
  // OLD-4: the agent looks for the rules of the code in the old specs
  find_rules_in_old_specs: 'specs.agent.panel.kindFindRulesInOldSpecs',
  sort_code: 'specs.agent.panel.kindSortCode',
  // PAS-1: the agent says what the merged work of a project was
  read_past_work: 'specs.agent.panel.kindReadPastWork',
  // SOU-5: the agent says how well tickets and change requests fit requirements
  match_tickets: 'specs.agent.panel.kindMatchTickets',
  skill_try: 'specs.agent.panel.kindSkillTry',
  // OLD-3: the agent reads rules beside their code, and writes those again that are wrong
  check_rules: 'specs.agent.panel.kindCheckRules',
  rewrite_rules: 'specs.agent.panel.kindRewriteRules',
  // WHL-1: agents read a part of the product each, and one makes a tree of features of what they found
  read_product: 'specs.agent.panel.kindReadProduct',
  product_tree: 'specs.agent.panel.kindProductTree',
  // OLD-6: the agent reads the sentences in which a word was exchanged, writes rules again, or reads the new words beside the code
  check_sentences: 'specs.agent.panel.kindCheckSentences',
  // SOU-3: the agent says which places of a value that changed mean the same
  same_value: 'specs.agent.panel.kindSameValue',
  reword_rules: 'specs.agent.panel.kindRewordRules',
  // DPH-5: a second agent looks whether a page is complete
  check_depth: 'specs.agent.panel.kindCheckDepth',
  check_new_words: 'specs.agent.panel.kindCheckNewWords',
  // RVW-5: the agent writes a question with answers for each finding of a review
  review_questions: 'specs.agent.panel.kindReviewQuestions',
  meeting_points: 'specs.agent.panel.kindMeetingPoints',
  meeting_cases: 'specs.agent.panel.kindMeetingCases',
  // NXT-1: the agent looks what follows from a meeting, a run, a decision or a question
  outside_actions: 'specs.agent.panel.kindOutsideActions',
  comment_checks: 'specs.agent.panel.kindCommentChecks',
  // WHL-2: a person said in words what the tree of the product should be
  change_feature_tree: 'specs.agent.panel.kindFeatureTree',
  // WHL-5: what a line of the report of a run costs when it is wrong
  weigh_report: 'specs.agent.panel.kindRunReport',
  report_change: 'specs.agent.panel.kindPageChange',
  // MAP-4: the design of a feature follows a finished spec
  design_update: 'specs.agent.panel.kindDesignUpdate',
  // NXT-2: several models answer a question of a chat, and judge each other
  several_answers: 'specs.agent.panel.kindSeveralAnswers',
}

export function isActive(job: Pick<AgentJob, 'status'> | null): boolean {
  return job !== null && !isFinalAgentJobStatus(job.status)
}

/** The sentence of a job that ended without its suggestions (`errorCode`), or null. */
export function jobErrorKey(job: Pick<AgentJob, 'status' | 'errorCode'>): string | null {
  if (job.status === 'succeeded' || !isFinalAgentJobStatus(job.status)) return null
  const code = job.errorCode
  if (code && Object.hasOwn(AGENT_JOB_ERRORS, code)) return AGENT_JOB_ERRORS[code as keyof typeof AGENT_JOB_ERRORS]
  return job.status === 'canceled' ? AGENT_JOB_ERRORS.canceled : AGENT_JOB_ERRORS.turn_failed
}

/** Whole seconds the job has run (from its start, or from its request while queued) until it ended or `now`. */
export function elapsedSeconds(job: Pick<AgentJob, 'createdAt' | 'startedAt' | 'finishedAt'>, now: number): number {
  const from = Date.parse(job.startedAt ?? job.createdAt)
  const until = job.finishedAt ? Date.parse(job.finishedAt) : now
  if (!Number.isFinite(from) || !Number.isFinite(until)) return 0
  return Math.max(0, Math.floor((until - from) / 1000))
}

/** "45 s", "2 min 05 s", "1 h 02 min". */
export function durationWords(seconds: number, t: (key: string, values?: Record<string, unknown>) => string): string {
  if (seconds < 60) return t('specs.agent.panel.seconds', { s: seconds })
  if (seconds < 3600) return t('specs.agent.panel.minutes', { m: Math.floor(seconds / 60), s: String(seconds % 60).padStart(2, '0') })
  return t('specs.agent.panel.hours', { h: Math.floor(seconds / 3600), m: String(Math.floor((seconds % 3600) / 60)).padStart(2, '0') })
}

/** What the agent's work cost, in US dollars ("$1.20", "$0.0042"). */
export const costWords = (usd: number, locale: string): string => formatDollars(usd, { locale })

/** Whether `userId` may cancel the job: the person who asked, or a project Admin (the server checks the same). */
export function canCancel(job: Pick<AgentJob, 'status' | 'requestedBy'>, userId: string | null, allowed: readonly string[]): boolean {
  if (!isActive(job)) return false
  return (userId !== null && job.requestedBy === userId) || allowed.includes('project.manage')
}

/** The pending suggestions an agent job made (its `agentRunId`). */
export function suggestionsOfRun(pending: readonly Suggestion[], jobId: string): Suggestion[] {
  // a job an automation started suggests as the automation (SAG-04), with its run kept
  return pending.filter(s => s.status === 'pending' && (s.source === 'agent' || s.source === 'automation') && s.sourceRef.agentRunId === jobId)
}

// ── a refused request ───────────────────────────────────────────────────────

export interface AgentProblem {
  key: string
  values?: Record<string, string | number>
  /** Pressing the button again may work (a 5xx, 503, the network). */
  retryable?: boolean
  /** A 401 and the like: the session shows what happens next. */
  silent?: boolean
  /**
   * The chat: where the person pressed what was refused, so that the sentence stands there and not above a chat of
   * several screens: at the question box, or at the proposal with that button. Absent: above the chat.
   */
  at?: 'question' | { messageId: string; proposalId: string }
}

/** ACC-2: the sentences of 409 `agent_not_ready`, which the setup card says in its own words. */
export const NOT_READY_PROBLEMS: ReadonlySet<string> = new Set(['specs.agent.errors.agentNotReady', 'specs.agent.errors.agentNotShared', 'specs.agent.errors.agentConnectionFailing', 'specs.agent.errors.guestsOff'])

/** ACC-2: the sentence of each reason of 409 `agent_not_ready` (`no_default_connection` is ERROR_CODES' own). */
export const NOT_READY_KEYS: Readonly<Record<string, string>> = {
  connection_not_shared: 'specs.agent.errors.agentNotShared',
  connection_failing: 'specs.agent.errors.agentConnectionFailing',
  // SGN-10: the organisation lets no guest ask
  guests_off: 'specs.agent.errors.guestsOff',
}

/** The create route's own refusals, with the sentence `ERROR_CODES` names for each. */
const CREATE_CODES = ['invalid_target', 'document_too_large', 'phase_gate', 'phase_approved'] as const

/** GRN-6.2: a picked source the server refused (404 `source_not_found`); `values.index` is its place in the request. */
export const SOURCE_NOT_FOUND = 'specs.agent.errors.sourceNotFound'

/** The refusal of a picked source with its name, when the box still holds the sources as they were sent. */
export function namedSourceProblem(problem: AgentProblem | null, picked: ReadonlyArray<{ label: string }>): AgentProblem | null {
  if (problem?.key !== SOURCE_NOT_FOUND) return problem
  const source = picked[Number(problem.values?.index)]
  return source ? { key: 'specs.agent.errors.sourceNotFoundNamed', values: { name: source.label } } : problem
}

/** The sentence of a day whose cost is reached, where the organisation's owners and admins can raise the limit (Settings > AI). */
export const DAY_COST_RAISABLE = 'specs.agent.errors.dailyCostRaisable'
/** Whether they can: not on Nexgile's own model, whose limit is the service's. */
export const raisable = (error: unknown): boolean => detailsOf(error).raisable === true

/** The sentence of a failed create or cancel call. */
export function agentProblem(error: unknown): AgentProblem {
  if (isHandledBySession(error)) return { key: 'specs.agent.errors.unexpected', silent: true }
  const code = codeOf(error)
  const status = statusOf(error)
  // SRC-15: the file is not for AI, by its confidentiality label
  if (code === 'invalid_target' && detailString(error, 'reason') === 'kept_by_label') return { key: 'specs.agent.errors.keptByLabel' }
  // what is asked for has nothing to work on, or is at work: not "pick another document"
  const refusal = refusalWords(error)
  if (refusal) return refusal
  if (code && (CREATE_CODES as readonly string[]).includes(code)) return { key: ERROR_CODES[code as (typeof CREATE_CODES)[number]].i18nKey }
  // DSI-6: personal data in a question or in a change the agent proposed
  const personalData = personalDataErrorKey(error)
  if (personalData) return { key: personalData }
  // ACC-2: no AI connection the agent can use, for a job and for Ask the agent's question alike
  if (code === 'agent_not_ready') {
    const reason = detailString(error, 'reason')
    return { key: reason && Object.hasOwn(NOT_READY_KEYS, reason) ? NOT_READY_KEYS[reason]! : ERROR_CODES.agent_not_ready.i18nKey }
  }
  if (code === 'job_running') {
    const name = detailString(error, 'requestedByName')
    return name ? { key: 'specs.agent.errors.jobRunningBy', values: { name } } : { key: ERROR_CODES.job_running.i18nKey }
  }
  // GRN-6.2: only picking sources is off (`specs.agent_job_sources`), not the agent
  if (code === 'feature_disabled' && detailString(error, 'flag') === 'specs.agent_job_sources') return { key: 'specs.agent.errors.sourcesDisabled' }
  if (code === 'feature_disabled') return { key: AGENT_JOB_ERRORS.feature_disabled }
  if (code === 'quota_exceeded' || status === 402) {
    return moneyWords(error) ?? { key: detailString(error, 'limitKey') === 'specs.agent_jobs.daily' ? 'specs.agent.errors.jobsDaily' : raisable(error) ? DAY_COST_RAISABLE : 'specs.agent.errors.dailyCost' }
  }
  // SGN-10: a guest has a number of answers for each month
  if (code === 'rate_limited' && detailString(error, 'reason') === 'guest_month') return { key: 'specs.agent.errors.guestMonth', values: { count: detailNumber(error, 'limit') ?? 0 } }
  // SAG-09: a person has a number of answers for each day
  if (code === 'rate_limited' && detailString(error, 'reason') === 'person_day') return { key: 'specs.agent.errors.personDay', values: { count: detailNumber(error, 'limit') ?? 0 } }
  if (code === 'rate_limited' || status === 429) return { key: 'specs.agent.errors.rateLimited', values: { minutes: Math.max(1, Math.ceil(retryAfterOf(error, 60) / 60)) } }
  if (code === 'validation_failed') return { key: 'specs.agent.errors.invalidInput' }
  // SGN-7: with a role on a part of the project: what is asked for is outside of it
  if (reasonOf(error) === 'outside_area') return { key: 'specs.areas.errors.outside' }
  if (code === 'forbidden' || status === 403) return { key: 'specs.agent.errors.forbidden' }
  // GRN-6.1/6.2: a picked source was deleted meanwhile, or the person lost access to it: which one (the box names it)
  if ((code === 'not_found' || status === 404) && detailString(error, 'reason') === 'source_not_found') return { key: SOURCE_NOT_FOUND, values: { index: detailNumber(error, 'index') ?? -1 } }
  if (code === 'not_found' || status === 404) return { key: 'specs.agent.errors.gone' }
  if (code === 'network' || code === 'timeout') return { key: 'specs.agent.errors.offline', retryable: true }
  if (code === 'unavailable' || status === 503) return { key: 'specs.agent.errors.unavailable', retryable: true }
  // refused for something that is not the agent's own, such as a repository that cannot be read: the words of every page of Specs
  if (status !== undefined && status < 500) {
    const { key, values, retryable } = specsProblem(error)
    if (!key.startsWith('specs.project.errors.unexpected')) return { key, ...(values ? { values } : {}), ...(retryable ? { retryable } : {}) }
  }
  return { key: 'specs.agent.errors.unexpected', retryable: true }
}

/** Why a job left nothing: its `errorCode`, or the code that a request for it was refused with. */
export function jobProblem({ code, reason }: { code: string; reason: string | null }): AgentProblem {
  if (Object.hasOwn(AGENT_JOB_ERRORS, code) && code !== 'agent_not_ready') return { key: AGENT_JOB_ERRORS[code as keyof typeof AGENT_JOB_ERRORS] }
  return agentProblem({ code, details: { reason, limitKey: reason } })
}
