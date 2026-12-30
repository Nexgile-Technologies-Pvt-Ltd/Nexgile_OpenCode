/**
 * TST-1 step 7: what the Tests tab's list, dialog and case page share. Filters round-trip through the address and drop
 * what the API would refuse; groups keep the API's counts and order; the steps editor moves and removes steps by
 * position; the page's checks are the API's own, as sentences; history rows never quote text.
 */
import { describe, expect, test } from 'bun:test'
import type { TestCase, TestCaseSummary } from '@nexgile/platform-client'
import {
  bulkInGroups, casesBackOf,
  CASES_PAGE,
  caseFaults,
  draftedFromChat,
  draftsOf,
  faultsOfError,
  filtersOf,
  filtersSearch,
  groupCases,
  hasFilters,
  historyLine,
  isTestEvent,
  labelsOfPage,
  listQuery,
  moveStep,
  NO_FILTERS,
  parseLabelLine,
  readAsLong,
  reapplyCase,
  removeStep,
  sameSteps,
  stepsOf,
  testsRights,
} from '../model'
import { testsProblem } from '../errors'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function summary(n: number, overrides: Partial<TestCaseSummary> = {}): TestCaseSummary {
  return {
    id: ID(n),
    key: `TC-${n}`,
    number: n,
    projectId: ID(500),
    title: `Case ${n}`,
    status: 'draft',
    defaultAssignee: null,
    labels: [],
    stepCount: 2,
    origin: null,
    variants: null,
    version: 1,
    createdAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
    ...overrides,
  }
}

describe('rights', () => {
  test('each action as a flag', () => {
    expect(testsRights(['tests.read'])).toEqual({ read: true, comment: false, write: false, manage: false })
    expect(testsRights(['tests.read', 'tests.comment', 'tests.write', 'tests.manage'])).toEqual({ read: true, comment: true, write: true, manage: true })
    expect(testsRights([])).toEqual({ read: false, comment: false, write: false, manage: false })
  })
})

describe('filters in the address', () => {
  test('round trip, empty ones left out, the grouping too', () => {
    const f = { ...NO_FILTERS, q: 'pay by card', status: 'active' as const, assignee: 'me', label: ID(7), workItem: 'NEX-12', criterion: 'cart:2.3', group: 'label' as const }
    const search = filtersSearch(f)
    expect(search).toBe(`?q=pay+by+card&status=active&assignee=me&label=${ID(7)}&workItem=NEX-12&criterion=cart%3A2.3&group=label`)
    expect(filtersOf(search)).toEqual(f)
    expect(filtersSearch(NO_FILTERS)).toBe('')
    expect(hasFilters(NO_FILTERS)).toBe(false)
    expect(hasFilters({ ...NO_FILTERS, group: 'status' })).toBe(false)
    expect(hasFilters({ ...NO_FILTERS, q: '  x ' })).toBe(true)
  })

  test('what the API would refuse is dropped: an unknown status, a label that is not an id, a criterion without its spec, a long query', () => {
    const f = filtersOf(`?status=done&label=smoke&assignee=bob&workItem=nex-1&criterion=2.3&group=priority&q=${'é'.repeat(250)}`)
    expect(f).toEqual({ ...NO_FILTERS, q: 'é'.repeat(200) })
    expect(filtersOf('?assignee=none').assignee).toBe('none')
    // where a programme's number of failed tests leads (SGN-4.2)
    expect(listQuery(filtersOf('?result=fail'))).toMatchObject({ result: 'fail' })
    expect(filtersSearch(filtersOf('?result=fail'))).toBe('?result=fail')
    expect(hasFilters(filtersOf('?result=fail'))).toBe(true)
    expect(filtersOf('?result=lost')).toEqual(NO_FILTERS)
    // DBR-7: the cases that no rule is linked to
    const noRule = filtersOf('?rule=none&status=draft')
    expect([noRule.noRule, filtersSearch(noRule), hasFilters(filtersOf('?rule=none')), listQuery(noRule)]).toEqual([true, '?status=draft&rule=none', true, { limit: CASES_PAGE, status: 'draft', noRule: 'true' }])
    expect([filtersOf('?rule=REQ-1'), listQuery(NO_FILTERS)]).toEqual([NO_FILTERS, { limit: CASES_PAGE }])
    // SCP-10: the cases for one variant; too many codes are no filter
    expect(listQuery(filtersOf('?variant=DE,PRO'))).toMatchObject({ variant: 'DE,PRO' })
    expect(filtersSearch(filtersOf('?variant=DE'))).toBe('?variant=DE')
    expect(hasFilters(filtersOf('?variant=DE'))).toBe(true)
    expect(filtersOf(`?variant=${'A,'.repeat(20)}B`)).toEqual(NO_FILTERS)
  })

  test('the list query: limit 100, groupBy only when grouped, the cursor of a next page', () => {
    expect(listQuery(NO_FILTERS)).toEqual({ limit: 100 })
    expect(listQuery({ ...NO_FILTERS, q: ' TC-2 ', group: 'status' }, 'abc')).toEqual({ limit: 100, q: 'TC-2', groupBy: 'status', cursor: 'abc' })
  })
})

