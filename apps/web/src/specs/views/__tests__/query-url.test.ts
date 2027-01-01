/**
 * SPC-11 step 2: the views' query in the address. It reads what `viewSearch` writes, keeps what parses when a part does
 * not, and makes the list route's query from it.
 */
import { describe, expect, test } from 'bun:test'
import { WorkItemExportQuery, WorkItemQuery } from '@nexgile/platform-client'
import { builtInState, EMPTY_VIEW_STATE, exportFileName, exportQuery, listQuery, readViewSearch, sameQuery, savedQueryOf, unscheduledFilters, viewerTimeZone, viewSearch, withFilter, withTimeZone, type ViewState } from '../model/query-url'
import { rewordedItemsPath } from '../../paths'

const ME = '00000000-0000-4000-8000-0000000000e1'

describe('the address of a view', () => {
  test('filters, sort, group and view round-trip, written the same way each time', () => {
    const state: ViewState = {
      view: 'mine',
      filters: { status: ['ready', 'in_progress'], assignee: ['me', ME], label: ['ui', 'needs, review'], blocked: false, due: 'overdue', q: 'sign in' },
      sort: ['priority', '-due_date'],
      group: 'priority',
    }
    const search = viewSearch(state)
    expect(search).toBe(`?view=mine&status=ready,in_progress&assignee=me,${ME}&label=ui&label=needs,+review&blocked=false&due=overdue&q=sign+in&sort=priority,-due_date&group=priority`)
    expect(readViewSearch(search)).toEqual({ state, refused: [] })
    expect(viewSearch(readViewSearch(search).state)).toBe(search)
    expect(viewSearch(EMPTY_VIEW_STATE)).toBe('')
  })

  test('the items of a spec that were begun with other words, as the alert beside its requirements leads to them (QAL-1)', () => {
    const search = rewordedItemsPath('acme', 'NEX', ME).split('?')[1]!
    expect(readViewSearch(`?${search}`)).toEqual({ state: { ...EMPTY_VIEW_STATE, view: 'all', filters: { specId: [ME], reworded: true } }, refused: [] })
    expect(viewSearch({ ...EMPTY_VIEW_STATE, filters: { reworded: false } })).toBe('?reworded=false')
    expect(readViewSearch('?reworded=perhaps').refused).toEqual(['reworded'])
  })

  test('a part that does not parse is dropped and named; the rest is kept', () => {
    const { state, refused } = readViewSearch('?status=ready,lost&priority=high&sort=drop+table&group=colour&q=fine&colour=red')
    expect(state.filters).toEqual({ priority: ['high'], q: 'fine' })
    expect(state.sort).toEqual([])
    expect(state.group).toBeNull()
    expect(refused).toEqual(['group', 'sort', 'status'])
    // `colour` is not a key the address reads at all
    expect(readViewSearch('?q=' + 'x'.repeat(201)).refused).toEqual(['q'])
  })

  test("the board's swimlanes and the roadmap's zoom are in the address too; values the pages do not know are refused", () => {
    const state: ViewState = { view: 'board', filters: { status: ['ready'] }, sort: [], group: 'priority', lanes: 'assignee', zoom: 'quarter' }
    const search = viewSearch(state)
    expect(search).toBe('?view=board&status=ready&group=priority&lanes=assignee&zoom=quarter')
    expect(readViewSearch(search)).toEqual({ state, refused: [] })
    const bad = readViewSearch('?lanes=label&zoom=day')
    expect(bad.refused).toEqual(['lanes', 'zoom'])
    expect(bad.state.lanes).toBeUndefined()
    expect(bad.state.zoom).toBeUndefined()
  })

  test('WRK-4: By phase has its group and its look by itself; only what differs from them is in the address', () => {
    const phase = builtInState('phase')
    expect(phase).toEqual({ view: 'phase', filters: {}, sort: [], group: 'phase', look: 'list' })
    expect(viewSearch(phase)).toBe('?view=phase')
    expect(readViewSearch('?view=phase')).toEqual({ state: phase, refused: [] })
    const others: [ViewState, string][] = [
      [{ ...phase, filters: { status: ['ready'] } }, '?view=phase&status=ready'],
      [{ ...phase, group: 'assignee' }, '?view=phase&group=assignee'],
      [{ ...phase, group: 'spec' }, '?view=phase&group=spec'],
      [{ ...phase, group: null }, '?view=phase&group=none'],
      [{ view: 'phase', filters: {}, sort: [], group: 'phase' }, '?view=phase&look=table'],
      [{ view: 'mine', filters: { assignee: ['me'] }, sort: [], group: null, look: 'list' }, '?view=mine&assignee=me&look=list'],
    ]
    for (const [state, search] of others) {
      expect(viewSearch(state)).toBe(search)
      expect(readViewSearch(search)).toEqual({ state, refused: [] })
    }
    // Of other views these are nothing of their own
    expect(readViewSearch('?view=mine&group=none&look=table').state).toEqual({ view: 'mine', filters: {}, sort: [], group: null })
    expect(readViewSearch('?view=phase&look=cards')).toEqual({ state: phase, refused: ['look'] })
  })

  test('the built-in views', () => {
    expect(builtInState('all').filters).toEqual({})
    expect(builtInState('board')).toEqual({ view: 'board', filters: {}, sort: [], group: null })
    expect(builtInState('roadmap')).toEqual({ view: 'roadmap', filters: {}, sort: [], group: null })
    expect(builtInState('mine').filters).toEqual({ assignee: ['me'] })
    expect(builtInState('blocked').filters).toEqual({ blocked: true })
  })

  test('the list query parses with the API schema, the group adds its value, and a saved view keeps filters and sort', () => {
    const state = readViewSearch('?status=ready&label=ui&sort=-updated_at').state
    const q = listQuery(state, ['title', 'status'], 200, { cursor: null, filters: { priority: ['high'] } })
    expect(WorkItemQuery.parse(q)).toMatchObject({ status: ['ready'], label: ['ui'], priority: ['high'], sort: ['-updated_at'], fields: ['title', 'status'], limit: 200 })
    expect(savedQueryOf(state)).toEqual({ status: ['ready'], label: ['ui'], sort: ['-updated_at'] })
    expect(sameQuery(state, { filters: { label: ['ui'], status: ['ready'] }, sort: ['-updated_at'] })).toBe(true)
    expect(sameQuery(state, { filters: { status: ['ready'] }, sort: ['-updated_at'] })).toBe(false)
  })

  test('a filter set to nothing is removed', () => {
    const s = withFilter(withFilter(EMPTY_VIEW_STATE, 'status', ['ready']), 'priority', ['high'])
    expect(withFilter(s, 'status', []).filters).toEqual({ priority: ['high'] })
    expect(withFilter(s, 'priority', undefined).filters).toEqual({ status: ['ready'] })
  })
})

