/**
 * The Tests tab's runs (TST-3.3), the web app's side without React: what the run list, the run page, the execution
 * panel and the run dialogs share.
 *
 * - The run list's filters live in the address (`?q=&status=&owner=&system=&created=`), the run page's table's too
 *   (`?q=&result=&tester=&group=`), with the execution open in the panel (`&execution=<id>`), so a copied link, a reload
 *   and Back show the same page.
 * - `runFaults` and `resultFaults` are the API's own checks (`checkTestRunFields`, `checkResultComment`,
 *   `resultNeedsComment`) with each problem as a sentence, so a dialog refuses what the API would refuse before sending.
 * - `pickedNote` says what **Select all** left out: the Draft cases (a run takes Active cases only; Deprecated ones are
 *   never offered).
 */
import {
  checkResultComment,
  checkTestRunFields,
  resultNeedsComment,
  TEST_EXECUTION_GROUPS,
  TEST_RESULTS,
  TEST_RUN_LIMITS,
  TEST_RUN_STATUSES,
  TEST_SYSTEMS,
  type TestExecutionGroup,
  type TestExecutionSummary,
  type TestResult,
  type TestResultCounts,
  type TestRunStatus,
  type TestSystem,
} from '@nexgile/platform-client'
import { faultsOfProblems, type CaseFault } from './model'

/** The run list and the run's table read this many a page (the API's largest). */
export const RUNS_PAGE = 100

export const RUN_STATUS_KEYS: Readonly<Record<TestRunStatus, string>> = {
  draft: 'specs.tests.runStatus.draft',
  in_progress: 'specs.tests.runStatus.inProgress',
  completed: 'specs.tests.runStatus.completed',
}

export const RESULT_KEYS: Readonly<Record<TestResult, string>> = {
  untested: 'specs.tests.result.untested',
  pass: 'specs.tests.result.pass',
  fail: 'specs.tests.result.fail',
  blocked: 'specs.tests.result.blocked',
  skipped: 'specs.tests.result.skipped',
  invalid: 'specs.tests.result.invalid',
}

/** The results a tester records with **Add result** (each needs a comment). */
export const COMMENTED_RESULTS = TEST_RESULTS.filter((r) => resultNeedsComment(r)) as Array<Exclude<TestResult, 'pass' | 'untested'>>

