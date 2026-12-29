/** RPO-16: the words of **Compare systems**, its address, and which rows of a table are shown. Apart from React and requests. */
import { AGENT_JOB_ERRORS, COMPARISON_LIMITS, isFinalAgentJobStatus, type ComparisonReason, type ComparisonRefusal, type ComparisonRow, type FeatureComparison, type FeatureTreeNode } from '@nexgile/platform-client'
import { codeOf, detailNumber, detailString, reasonOf, statusOf } from '../../shell/errors'
import { agentProblem } from '../agent/model'
import { documentsApart } from '../by-name'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** How often a page asks again while a look or the agent is at work: neither is a project's event. */
export const AT_WORK_MS = 4_000

export const REASON_WORDS: Readonly<Record<ComparisonReason, string>> = {
  name: 'specs.compareSystems.why.name',
  meaning: 'specs.compareSystems.why.meaning',
  code: 'specs.compareSystems.why.code',
  words: 'specs.compareSystems.why.words',
}

/** How sure the look is of a pair: its number says which of two is likelier, never how much of them is the same. */
export const likelihoodWords = (score: number): string => (score >= 0.75 ? 'specs.compareSystems.pairs.veryLikely' : score >= 0.5 ? 'specs.compareSystems.pairs.likely' : 'specs.compareSystems.pairs.perhaps')

const REFUSED: Readonly<Record<ComparisonRefusal, string>> = {
  together: 'specs.compareSystems.error.together',
  needs_two: 'specs.compareSystems.error.needsTwo',
  nothing_to_compare: 'specs.compareSystems.error.nothingToCompare',
}
const LIMITS: Readonly<Record<string, string>> = {
  rules_per_feature_comparison: 'specs.compareSystems.error.tooManyRules',
  feature_comparisons_per_org: 'specs.compareSystems.error.tooManyComparisons',
}
/** Refusals of the agent, with its own words. */
const AGENT_CODES: ReadonlySet<string> = new Set(['agent_not_ready', 'quota_exceeded', 'feature_disabled'])

/** The words of a refused press; `stale`: the page shows something older than what is there. */
export function compareProblem(error: unknown): SpecsProblem & { stale?: boolean } {
  const code = codeOf(error)
  const reason = reasonOf(error)
  if (code === 'conflict' && reason && Object.hasOwn(REFUSED, reason)) return { key: REFUSED[reason as ComparisonRefusal], stale: true }
  const limit = code === 'limit_reached' ? detailString(error, 'limit') : null
  if (limit && Object.hasOwn(LIMITS, limit)) return { key: LIMITS[limit]!, values: { max: detailNumber(error, 'max') ?? COMPARISON_LIMITS.rules } }
  if (code === 'job_running') return { key: 'specs.compareSystems.error.running', stale: true }
  if (code === 'feature_disabled' && detailString(error, 'flag') === 'specs.compare_systems') return { key: 'specs.compareSystems.off', stale: true }
  if ((code && AGENT_CODES.has(code)) || statusOf(error) === 402) return agentProblem(error)
  const problem = specsProblem(error)
  return problem.gone ? { ...problem, stale: true } : problem
}

export const isAtWork = (c: Pick<FeatureComparison, 'job'> | null): boolean => c?.job != null && !isFinalAgentJobStatus(c.job.status)

/** Why the last comparison has no new table, or null. */
export function jobFailure({ job }: Pick<FeatureComparison, 'job'>): string | null {
  if (!job || !isFinalAgentJobStatus(job.status) || job.status === 'succeeded') return null
  if (job.status === 'canceled') return 'specs.compareSystems.error.stopped'
  if (job.errorCode === 'no_verdict') return 'specs.compareSystems.error.noAnswer'
  if (job.errorCode === 'comparison_gone' || job.errorCode === 'nothing_to_compare') return 'specs.compareSystems.error.changed'
  if (job.errorCode && Object.hasOwn(AGENT_JOB_ERRORS, job.errorCode)) return AGENT_JOB_ERRORS[job.errorCode as keyof typeof AGENT_JOB_ERRORS]
  return AGENT_JOB_ERRORS.turn_failed
}

export const SHOWS = ['all', 'different', 'one'] as const
export type Show = (typeof SHOWS)[number]
export const SHOW_WORDS: Readonly<Record<Show, string>> = {
  all: 'specs.compareSystems.table.all',
  different: 'specs.compareSystems.table.different',
  one: 'specs.compareSystems.table.one',
}
export const isFoundInOne = (row: Pick<ComparisonRow, 'cells'>): boolean => row.cells.filter((c) => c.state === 'found').length === 1
export const rowsShown = (rows: readonly ComparisonRow[], show: Show): ComparisonRow[] => rows.filter((r) => show === 'all' || (show === 'different' ? r.result === 'different' : r.result === null && isFoundInOne(r)))

/** What the last column says of a row. */
export function resultWords(row: Pick<ComparisonRow, 'result' | 'cells'>): string {
  if (row.result === 'same') return 'specs.compareSystems.result.same'
  if (row.result === 'different') return 'specs.compareSystems.result.different'
  return isFoundInOne(row) ? 'specs.compareSystems.result.one' : 'specs.compareSystems.result.unclear'
}

/** The titles of what is compared, each once: "Orders / Sales orders". */
export const titleOf = (systems: ReadonlyArray<{ features: ReadonlyArray<{ title: string }> }>): string => [...new Set(systems.flatMap((s) => s.features.map((f) => f.title)))].join(' / ')

/** The project key of each place that the address names, '' for an empty place and for a key that an earlier one has. */
export function keysOfSearch(search: string): string[] {
  const named = (new URLSearchParams(search).get('projects') ?? '').split(',').map((k) => k.trim().toUpperCase())
  return named.slice(0, COMPARISON_LIMITS.systems).map((k, i) => (named.indexOf(k) < i ? '' : k))
}

/** A feature with the features it is below, and its short name where two stand below the same ones with the same title. */
export function featureLabels(nodes: readonly FeatureTreeNode[]): Array<{ id: string; label: string }> {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const paths = nodes.map((n) => {
    const path = [n.title]
    for (let up = n.parentId ? byId.get(n.parentId) : undefined; up && path.length < 10; up = up.parentId ? byId.get(up.parentId) : undefined) path.unshift(up.title)
    return { id: n.id, title: path.join(' › '), name: n.name }
  })
  return Array.from(documentsApart(paths), ([id, label]) => ({ id, label }))
}

/** The Markdown file of a comparison (`specs.comparisons.export`). */
export const exportPath = (orgId: string, comparisonId: string): string => `/api/v1/orgs/${encodeURIComponent(orgId)}/feature-comparisons/${encodeURIComponent(comparisonId)}/export.md`
