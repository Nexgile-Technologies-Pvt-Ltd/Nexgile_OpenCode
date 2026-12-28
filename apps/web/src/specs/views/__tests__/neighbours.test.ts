/** WRK-1: the next and the previous item are those of the list as it is shown: the table's rows, the board's cards, the roadmap's bars. */
import { describe, expect, test } from 'bun:test'
import type { WorkItemListItem } from '@nexgile/platform-client'
import { boardColumns, cardsInOrder, lanesOf } from '../model/board-model'
import { neighboursOf } from '../model/neighbours'
import { layoutRoadmap, windowOf } from '../model/roadmap-layout'
import { emptySection, rowsOf, withPage } from '../model/sections'

const item = (n: number, more: Partial<WorkItemListItem> = {}): WorkItemListItem => ({ id: `id-${n}`, key: `NEX-${n}`, number: n, projectId: 'p', version: 1, updatedAt: '2026-12-01T10:00:00.000Z', status: 'ready', phaseId: null, ...more })
const keys = (items: readonly WorkItemListItem[]) => items.map((i) => i.key)
const section = (value: string, items: WorkItemListItem[], collapsed = false) => ({ ...withPage(emptySection(value, value, null, items.length), items, null), collapsed })

describe('the neighbours', () => {
  const list = ['A-1', 'A-2', 'A-3']

  test('of the first, one in the middle and the last', () => {
    expect(neighboursOf(list, 'A-1')).toEqual({ of: 'A-1', before: null, after: 'A-2' })
    expect(neighboursOf(list, 'A-2')).toEqual({ of: 'A-2', before: 'A-1', after: 'A-3' })
    expect(neighboursOf(list, 'A-3')).toEqual({ of: 'A-3', before: 'A-2', after: null })
    expect(neighboursOf(['A-1'], 'A-1')).toEqual({ of: 'A-1', before: null, after: null })
    expect(neighboursOf(list, null)).toBeNull()
  })

  test('one that left the list keeps those it had, as far as they are there; one that never was in it has none', () => {
    const last = neighboursOf(list, 'A-2')
    expect(neighboursOf(['A-1', 'A-3'], 'A-2', last)).toEqual({ of: 'A-2', before: 'A-1', after: 'A-3' })
    expect(neighboursOf(['A-1'], 'A-2', last)).toEqual({ of: 'A-2', before: 'A-1', after: null })
    expect(neighboursOf(['A-1', 'A-3'], 'B-7', last)).toEqual({ of: 'B-7', before: null, after: null })
  })
})

describe('the order of what is shown', () => {
  test('the table: group by group, without the folded ones', () => {
    const rows = rowsOf([section('ready', [item(4), item(1)]), section('blocked', [item(2)], true), section('done', [item(3)])], true)
    expect(rows.flatMap((r) => (r.kind === 'item' ? [r.item.key] : []))).toEqual(['NEX-4', 'NEX-1', 'NEX-3'])
  })

  const phases = [{ id: 'ph-1', name: 'Start' }, { id: 'ph-2', name: 'Launch' }]
  const sections = [
    section('done', [item(5, { status: 'done', phaseId: 'ph-1' })], true),
    section('ready', [item(1, { phaseId: 'ph-2' }), item(2, { phaseId: 'ph-1' }), item(6)]),
    section('in_progress', [item(3, { status: 'in_progress', phaseId: 'ph-1' })]),
  ]
  const columns = boardColumns('status', sections, phases)
  const isFolded = (c: { section: { collapsed: boolean } | null }) => c.section?.collapsed ?? false

  test('the board: column by column, as the columns stand, without the folded ones', () => {
    expect(keys(cardsInOrder(columns, null, [], isFolded))).toEqual(['NEX-1', 'NEX-2', 'NEX-6', 'NEX-3'])
  })

  test('the board with swimlanes: lane by lane, and in each of them column by column', () => {
    const lanes = lanesOf(sections.flatMap((s) => (s.collapsed ? [] : s.items)), 'phase', { phases, specs: new Map() })
    expect(keys(cardsInOrder(columns, 'phase', lanes, isFolded))).toEqual(['NEX-2', 'NEX-3', 'NEX-1', 'NEX-6'])
  })

  test('the roadmap: lane by lane, and in each of them by the first day', () => {
    const items = [item(1, { phaseId: 'ph-2', startDate: '2026-12-01', dueDate: '2026-12-04' }), item(2, { phaseId: 'ph-1', startDate: '2026-12-20', dueDate: '2026-12-22' }), item(3, { phaseId: 'ph-1', startDate: '2026-12-10', dueDate: '2026-12-12' }), item(4)]
    const { bars } = layoutRoadmap(items, { lanes: 'phase', zoom: 'month', window: windowOf('month', '2026-12-10'), phases, specs: new Map() })
    expect(keys(bars.map((b) => b.item))).toEqual(['NEX-3', 'NEX-2', 'NEX-1'])
  })
})
