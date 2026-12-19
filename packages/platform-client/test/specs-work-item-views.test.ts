/**
 * SPC-11's query, groups, bulk edit, move, saved view and phase schemas: what the URL and the API accept (AC11's 400s
 * are these refusals, before any query runs), and the cursor's round trip and integrity.
 */
import { describe, expect, test } from 'bun:test'
import {
  BulkUpdateWorkItemsBody,
  CreateSavedViewBody,
  CreateWorkItemPhaseBody,
  cursorFits,
  cursorShape,
  decodeWorkItemCursor,
  encodeWorkItemCursor,
  MoveWorkItemBody,
  sortTerms,
  UpdateSavedViewBody,
  UpdateWorkItemPhaseBody,
  ViewLayout,
  WORK_ITEM_QUERY_LIMITS,
  WorkItemGroupsQuery,
  WorkItemQuery,
  WorkItemViewQuery,
} from '../src/index.ts'

const ID = '01a23b43-c3c0-7000-b8a2-2e63b3983822'
const ID2 = '01a23b43-c3c0-7000-b8a2-2e63b3983823'

/** The first issue's path, or null when the query parses. */
function refused(input: Record<string, unknown>): string | null {
  const r = WorkItemQuery.safeParse(input)
  return r.success ? null : r.error.issues.map((i) => i.path.join('.')).join(',')
}

describe('WorkItemQuery', () => {
  test('an empty query is the first page of 25 sorted by key', () => {
    expect(WorkItemQuery.parse({})).toEqual({ limit: 25 })
  })

  test('filters split commas, accept the parameter repeated, and keep commas in label names', () => {
    const q = WorkItemQuery.parse({ status: 'ready,in_progress', priority: ['high', 'urgent'], label: ['needs, review', 'ui'], assignee: 'me,none', phase: ['none', ID] })
    expect(q.status).toEqual(['ready', 'in_progress'])
    expect(q.priority).toEqual(['high', 'urgent'])
    expect(q.label).toEqual(['needs, review', 'ui'])
    expect(q.assignee).toEqual(['me', 'none'])
    expect(q.phase).toEqual(['none', ID])
  })

  test('flags, due, dates, sort and fields', () => {
    const q = WorkItemQuery.parse({ blocked: 'true', hasPullRequest: 'false', due: 'before:2027-02-01', dates: '2027-01-01..2027-03-31', sort: 'priority,-due_date', fields: 'title,status,waitsFor', limit: '200' })
    expect(q).toMatchObject({ blocked: true, hasPullRequest: false, due: 'before:2027-02-01', dates: '2027-01-01..2027-03-31', sort: ['priority', '-due_date'], fields: ['title', 'status', 'waitsFor'], limit: 200 })
    for (const due of ['overdue', 'this_week', 'after:2027-12-31']) expect(refused({ due })).toBeNull()
  })

  test('strict: unknown keys, bad values and too many values name the field (AC11)', () => {
    expect(refused({ colour: 'red' })).toBe('')
    expect(refused({ status: 'ready,started' })).toBe('status.1')
    expect(refused({ status: 'ready,ready' })).toBe('status')
    expect(refused({ q: 'x'.repeat(201) })).toBe('q')
    expect(refused({ q: 'a\u0007b' })).toBe('q')
    expect(refused({ limit: '201' })).toBe('limit')
    expect(refused({ limit: '0' })).toBe('limit')
    expect(refused({ sort: 'priority,due_date,title' })).toBe('sort')
    expect(refused({ sort: 'colour' })).toBe('sort.0')
    expect(refused({ sort: 'priority,-priority' })).toBe('sort')
    expect(refused({ fields: 'title,secret' })).toBe('fields.1')
    expect(refused({ due: 'yesterday' })).toBe('due')
    expect(refused({ due: 'before:2027-02-30' })).toBe('due')
    expect(refused({ dates: '2027-03-01..2027-01-01' })).toBe('dates')
    expect(refused({ assignee: 'someone' })).toBe('assignee.0')
    expect(refused({ blocked: 'yes' })).toBe('blocked')
    const tooMany = Array.from({ length: WORK_ITEM_QUERY_LIMITS.valuesPerFilter + 1 }, (_, i) => `label-${i}`)
    expect(refused({ label: tooMany })).toBe('label')
  })

  test("a saved view's query has no page position", () => {
    expect(WorkItemViewQuery.safeParse({ status: ['ready'], sort: ['priority'] }).success).toBe(true)
    expect(WorkItemViewQuery.safeParse({ limit: 25 }).success).toBe(false)
    expect(WorkItemViewQuery.safeParse({ cursor: 'x' }).success).toBe(false)
  })
})