describe('groups', () => {
  test('none: one group of everything shown', () => {
    const items = [summary(1), summary(2)]
    expect(groupCases(items, 'none', [])).toEqual([{ value: null, count: 2, items }])
  })

  test('status: Draft, Active, Deprecated in that order with the counts of every page; empty statuses left out', () => {
    const a = summary(1, { status: 'active' })
    const d = summary(2)
    const groups = groupCases([a, d], 'status', [{ value: 'active', count: 4 }, { value: 'draft', count: 1 }])
    expect(groups.map((g) => [g.value, g.count, g.items.map((c) => c.key)])).toEqual([
      ['draft', 1, ['TC-2']],
      ['active', 4, ['TC-1']],
    ])
  })

  test('label: a case with two labels is in both; no label last; a counted group with no case read yet stays', () => {
    const smoke = { id: ID(70), name: 'smoke', colour: '#22aa55' }
    const pay = { id: ID(71), name: 'pay', colour: '#3366cc' }
    const one = summary(1, { labels: [smoke, pay] })
    const two = summary(2)
    const groups = groupCases([one, two], 'label', [{ value: ID(71), count: 3 }, { value: ID(72), count: 1 }, { value: ID(70), count: 1 }, { value: null, count: 1 }])
    expect(groups.map((g) => [g.value, g.count, g.items.map((c) => c.key)])).toEqual([
      [ID(71), 3, ['TC-1']],
      [ID(72), 1, []],
      [ID(70), 1, ['TC-1']],
      [null, 1, ['TC-2']],
    ])
  })

  test('assignee: a person, then no assignee', () => {
    const p = { id: ID(9), name: 'Eddie' }
    const groups = groupCases([summary(1), summary(2, { defaultAssignee: p })], 'assignee', [])
    expect(groups.map((g) => [g.value, g.items.map((c) => c.key)])).toEqual([
      [ID(9), ['TC-2']],
      [null, ['TC-1']],
    ])
  })
})

