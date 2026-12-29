/**
 * TST-5.2: the bug pages' model without React: the list's filters in the address (anything the API would refuse is
 * left out), the list's query, a key's number, the fields checked as the API checks them, a result's bug draft following
 * the comment, the create body, the history in words, and the API's refusals as sentences.
 */
import { describe, expect, test } from 'bun:test'
import { TEST_BUG_LIMITS } from '@nexgile/platform-client'
import { createBugBody } from '../bug-parts'
import { bugFaults, bugFiltersOf, bugFiltersSearch, bugHistoryLine, bugListQuery, bugNumberOf, BUGS_PAGE, fieldMax, fileBugFaults, hasBugFilters, NO_BUG_FILTERS } from '../bugs-model'
import { testsProblem } from '../errors'
import { followComment } from '../ExecutionPanel'
import { faultsOfError } from '../model'

const ID = '0190c0de-0000-7000-8000-000000000001'
const OTHER = '0190c0de-0000-7000-8000-000000000002'

describe('the filters in the address', () => {
  test('read back what they wrote; a run page keeps view=bugs first', () => {
    const f = { q: 'checkout 💥', status: 'planned' as const, assignee: 'me', reporter: ID }
    expect(bugFiltersOf(bugFiltersSearch(f))).toEqual(f)
    expect(bugFiltersSearch(f, { view: 'bugs' })).toStartWith('?view=bugs&q=')
    expect(bugFiltersSearch(NO_BUG_FILTERS)).toBe('')
    expect(bugFiltersSearch(NO_BUG_FILTERS, { view: 'bugs' })).toBe('?view=bugs')
  })

  test('leave out what the API would refuse: an unknown status, a person who is not an id, reporter none', () => {
    expect(bugFiltersOf('?status=open&assignee=bob&reporter=none')).toEqual(NO_BUG_FILTERS)
    expect(bugFiltersOf('?assignee=none&reporter=me').assignee).toBe('none')
    expect(bugFiltersOf(`?assignee=${ID.toUpperCase()}`).assignee).toBe(ID.toUpperCase())
  })

  test('a search is cut at the 200 UTF-16 units the route takes, never in the middle of an emoji', () => {
    const long = '💥'.repeat(TEST_BUG_LIMITS.queryChars)
    expect(bugFiltersOf(`?q=${encodeURIComponent(long)}`).q).toBe('💥'.repeat(100))
    const odd = bugFiltersOf(`?q=${encodeURIComponent(`a${long}`)}`).q
    expect([odd.length, odd]).toEqual([199, `a${'💥'.repeat(99)}`])
    expect(bugFiltersOf(`?q=${'x'.repeat(250)}`).q).toHaveLength(200)
  })

  test('a field takes any text within its limit, emoji too; a longer one cut by the browser is still refused', () => {
    const max = fieldMax(TEST_BUG_LIMITS.titleChars)
    expect('🐛'.repeat(TEST_BUG_LIMITS.titleChars).length).toBeLessThanOrEqual(max)
    // what the browser keeps of a paste of 400 emoji or 1,000 letters: over the limit, so the check refuses it
    for (const paste of ['🐛'.repeat(400), 'x'.repeat(1000), `x${'🐛'.repeat(400)}`]) {
      const kept = paste.slice(0, max)
      expect(bugFaults({ title: kept, description: 'd' })[0]).toMatchObject({ field: 'title', key: 'specs.tests.errors.tooLong' })
    }
  })

  test('only spaces is no search, and no filter at all', () => {
    expect(hasBugFilters({ ...NO_BUG_FILTERS, q: '   ' })).toBe(false)
    expect(bugFiltersSearch({ ...NO_BUG_FILTERS, q: '   ' })).toBe('')
    expect(hasBugFilters({ ...NO_BUG_FILTERS, reporter: 'me' })).toBe(true)
  })
})

describe("the list's query", () => {
  test('the filters, the run or the execution, and a cursor; 100 a page', () => {
    expect(bugListQuery(NO_BUG_FILTERS)).toEqual({ limit: BUGS_PAGE })
    expect(bugListQuery({ q: ' BUG-3 ', status: 'unresolved', assignee: 'none', reporter: OTHER }, { run: ID }, 'c1')).toEqual({ limit: 100, q: 'BUG-3', status: 'unresolved', assignee: 'none', reporter: OTHER, run: ID, cursor: 'c1' })
    expect(bugListQuery(NO_BUG_FILTERS, { execution: ID })).toEqual({ limit: 100, execution: ID })
  })
})

