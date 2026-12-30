/**
 * SPC-11 steps 3 and 7: the table's sections (group rows, pages, folded groups), live updates merged in place, row
 * selection with Shift+click, and the batching of the project stream's events.
 */
import { describe, expect, test } from 'bun:test'
import type { WorkItemListItem } from '@nexgile/platform-client'
import { createLiveBatcher, eventKind, LIVE_MAX_IDS, type LiveBatch } from '../model/live'
import { emptySection, findItem, groupFilter, holdItem, keptInSection, loadedItems, mergeChanged, NONE, patchItems, rowsOf, sectionsOfGroups, withPage } from '../model/sections'
import { clickRow, headerState, NO_SELECTION, selectedInOrder, toggleAll } from '../model/selection'

const item = (n: number, more: Partial<WorkItemListItem> = {}): WorkItemListItem => ({
  id: `id-${n}`,
  key: `NEX-${n}`,
  number: n,
  projectId: 'p',
  version: 1,
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...more,
})
const keys = (items: readonly WorkItemListItem[]) => items.map((i) => i.key)

describe('sections', () => {
  test('group rows come from the groups answer; an open group keeps its rows; folded and empty groups read nothing', () => {
    const before = [withPage(emptySection('ready', 'ready', null, 2), [item(1), item(2)], null)]
    const sections = sectionsOfGroups(
      [
        { value: 'ready', name: null, count: 3 },
        { value: 'done', name: null, count: 0 },
        { value: null, name: null, count: 4 },
      ],
      before,
      new Set([NONE]),
    )
    expect(sections.map((s) => [s.id, s.count, s.items.length, s.complete, s.collapsed])).toEqual([
      ['ready', 3, 2, true, false],
      ['done', 0, 0, true, false],
      [NONE, 4, 0, false, true],
    ])
    expect(rowsOf(sections, true).map((r) => (r.kind === 'item' ? r.item.key : `${r.kind}:${r.section.id}`))).toEqual(['group:ready', 'NEX-1', 'NEX-2', 'group:done', `group:${NONE}`])
    // not grouped: no header, and a "more" row while pages are left
    const one = withPage(emptySection(), [item(1)], 'cursor-2')
    expect(rowsOf([one], false).map((r) => r.kind)).toEqual(['item', 'more'])
  })

  describe('the item that is open beside the list', () => {
    const shown = (sections: readonly { id: string; items: readonly WorkItemListItem[] }[]) => sections.map((s) => `${s.id}: ${keys(s.items).join(' ')}`)
    const section = (id: string, items: WorkItemListItem[], cursor: string | null = null) => withPage(emptySection(id, id, null, items.length), items, cursor)
    const before = [section('ready', [item(1), item(2), item(3)]), section('done', [item(4), item(5)])]
    const changed = item(2, { status: 'done', version: 2 })

    test('stays in its row, with what was changed in it, when it now belongs to another group', () => {
      const held = holdItem(before, [section('ready', [item(1), item(3)]), section('done', [changed, item(4), item(5)])], 'id-2')
      expect(shown(held.sections)).toEqual(['ready: NEX-1 NEX-2 NEX-3', 'done: NEX-4 NEX-5'])
      expect(held.sections[0]!.items[1]).toBe(changed)
      expect(held.stray).toBe('place')
    })

    test('stays when the filters leave it out, also as the first, the last and the only one', () => {
      const out = (all: WorkItemListItem[], id: string) => {
        const held = holdItem([section('', all)], [section('', all.filter((i) => i.id !== id))], id)
        return [...shown(held.sections), held.stray]
      }
      expect(out([item(1), item(2), item(3)], 'id-1')).toEqual([': NEX-1 NEX-2 NEX-3', 'filter'])
      expect(out([item(1), item(2), item(3)], 'id-3')).toEqual([': NEX-1 NEX-2 NEX-3', 'filter'])
      expect(out([item(1)], 'id-1')).toEqual([': NEX-1', 'filter'])
    })

    test('is found by its neighbours: rows that came or went around it do not make it stray', () => {
      const held = holdItem(before, [section('ready', [item(7), item(8), item(2), item(3)]), before[1]!], 'id-2')
      expect(shown(held.sections)[0]).toBe('ready: NEX-7 NEX-8 NEX-2 NEX-3')
      expect(held.stray).toBeNull()
      // Its neighbour above went, and it is left out now: it stands before the one below it
      const left = holdItem(before, [section('ready', [item(9), item(3)]), before[1]!], 'id-2')
      expect(shown(left.sections)[0]).toBe('ready: NEX-9 NEX-2 NEX-3')
    })

    test('a list with more rows to read may have it further down: it is not said to be left out', () => {
      expect(holdItem([section('', [item(1), item(2)], 'more')], [section('', [item(1), item(3)], 'more')], 'id-2').stray).toBe('place')
      expect(holdItem([section('', [item(1), item(2)], 'more')], [section('', [item(1), item(3)], 'more')], 'id-2', { isMatch: false }).stray).toBe('filter')
    })

    test('on the board it goes to its new column at once, also to a folded one, and stays only when it is left out', () => {
      const moved = holdItem(before, [section('ready', [item(1), item(3)]), section('done', [changed, item(4), item(5)])], 'id-2', { keepsPlace: false })
      expect(shown(moved.sections)).toEqual(['ready: NEX-1 NEX-3', 'done: NEX-2 NEX-4 NEX-5'])
      expect(moved.stray).toBeNull()
      const folded = { ...emptySection('done', 'done', null, 6), collapsed: true }
      expect(shown(holdItem(before, [section('ready', [item(1), item(3)]), folded], 'id-2', { keepsPlace: false, isMatch: true }).sections)).toEqual(['ready: NEX-1 NEX-3', 'done: '])
      const out = holdItem(before, [section('ready', [item(1), item(3)]), before[1]!], 'id-2', { keepsPlace: false, isMatch: false })
      expect(shown(out.sections)[0]).toBe('ready: NEX-1 NEX-2 NEX-3')
      expect(out.stray).toBe('filter')
    })

    test('in several groups of labels it stays in each that it was in; one that was not in the list is not put there', () => {
      const two = [section('ui', [item(1), item(2)]), section('api', [item(2)])]
      const held = holdItem(two, [section('ui', [item(1), item(2)]), section('api', []), section('new', [item(2)])], 'id-2')
      expect(shown(held.sections)).toEqual(['ui: NEX-1 NEX-2', 'api: NEX-2', 'new: '])
      const other = [section('ready', [item(1)])]
      expect(holdItem(other, other, 'id-2')).toEqual({ sections: other, stray: null })
    })

    test('when its group is gone there is no row to stay in', () => {
      const held = holdItem(before, [section('done', [changed, item(4), item(5)])], 'id-2')
      expect(shown(held.sections)).toEqual(['done: NEX-2 NEX-4 NEX-5'])
      expect(held.stray).toBeNull()
    })
  })

  test('each group adds its value to the filters; "none" groups ask for none', () => {
    expect(groupFilter('status', { value: 'ready' })).toEqual({ status: ['ready'] })
    expect(groupFilter('assignee', { value: null })).toEqual({ assignee: ['none'] })
    expect(groupFilter('phase', { value: 'ph-1' })).toEqual({ phase: ['ph-1'] })
    expect(groupFilter('label', { value: 'ui' })).toEqual({ label: ['ui'] })
    expect(groupFilter('label', { value: null })).toEqual({ labeled: false })
  })

  test('a label group keeps only items that also have one of the view\'s labels', () => {
    const both = item(1, { labels: [{ id: 'l1', name: 'UI', colour: '#6b7280' }, { id: 'l2', name: 'api', colour: '#6b7280' }] })
    const one = item(2, { labels: [{ id: 'l1', name: 'UI', colour: '#6b7280' }] })
    expect(keptInSection(both, { label: ['API'] }, 'label', { value: 'UI' })).toBe(true)
    expect(keptInSection(one, { label: ['API'] }, 'label', { value: 'UI' })).toBe(false)
    expect(keptInSection(one, {}, 'label', { value: 'UI' })).toBe(true)
    expect(keptInSection(one, { label: ['API'] }, 'status', { value: 'ready' })).toBe(true)
  })

  test('pages add only items not there yet', () => {
    const s = withPage(withPage(emptySection(), [item(1), item(2)], 'c'), [item(2), item(3)], null)
    expect(keys(s.items)).toEqual(['NEX-1', 'NEX-2', 'NEX-3'])
    expect(s.complete).toBe(true)
  })

  test('changed items leave and come back in their place; a place past the rows read waits for scrolling', () => {
    const sort = ['due_date']
    const partial = withPage(emptySection(), [item(1, { dueDate: '2027-01-01' }), item(2, { dueDate: '2027-01-02' }), item(3, { dueDate: '2027-01-04' })], 'more')
    // item 1 moved to the 3rd, item 2 no longer matches, item 9 is new on the 5th (past the rows read)
    const merged = mergeChanged(partial, new Set(['id-1', 'id-2', 'id-9']), [item(1, { dueDate: '2027-01-03' }), item(9, { dueDate: '2027-01-05' })], sort)
    expect(keys(merged.items)).toEqual(['NEX-1', 'NEX-3'])
    // with every row read, the new one is added at the end
    const all = { ...partial, cursor: null, complete: true }
    expect(keys(mergeChanged(all, new Set(['id-9']), [item(9, { dueDate: '2027-01-05' })], sort).items)).toEqual(['NEX-1', 'NEX-2', 'NEX-3', 'NEX-9'])
    // the last rows read, changed by somebody, come back too: the next page begins after them, so nothing else would bring them
    const rows = (merged: typeof partial) => keys(merged.items)
    expect(rows(mergeChanged(partial, new Set(['id-3']), [item(3, { dueDate: '2027-01-04', title: 'Another name' })], sort))).toEqual(['NEX-1', 'NEX-2', 'NEX-3'])
    expect(rows(mergeChanged(partial, new Set(['id-2', 'id-3']), [item(3, { dueDate: '2027-01-04' }), item(2, { dueDate: '2027-01-02' })], sort))).toEqual(['NEX-1', 'NEX-2', 'NEX-3'])
    expect(rows(mergeChanged(partial, new Set(['id-1', 'id-2', 'id-3']), [item(1, { dueDate: '2027-01-01' }), item(2, { dueDate: '2027-01-02' }), item(3, { dueDate: '2027-01-04' })], sort))).toEqual(['NEX-1', 'NEX-2', 'NEX-3'])
    // the last one moved up, and then another one to where it had been, or behind that, where the next page has it
    const moved = mergeChanged(partial, new Set(['id-3']), [item(3, { dueDate: '2026-12-31' })], sort)
    expect(rows(moved)).toEqual(['NEX-3', 'NEX-1', 'NEX-2'])
    expect(rows(mergeChanged(moved, new Set(['id-1']), [item(1, { dueDate: '2027-01-03' })], sort))).toEqual(['NEX-3', 'NEX-2', 'NEX-1'])
    expect(rows(mergeChanged(moved, new Set(['id-1']), [item(1, { dueDate: '2027-01-05' })], sort))).toEqual(['NEX-3', 'NEX-2'])
    // an item the read did not name is not added (another section's)
    expect(keys(mergeChanged(all, new Set(['id-1']), [item(7)], sort).items)).toEqual(['NEX-2', 'NEX-3'])
  })

  test('an edit shows in every section before the answer; items are found and listed once', () => {
    const a = withPage(emptySection('a'), [item(1), item(2)], null)
    const b = withPage(emptySection('b'), [item(2, { title: 'x' })], null)
    const patched = patchItems([a, b], 'id-2', { title: 'Renamed' })
    expect(patched.map((s) => s.items.find((i) => i.id === 'id-2')?.title)).toEqual(['Renamed', 'Renamed'])
    expect(findItem(patched, 'id-2')?.title).toBe('Renamed')
    expect(findItem(patched, 'id-9')).toBeNull()
    expect(keys(loadedItems(patched))).toEqual(['NEX-1', 'NEX-2'])
  })
})

