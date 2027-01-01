/** What a window of the desktop app hears of the list of all work (CLI-8): the whole list once, then only what changed. */
import { describe, expect, test } from 'bun:test'
import { changeOf, NO_WORK, withChange, type WorkChange, type WorkList } from '../change.ts'
import type { WorkItem } from '../types.ts'

const item = (key: string, title = key): WorkItem => ({ key, title }) as WorkItem
const list: WorkList = { n: 4, isOffered: true, isSignedOut: false, waiting: 1, sources: [], items: [item('a'), item('b')] }
const change = (n: number, more: Partial<NonNullable<WorkChange['list']>> = {}): WorkChange => ({ isOffered: true, waiting: 2, list: { n, isSignedOut: false, sources: [], items: [], gone: [], ...more } })

describe('a change', () => {
  test('is taken into the list: what is new, what is other, what is gone', () => {
    const next = withChange(list, change(5, { items: [item('b', 'other'), item('c')], gone: ['a'] }))!
    expect(next.items.map(({ key, title }) => [key, title])).toEqual([['b', 'other'], ['c', 'c']])
    expect(next).toMatchObject({ n: 5, waiting: 2 })
    // The one before is as it was
    expect(list.items).toHaveLength(2)
  })

  test('that comes twice changes nothing, and after a missed one the whole list is read again', () => {
    expect(withChange(list, change(4, { gone: ['a'] }))).toBe(list)
    expect(withChange(list, change(6, { gone: ['a'] }))).toBeNull()
    expect(withChange(NO_WORK, change(2))).toBeNull()
  })

  test('without entries leaves them the same thing, so that nothing is drawn again', () => {
    expect(withChange(list, change(5, { sources: [{ id: 'computer', name: null, state: 'ok', hasMore: false }] }))!.items).toBe(list.items)
    expect(withChange(list, { isOffered: true, waiting: 7, list: null })).toEqual({ ...list, waiting: 7 })
  })
})

test('what changed between two readings', () => {
  const [a, b] = [item('a'), item('b')]
  const before = new Map([['a', a], ['b', b]])
  expect(changeOf(before, new Map([['a', a], ['b', item('b')]]))).toBeNull()
  expect(changeOf(before, new Map([['b', item('b', 'other')], ['c', item('c')]]))).toEqual({ items: [item('b', 'other'), item('c')], gone: ['a'] })
})
