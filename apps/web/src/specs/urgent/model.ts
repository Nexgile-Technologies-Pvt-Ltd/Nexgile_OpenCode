/** The words and rules of the urgent fixes' pages (IMP-5), with no React. */
import { AGENT_JOB_ERRORS, URGENT_FIX_STATES, type UrgentFix, type UrgentFixDraftState, type UrgentFixRuleChange, type UrgentFixSummary } from '@nexgile/platform-client'
import { quarterOf } from '@nexgile/spec-model/urgent-fix'
import { formatDate, formatNumber } from '../../format'
import { codeOf, detailNumber, detailString, invalidFields, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import type { ProjectPerson } from '../project-people'
import { compareNames } from '../by-name'

/** What the list shows (`?show=`): one state, or the open ones past their date. */
export const URGENT_FIX_FILTERS = [...URGENT_FIX_STATES, 'overdue'] as const
export type UrgentFixFilter = (typeof URGENT_FIX_FILTERS)[number]

export const STATE_KEYS: Readonly<Record<UrgentFixFilter, string>> = {
  open: 'specs.urgentFixes.state.open',
  overdue: 'specs.urgentFixes.state.overdue',
  done: 'specs.urgentFixes.state.done',
  withdrawn: 'specs.urgentFixes.state.withdrawn',
}

/** Where a fix stands, with what is late told apart from what is open. */
export const stateOf = (fix: Pick<UrgentFixSummary, 'state' | 'overdue'>): UrgentFixFilter => (fix.overdue ? 'overdue' : fix.state)

export function filterOf(search: string): UrgentFixFilter | null {
  const value = new URLSearchParams(search).get('show')
  return URGENT_FIX_FILTERS.find((f) => f === value) ?? null
}

export const filterSearch = (filter: UrgentFixFilter | null): string => (filter ? `?show=${filter}` : '')

/** A day as the reader writes it (`12 March 2027`): the same day in every time zone. */
export const dayWords = (day: string, locale?: string): string => formatDate(`${day}T00:00:00Z`, { timeZone: 'UTC', ...(locale ? { locale } : {}) })

/** The newest `count` quarters up to the one `now` is in: `2027-Q1`, `2026-Q4` … */
export function recentQuarters(now: number, count = 8): string[] {
  const out: string[] = []
  const day = new Date(now)
  day.setUTCDate(1)
  for (let i = 0; i < count; i++) {
    out.push(quarterOf(day.toISOString().slice(0, 10)))
    day.setUTCMonth(day.getUTCMonth() - 3)
  }
  return out
}

/** `Q1 2027`. */
export const quarterWords = (quarter: string): string => quarter.split('-').reverse().join(' ')

/** `shop#12`, or `shop!12` on GitLab and Azure DevOps; the number alone once the repository is gone. */
export function pullRequestLabel(pr: NonNullable<UrgentFixSummary['pullRequest']>): string {
  const name = pr.repository?.split('/').at(-1) ?? ''
  return `${name}${pr.provider === 'gitlab' || pr.provider === 'azure_devops' ? '!' : '#'}${pr.number}`
}

export const PULL_REQUEST_STATE_KEYS: Readonly<Record<'open' | 'closed' | 'merged', string>> = {
  open: 'specs.urgentFixes.pullRequest.open',
  closed: 'specs.urgentFixes.pullRequest.closed',
  merged: 'specs.urgentFixes.pullRequest.merged',
}

export const CHANGE_KEYS: Readonly<Record<UrgentFixRuleChange['action'], string>> = {
  change: 'specs.urgentFixes.report.change',
  remove: 'specs.urgentFixes.report.remove',
  add: 'specs.urgentFixes.report.add',
}

// ── the draft ───────────────────────────────────────────────────────────────

/** What stands in the place of the agent's report until there is one. */
export type DraftPart = 'no_pull_request' | 'reading' | 'not_merged' | 'not_taken' | 'writing' | 'failed' | 'ready' | 'merged'

export function draftPartOf(fix: Pick<UrgentFix, 'draft' | 'pullRequest'>): DraftPart {
  if (fix.draft) return fix.draft.state === 'ready' ? 'ready' : fix.draft.state === 'failed' ? 'failed' : 'writing'
  if (!fix.pullRequest) return 'no_pull_request'
  if (fix.pullRequest.state === null) return 'reading'
  if (fix.pullRequest.state === 'closed') return 'not_taken'
  return fix.pullRequest.state === 'merged' ? 'merged' : 'not_merged'
}

/**
 * A fix as it is shown where the organisation uses no AI: that the agent could not write there is nothing to report. What it wrote before
 * stays, and so does the reason why the pull request could not be read.
 */
export const withoutAgent = <F extends Pick<UrgentFix, 'draft' | 'pullRequest' | 'report'>>(fix: F): F =>
  fix.draft === null || fix.draft.state === 'ready' || fix.pullRequest?.state === null ? fix : { ...fix, draft: fix.report ? { ...fix.draft, state: 'ready', reason: null } : null }

/** Whether the pull request can no longer be another one: the agent read it. One that could not be read can be corrected. */
export const pullRequestFixed = (fix: Pick<UrgentFix, 'draft' | 'pullRequest'>): boolean => fix.draft !== null && fix.pullRequest?.state !== null

/** What Try again began: with a pull request that nobody could read yet, the reading, and the draft only after it. */
export const draftSaid = (fix: Pick<UrgentFix, 'draft' | 'pullRequest'>): string => (fix.pullRequest?.state === null ? 'specs.urgentFixes.said.read' : 'specs.urgentFixes.said.draft')

export const DRAFT_PART_KEYS: Readonly<Record<Exclude<DraftPart, 'failed' | 'ready'>, string>> = {
  no_pull_request: 'specs.urgentFixes.draft.noPullRequest',
  reading: 'specs.urgentFixes.draft.reading',
  not_merged: 'specs.urgentFixes.draft.notMerged',
  not_taken: 'specs.urgentFixes.draft.notTaken',
  writing: 'specs.urgentFixes.draft.writing',
  merged: 'specs.urgentFixes.draft.merged',
}

/** The sentence in the place of the report. A closed fix waits for nothing more: no draft came, and none will. */
export const draftPartKey = (fix: Pick<UrgentFix, 'draft' | 'pullRequest' | 'state'>): string | null => {
  const part = draftPartOf(fix)
  if (part === 'ready' || part === 'failed') return null
  return fix.state === 'open' ? DRAFT_PART_KEYS[part] : 'specs.urgentFixes.draft.none'
}

/** The codes of `urgent-fixes/draft.ts` and `host.ts` that are not an agent job's own. */
const REASON_KEYS: Readonly<Record<string, string>> = {
  turned_off: 'specs.urgentFixes.reason.turnedOff',
  no_person: 'specs.urgentFixes.reason.noPerson',
  cost_limit: 'specs.urgentFixes.reason.costLimit',
  jobs_limit: 'specs.urgentFixes.reason.jobsLimit',
  job_cost_limit: AGENT_JOB_ERRORS.cost_limit,
  forbidden: 'specs.urgentFixes.reason.noPerson',
  pull_request_gone: 'specs.urgentFixes.reason.pullRequestGone',
  access_lost: 'specs.urgentFixes.reason.accessLost',
  repository_gone: 'specs.urgentFixes.reason.repositoryGone',
}

/** Why there is no draft, in words; a code the app does not know shows itself. */
export function reasonWords(draft: Pick<UrgentFixDraftState, 'reason'>): { key: string; values?: Record<string, string> } {
  const code = draft.reason ?? ''
  if (Object.hasOwn(REASON_KEYS, code)) return { key: REASON_KEYS[code]! }
  if (Object.hasOwn(AGENT_JOB_ERRORS, code)) return { key: AGENT_JOB_ERRORS[code as keyof typeof AGENT_JOB_ERRORS] }
  return { key: 'specs.urgentFixes.reason.other', values: { code: code || '?' } }
}

/** The features the report's suggestions are in, each once, in the report's order. */
export function suggestedFeatures(fix: Pick<UrgentFix, 'report'>): UrgentFixRuleChange['feature'][] {
  const seen = new Map<string, UrgentFixRuleChange['feature']>()
  for (const c of fix.report?.changes ?? []) if (c.suggested && c.feature.documentId && !seen.has(c.feature.documentId)) seen.set(c.feature.documentId, c.feature)
  return [...seen.values()]
}

/** What keeps the debt from being paid now, or null. */
export function waitsFor(fix: Pick<UrgentFix, 'draft'>): 'draft' | 'suggestions' | null {
  if (fix.draft?.state === 'waiting' || fix.draft?.state === 'started') return 'draft'
  return (fix.draft?.pending ?? 0) > 0 ? 'suggestions' : null
}

/** Whether somebody has to say where the spec was written: the agent wrote no draft. */
export const needsNote = (fix: Pick<UrgentFix, 'draft'>): boolean => fix.draft?.state !== 'ready'

// ── people ──────────────────────────────────────────────────────────────────

export interface OwnerChoice {
  userId: string
  name: string
}

/** Who may owe the spec, of those who can be given a work item: the person themselves first, then the others by name. */
export function ownerChoices(people: readonly ProjectPerson[], me: string | null, words: { me: string; unnamed: string }): OwnerChoice[] {
  const others = people
    .filter((m) => m.userId !== me)
    .map((m) => ({ userId: m.userId, name: m.displayName ?? words.unnamed }))
    .sort((a, b) => compareNames(a.name, b.name))
  return me === null ? others : [{ userId: me, name: words.me }, ...others]
}

// ── failed calls ────────────────────────────────────────────────────────────

export interface UrgentFixProblem extends SpecsProblem {
  /** Somebody changed the fix, or it stands elsewhere now: the page reads it again. */
  changed?: boolean
  /** The fix that recorded this pull request or work item already. */
  fixId?: string
}

const CONFLICT_KEYS: Readonly<Record<string, string>> = {
  already_recorded: 'specs.urgentFixes.errors.alreadyRecorded',
  suggestions_open: 'specs.urgentFixes.errors.suggestionsOpen',
  draft_running: 'specs.urgentFixes.errors.draftRunning',
  draft_made: 'specs.urgentFixes.errors.draftMade',
  not_merged: 'specs.urgentFixes.errors.notMerged',
  closed: 'specs.urgentFixes.errors.changed',
  open: 'specs.urgentFixes.errors.changed',
}

const FIELD_KEYS: Readonly<Record<string, string>> = {
  text: 'specs.urgentFixes.errors.text',
  pullRequestUrl: 'specs.urgentFixes.errors.pullRequestUrl',
  ownerId: 'specs.urgentFixes.errors.owner',
  dueOn: 'specs.urgentFixes.errors.dueOn',
  workItemId: 'specs.urgentFixes.errors.workItem',
  testCaseId: 'specs.urgentFixes.errors.testCase',
  testPath: 'specs.urgentFixes.errors.testPath',
  noTestReason: 'specs.urgentFixes.errors.noTestReason',
  note: 'specs.urgentFixes.errors.note',
  label: 'specs.urgentFixes.errors.label',
  workingDays: 'specs.urgentFixes.errors.workingDays',
  blockAt: 'specs.urgentFixes.errors.blockAt',
}

export function urgentFixProblem(error: unknown): UrgentFixProblem {
  const code = codeOf(error)
  if (code === 'version_conflict') return { key: 'specs.urgentFixes.errors.changed', changed: true }
  if (code === 'conflict') {
    const reason = reasonOf(error) ?? ''
    const key = Object.hasOwn(CONFLICT_KEYS, reason) ? CONFLICT_KEYS[reason] : undefined
    const fixId = detailString(error, 'fixId')
    if (key) return { key, ...(fixId ? { fixId } : { changed: true }) }
  }
  if (code === 'limit_reached') {
    const max = detailNumber(error, 'max') ?? 0
    const limit = detailString(error, 'limit')
    if (limit === 'open_urgent_fixes') return { key: 'specs.urgentFixes.blocked', values: { count: max } }
    if (limit === 'rows_per_export') return { key: 'specs.urgentFixes.errors.tooManyRows', values: { max: formatNumber(max) } }
  }
  if (code === 'repository_not_connected') return { key: 'specs.urgentFixes.errors.repositoryNotConnected' }
  if (code === 'validation_failed') {
    const field = invalidFields(error).find((f) => Object.hasOwn(FIELD_KEYS, f))
    if (field) return { key: FIELD_KEYS[field]! }
  }
  return specsProblem(error)
}