describe('WI-5: phases relative to today', () => {
  const PHASE = '00000000-0000-4000-8000-0000000000f1'

  test('the address keeps a relative phase like an id, and a saved view stores it', () => {
    const state: ViewState = { ...EMPTY_VIEW_STATE, filters: { phase: ['current', 'next', PHASE] } }
    const search = viewSearch(state)
    expect(search).toBe(`?phase=current,next,${PHASE}`)
    expect(readViewSearch(search)).toEqual({ state, refused: [] })
    expect(savedQueryOf(state)).toEqual({ phase: ['current', 'next', PHASE] })
    // a word the API does not know is dropped from the address, the rest kept
    const odd = readViewSearch('?phase=today&status=ready')
    expect(odd.state.filters).toEqual({ status: ['ready'] })
    expect(odd.refused).toEqual(['phase'])
  })

  test("a query with a relative phase, or for what is overdue or due this week, carries the viewer's time zone; any other query does not", () => {
    expect(withTimeZone({ phase: ['current'] }, 'Asia/Kolkata')).toEqual({ phase: ['current'], tz: 'Asia/Kolkata' })
    expect(withTimeZone({ phase: ['none', 'upcoming'], groupBy: 'status' }, 'UTC')).toEqual({ phase: ['none', 'upcoming'], groupBy: 'status', tz: 'UTC' })
    expect(withTimeZone({ due: 'overdue' }, 'Asia/Kolkata')).toEqual({ due: 'overdue', tz: 'Asia/Kolkata' })
    expect(withTimeZone({ due: 'this_week' }, 'Asia/Kolkata')).toEqual({ due: 'this_week', tz: 'Asia/Kolkata' })
    const plain = { phase: [PHASE, 'none'], status: ['ready'], due: 'before:2026-12-03' }
    expect(withTimeZone(plain, 'Asia/Kolkata')).toBe(plain)
    expect(withTimeZone({}, 'Asia/Kolkata')).toEqual({})
    // no time zone the API would take: none sent (the API uses UTC)
    expect(withTimeZone({ phase: ['current'] }, null)).toEqual({ phase: ['current'] })
  })

  test("the list route's query: tz with a relative phase, and it parses", () => {
    const tz = viewerTimeZone()
    const q = listQuery({ ...EMPTY_VIEW_STATE, filters: { phase: ['previous'] } }, ['title'], 50)
    expect(WorkItemQuery.parse(q)).toMatchObject({ phase: ['previous'], ...(tz ? { tz } : {}) })
    expect(listQuery({ ...EMPTY_VIEW_STATE, filters: { phase: [PHASE] } }, ['title'], 50)).not.toHaveProperty('tz')
  })

  test("viewerTimeZone: the browser's IANA name, or null when it has none", () => {
    const tz = viewerTimeZone()
    expect(tz === null || WorkItemQuery.safeParse({ tz }).success).toBe(true)
    const original = Intl.DateTimeFormat
    try {
      ;(Intl as { DateTimeFormat: unknown }).DateTimeFormat = () => ({ resolvedOptions: () => ({ timeZone: undefined }) })
      expect(viewerTimeZone()).toBeNull()
      ;(Intl as { DateTimeFormat: unknown }).DateTimeFormat = () => {
        throw new RangeError('no time zone')
      }
      expect(viewerTimeZone()).toBeNull()
    } finally {
      ;(Intl as { DateTimeFormat: unknown }).DateTimeFormat = original
    }
  })
})

