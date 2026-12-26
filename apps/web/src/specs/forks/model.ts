/** RPO-15: the words of **Forks**, which rows of its table are shown, and what its two forms hold. Apart from React and requests. */
import { AGENT_JOB_ERRORS, FORK_LIMITS, type ForkCause, type ForkCell, type ForkError, type ForkFinding, type ForkRefusal, type ForkRow, type ForkCellDetail, type ForkSuggestion, type ForkSuggestRefusal, type ForkVerdict, type ProductFork, type ProductForks, type SetForksBody } from '@nexgile/platform-client'
import { codeOf, detailString, reasonOf } from '../../shell/errors'
import { agentProblem } from '../agent/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export interface Words {
  key: string
  values?: Record<string, string | number>
}

// ── a cell ──────────────────────────────────────────────────────────────────

export const VERDICT_WORDS: Readonly<Record<ForkVerdict, string>> = {
  same: 'specs.forks.verdict.same',
  different: 'specs.forks.verdict.different',
  missing: 'specs.forks.verdict.missing',
  only: 'specs.forks.verdict.only',
  unknown: 'specs.forks.verdict.unknown',
}
/** Code that the agent read and that does the same for people is as in the base. */
export const verdictOf = (c: Pick<ForkCell, 'verdict' | 'rewritten'>): ForkVerdict => (c.rewritten ? 'same' : c.verdict)

/** Who made the difference. What came to the base after the two parted was never taken away from the fork. */
const CAUSES: Readonly<Partial<Record<ForkVerdict, Record<ForkCause, string>>>> = {
  different: { fork: 'specs.forks.cause.differentFork', base: 'specs.forks.cause.differentBase', both: 'specs.forks.cause.differentBoth' },
  missing: { fork: 'specs.forks.cause.missingFork', base: 'specs.forks.cause.missingBase', both: 'specs.forks.cause.missingBoth' },
  only: { fork: 'specs.forks.cause.onlyFork', base: 'specs.forks.cause.onlyBase', both: 'specs.forks.cause.differentBoth' },
}
const causeOf = (verdict: ForkVerdict, cause: ForkCause | null): Words[] => {
  const key = cause === null ? undefined : CAUSES[verdict]?.[cause]
  return key ? [{ key }] : []
}
/** Who made a difference that the agent found, where the cell can only say that both changed something. */
export const findingNotes = ({ kind, cause }: Pick<ForkFinding, 'kind' | 'cause'>, cell: Pick<ForkCell, 'cause'>): Words[] => (cell.cause === 'both' ? causeOf(kind, cause) : [])
/** Code that one side has not at all, but with lines that stand elsewhere there, is different; who made it so did not change it. */
function kindOf({ verdict, files }: Pick<ForkCell, 'verdict' | 'files'>): ForkVerdict {
  if (verdict !== 'different' || files.same + files.changed > 0 || (files.missing > 0) === (files.only > 0)) return verdict
  return files.missing > 0 ? 'missing' : 'only'
}
const STATES = { waiting: 'specs.forks.state.waiting', reading: 'specs.forks.state.reading', failed: 'specs.forks.state.failed' } as const

/** The feature or folder has too many itself, or the others before it took all that a comparison reads. */
const tooMany = ({ files }: Pick<ForkCell, 'files'>): Words =>
  files.changed + files.missing + files.only > FORK_LIMITS.filesPerItem ? { key: 'specs.forks.reason.tooManyFiles', values: { max: FORK_LIMITS.filesPerItem } } : { key: 'specs.forks.reason.tooManyInAll', values: { max: FORK_LIMITS.filesPerComparison } }

/** What stands below the word of a cell: who changed it, why nothing can be said, and whether the agent has read it. */
export function notesOf(c: ForkCell): Words[] {
  if (c.rewritten) return [{ key: 'specs.forks.rewritten' }]
  return [
    ...causeOf(kindOf(c), c.cause),
    ...(c.reason === 'too_many_files' ? [tooMany(c)] : c.reason === 'no_code' ? [{ key: 'specs.forks.reason.noCode' }] : []),
    ...(c.state === null || c.state === 'done' ? [] : [{ key: STATES[c.state] }]),
  ]
}

export const SHOWS = ['all', 'different'] as const
export type Show = (typeof SHOWS)[number]
export const SHOW_WORDS: Readonly<Record<Show, string>> = { all: 'specs.forks.table.all', different: 'specs.forks.table.different' }
export const rowsShown = (rows: readonly ForkRow[], show: Show): ForkRow[] => rows.filter((r) => show === 'all' || r.cells.some((c) => c !== null && verdictOf(c) !== 'same'))

