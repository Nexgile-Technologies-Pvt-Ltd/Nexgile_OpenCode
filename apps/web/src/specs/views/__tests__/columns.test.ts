/**
 * SPC-11 step 3: the table's columns (layout in and out, the fields asked for, the header's sort) and the order of the
 * rows in the browser, which must match the server's (`query.ts`; views.integration.ts checks the server against SQL).
 */
import { describe, expect, test } from 'bun:test'
import { WORK_ITEM_QUERY_FIELDS, ViewLayout, type WorkItemListItem } from '@nexgile/platform-client'
import { ariaSort, columnsOfLayout, COLUMNS, DEFAULT_COLUMNS, fieldsFor, layoutColumns, nextSort, TABLE_COLUMNS, toggleColumn } from '../model/columns'
import { compareItems, placeOf } from '../model/order'

const item = (n: number, more: Partial<WorkItemListItem> = {}): WorkItemListItem => ({
  id: `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`,
  key: `NEX-${n}`,
  number: n,
  projectId: '00000000-0000-4000-8000-000000000501',
  version: 1,
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...more,
})

describe('columns', () => {
  test('a layout gives its columns in order with their widths; unknown ids go; key and title are always there', () => {
    expect(columnsOfLayout({ columns: [{ id: 'due', width: 99 }, { id: 'colour' }, { id: 'status' }, { id: 'due' }] })).toEqual([
      { id: 'key', width: 110 },
      { id: 'title', width: 320 },
      { id: 'due', width: 99 },
      { id: 'status', width: 150 },
    ])
    expect(columnsOfLayout({}).map((c) => c.id)).toEqual([...DEFAULT_COLUMNS])
    expect(columnsOfLayout({ columns: 'no' }).map((c) => c.id)).toEqual([...DEFAULT_COLUMNS])
    // widths are kept between 60 and 800
    expect(columnsOfLayout({ columns: [{ id: 'key', width: 40 }, { id: 'title', width: 2000 }] })).toEqual([{ id: 'key', width: 60 }, { id: 'title', width: 800 }])
  })

  test('the layout written back parses as a view layout and keeps only widths that differ', () => {
    const cols = columnsOfLayout({ columns: [{ id: 'key' }, { id: 'title', width: 400 }, { id: 'labels' }] })
    const written = layoutColumns(cols)
    expect(written).toEqual([{ id: 'key' }, { id: 'title', width: 400 }, { id: 'labels' }])
    expect(ViewLayout.parse({ columns: written })).toEqual({ columns: written })
  })

  test('showing a column puts it back in its place; the fixed ones cannot be hidden', () => {
    const cols = columnsOfLayout({})
    expect(toggleColumn(cols, 'type').map((c) => c.id)).toEqual(['key', 'title', 'status', 'priority', 'type', 'assignee', 'phase', 'due', 'updated'])
    expect(toggleColumn(cols, 'phase').map((c) => c.id)).toEqual(['key', 'title', 'status', 'priority', 'assignee', 'due', 'updated'])
    expect(toggleColumn(cols, 'title')).toEqual(cols)
  })

  test('the fields asked for: every column\'s, the sort\'s, the title and status, all of them known to the API', () => {
    expect(fieldsFor(['key', 'due'], ['-priority', 'order'])).toEqual(['dueDate', 'orderKey', 'priority', 'status', 'title'])
    for (const id of TABLE_COLUMNS) for (const f of COLUMNS[id].fields) expect(WORK_ITEM_QUERY_FIELDS).toContain(f)
  })

  test('a header click sorts by it, then backwards, then not at all', () => {
    expect(nextSort([], 'due_date')).toEqual(['due_date'])
    expect(nextSort(['due_date'], 'due_date')).toEqual(['-due_date'])
    expect(nextSort(['-due_date'], 'due_date')).toEqual([])
    expect(nextSort(['priority', '-due_date'], 'due_date')).toEqual(['due_date'])
    expect([ariaSort(['due_date'], 'due_date'), ariaSort(['-due_date'], 'due_date'), ariaSort(['priority'], 'due_date'), ariaSort([], undefined)]).toEqual(['ascending', 'descending', 'none', 'none'])
  })
})

describe('the order in the browser', () => {
  test('nulls last both ways, then the key; priority and status in their own order; text by code point', () => {
    const a = item(1, { dueDate: '2027-01-05', priority: 'low', title: 'beta' })
    const b = item(2, { dueDate: null, priority: 'urgent', title: 'Alpha' })
    const c = item(3, { dueDate: '2027-01-02', priority: 'low', title: 'Émile' })
    const d = item(4, { dueDate: '2027-01-05', priority: 'high', title: 'alpha' })
    const sorted = (sort: string[]) => [a, b, c, d].sort((x, y) => compareItems(x, y, sort)).map((i) => i.number)
    expect(sorted(['due_date'])).toEqual([3, 1, 4, 2])
    expect(sorted(['-due_date'])).toEqual([1, 4, 3, 2])
    expect(sorted(['priority'])).toEqual([2, 4, 1, 3])
    expect(sorted(['-priority', '-due_date'])).toEqual([1, 3, 4, 2])
    // lower-cased, then code points: "alpha" twice (by key), "beta", then "émile" (é after every ASCII letter)
    expect(sorted(['title'])).toEqual([2, 4, 1, 3])
    expect(sorted([])).toEqual([1, 2, 3, 4])
    expect(sorted(['-key'])).toEqual([4, 3, 2, 1])
  })

  test('across projects ("My work") the key is the project\'s key, then the number', () => {
    const x = item(9, { key: 'ABC-9' })
    const y = item(2, { key: 'NEX-2' })
    const z = item(10, { key: 'ABC-10' })
    expect([y, x, z].sort((p, q) => compareItems(p, q, [])).map((i) => i.key)).toEqual(['ABC-9', 'ABC-10', 'NEX-2'])
  })

  test('the board\'s order: order keys byte by byte, items without one last', () => {
    const keys = [item(1, { orderKey: 'b' }), item(2, { orderKey: null }), item(3, { orderKey: 'aZ' }), item(4, { orderKey: 'a' })]
    expect(keys.sort((p, q) => compareItems(p, q, ['order'])).map((i) => i.number)).toEqual([4, 3, 1, 2])
  })

  test('placeOf finds the place among items already in order', () => {
    const list = [item(1, { dueDate: '2027-01-01' }), item(2, { dueDate: '2027-01-03' }), item(5, { dueDate: null })]
    expect(placeOf(list, item(3, { dueDate: '2027-01-02' }), ['due_date'])).toBe(1)
    expect(placeOf(list, item(9, { dueDate: '2027-01-03' }), ['due_date'])).toBe(2)
    expect(placeOf(list, item(4, { dueDate: null }), ['due_date'])).toBe(2)
    expect(placeOf(list, item(6, { dueDate: null }), ['due_date'])).toBe(3)
    expect(placeOf([], item(1), [])).toBe(0)
  })
})