describe('WI-6: the CSV export of a view', () => {
  test("the export's query: the view's filters and sort, the columns in the table's order, and the viewer's time zone for the times in the file", () => {
    const state: ViewState = { ...EMPTY_VIEW_STATE, filters: { status: ['ready'], label: ['needs, review'], q: 'sign in' }, sort: ['-due_date'], group: 'priority' }
    const q = exportQuery(state, ['key', 'title', 'due', 'status'], 'Asia/Kolkata')
    expect(q).toEqual({ status: ['ready'], label: ['needs, review'], q: 'sign in', sort: ['-due_date'], columns: ['key', 'title', 'due', 'status'], tz: 'Asia/Kolkata' })
    expect(WorkItemExportQuery.parse(q)).toEqual({ status: ['ready'], label: ['needs, review'], q: 'sign in', sort: ['-due_date'], columns: ['key', 'title', 'due', 'status'], tz: 'Asia/Kolkata', separator: 'comma' })
    // no sort: none sent (the table's own order, by key)
    expect(exportQuery({ filters: {}, sort: [] }, ['key', 'title'], null)).toEqual({ columns: ['key', 'title'], tz: 'UTC' })
    expect(exportQuery({ filters: { phase: ['current'] }, sort: [] }, ['key', 'title'], 'Asia/Kolkata')).toEqual({ phase: ['current'], columns: ['key', 'title'], tz: 'Asia/Kolkata' })
  })

  test("the file's name: the project's key and today where the viewer is", () => {
    const lateUtc = Date.UTC(2027, 2, 14, 23, 30)
    expect(exportFileName('NEX', lateUtc, 'UTC')).toBe('NEX-work-items-2027-03-14.csv')
    expect(exportFileName('NEX', lateUtc, 'Asia/Kolkata')).toBe('NEX-work-items-2027-03-15.csv')
    expect(exportFileName('NEX', lateUtc, null)).toBe('NEX-work-items-2027-03-14.csv')
  })
})

describe("the roadmap's Unscheduled list", () => {
  test('holds what is still to do; Done and Canceled items only when the status filter asks for them', () => {
    expect(unscheduledFilters({})).toEqual({ status: ['backlog', 'ready', 'blocked', 'in_progress', 'in_review'] })
    expect(unscheduledFilters({ assignee: ['me'] })).toEqual({ assignee: ['me'], status: ['backlog', 'ready', 'blocked', 'in_progress', 'in_review'] })
    expect(unscheduledFilters({ status: ['done'] })).toEqual({ status: ['done'] })
  })
})