// ── a fork ──────────────────────────────────────────────────────────────────

export const isAtWork = (f: Pick<ProductFork, 'comparison'>): boolean => ['waiting', 'looking', 'reading'].includes(f.comparison?.state ?? '')

const HOST_SILENT = 'specs.forks.error.hostSilent'
const INSTALLATION = 'specs.forks.error.installation'
const TURNED_OFF = 'specs.forks.error.turnedOff'
/** Why a repository could not be compared; the words name the repository. */
const REPOSITORY: Readonly<Record<ForkError, string>> = {
  paused: 'specs.forks.error.paused',
  not_supported: 'specs.forks.error.notSupported',
  github_unavailable: HOST_SILENT,
  host_unavailable: HOST_SILENT,
  rate_limited: HOST_SILENT,
  installation_suspended: INSTALLATION,
  installation_removed: INSTALLATION,
  repository_removed: 'specs.forks.error.repositoryRemoved',
  access_refused: 'specs.forks.error.accessRefused',
  missing_scope: 'specs.forks.error.missingScope',
  reading_files: 'specs.forks.error.readingFiles',
  files_unknown: 'specs.forks.error.filesUnknown',
  internal: 'specs.forks.error.internal',
}
/** Why the agent stopped, or could not read one feature, where an agent job's own words do not fit. */
const READING: Readonly<Record<string, string>> = {
  feature_disabled: TURNED_OFF,
  turned_off: TURNED_OFF,
  forbidden: 'specs.forks.error.personLeft',
  no_person: 'specs.forks.error.personLeft',
  requester_deleted: 'specs.forks.error.personLeft',
  jobs_limit: 'specs.forks.error.jobsLimit',
  cost_limit: 'specs.forks.error.costLimit',
  no_repository: 'specs.forks.error.noAccess',
  no_verdict: 'specs.forks.error.noAnswer',
}

/** What a code of the server says; one the app does not know shows itself. `job`: of the agent job of one cell. */
export function codeWords(code: string, repository = '', job = false): Words {
  if (Object.hasOwn(REPOSITORY, code)) return { key: REPOSITORY[code as ForkError], values: { repository } }
  // one job's own cost limit is not the day's
  if (!(job && code === 'cost_limit') && Object.hasOwn(READING, code)) return { key: READING[code]! }
  if (Object.hasOwn(AGENT_JOB_ERRORS, code)) return { key: AGENT_JOB_ERRORS[code as keyof typeof AGENT_JOB_ERRORS] }
  return { key: 'specs.forks.error.other', values: { code } }
}

/** How the last press on a fork stands, or null when its comparison says all of it. */
export function runWords(f: ProductFork, base: string, read: { done: number; all: number }): Words | null {
  const { comparison: c, compared } = f
  if (!c) return { key: 'specs.forks.run.never' }
  switch (c.state) {
    case 'waiting':
      return { key: 'specs.forks.run.waiting' }
    case 'looking':
      return { key: 'specs.forks.run.looking' }
    case 'reading':
      return { key: 'specs.forks.run.reading', values: { done: read.done, all: read.all } }
    case 'failed':
      return c.error ? codeWords(c.error, c.side === 'base' ? base : f.repository.fullName) : { key: 'specs.forks.error.internal' }
    case 'stopped':
      return c.error ? codeWords(c.error) : { key: compared ? 'specs.forks.run.stopped' : 'specs.forks.run.lookStopped' }
    default:
      return null
  }
}

// ── the two forms ───────────────────────────────────────────────────────────

/** The forks that the agent may read now, with what each costs. */
export const startable = (data: Pick<ProductForks, 'forks'>): ProductFork[] => data.forks.filter((f) => f.allowed.includes('start') && f.compared?.estimate)

export interface NamedFork {
  repositoryId: string
  isFork: boolean
  name: string
}
export interface ForkForm {
  baseId: string
  rows: NamedFork[]
}

/** The repositories in the order of the table, then the others. */
export function formOf({ base, forks, repositories }: Pick<ProductForks, 'base' | 'forks' | 'repositories'>): ForkForm {
  const names = new Map(forks.map((f) => [f.repository.id, f.name]))
  const order = [...forks.map((f) => f.repository.id), ...repositories.filter((r) => !names.has(r.id)).map((r) => r.id)]
  return { baseId: base?.id ?? '', rows: order.map((repositoryId) => ({ repositoryId, isFork: names.has(repositoryId), name: names.get(repositoryId) ?? '' })) }
}

