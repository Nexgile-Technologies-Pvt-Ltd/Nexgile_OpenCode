/**
 * The words for a failed test case call (TST-1.2): 409 `version_conflict` (the page offers to reload and apply the
 * change again), 422 `invalid_test_case` (the field's sentence, `faultsOfError`), a bulk change that named a case deleted
 * meanwhile (404 with `details.missing`: the keys of those cases), the limits (`limit_reached`), comment refusals, and
 * SPC-16's sentences for everything else (`specsProblem`), including 403 `feature_disabled` while Tests are off.
 *
 * Runs (TST-3.3) add 422 `invalid_test_run` (as a case's), `comment_required`, `cases_not_active` (the keys of the
 * cases that are not Active), 409 `run_completed` and `run_not_in_progress`, and the run's limit of 500 cases.
 *
 * Bugs (TST-5.2) add 422 `invalid_test_bug` (as a case's) and their limits: bugs of a project, work items of a bug and
 * comments of a bug; TST-7 the cases that guard against a bug.
 */
import { codeOf, statusOf } from '../../shell/errors'
import { limitWords } from '../refusal-words'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { faultsOfError, type CaseFault } from './model'

export interface TestsProblem extends SpecsProblem {
  /** 409 `version_conflict`: the page offers "Reload and apply my change again". */
  conflict?: boolean
  /** 422 `invalid_test_case`: the fields and their sentences. */
  faults?: CaseFault[]
  /** 404 of a bulk change: the cases (ids) that are not there any more. */
  missing?: string[]
  /** 409 `run_completed`: the run ended meanwhile, so the page reads it again. */
  runCompleted?: boolean
  /** 409 `conflict`: somebody made or linked a work item while this person pressed Create, so the page reads the bug again. */
  madeMeanwhile?: boolean
}

const LIMIT_KEYS: Readonly<Record<string, string>> = {
  cases_per_project: 'specs.tests.errors.casesPerProject',
  labels_per_project: 'specs.tests.errors.labelsPerProject',
  comments_per_case: 'specs.tests.errors.commentsPerCase',
  executions_per_run: 'specs.tests.errors.executionsPerRun',
  bugs_per_project: 'specs.tests.bugs.errors.bugsPerProject',
  work_items_per_bug: 'specs.tests.bugs.errors.workItemsPerBug',
  comments_per_bug: 'specs.tests.bugs.errors.commentsPerBug',
  cases_per_bug: 'specs.tests.bugs.errors.casesPerBug',
}

/** What stops one case of a bulk change, by the API's rule: the sentence names the case, which may be one of hundreds. */
const CASE_KEYS: Readonly<Record<string, string>> = {
  step_incomplete: 'specs.tests.errors.stepIncompleteOf',
  max_items: 'specs.tests.errors.labelsOf',
}

const COMMENT_KEYS: Readonly<Record<string, string>> = {
  secret_in_comment: 'specs.tests.errors.secretInComment',
  too_many_mentions: 'specs.tests.errors.tooManyMentions',
  mention_not_member: 'specs.tests.errors.mentionNotMember',
}

function details(error: unknown): Record<string, unknown> {
  const d = (error as { details?: unknown } | null)?.details
  return d && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, unknown>) : {}
}

/**
 * The problem of a failed call. `keys` turns the ids of a bulk change's cases that are missing or that stopped it into
 * their keys (`TC-3`) for the sentence; an id it does not know is left out of the sentence. `isPartly`: cases of the same change were changed before
 * this call, so the sentence does not say that nothing was.
 */
export function testsProblem(error: unknown, keys: (id: string) => string | null = () => null, isPartly = false): TestsProblem {
  const code = codeOf(error)
  if (code === 'version_conflict') return { key: 'specs.tests.errors.versionConflict', conflict: true }
  if (code === 'run_completed') return { key: 'specs.tests.runs.errors.runCompleted', runCompleted: true }
  if (code === 'conflict' && details(error).reason === 'made_meanwhile') return { key: 'specs.tests.bugs.errors.itemMeanwhile', madeMeanwhile: true }
  if (code === 'run_not_in_progress') return { key: 'specs.tests.errors.runNotInProgress' }
  if (code === 'comment_required') return { key: 'specs.tests.runs.errors.commentRequired', faults: [{ field: 'comment', key: 'specs.tests.runs.errors.commentRequired' }] }
  if (code === 'cases_not_active') {
    const cases = details(error).cases
    const named = Array.isArray(cases) ? cases.map((c) => (c as { key?: unknown } | null)?.key).filter((k): k is string => typeof k === 'string') : []
    return { key: 'specs.tests.errors.casesNotActive', values: { keys: named.join(', ') || '—', count: Array.isArray(cases) ? cases.length : 0 } }
  }
  if (code === 'invalid_test_case' || code === 'invalid_test_run' || code === 'invalid_test_bug' || (code === 'validation_failed' && faultsOfError(error).length > 0)) {
    const faults = faultsOfError(error)
    const first = faults[0]
    const { caseId, rule, max } = details(error)
    const named = typeof caseId === 'string' ? keys(caseId) : null
    if (named && typeof rule === 'string' && Object.hasOwn(CASE_KEYS, rule)) return { key: CASE_KEYS[rule]!, values: { key: named, ...(typeof max === 'number' ? { max } : {}) } }
    const fallback = code === 'invalid_test_bug' ? 'specs.tests.bugs.errors.invalid' : 'specs.tests.errors.invalid'
    return { key: first?.key ?? fallback, ...(first?.values ? { values: first.values } : {}), faults }
  }
  if (code && Object.hasOwn(COMMENT_KEYS, code)) return { key: COMMENT_KEYS[code]! }
  if (code === 'limit_reached') {
    const limit = details(error).limit
    const max = details(error).max
    const isOwn = typeof limit === 'string' && Object.hasOwn(LIMIT_KEYS, limit)
    const full = isOwn ? null : limitWords(error)
    if (full) return full
    const key = isOwn ? LIMIT_KEYS[limit]! : 'specs.tests.errors.limitReached'
    return { key, ...(typeof max === 'number' ? { values: { max } } : {}) }
  }
  const missing = details(error).missing
  if ((code === 'not_found' || statusOf(error) === 404) && Array.isArray(missing)) {
    const ids = missing.filter((m): m is string => typeof m === 'string')
    const named = ids.map(keys).filter((k): k is string => k !== null)
    if (isPartly) return { key: 'specs.tests.errors.missingRest', values: { count: ids.length }, missing: ids }
    return named.length > 0
      ? { key: 'specs.tests.errors.missing', values: { keys: named.join(', '), count: ids.length }, missing: ids }
      : { key: 'specs.tests.errors.missingSome', values: { count: ids.length }, missing: ids }
  }
  if (code === 'feature_disabled') return { key: 'specs.tests.errors.disabled' }
  return specsProblem(error)
}