describe('the steps editor', () => {
  test('drafts keep their own keys; stepsOf gives the API its list back', () => {
    const drafts = draftsOf([{ action: 'Open the cart', expected: 'It shows 2 items' }, { action: 'Pay', expected: 'Paid' }])
    expect(new Set(drafts.map((d) => d.key)).size).toBe(2)
    expect(stepsOf(drafts)).toEqual([{ action: 'Open the cart', expected: 'It shows 2 items' }, { action: 'Pay', expected: 'Paid' }])
  })

  test('move up and down, nothing at an end; remove by position', () => {
    expect(moveStep(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b'])
    expect(moveStep(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c'])
    expect(moveStep(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c'])
    expect(moveStep(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c'])
    expect(removeStep(['a', 'b', 'c'], 1)).toEqual(['a', 'c'])
    expect(sameSteps([{ action: 'a', expected: 'b' }], [{ action: 'a', expected: 'b' }])).toBe(true)
    expect(sameSteps([{ action: 'a', expected: 'b' }], [{ action: 'a', expected: 'c' }])).toBe(false)
  })
})

describe('checks before sending', () => {
  test("the API's limits, each a sentence naming the field", () => {
    expect(caseFaults({ title: ' ', steps: [] })).toEqual([
      { field: 'title', key: 'specs.tests.errors.required' },
      { field: 'steps', key: 'specs.tests.errors.noStep' },
    ])
    expect(caseFaults({ title: 'x'.repeat(301), steps: [{ action: 'a'.repeat(4001), expected: '' }] })).toEqual([
      { field: 'title', key: 'specs.tests.errors.tooLong', values: { max: 300 } },
      { field: 'steps.0.action', key: 'specs.tests.errors.tooLong', values: { max: 4000 } },
      { field: 'steps.0.expected', key: 'specs.tests.errors.required' },
    ])
    expect(caseFaults({ title: 'two\nlines', steps: [{ action: 'a', expected: 'b' }] })).toEqual([{ field: 'title', key: 'specs.tests.errors.singleLine' }])
    // emoji count as one character, as the API counts them
    expect(caseFaults({ title: '💳'.repeat(300), steps: [{ action: 'a', expected: 'b' }] })).toEqual([])
  })

  test("an answer's details as faults: one problem, a list of them, a rule of the server's own; nothing for another error", () => {
    expect(faultsOfError({ code: 'invalid_test_case', details: { field: 'body.title', rule: 'required' } })).toEqual([{ field: 'title', key: 'specs.tests.errors.required' }])
    expect(faultsOfError({ details: { problems: [{ field: 'body.steps', rule: 'max_items', max: 50 }, { field: 'body.criteria.0', rule: 'not_in_project' }] } })).toEqual([
      { field: 'steps', key: 'specs.tests.errors.tooManySteps', values: { max: 50 } },
      { field: 'criteria.0', key: 'specs.tests.errors.notInProject' },
    ])
    expect(faultsOfError({ details: { field: 'body.defaultAssigneeId', rule: 'not_a_writer' } })).toEqual([{ field: 'defaultAssigneeId', key: 'specs.tests.errors.notAWriter' }])
    expect(faultsOfError(new Error('network'))).toEqual([])
    expect(faultsOfError(null)).toEqual([])
  })
})

describe('the case page', () => {
  test('a change applied again carries the version read now', () => {
    expect(reapplyCase({ title: 'New' }, { version: 7 })).toEqual({ title: 'New', version: 7 })
  })

  test('history lines name the field, never quote Markdown or steps', () => {
    expect(historyLine({ field: 'status', old: 'draft', new: 'active' })).toEqual({ key: 'specs.tests.history.status', values: { from: 'draft', to: 'active' } })
    expect(historyLine({ field: 'steps', old: { count: 2 }, new: { count: 3 } })).toEqual({ key: 'specs.tests.history.steps', values: { from: '2', to: '3' } })
    expect(historyLine({ field: 'description', old: { chars: 0 }, new: { chars: 40 } })).toEqual({ key: 'specs.tests.history.description', values: { field: 'description' } })
    expect(historyLine({ field: 'criteria', old: ['cart:1.1'], new: ['cart:1.1', 'cart:1.2'] })).toEqual({ key: 'specs.tests.history.criteria', values: { from: 'cart:1.1', to: 'cart:1.1, cart:1.2' } })
    expect(historyLine({ field: 'criteria', old: ['cart:1.1', 'cart:1.2'], new: ['cart:1.1', 'cart:1.2'] })).toEqual({ key: 'specs.tests.history.criteriaFit', values: { criteria: 'cart:1.1, cart:1.2' } })
    expect(historyLine({ field: 'labels', old: ['a', 'b'], new: ['b'] })).toEqual({ key: 'specs.tests.history.labels', values: { from: 'a, b', to: 'b' } })
    expect(historyLine({ field: 'labels', old: [], new: ['smoke'] })).toEqual({ key: 'specs.tests.history.labels', values: { from: '—', to: 'smoke' } })
    expect(historyLine({ field: 'rules', old: null, new: 'REQ-1' })).toEqual({ key: 'specs.tests.history.ruleLinked', values: { rule: 'REQ-1' } })
    expect(historyLine({ field: 'rules', old: 'REQ-1', new: null })).toEqual({ key: 'specs.tests.history.ruleUnlinked', values: { rule: 'REQ-1' } })
    expect(historyLine({ field: 'something_new', old: null, new: null }).key).toBe('specs.tests.history.other')
    // the page's words for a status and a person; an assignee taken off has its own sentence
    const words = { status: (s: string) => s.toUpperCase(), person: (id: string) => (id === ID(7) ? 'Eddie' : 'someone'), variants: (written: string) => (written === '' ? 'all' : `[${written}]`) }
    expect(historyLine({ field: 'status', old: 'draft', new: 'active' }, words).values).toEqual({ from: 'DRAFT', to: 'ACTIVE' })
    expect(historyLine({ field: 'created', old: null, new: { status: 'draft', fields: ['title', 'steps'] } }, words)).toEqual({ key: 'specs.tests.history.created', values: { status: 'DRAFT' } })
    // DBR-7: from a file of another tool
    expect(historyLine({ field: 'created', old: null, new: { status: 'draft', fields: ['title', 'steps'], importedFrom: 'qTest' } }, words)).toEqual({ key: 'specs.tests.history.imported', values: { status: 'DRAFT', tool: 'qTest' } })
    expect(historyLine({ field: 'defaultAssignee', old: null, new: ID(7) }, words)).toEqual({ key: 'specs.tests.history.defaultAssignee', values: { to: 'Eddie' } })
    expect(historyLine({ field: 'defaultAssignee', old: ID(7), new: null }, words)).toEqual({ key: 'specs.tests.history.defaultAssigneeNone', values: {} })
    // SCP-10: for which variants, in the page's words; nothing written is everybody
    expect(historyLine({ field: 'variants', old: null, new: 'not DE' }, words)).toEqual({ key: 'specs.tests.history.variants', values: { from: 'all', to: '[not DE]' } })
  })

  test('labels typed as a line: trimmed, each once whatever its case', () => {
    expect(parseLabelLine(' smoke, Pay ,, SMOKE, पेमेंट ')).toEqual(['smoke', 'Pay', 'पेमेंट'])
    expect(parseLabelLine('')).toEqual([])
  })
})

describe('TST-2.2: draftedFromChat', () => {
  const CHAT = '01A2273D-97A2-7000-9E62-0000000000A1'
  const ME = '00000000-0000-4000-8000-000000000007'
  const ASK = '/o/acme-dev/specs/NEX/ask'
  const tc = (over: Partial<Pick<TestCase, 'source' | 'sourceRef' | 'createdBy'>> = {}): Pick<TestCase, 'source' | 'sourceRef' | 'createdBy'> => ({ source: 'agent', sourceRef: `agent-chat:${CHAT}`, createdBy: { id: ME, name: 'Eddie Editor' }, ...over })

  test("a case from a chat: its creator gets the link to the chat (the id in lower case); anyone else none", () => {
    expect(draftedFromChat(tc(), ME, ASK)).toEqual({ href: `${ASK}?chat=${CHAT.toLowerCase()}` })
    expect(draftedFromChat(tc(), '00000000-0000-4000-8000-000000000001', ASK)).toEqual({ href: null })
    expect(draftedFromChat(tc(), null, ASK)).toEqual({ href: null })
    // a creator who left the project (no person any more)
    expect(draftedFromChat(tc({ createdBy: null }), ME, ASK)).toEqual({ href: null })
  })

  test('any other case is not one; a reference that is not a chat id links nowhere', () => {
    expect(draftedFromChat(tc({ source: 'person', sourceRef: null }), ME, ASK)).toBeNull()
    expect(draftedFromChat(tc({ source: 'mcp', sourceRef: 'agent-chat:x' }), ME, ASK)).toBeNull()
    expect(draftedFromChat(tc({ sourceRef: null }), ME, ASK)).toBeNull()
    expect(draftedFromChat(tc({ sourceRef: 'agent-job:123' }), ME, ASK)).toBeNull()
    expect(draftedFromChat(tc({ sourceRef: 'agent-chat:../../admin' }), ME, ASK)).toEqual({ href: null })
  })
})

describe('one change of many cases', () => {
  test('a case that stops the change is named: it may be one of hundreds', () => {
    const key = (id: string) => (id === ID(7) ? 'TC-7' : null)
    const refused = (details: object) => testsProblem({ code: 'invalid_test_case', status: 422, details }, key)
    expect(refused({ field: 'steps.0.expected', rule: 'step_incomplete', caseId: ID(7) })).toEqual({ key: 'specs.tests.errors.stepIncompleteOf', values: { key: 'TC-7' } })
    expect(refused({ field: 'body.labelsAdd', rule: 'max_items', max: 20, caseId: ID(7) })).toEqual({ key: 'specs.tests.errors.labelsOf', values: { key: 'TC-7', max: 20 } })
    // on the case's own page nobody has to be told which one it is
    expect(refused({ field: 'steps.0.expected', rule: 'step_incomplete' }).key).toBe('specs.tests.errors.stepIncomplete')
  })

  const ids = Array.from({ length: 250 }, (_, i) => ID(i))

  test('goes in groups of what one request takes, and counts them together', async () => {
    const sent: number[] = []
    const out = await bulkInGroups(ids, async (group) => {
      sent.push(group.length)
      return { changed: group.length - 1, deleted: 0 }
    })
    expect(sent).toEqual([100, 100, 50])
    expect(out).toEqual({ changed: 247, deleted: 0, before: [], left: [], error: null })
  })

  test('a group that is refused stops the rest: what was changed stays, and the others are still there to change', async () => {
    const refused = new Error('not found')
    const out = await bulkInGroups(ids, async (group) => {
      if (group.includes(ID(120))) throw refused
      return { changed: group.length, deleted: 0 }
    })
    expect(out).toEqual({ changed: 100, deleted: 0, before: [], left: ids.slice(100), error: refused })
  })
})

test('Undo of one change of many cases: a request for all that had the same, 100 at most in each, with the versions they got (#1865)', () => {
  const was = Array.from({ length: 130 }, (_, i) => ({ id: `c${i}`, version: 2, status: i === 7 ? ('active' as const) : ('draft' as const), labels: i === 7 ? ['Smoke'] : [] }))
  const back = casesBackOf(was, { status: 'deprecated', labelsAdd: ['smoke', 'night'] })
  expect(back.map((b) => [b.ids.length, b.status, b.labelsRemove, b.labelsAdd])).toEqual([[100, 'draft', ['smoke', 'night'], undefined], [29, 'draft', ['smoke', 'night'], undefined], [1, 'active', ['night'], undefined]])
  expect(back[2]!.versions).toEqual({ c7: 2 })
  // nobody looked after them before, so nobody does again
  expect(casesBackOf([{ id: 'c1', version: 3, defaultAssigneeId: null }], { defaultAssigneeId: 'u1' })).toEqual([{ defaultAssigneeId: null, ids: ['c1'], versions: { c1: 3 } }])
  expect(casesBackOf([], { status: 'draft' })).toEqual([])
})

test('the filter offers every label of the project, also one that only cases further down the list have', () => {
  const [smoke, night] = [{ id: 'a', name: 'smoke', colour: 'gray' }, { id: 'b', name: 'night', colour: 'gray' }]
  const items = [{ labels: [smoke] }] as unknown as TestCaseSummary[]
  const names = (page: Parameters<typeof labelsOfPage>[0]) => [...new Map(labelsOfPage(page).map((l) => [l.id, l.name])).values()]
  expect(names({ items, labels: [night, smoke] as never })).toEqual(['night', 'smoke'])
  // a later page has no list of its own
  expect(names({ items })).toEqual(['smoke'])
})

describe('a list read again because somebody changed something', () => {
  const rows = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ id: `tc${from + i}` }))
  const pages = (all: Array<{ id: string }>, size: number) => {
    const asked: Array<string | null> = []
    return {
      asked,
      read: async (cursor: string | null) => {
        asked.push(cursor)
        const at = Number(cursor ?? 0)
        return { items: all.slice(at, at + size), nextCursor: at + size < all.length ? String(at + size) : null, total: all.length }
      },
    }
  }

  test('is as long as it was, so nobody is taken back to the first page; the totals are those of the first page', async () => {
    const p = pages(rows(1, 26), 10)
    const now = await readAsLong(() => 20, p.read)
    expect([now.items.length, now.next, now.first.total, p.asked]).toEqual([20, '20', 26, [null, '10']])
    // a first read asks for one page
    expect((await readAsLong(() => 0, pages(rows(1, 26), 10).read)).items).toHaveLength(10)
    // what is gone meanwhile is not waited for
    const fewer = await readAsLong(() => 26, pages(rows(1, 12), 10).read)
    expect([fewer.items.length, fewer.next]).toEqual([12, null])
  })

  test('whoever presses "Load more" while the list is read again gets the page too', async () => {
    const p = pages(rows(1, 40), 10)
    let shown = 20
    const now = await readAsLong(() => shown, async (cursor) => {
      const page = await p.read(cursor)
      if (cursor === '10') shown = 21
      return page
    })
    expect([now.items.length, now.next, p.asked]).toEqual([30, '30', [null, '10', '20']])
  })

  test('a row that moved to the next page meanwhile is there once', async () => {
    const answers = [{ items: rows(1, 2), nextCursor: 'b' }, { items: rows(2, 4), nextCursor: null }]
    const now = await readAsLong(() => 4, async () => answers.shift()!)
    expect(now.items.map((r) => r.id)).toEqual(['tc1', 'tc2', 'tc3', 'tc4'])
  })

  test('cases, runs, results and bugs concern the lists; the rest of the project does not', () => {
    expect(['specs.test_case.created', 'specs.test_cases.bulk_updated', 'specs.test_execution.recorded', 'specs.test_run.started', 'specs.test_bug.updated'].every((verb) => isTestEvent({ verb }))).toBe(true)
    expect(['specs.document.updated', 'specs.work_item.created', 'specs.comment.added'].some((verb) => isTestEvent({ verb }))).toBe(false)
  })
})
