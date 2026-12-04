/**
 * SPC-11 step 5: the roadmap's dependency lines, from the item waited for to the item that waits, in the error colour
 * when the waiting item starts before the other is due.
 */
import { describe, expect, test } from 'bun:test'
import type { WorkItemListItem } from '@nexgile/platform-client'
import { dependencyLines, isLate, pathOf } from '../model/dependency-lines'
import { BAR_PX, layoutRoadmap, ROW_PX, windowOf } from '../model/roadmap-layout'

const item = (n: number, more: Partial<WorkItemListItem> = {}): WorkItemListItem => ({
  id: `id-${n}`,
  key: `NEX-${n}`,
  number: n,
  projectId: 'p',
  version: 1,
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...more,
})
const layout = (items: WorkItemListItem[]) => layoutRoadmap(items, { lanes: 'assignee', zoom: 'week', window: windowOf('week', '2026-12-03'), phases: [], specs: new Map() })

describe('dependency lines', () => {
  test('a waiting item that starts before what it waits for is due is late; on or after the due day it is not', () => {
    expect(isLate('2026-12-04', '2026-12-05')).toBe(true)
    expect(isLate('2026-12-05', '2026-12-05')).toBe(false)
    expect(isLate('2026-12-06', '2026-12-05')).toBe(false)
    expect(isLate(null, '2026-12-05')).toBe(false)
    expect(isLate('2026-12-04', null)).toBe(false)
  })

  test('lines go from the end of the bar waited for to the start of the bar that waits; late ones are marked', () => {
    const a = item(1, { startDate: '2026-12-01', dueDate: '2026-12-05' })
    const onTime = item(2, { startDate: '2026-12-07', dueDate: '2026-12-09', waitsFor: [{ key: 'NEX-1', status: 'in_progress', dueDate: '2026-12-05' }] })
    const early = item(3, { startDate: '2026-12-03', dueDate: '2026-12-09', waitsFor: [{ key: 'NEX-1', status: 'in_progress', dueDate: '2026-12-05' }] })
    const { bars } = layout([a, onTime, early])
    const lines = dependencyLines(bars).sort((x, y) => x.to.localeCompare(y.to))
    expect(lines.map((l) => [l.from, l.to, l.late])).toEqual([
      ['NEX-1', 'NEX-2', false],
      ['NEX-1', 'NEX-3', true],
    ])
    const barA = bars.find((b) => b.item.key === 'NEX-1')!
    const barB = bars.find((b) => b.item.key === 'NEX-2')!
    expect(lines[0]).toMatchObject({ x1: barA.x + barA.width, y1: barA.y + BAR_PX / 2, x2: barB.x, y2: barB.y + BAR_PX / 2 })
  })

  test('the due date the list gives wins over the bar; a bar off the chart draws no line', () => {
    // the bar of NEX-1 ends on the 5th, but the list says NEX-1 is due on the 10th (it was moved by someone else)
    const a = item(1, { startDate: '2026-12-01', dueDate: '2026-12-05' })
    const b = item(2, { startDate: '2026-12-07', waitsFor: [{ key: 'NEX-1', status: 'ready', dueDate: '2026-12-10' }] })
    expect(dependencyLines(layout([a, b]).bars)[0]!.late).toBe(true)
    const c = item(3, { startDate: '2026-12-07', waitsFor: [{ key: 'NEX-404', status: 'ready', dueDate: '2026-12-10' }] })
    expect(dependencyLines(layout([c]).bars)).toEqual([])
  })

  test('paths: straight across with room, round the bars when the waiting bar starts before the other ends', () => {
    expect(pathOf({ x1: 100, y1: 20, x2: 200, y2: 60 })).toBe('M100 20H108V60H200')
    expect(pathOf({ x1: 200, y1: 20, x2: 120, y2: 60 })).toBe('M200 20H208V40H112V60H120')
    // the same row: it goes round below
    expect(pathOf({ x1: 200, y1: 20, x2: 120, y2: 20 })).toBe(`M200 20H208V${20 + ROW_PX / 2}H112V20H120`)
  })
})