const chosen = (form: ForkForm) => form.rows.filter((r) => r.isFork && r.repositoryId !== form.baseId)
export const bodyOf = (form: ForkForm): SetForksBody => ({ baseId: form.baseId || null, forks: form.baseId ? chosen(form).map((r) => ({ repositoryId: r.repositoryId, name: r.name.trim() })) : [] })

/** What is wrong with a form, by the repository it is about; null: with the whole form. */
export function formProblems(form: ForkForm): Map<string | null, Words> {
  const out = new Map<string | null, Words>()
  const known = new Set<string>()
  const forks = chosen(form)
  if (!form.baseId) return out
  if (forks.length === 0) out.set(null, { key: 'specs.forks.edit.noForks' })
  if (forks.length > FORK_LIMITS.forks) out.set(null, { key: 'specs.forks.edit.tooMany', values: { max: FORK_LIMITS.forks } })
  for (const { repositoryId, name } of forks) {
    const key = name.trim().toLowerCase()
    if (!key) out.set(repositoryId, { key: 'specs.forks.edit.nameMissing' })
    else if (known.has(key)) out.set(repositoryId, { key: 'specs.forks.edit.nameTwice' })
    known.add(key)
  }
  return out
}

/** Forks whose comparisons a change deletes: those that are none any more, and all of them with another base. */
export const lostBy = (form: ForkForm, { base, forks }: Pick<ProductForks, 'base' | 'forks'>): string[] =>
  forks.filter((f) => f.compared && (form.baseId !== base?.id || !chosen(form).some((r) => r.repositoryId === f.repository.id))).map((f) => f.name)

/** Forks whose comparisons go with a repository that is taken out of the project: the fork itself, or all of them with their product. */
export const lostWithout = (repositoryId: string, { base, forks }: Pick<ProductForks, 'base' | 'forks'>): string[] =>
  forks.filter((f) => f.compared && (base?.id === repositoryId || f.repository.id === repositoryId)).map((f) => f.name)

// ── a suggestion in the feature ─────────────────────────────────────────────

/** The page's project in an address. */
export interface ForksPlace {
  orgSlug: string
  projectKey: string
}

/** Whether a difference can be suggested now: one that waits, was accepted or was rejected is not suggested again. */
export const maySuggest = (d: Pick<ForkCellDetail, 'suggest'>, canSuggest: boolean, suggestion: ForkSuggestion | null): boolean => d.suggest === 'yes' && canSuggest && isOpen(suggestion)
const isOpen = (suggestion: ForkSuggestion | null) => suggestion === null || suggestion.status === 'withdrawn' || suggestion.status === 'outdated'
/** Whether anything of the cell can be suggested, or waits for a decision: then the page says what a suggestion does. */
export const hasSuggestions = (d: Pick<ForkCellDetail, 'findings' | 'canSuggest' | 'suggestion'>): boolean => [d, ...d.findings].some((x) => (x.canSuggest && isOpen(x.suggestion)) || x.suggestion?.status === 'pending')

// ── refusals ────────────────────────────────────────────────────────────────

const REFUSED: Readonly<Record<ForkRefusal, string>> = {
  fork_active: 'specs.forks.refused.active',
  fork_state: 'specs.forks.refused.state',
  no_forks: 'specs.forks.refused.noForks',
}
const NOT_SUGGESTED: Readonly<Record<ForkSuggestRefusal, string>> = {
  no_variant: 'specs.forks.suggest.refused.noVariant',
  rule_changed: 'specs.forks.suggest.refused.ruleChanged',
  said: 'specs.forks.suggest.refused.said',
  no_mark: 'specs.forks.suggest.refused.noMark',
  blocked: 'specs.forks.suggest.refused.blocked',
  suggested: 'specs.forks.suggest.refused.suggested',
  rejected: 'specs.forks.suggest.refused.rejected',
}

/** The words of a refused press; `stale`: the page shows something older than what is there. */
export function forksProblem(error: unknown): SpecsProblem & { stale?: boolean } {
  const reason = reasonOf(error)
  if (reason && Object.hasOwn(REFUSED, reason)) return { key: REFUSED[reason as ForkRefusal], stale: true }
  if (reason && Object.hasOwn(NOT_SUGGESTED, reason)) return { key: NOT_SUGGESTED[reason as ForkSuggestRefusal], stale: true }
  if (codeOf(error) === 'feature_disabled') return { key: detailString(error, 'flag') === 'specs.variants' ? 'specs.variants.off' : 'specs.forks.off', stale: true }
  if (codeOf(error) === 'agent_not_ready') return agentProblem(error)
  const problem = specsProblem(error)
  return problem.gone ? { ...problem, stale: true } : problem
}
