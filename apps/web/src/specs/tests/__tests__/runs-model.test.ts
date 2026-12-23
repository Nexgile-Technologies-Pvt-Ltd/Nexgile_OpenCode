/**
 * TST-3.3: the runs' side without React: the filters in the address (and what is refused there), the list queries,
 * grouping, counts, the checks before sending, Select all, the export's file name and the words of failed calls.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, TEST_RUN_LIMITS, type TestExecutionSummary } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { testsProblem } from '../errors'
import { faultsOfError } from '../model'
import {
  completion,
  countedResults,
  executionFiltersOf,
  executionListQuery,
  exportFileName,
  groupExecutions,
  hasExecutionFilters,
  hasRunFilters,
  NO_EXECUTION_FILTERS,
  NO_RUN_FILTERS,
  openExecutionOf,
  resultFaults,
  runFaults,
  runFiltersOf,
  runFiltersSearch,
  runListQuery,
  runPageSearch,
  selectAllOf,
} from '../runs-model'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const counts = (extra: Partial<Record<'untested' | 'pass' | 'fail' | 'blocked' | 'skipped' | 'invalid', number>> = {}) => {
  const c = { untested: 0, pass: 0, fail: 0, blocked: 0, skipped: 0, invalid: 0, ...extra }
  return { ...c, total: Object.values(c).reduce((a, b) => a + b, 0) }
}

function execution(n: number, extra: Partial<TestExecutionSummary> = {}): TestExecutionSummary {
  return {
    id: ID(n),
    runId: ID(900),
    caseId: ID(100 + n),
    caseKey: `TC-${n}`,
    caseTitle: `Case ${n}`,
    caseChanged: false,
    caseDeleted: false,
    tester: null,
    result: 'untested',
    hasComment: false,
    recordedSource: null,
    startedAt: null,
    finishedAt: null,
    version: 1,
    ...extra,
  }
}

describe('the run list in the address', () => {
  test('round trip, empty ones left out', () => {
    const f = { q: ' release 2.4 ', status: 'in_progress' as const, owner: 'me', created: '30d' as const, system: 'old' as const }
    expect(runFiltersSearch(f)).toBe('?q=release+2.4&status=in_progress&owner=me&system=old&created=30d')
    expect(runFiltersOf(runFiltersSearch(f))).toEqual({ ...f, q: 'release 2.4' })
    expect(runFiltersSearch(NO_RUN_FILTERS)).toBe('')
    expect(hasRunFilters(NO_RUN_FILTERS)).toBe(false)
    expect(hasRunFilters({ ...NO_RUN_FILTERS, created: '7d' })).toBe(true)
  })

  test('anything the API would refuse is left out of an address someone typed', () => {
    expect(runFiltersOf('?status=finished&owner=../x&created=1y&q=')).toEqual(NO_RUN_FILTERS)
    expect(runFiltersOf(`?owner=${ID(7).toUpperCase()}`).owner).toBe(ID(7).toUpperCase())
    expect(runFiltersOf(`?q=${'é'.repeat(TEST_RUN_LIMITS.queryChars + 5)}`).q).toHaveLength(TEST_RUN_LIMITS.queryChars)
  })

  test('the query counts the period back from now', () => {
    const now = Date.parse('2026-12-19T12:00:00.000Z')
    expect(runListQuery({ ...NO_RUN_FILTERS, created: '7d', owner: 'me' }, now, 'c1')).toEqual({ limit: 100, owner: 'me', createdAfter: '2026-12-12T12:00:00.000Z', cursor: 'c1' })
    expect(runListQuery(NO_RUN_FILTERS, now)).toEqual({ limit: 100 })
  })
})

describe("the run's table and its open execution in the address", () => {
  test('round trip with the execution open', () => {
    const f = { q: 'TC-3', result: 'fail' as const, tester: 'none', group: 'tester' as const }
    const search = runPageSearch(f, ID(5))
    expect(search).toBe(`?q=TC-3&result=fail&tester=none&group=tester&execution=${ID(5)}`)
    expect(executionFiltersOf(search)).toEqual(f)
    expect(openExecutionOf(search)).toBe(ID(5))
    expect(runPageSearch(NO_EXECUTION_FILTERS, null)).toBe('')
    expect(hasExecutionFilters({ ...NO_EXECUTION_FILTERS, group: 'result' })).toBe(false)
  })

  test('a result, tester, grouping or execution the API would refuse is left out', () => {
    expect(executionFiltersOf('?result=passed&tester=bob&group=label')).toEqual(NO_EXECUTION_FILTERS)
    expect(openExecutionOf('?execution=../../x')).toBeNull()
    expect(openExecutionOf(`?execution=${ID(5).toUpperCase()}`)).toBe(ID(5))
  })

  test('the list query', () => {
    expect(executionListQuery({ q: ' x ', result: 'pass', tester: 'me', group: 'result' }, 'c')).toEqual({ limit: 100, q: 'x', result: 'pass', tester: 'me', groupBy: 'result', cursor: 'c' })
    expect(executionListQuery(NO_EXECUTION_FILTERS)).toEqual({ limit: 100 })
  })
})

describe('grouping and counts', () => {
  test('by result in their order; groups the API counted stay when none is on the pages read', () => {
    const items = [execution(1, { result: 'fail' }), execution(2), execution(3, { result: 'pass' })]
    const groups = groupExecutions(items, 'result', [{ value: 'untested', count: 4 }, { value: 'pass', count: 1 }, { value: 'fail', count: 1 }, { value: 'blocked', count: 2 }])
    expect(groups.map((g) => [g.value, g.count, g.items.map((e) => e.caseKey)])).toEqual([
      ['untested', 4, ['TC-2']],
      ['pass', 1, ['TC-3']],
      ['fail', 1, ['TC-1']],
      ['blocked', 2, []],
    ])
  })

  test('by tester, nobody last; no grouping is one group', () => {
    const eddie = { id: ID(7), name: 'Eddie' }
    const items = [execution(1, { tester: eddie }), execution(2), execution(3, { tester: eddie })]
    expect(groupExecutions(items, 'tester', [{ value: null, count: 1 }, { value: ID(7), count: 2 }]).map((g) => [g.value, g.count])).toEqual([[ID(7), 2], [null, 1]])
    expect(groupExecutions(items, 'none', [])).toEqual([{ value: null, count: 3, items }])
  })

  test('completion and the results with a count', () => {
    expect(completion(counts({ untested: 1, pass: 3, fail: 1 }))).toEqual({ tested: 4, total: 5, percent: 80 })
    expect(completion(counts({ untested: 2, pass: 1 }))).toEqual({ tested: 1, total: 3, percent: 33 })
    expect(completion(counts())).toEqual({ tested: 0, total: 0, percent: 0 })
    expect(countedResults(counts({ untested: 1, pass: 3, invalid: 2 }))).toEqual([
      { result: 'pass', count: 3 },
      { result: 'invalid', count: 2 },
      { result: 'untested', count: 1 },
    ])
  })
})

describe('checks before sending', () => {
  test("a run's name is required, one line, at most 200 characters; the environment too, but optional", () => {
    expect(runFaults({ name: '   ', environment: '' })).toEqual([{ field: 'name', key: 'specs.tests.errors.required' }])
    expect(runFaults({ name: 'a\nb' })).toEqual([{ field: 'name', key: 'specs.tests.errors.singleLine' }])
    expect(runFaults({ name: '🌙'.repeat(200) })).toEqual([])
    expect(runFaults({ name: '🌙'.repeat(201) })).toEqual([{ field: 'name', key: 'specs.tests.errors.tooLong', values: { max: 200 } }])
    expect(runFaults({ name: 'Release', environment: 'x'.repeat(201) })).toEqual([{ field: 'environment', key: 'specs.tests.errors.tooLong', values: { max: 200 } }])
  })

  test('every result but Pass needs a comment; at most 10,000 characters', () => {
    expect(resultFaults('pass', '')).toEqual([])
    expect(resultFaults('fail', '  \n ')).toEqual([{ field: 'comment', key: 'specs.tests.runs.errors.commentRequired' }])
    for (const r of ['blocked', 'skipped', 'invalid'] as const) expect(resultFaults(r, '')).toHaveLength(1)
    expect(resultFaults('fail', 'x'.repeat(TEST_RUN_LIMITS.commentChars))).toEqual([])
    expect(resultFaults('fail', 'x'.repeat(TEST_RUN_LIMITS.commentChars + 1))).toEqual([{ field: 'comment', key: 'specs.tests.errors.tooLong', values: { max: TEST_RUN_LIMITS.commentChars } }])
    expect(resultFaults('fail', 'bad \u0007 bell')).toEqual([{ field: 'comment', key: 'specs.tests.errors.controlCharacters' }])
  })
})

describe('Select all', () => {
  test('the Active cases, each once, and how many Draft ones were left out', () => {
    expect(selectAllOf([ID(1), ID(2), ID(1)], 1)).toEqual({ ids: [ID(1), ID(2)], skippedDraft: 1, overLimit: 0 })
  })

  test("at most a run's limit", () => {
    const ids = Array.from({ length: 503 }, (_, i) => ID(i + 1))
    const all = selectAllOf(ids, 0)
    expect(all.ids).toHaveLength(TEST_RUN_LIMITS.executionsPerRun)
    expect(all.overLimit).toBe(3)
  })
})

describe("the export's file name", () => {
  test("the API's name, never a path", () => {
    expect(exportFileName(`attachment; filename*=UTF-8''${encodeURIComponent('Release 2.4 — 深色.csv')}`)).toBe('Release 2.4 — 深色.csv')
    expect(exportFileName('attachment; filename="run.csv"')).toBe('run.csv')
    expect(exportFileName(`attachment; filename*=UTF-8''${encodeURIComponent('../../etc/passwd')}`)).toBe('test-run.csv')
    expect(exportFileName("attachment; filename*=UTF-8''%E0%A4%A")).toBe('test-run.csv')
    expect(exportFileName(null)).toBe('test-run.csv')
  })
})

describe('the words of failed run calls', () => {
  const err = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code: code as never, message: code, requestId: 'r', ...(details ? { details } : {}) })

  test('each code has its sentence; the run that ended says so', () => {
    expect(testsProblem(err(409, 'run_completed'))).toEqual({ key: 'specs.tests.runs.errors.runCompleted', runCompleted: true })
    expect(testsProblem(err(409, 'run_not_in_progress', { status: 'completed' })).key).toBe('specs.tests.errors.runNotInProgress')
    expect(testsProblem(err(422, 'comment_required', { result: 'fail' })).faults).toEqual([{ field: 'comment', key: 'specs.tests.runs.errors.commentRequired' }])
    const inactive = testsProblem(err(422, 'cases_not_active', { cases: [{ caseId: ID(1), key: 'TC-4', reason: 'draft' }, { caseId: ID(2), key: null, reason: 'deleted' }] }))
    expect(inactive).toEqual({ key: 'specs.tests.errors.casesNotActive', values: { keys: 'TC-4', count: 2 } })
    expect(en(inactive.key, inactive.values)).toBe('2 cases are not Active any more (TC-4): a run takes Active cases only.')
    expect(testsProblem(err(422, 'limit_reached', { limit: 'executions_per_run', max: 500 }))).toEqual({ key: 'specs.tests.errors.executionsPerRun', values: { max: 500 } })
    expect(testsProblem(err(422, 'invalid_test_run', { field: 'body.name', rule: 'max_chars', max: 200 })).faults).toEqual([{ field: 'name', key: 'specs.tests.errors.tooLong', values: { max: 200 } }])
  })

  test("a tester or owner who may not test has the run's words, a case's assignee keeps its own", () => {
    expect(faultsOfError(err(422, 'invalid_test_run', { field: 'body.testerId', rule: 'not_a_writer' }))).toEqual([{ field: 'testerId', key: 'specs.tests.errors.testerNotAWriter' }])
    expect(faultsOfError(err(422, 'invalid_test_run', { field: 'body.testers', rule: 'not_a_writer' }))[0]!.key).toBe('specs.tests.errors.testerNotAWriter')
    expect(faultsOfError(err(422, 'invalid_test_case', { field: 'body.defaultAssigneeId', rule: 'not_a_writer' }))[0]!.key).toBe('specs.tests.errors.notAWriter')
    expect(faultsOfError(err(422, 'invalid_test_run', { field: 'body.comment', rule: 'untested' }))[0]!.key).toBe('specs.tests.errors.untestedComment')
  })
})