describe('selection', () => {
  const order = ['a', 'b', 'c', 'd', 'e']
  test('a click selects one row; Shift+click selects the rows between; another Shift+click unselects them', () => {
    let s = clickRow(NO_SELECTION, 'b', order, false)
    s = clickRow(s, 'd', order, true)
    expect(selectedInOrder(s, order)).toEqual(['b', 'c', 'd'])
    expect(headerState(s, order)).toBe('mixed')
    s = clickRow(s, 'c', order, true)
    expect(selectedInOrder(s, order)).toEqual(['d'])
    // without an anchor a Shift+click is a plain click
    expect(selectedInOrder(clickRow(NO_SELECTION, 'e', order, true), order)).toEqual(['e'])
  })

  test('the header selects every row read, then none; a row gone from the list is not counted', () => {
    const all = toggleAll(NO_SELECTION, order)
    expect(headerState(all, order)).toBe('checked')
    expect(toggleAll(all, order)).toEqual(NO_SELECTION)
    expect(selectedInOrder(all, ['a', 'z'])).toEqual(['a'])
    expect(headerState(NO_SELECTION, [])).toBe('unchecked')
  })
})

describe('live updates', () => {
  function fakeTimers() {
    const pending: Array<() => void> = []
    return { setTimer: (fn: () => void) => (pending.push(fn), pending.length), clearTimer: () => pending.splice(0), run: () => pending.splice(0).forEach((fn) => fn()) }
  }

  test('events are gathered and handed over once; phases and a reconnect are flagged', () => {
    const t = fakeTimers()
    const got: LiveBatch[] = []
    const b = createLiveBatcher((x) => got.push(x), t)
    b.item('a')
    b.item('b')
    b.item('a')
    b.phase()
    t.run()
    b.reload()
    t.run()
    expect(got.map((x) => [[...x.items].sort(), x.phases, x.reload])).toEqual([
      [['a', 'b'], true, false],
      [[], false, true],
    ])
  })

  test('more items than one read can name reads everything again; nothing comes after stop', () => {
    const t = fakeTimers()
    const got: LiveBatch[] = []
    const b = createLiveBatcher((x) => got.push(x), t)
    for (let i = 0; i <= LIVE_MAX_IDS; i++) b.item(`i${i}`)
    t.run()
    expect(got[0]!.reload).toBe(true)
    b.item('late')
    b.stop()
    t.run()
    expect(got).toHaveLength(1)
  })

  test('which events concern the views', () => {
    expect(eventKind({ type: 'work_item.changed', objectType: 'work_item' })).toBe('item')
    expect(eventKind({ type: 'phase.changed', objectType: 'phase' })).toBe('phase')
    expect(eventKind({ type: 'work_items.bulk_updated', objectType: 'spec_project' })).toBeNull()
    expect(eventKind({ type: 'document.changed', objectType: 'document' })).toBeNull()
  })
})