describe('WI-5: phases relative to today', () => {
  test('current, previous, next, past and upcoming, beside ids and none', () => {
    expect(WorkItemQuery.parse({ phase: 'current,previous,next,past,upcoming' }).phase).toEqual(['current', 'previous', 'next', 'past', 'upcoming'])
    expect(WorkItemQuery.parse({ phase: ['none', 'current', ID] }).phase).toEqual(['none', 'current', ID])
    expect(WorkItemGroupsQuery.safeParse({ groupBy: 'phase', phase: 'next' }).success).toBe(true)
  })

  test('a saved view keeps the relative value', () => {
    expect(WorkItemViewQuery.parse({ phase: ['current'] })).toEqual({ phase: ['current'] })
    expect(CreateSavedViewBody.safeParse({ name: 'This phase', kind: 'table', query: { phase: ['current'] } }).success).toBe(true)
  })

  test('other words, another case and repeats are refused', () => {
    expect(refused({ phase: 'today' })).toBe('phase.0')
    expect(refused({ phase: 'Current' })).toBe('phase.0')
    expect(refused({ phase: 'current,current' })).toBe('phase')
    expect(refused({ phase: '' })).not.toBeNull()
  })

  test("tz: an IANA time zone, on the list and groups queries only (a saved view keeps none)", () => {
    expect(WorkItemQuery.parse({ phase: 'current', tz: 'Asia/Kolkata' }).tz).toBe('Asia/Kolkata')
    expect(WorkItemQuery.parse({ tz: 'UTC' }).tz).toBe('UTC')
    expect(WorkItemGroupsQuery.safeParse({ groupBy: 'status', tz: 'America/Los_Angeles' }).success).toBe(true)
    for (const tz of ['Mars/Olympus', 'GMT+5', '', 'x'.repeat(65), 'Europe/Berlin; drop']) expect(refused({ tz })).toMatch(/^tz(,tz)*$/)
    expect(WorkItemGroupsQuery.safeParse({ groupBy: 'status', tz: 'Not/AZone' }).success).toBe(false)
    expect(WorkItemViewQuery.safeParse({ phase: ['current'], tz: 'UTC' }).success).toBe(false)
  })
})

describe('the cursor', () => {
  test('round trip, and the shape follows the sort (the key always ends it)', () => {
    expect(cursorShape(undefined).map((s) => s.part)).toEqual(['projectKey', 'number'])
    expect(cursorShape(['priority', '-due_date']).map((s) => `${s.key}:${s.part}`)).toEqual(['priority:value', 'due_date:value', 'key:projectKey', 'key:number'])
    expect(cursorShape(['-key']).length).toBe(2)
    expect(sortTerms(['-due_date', 'title'])).toEqual([
      { key: 'due_date', desc: true },
      { key: 'title', desc: false },
    ])
    const cursor = encodeWorkItemCursor({ sort: 'priority,-due_date', values: ['2', null, 'NEX', '41'] })
    expect(decodeWorkItemCursor(cursor)).toEqual({ sort: 'priority,-due_date', values: ['2', null, 'NEX', '41'] })
    expect(WorkItemQuery.safeParse({ sort: 'priority,-due_date', cursor }).success).toBe(true)
  })

  test('a changed cursor, one of another sort, or one of the wrong shape is refused before any query', () => {
    const cursor = encodeWorkItemCursor({ sort: 'title', values: ['add sign in (12)', 'NEX', '12'] })
    expect(refused({ sort: 'title', cursor })).toBeNull()
    // any one changed character
    const body = cursor.slice(0, cursor.indexOf('.'))
    const changed = `${body.slice(0, 5)}${body[5] === 'A' ? 'B' : 'A'}${body.slice(6)}${cursor.slice(cursor.indexOf('.'))}`
    expect(decodeWorkItemCursor(changed)).toBeNull()
    expect(refused({ sort: 'title', cursor: changed })).toBe('cursor')
    // another sort
    expect(refused({ sort: 'priority', cursor })).toBe('cursor')
    expect(refused({ cursor })).toBe('cursor')
    // a value outside its key's rule (a status position, a project key), made with the checksum
    expect(refused({ sort: 'status', cursor: encodeWorkItemCursor({ sort: 'status', values: ['x', 'NEX', '1'] }) })).toBe('cursor')
    expect(refused({ cursor: encodeWorkItemCursor({ sort: '', values: ["NEX'; drop", '1'] }) })).toBe('cursor')
    // null only where the key may be empty (a date, the assignee, the manual place)
    expect(cursorFits({ sort: 'due_date', values: [null, 'NEX', '3'] }, ['due_date'])).toBe(true)
    expect(cursorFits({ sort: 'title', values: [null, 'NEX', '3'] }, ['title'])).toBe(false)
    expect(cursorFits({ sort: '', values: ['NEX', null] }, undefined)).toBe(false)
    // not base64, no checksum, too long
    expect(decodeWorkItemCursor('not a cursor')).toBeNull()
    expect(decodeWorkItemCursor('abc')).toBeNull()
    expect(refused({ cursor: 'a'.repeat(WORK_ITEM_QUERY_LIMITS.cursorChars + 1) })).toBe('cursor')
  })
})