export const EXECUTION_GROUP_KEYS: Readonly<Record<TestExecutionGroup, string>> = {
  none: 'specs.tests.run.groupNone',
  result: 'specs.tests.run.groupResult',
  tester: 'specs.tests.run.groupTester',
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const clip = (value: string | null) => [...(value ?? '')].slice(0, TEST_RUN_LIMITS.queryChars).join('')

// ---- the run list's filters ----

/** Made in the last 7, 30 or 90 days, or whenever. */
export const CREATED_PERIODS = ['any', '7d', '30d', '90d'] as const
export type CreatedPeriod = (typeof CREATED_PERIODS)[number]

export interface RunFilters {
  q: string
  status: TestRunStatus | null
  /** `me` or a person's id. */
  owner: string | null
  /** RUL-8: the system the run tests. */
  system: TestSystem | null
  created: CreatedPeriod
}

export const NO_RUN_FILTERS: RunFilters = { q: '', status: null, owner: null, system: null, created: 'any' }

/** The filters of an address's query; anything the API would refuse is left out. */
export function runFiltersOf(search: string): RunFilters {
  const p = new URLSearchParams(search)
  const status = p.get('status')
  const owner = p.get('owner')
  const system = p.get('system')
  const created = p.get('created')
  return {
    q: clip(p.get('q')),
    status: status && (TEST_RUN_STATUSES as readonly string[]).includes(status) ? (status as TestRunStatus) : null,
    owner: owner && (owner === 'me' || UUID.test(owner)) ? owner : null,
    system: system && (TEST_SYSTEMS as readonly string[]).includes(system) ? (system as TestSystem) : null,
    created: created && (CREATED_PERIODS as readonly string[]).includes(created) ? (created as CreatedPeriod) : 'any',
  }
}

export function runFiltersSearch(f: RunFilters): string {
  const p = new URLSearchParams()
  if (f.q.trim()) p.set('q', f.q.trim())
  if (f.status) p.set('status', f.status)
  if (f.owner) p.set('owner', f.owner)
  if (f.system) p.set('system', f.system)
  if (f.created !== 'any') p.set('created', f.created)
  const s = p.toString()
  return s ? `?${s}` : ''
}

export function hasRunFilters(f: RunFilters): boolean {
  return f.q.trim() !== '' || f.status !== null || f.owner !== null || f.system !== null || f.created !== 'any'
}

const DAY_MS = 86_400_000

/** The list route's query (`createdAfter` counted back from `now`). */
export function runListQuery(f: RunFilters, now: number, cursor?: string | null): Record<string, string | number> {
  const days = f.created === 'any' ? 0 : Number(f.created.slice(0, -1))
  return {
    limit: RUNS_PAGE,
    ...(f.q.trim() ? { q: f.q.trim() } : {}),
    ...(f.status ? { status: f.status } : {}),
    ...(f.owner ? { owner: f.owner } : {}),
    ...(f.system ? { system: f.system } : {}),
    ...(days > 0 ? { createdAfter: new Date(now - days * DAY_MS).toISOString() } : {}),
    ...(cursor ? { cursor } : {}),
  }
}

// ---- the run page's table and its open execution ----

export interface ExecutionFilters {
  q: string
  result: TestResult | null
  /** `me`, `none` or a person's id. */
  tester: string | null
  group: TestExecutionGroup
}

export const NO_EXECUTION_FILTERS: ExecutionFilters = { q: '', result: null, tester: null, group: 'none' }

export function executionFiltersOf(search: string): ExecutionFilters {
  const p = new URLSearchParams(search)
  const result = p.get('result')
  const tester = p.get('tester')
  const group = p.get('group')
  return {
    q: clip(p.get('q')),
    result: result && (TEST_RESULTS as readonly string[]).includes(result) ? (result as TestResult) : null,
    tester: tester && (tester === 'me' || tester === 'none' || UUID.test(tester)) ? tester : null,
    group: group && (TEST_EXECUTION_GROUPS as readonly string[]).includes(group) ? (group as TestExecutionGroup) : 'none',
  }
}

/** The execution open in the panel (`?execution=<id>`), or null. */
export function openExecutionOf(search: string): string | null {
  const id = new URLSearchParams(search).get('execution')
  return id && UUID.test(id) ? id.toLowerCase() : null
}

/** The address's query of the table's filters and the open execution. */
export function runPageSearch(f: ExecutionFilters, execution: string | null): string {
  const p = new URLSearchParams()
  if (f.q.trim()) p.set('q', f.q.trim())
  if (f.result) p.set('result', f.result)
  if (f.tester) p.set('tester', f.tester)
  if (f.group !== 'none') p.set('group', f.group)
  if (execution) p.set('execution', execution)
  const s = p.toString()
  return s ? `?${s}` : ''
}

export function hasExecutionFilters(f: ExecutionFilters): boolean {
  return f.q.trim() !== '' || f.result !== null || f.tester !== null
}

export function executionListQuery(f: ExecutionFilters, cursor?: string | null): Record<string, string | number> {
  return {
    limit: RUNS_PAGE,
    ...(f.q.trim() ? { q: f.q.trim() } : {}),
    ...(f.result ? { result: f.result } : {}),
    ...(f.tester ? { tester: f.tester } : {}),
    ...(f.group !== 'none' ? { groupBy: f.group } : {}),
    ...(cursor ? { cursor } : {}),
  }
}

export interface ExecutionGroup {
  /** A result or a tester's id; null: nobody. */
  value: string | null
  count: number
  items: TestExecutionSummary[]
}

/**
 * The executions shown, by the table's grouping: results in their order, testers in the order the API counted them,
 * "No tester" last. A group the API counted with no execution on the pages read so far stays (empty).
 */
export function groupExecutions(items: readonly TestExecutionSummary[], group: TestExecutionGroup, counts: readonly { value: string | null; count: number }[]): ExecutionGroup[] {
  if (group === 'none') return [{ value: null, count: items.length, items: [...items] }]
  const valueOf = (e: TestExecutionSummary): string | null => (group === 'result' ? e.result : (e.tester?.id ?? null))
  const byValue = new Map<string | null, TestExecutionSummary[]>()
  for (const e of items) byValue.set(valueOf(e), [...(byValue.get(valueOf(e)) ?? []), e])
  const order: Array<string | null> = group === 'result' ? [...TEST_RESULTS] : [...counts.filter((g) => g.value !== null).map((g) => g.value), ...[...byValue.keys()].filter((v) => v !== null), null]
  const counted = new Map(counts.map((g) => [g.value, g.count]))
  const seen = new Set<string | null>()
  const out: ExecutionGroup[] = []
  for (const v of order) {
    if (seen.has(v)) continue
    seen.add(v)
    const list = byValue.get(v) ?? []
    const count = counted.get(v) ?? list.length
    if (count === 0 && list.length === 0) continue
    out.push({ value: v, count, items: list })
  }
  return out
}

// ---- counts ----

/** How far a run is: executions with a result other than Untested, of all, and the whole percent (0 for none). */
export function completion(counts: TestResultCounts): { tested: number; total: number; percent: number } {
  const tested = counts.total - counts.untested
  return { tested, total: counts.total, percent: counts.total === 0 ? 0 : Math.floor((tested / counts.total) * 100) }
}

/** The results with at least one execution, in their order (Untested last), for a run's summary line. */
export function countedResults(counts: TestResultCounts): Array<{ result: TestResult; count: number }> {
  const order: TestResult[] = ['pass', 'fail', 'blocked', 'skipped', 'invalid', 'untested']
  return order.filter((r) => counts[r] > 0).map((result) => ({ result, count: counts[result] }))
}

// ---- checks before sending ----

/** A run's name, environment and another system's name as the API checks them. */
export function runFaults(fields: { name?: string; environment?: string; system?: TestSystem | ''; systemName?: string }): CaseFault[] {
  return faultsOfProblems(
    checkTestRunFields({
      ...(fields.name !== undefined ? { name: fields.name.trim() } : {}),
      ...(fields.environment !== undefined ? { environment: fields.environment.trim() } : {}),
      ...(fields.system ? { system: fields.system, systemName: (fields.systemName ?? '').trim() } : {}),
    }),
  )
}

/** A result and its comment as the API checks them: a comment for all but Pass and Untested, at most 10,000 characters. */
export function resultFaults(result: TestResult, comment: string): CaseFault[] {
  const text = comment.trim()
  if (resultNeedsComment(result) && text === '') return [{ field: 'comment', key: 'specs.tests.runs.errors.commentRequired' }]
  const problem = checkResultComment(text)
  return problem ? faultsOfProblems([problem]) : []
}

// ---- the case picker ----

/** A case the picker offers (Active ones are picked; Draft ones are shown, never picked). */
export interface PickableCase {
  id: string
  key: string
  status: 'draft' | 'active' | 'deprecated'
}

/**
 * **Select all** of the cases the picker's filters match: every Active one (at most `max`), and how many Draft ones it
 * left out. Deprecated cases are never offered, so never counted.
 */
export function selectAllOf(activeIds: readonly string[], draftCount: number, max: number = TEST_RUN_LIMITS.executionsPerRun): { ids: string[]; skippedDraft: number; overLimit: number } {
  const ids = [...new Set(activeIds)]
  return { ids: ids.slice(0, max), skippedDraft: draftCount, overLimit: Math.max(0, ids.length - max) }
}

// ---- the export ----

/** The file name of the export's `Content-Disposition` (`filename*=UTF-8''…` or `filename="…"`), or `test-run.csv`. */
export function exportFileName(disposition: string | null): string {
  if (disposition) {
    const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
    if (star) {
      try {
        const name = decodeURIComponent(star.trim())
        if (name && !/[\\/\u0000-\u001f]/.test(name)) return name
      } catch {
        // a broken escape: the plain name, or the default
      }
    }
    const plain = /filename="([^"]+)"/i.exec(disposition)?.[1]
    if (plain && !/[\\/\u0000-\u001f]/.test(plain)) return plain
  }
  return 'test-run.csv'
}