describe("a key's number", () => {
  test('BUG-1 to BUG-999999999; anything else is none', () => {
    expect(bugNumberOf('BUG-1')).toBe(1)
    expect(bugNumberOf('BUG-999999999')).toBe(999_999_999)
    for (const key of ['BUG-0', 'BUG-01', 'bug-1', 'BUG-1234567890', 'BUG-', 'TC-1', ' BUG-1']) expect(bugNumberOf(key)).toBeNull()
  })
})

describe('the fields, checked as the API checks them', () => {
  test('a description is required (spaces are none), at most 20,000 characters; a title is optional, one line, at most 300', () => {
    expect(bugFaults({ description: '   ' })).toEqual([{ field: 'description', key: 'specs.tests.errors.required' }])
    expect(bugFaults({ description: 'x'.repeat(TEST_BUG_LIMITS.descriptionChars + 1) })[0]).toMatchObject({ field: 'description', key: 'specs.tests.errors.tooLong', values: { max: 20_000 } })
    expect(bugFaults({ description: '💥'.repeat(TEST_BUG_LIMITS.descriptionChars) })).toEqual([])
    expect(bugFaults({ title: '', description: 'ok' })).toEqual([])
    expect(bugFaults({ title: 'a\nb', description: 'ok' })[0]).toMatchObject({ field: 'title', key: 'specs.tests.errors.singleLine' })
    expect(bugFaults({ title: 't'.repeat(301), description: 'ok' })[0]).toMatchObject({ field: 'title', key: 'specs.tests.errors.tooLong' })
    expect(bugFaults({ declinedReason: 'r'.repeat(2001) })[0]).toMatchObject({ field: 'declinedReason', key: 'specs.tests.errors.tooLong' })
  })

  test("a bug filed with a result names its fields under fileBug, as the API's answer does", () => {
    expect(fileBugFaults({ title: '', description: '' })).toEqual([{ field: 'fileBug.description', key: 'specs.tests.errors.required' }])
  })
})

describe("a result's bug", () => {
  test('its description follows the comment until it is edited', () => {
    const draft = { title: '', description: 'old', assignee: '', edited: false }
    expect(followComment(draft, 'Broke on reload')?.description).toBe('Broke on reload')
    expect(followComment({ ...draft, edited: true }, 'Broke on reload')?.description).toBe('old')
    expect(followComment(null, 'x')).toBeNull()
  })

  test('the create body: trimmed fields, an empty title and nobody left out, an execution before a run', () => {
    expect(createBugBody({ title: '  ', description: ' It broke ', assignee: '' }, {})).toEqual({ description: 'It broke' })
    expect(createBugBody({ title: ' Dark mode ', description: 'x', assignee: ID }, { runId: OTHER })).toEqual({ title: 'Dark mode', description: 'x', assigneeId: ID, runId: OTHER })
    expect(createBugBody({ title: '', description: 'x', assignee: '' }, { runId: OTHER, executionId: ID })).toEqual({ description: 'x', executionId: ID })
  })
})

describe('the history in words', () => {
  const words = { status: (s: string) => s.toUpperCase(), person: (id: string) => (id === ID ? 'Eddie' : 'someone') }
  const links = [{ id: ID, key: 'NEX-12' }]

  test('each field; the title and the description are named, never quoted', () => {
    expect(bugHistoryLine({ field: 'created', old: null, new: { status: 'unresolved' } }, [], words)).toEqual({ key: 'specs.tests.bugs.history.created', values: { status: 'UNRESOLVED' } })
    expect(bugHistoryLine({ field: 'title', old: { chars: 3 }, new: { chars: 9 } }, [], words)).toEqual({ key: 'specs.tests.bugs.history.title', values: {} })
    expect(bugHistoryLine({ field: 'description', old: { chars: 3 }, new: { chars: 9 } }, [], words).values).toEqual({})
    expect(bugHistoryLine({ field: 'status', old: 'planned', new: 'resolved' }, [], words)).toEqual({ key: 'specs.tests.bugs.history.status', values: { from: 'PLANNED', to: 'RESOLVED' } })
    expect(bugHistoryLine({ field: 'assignee', old: null, new: ID }, [], words)).toEqual({ key: 'specs.tests.bugs.history.assignee', values: { to: 'Eddie' } })
    expect(bugHistoryLine({ field: 'assignee', old: ID, new: null }, [], words).key).toBe('specs.tests.bugs.history.assigneeNone')
    expect(bugHistoryLine({ field: 'deleted', old: null, new: true }, [], words).key).toBe('specs.tests.bugs.history.deleted')
    expect(bugHistoryLine({ field: 'later', old: null, new: null }, [], words)).toEqual({ key: 'specs.tests.bugs.history.other', values: { field: 'later' } })
  })

  test('a work item by its key while the bug still links it; made or linked; unlinked', () => {
    expect(bugHistoryLine({ field: 'workItems', old: null, new: { added: ID, origin: 'created' } }, links, words)).toEqual({ key: 'specs.tests.bugs.history.workItemCreated', values: { key: 'NEX-12' } })
    expect(bugHistoryLine({ field: 'workItems', old: null, new: { added: ID, origin: 'linked' } }, links, words)).toEqual({ key: 'specs.tests.bugs.history.workItemLinked', values: { key: 'NEX-12' } })
    expect(bugHistoryLine({ field: 'workItems', old: null, new: { added: OTHER, origin: 'created' } }, links, words).key).toBe('specs.tests.bugs.history.workItemCreatedSome')
    expect(bugHistoryLine({ field: 'workItems', old: null, new: { added: OTHER, origin: 'linked' } }, links, words).key).toBe('specs.tests.bugs.history.workItemLinkedSome')
    expect(bugHistoryLine({ field: 'workItems', old: { removed: ID }, new: null }, links, words).key).toBe('specs.tests.bugs.history.workItemUnlinked')
  })
})