describe('groups, bulk edit and move', () => {
  test('groups name a field and take the filters', () => {
    expect(WorkItemGroupsQuery.parse({ groupBy: 'label', status: 'ready' })).toMatchObject({ groupBy: 'label', status: ['ready'] })
    expect(WorkItemGroupsQuery.safeParse({ groupBy: 'colour' }).success).toBe(false)
    expect(WorkItemGroupsQuery.safeParse({ groupBy: 'status', limit: 5 }).success).toBe(false)
  })

  test('bulk edit: 1 to 200 items, each once, at least one field, never Canceled', () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `NEX-${i + 1}`, version: 1 }))
    expect(BulkUpdateWorkItemsBody.safeParse({ items: items(200), set: { priority: 'high' } }).success).toBe(true)
    expect(BulkUpdateWorkItemsBody.safeParse({ items: items(201), set: { priority: 'high' } }).success).toBe(false)
    expect(BulkUpdateWorkItemsBody.safeParse({ items: [], set: { priority: 'high' } }).success).toBe(false)
    expect(BulkUpdateWorkItemsBody.safeParse({ items: [{ key: 'NEX-1', version: 1 }, { key: 'nex-1', version: 2 }], set: { priority: 'high' } }).success).toBe(false)
    expect(BulkUpdateWorkItemsBody.safeParse({ items: items(1), set: {} }).success).toBe(false)
    expect(BulkUpdateWorkItemsBody.safeParse({ items: items(1), set: { blockedReason: 'Waits' } }).success).toBe(false)
    expect(BulkUpdateWorkItemsBody.safeParse({ items: items(1), set: { status: 'canceled' } }).success).toBe(false)
    expect(BulkUpdateWorkItemsBody.safeParse({ items: items(1), set: { status: 'blocked', blockedReason: 'Waits for legal' } }).success).toBe(true)
    expect(BulkUpdateWorkItemsBody.safeParse({ items: items(1), set: { assignee: null, phase: null, dueDate: null, labelsAdd: ['ui'], labelsRemove: ['api'] } }).success).toBe(true)
  })

  test('move: a version, neighbours, and at most one grouped field', () => {
    expect(MoveWorkItemBody.safeParse({ version: 3, after: 'NEX-4', before: 'NEX-5' }).success).toBe(true)
    expect(MoveWorkItemBody.safeParse({ version: 3, status: 'in_review' }).success).toBe(true)
    expect(MoveWorkItemBody.safeParse({ version: 3, status: 'canceled', children: true }).success).toBe(true)
    expect(MoveWorkItemBody.safeParse({ version: 3, status: 'ready', priority: 'high' }).success).toBe(false)
    expect(MoveWorkItemBody.safeParse({ version: 3, phaseId: null }).success).toBe(true)
    expect(MoveWorkItemBody.safeParse({ after: 'NEX-4' }).success).toBe(false)
    expect(MoveWorkItemBody.safeParse({ version: 3, after: 'not a key' }).success).toBe(false)
  })
})

describe('saved views and phases', () => {
  test('a view keeps a query without a page position, and a layout from fixed lists', () => {
    expect(CreateSavedViewBody.safeParse({ name: 'Mine, urgent', kind: 'table', query: { assignee: ['me'], priority: ['urgent'] }, shared: true }).success).toBe(true)
    expect(CreateSavedViewBody.safeParse({ name: 'x', kind: 'table', query: { limit: 5 } }).success).toBe(false)
    expect(CreateSavedViewBody.safeParse({ name: 'x', kind: 'gallery', query: {} }).success).toBe(false)
    expect(CreateSavedViewBody.safeParse({ name: ' ', kind: 'table', query: {} }).success).toBe(false)
    expect(CreateSavedViewBody.safeParse({ name: 'x'.repeat(101), kind: 'table', query: {} }).success).toBe(false)
    expect(ViewLayout.safeParse({ columns: [{ id: 'title', width: 320 }], groupBy: 'phase', swimlanes: 'assignee', zoom: 'month', collapsed: ['done'] }).success).toBe(true)
    expect(ViewLayout.safeParse({ columns: [{ id: 'title; drop' }] }).success).toBe(false)
    expect(ViewLayout.safeParse({ zoom: 'year' }).success).toBe(false)
    expect(UpdateSavedViewBody.safeParse({}).success).toBe(false)
    expect(UpdateSavedViewBody.safeParse({ shared: false }).success).toBe(true)
  })

  test('phases: a name, dates in order', () => {
    expect(CreateWorkItemPhaseBody.safeParse({ name: 'Beta', startDate: '2027-01-01', targetDate: '2027-02-01' }).success).toBe(true)
    const late = CreateWorkItemPhaseBody.safeParse({ name: 'Beta', startDate: '2027-02-01', targetDate: '2027-01-01' })
    expect(late.success ? null : late.error.issues[0]?.path).toEqual(['targetDate'])
    expect(CreateWorkItemPhaseBody.safeParse({ name: '' }).success).toBe(false)
    expect(UpdateWorkItemPhaseBody.safeParse({}).success).toBe(false)
    expect(UpdateWorkItemPhaseBody.safeParse({ startDate: null }).success).toBe(true)
    expect(UpdateWorkItemPhaseBody.safeParse({ position: 3, id: ID2 }).success).toBe(false)
  })
})