describe("the API's refusals as sentences", () => {
  const err = (code: string, details: unknown) => Object.assign(new Error(code), { code, status: 422, details })

  test('invalid_test_bug names the field; an assignee who may not write tests and an unknown work item have their own sentence', () => {
    const missing = testsProblem(err('invalid_test_bug', { field: 'body.description', rule: 'required' }))
    expect(missing.key).toBe('specs.tests.errors.required')
    expect(missing.faults).toEqual([{ field: 'description', key: 'specs.tests.errors.required' }])
    expect(faultsOfError(err('invalid_test_bug', { field: 'body.fileBug.assigneeId', rule: 'not_a_writer' }))).toEqual([{ field: 'fileBug.assigneeId', key: 'specs.tests.bugs.errors.assigneeNotAWriter' }])
    expect(faultsOfError(err('invalid_test_bug', { field: 'body.assigneeId', rule: 'not_a_writer' }))[0]!.key).toBe('specs.tests.bugs.errors.assigneeNotAWriter')
    expect(faultsOfError(err('invalid_test_bug', { field: 'body.workItem', rule: 'not_in_project' }))[0]!.key).toBe('specs.tests.bugs.errors.workItemNotInProject')
    // QAL: somebody deleted the run while its page was open: there is no key to check
    expect(faultsOfError(err('invalid_test_bug', { field: 'body.runId', rule: 'not_in_project' }))[0]!.key).toBe('specs.tests.bugs.errors.runGone')
    expect(faultsOfError(err('invalid_test_bug', { field: 'body.executionId', rule: 'not_in_project' }))[0]!.key).toBe('specs.tests.errors.executionGone')
    expect(faultsOfError(err('invalid_test_bug', { field: 'body.fileBug', rule: 'result', result: 'pass' }))[0]!.key).toBe('specs.tests.bugs.errors.result')
    expect(faultsOfError(err('invalid_test_bug', { field: 'body.fileBug.description', rule: 'secret' }))).toEqual([{ field: 'fileBug.description', key: 'specs.tests.bugs.errors.secret' }])
    expect(faultsOfError(err('invalid_test_bug', { field: 'body.runId', rule: 'not_the_execution_run' }))[0]!.key).toBe('specs.tests.bugs.errors.notTheExecutionRun')
    // a case's default assignee keeps its own sentence
    expect(faultsOfError(err('invalid_test_case', { field: 'body.defaultAssigneeId', rule: 'not_a_writer' }))[0]!.key).toBe('specs.tests.errors.notAWriter')
    // a rule the page does not know: the bug's own sentence
    expect(testsProblem(err('invalid_test_bug', { other: 1 })).key).toBe('specs.tests.bugs.errors.invalid')
  })

  test("the bug limits, with the API's max", () => {
    const limit = (name: string, max: number) => testsProblem(Object.assign(new Error('limit'), { code: 'limit_reached', status: 409, details: { limit: name, max } }))
    expect(limit('bugs_per_project', 20_000)).toEqual({ key: 'specs.tests.bugs.errors.bugsPerProject', values: { max: 20_000 } })
    expect(limit('work_items_per_bug', 20).key).toBe('specs.tests.bugs.errors.workItemsPerBug')
    expect(limit('comments_per_bug', 500).key).toBe('specs.tests.bugs.errors.commentsPerBug')
  })
})
