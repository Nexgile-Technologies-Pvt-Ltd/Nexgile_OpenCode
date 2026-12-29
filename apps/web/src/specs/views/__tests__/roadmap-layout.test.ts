/**
 * SPC-11 step 5: the roadmap's days and pixels, its window (also the API's `dates` filter), bars dragged or moved by
 * a day, the lanes and rows bars are packed into, and only the bars in view drawn.
 */
import { describe, expect, test } from 'bun:test'
import type { WorkItemListItem } from '@nexgile/platform-client'
import {
  addDays,
  BAR_PX,
  datesOf,
  DAY_PX,
  dayAt,
  daysBetween,
  inRange,
  LANE_HEAD_PX,
  laneAt,
  layoutRoadmap,
  movedSpan,
  partAt,
  phaseDayKinds,
  ROW_PX,
  shiftAnchor,
  spanOf,
  ticksOf,
  TILE_H,
  TILE_W,
  tileBars,
  tileKeyOf,
  tileKeys,
  tileRange,
  todayOf,
  visibleBars,
  windowFilter,
  windowOf,
  xOf,
} from '../model/roadmap-layout'
import { NONE } from '../model/sections'

const item = (n: number, more: Partial<WorkItemListItem> = {}): WorkItemListItem => ({
  id: `id-${n}`,
  key: `NEX-${n}`,
  number: n,
  projectId: 'p',
  version: 1,
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...more,
})
const phases = [
  { id: 'ph-1', name: 'Sprint 1', startDate: '2026-12-01', targetDate: '2026-12-14' },
  { id: 'ph-2', name: 'Sprint 2', startDate: '2026-12-15', targetDate: null },
]

describe('days', () => {
  test('calendar days in UTC: adding, counting, across a month, a year and a leap day', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(daysBetween('2026-12-01', '2027-01-01')).toBe(31)
  })

  test('today is the day where the viewer is, and the one in UTC when their browser names no time zone', () => {
    const at = Date.parse('2026-12-04T01:30:00.000Z')
    expect(todayOf(at, 'America/Los_Angeles')).toBe('2026-12-03')
    expect(todayOf(at, 'Pacific/Auckland')).toBe('2026-12-04')
    expect(todayOf(Date.parse('2026-12-04T11:00:00.000Z'), 'Pacific/Auckland')).toBe('2026-12-05')
    expect(todayOf(at, null)).toBe('2026-12-04')
  })

  test('the days of a phase over the turn of a year say the year once, at the end; a year or more apart both say it', () => {
    const [week, date] = ['week', 'date'] as const
    for (const [from, to, today, expected] of [
      ['2026-12-01', '2026-12-14', '2026-12-31', [week, week]],
      ['2026-12-01', '2026-12-14', '2027-01-02', [week, date]],
      ['2026-12-14', '2027-01-17', '2026-12-31', [week, date]],
      ['2026-12-14', '2027-01-17', '2027-01-02', [week, date]],
      ['2027-01-18', '2027-02-07', '2027-01-02', [week, week]],
      ['2026-12-14', '2027-12-13', '2027-01-02', [week, date]],
      ['2026-12-14', '2027-12-14', '2027-01-02', [date, date]],
      ['2028-02-29', '2029-02-28', '2028-01-02', [week, date]],
      [null, '2027-01-17', '2026-12-31', [date, date]],
      ['2026-12-14', null, '2026-12-31', [week, week]],
    ] as const) {
      const { start, end } = phaseDayKinds(from, to, today)
      expect([from, to, today, start, end]).toEqual([from, to, today, ...expected])
    }
  })

  test('the windows: 12 weeks from the Monday two weeks before (week), 9 months (month), 2 years from a quarter (quarter)', () => {
    // 2026-12-03 is a Thursday; its Monday is 2026-11-30
    expect(windowOf('week', '2026-12-03')).toEqual({ from: '2026-11-16', to: '2027-02-07', days: 84 })
    expect(windowOf('month', '2026-12-03')).toEqual({ from: '2026-11-01', to: '2027-07-31', days: 273 })
    const q = windowOf('quarter', '2026-12-03')
    expect(q.from).toBe('2026-07-01')
    expect(q.to).toBe('2028-06-30')
    expect(shiftAnchor('week', '2026-12-03', 1)).toBe('2027-01-14')
    expect(shiftAnchor('month', '2026-12-03', -1)).toBe('2026-08-01')
    expect(shiftAnchor('quarter', '2026-12-03', 1)).toBe('2027-12-01')
  })

  test("the API's dates filter is the window, narrowed by the view's own dates filter; no overlap reads nothing", () => {
    const w = windowOf('month', '2026-12-03')
    expect(windowFilter(w)).toBe('2026-11-01..2027-07-31')
    expect(windowFilter(w, '2026-12-10..2028-01-01')).toBe('2026-12-10..2027-07-31')
    expect(windowFilter(w, '2025-01-01..2025-02-01')).toBeNull()
  })

  test('pixels and days go both ways at each zoom', () => {
    const w = windowOf('week', '2026-12-03')
    expect(xOf('2026-11-16', w, 'week')).toBe(0)
    expect(xOf('2026-11-19', w, 'week')).toBe(3 * DAY_PX.week)
    expect(dayAt(3 * DAY_PX.week + 5, w, 'week')).toBe('2026-11-19')
    expect(dayAt(xOf('2027-01-05', w, 'month'), w, 'month')).toBe('2027-01-05')
  })
})

describe('bars', () => {
  test('a bar covers start to due; one date makes a one-day bar; no dates, no bar', () => {
    expect(spanOf({ startDate: '2026-12-01', dueDate: '2026-12-05' })).toEqual({ start: '2026-12-01', end: '2026-12-05' })
    expect(spanOf({ startDate: null, dueDate: '2026-12-05' })).toEqual({ start: '2026-12-05', end: '2026-12-05' })
    expect(spanOf({ startDate: '2026-12-05' })).toEqual({ start: '2026-12-05', end: '2026-12-05' })
    expect(spanOf({ startDate: null, dueDate: null })).toBeNull()
  })

  test('dragged by 3 days both dates move by 3; an edge moves one date and never past the other', () => {
    const span = { start: '2026-12-01', end: '2026-12-05' }
    expect(movedSpan(span, 'both', 3)).toEqual({ start: '2026-12-04', end: '2026-12-08' })
    expect(movedSpan(span, 'both', -7)).toEqual({ start: '2026-11-24', end: '2026-11-28' })
    expect(movedSpan(span, 'start', 2)).toEqual({ start: '2026-12-03', end: '2026-12-05' })
    expect(movedSpan(span, 'start', 9)).toEqual({ start: '2026-12-05', end: '2026-12-05' })
    expect(movedSpan(span, 'end', -9)).toEqual({ start: '2026-12-01', end: '2026-12-01' })
  })

  test('a press near an edge drags that edge; on a bar too short for edges it drags the bar', () => {
    expect(partAt(3, 120)).toBe('start')
    expect(partAt(60, 120)).toBe('both')
    expect(partAt(116, 120)).toBe('end')
    expect(partAt(2, 20)).toBe('both')
  })

  test('the dates saved: both, or the one date an item had while its bar stays one day long', () => {
    expect(datesOf({ startDate: '2026-12-01', dueDate: '2026-12-05' }, { start: '2026-12-04', end: '2026-12-08' })).toEqual({ startDate: '2026-12-04', dueDate: '2026-12-08' })
    expect(datesOf({ startDate: null, dueDate: '2026-12-05' }, { start: '2026-12-06', end: '2026-12-06' })).toEqual({ startDate: null, dueDate: '2026-12-06' })
    expect(datesOf({ startDate: '2026-12-05', dueDate: null }, { start: '2026-12-06', end: '2026-12-06' })).toEqual({ startDate: '2026-12-06', dueDate: null })
    expect(datesOf({ startDate: null, dueDate: '2026-12-05' }, { start: '2026-12-05', end: '2026-12-07' })).toEqual({ startDate: '2026-12-05', dueDate: '2026-12-07' })
  })
})

describe('layout', () => {
  const w = windowOf('week', '2026-12-03')

  test('phase lanes: every phase in order with its band (empty ones too), then No phase; bars that overlap take new rows', () => {
    const items = [
      item(1, { phaseId: 'ph-1', startDate: '2026-12-01', dueDate: '2026-12-05' }),
      item(2, { phaseId: 'ph-1', startDate: '2026-12-03', dueDate: '2026-12-04' }),
      item(3, { phaseId: 'ph-1', startDate: '2026-12-06', dueDate: '2026-12-08' }),
      item(4, { phaseId: null, dueDate: '2026-12-10' }),
      item(5, { phaseId: 'ph-1' }),
    ]
    const layout = layoutRoadmap(items, { lanes: 'phase', zoom: 'week', window: w, phases, specs: new Map() })
    expect(layout.lanes.map((l) => [l.id, l.rows, l.band])).toEqual([
      ['ph-1', 2, { start: '2026-12-01', end: '2026-12-14' }],
      ['ph-2', 1, { start: '2026-12-15', end: null }],
      [NONE, 1, null],
    ])
    const bar = (key: string) => layout.bars.find((b) => b.item.key === key)!
    expect([bar('NEX-1').row, bar('NEX-2').row, bar('NEX-3').row]).toEqual([0, 1, 0])
    expect(bar('NEX-1')).toMatchObject({ x: xOf('2026-12-01', w, 'week'), width: 5 * DAY_PX.week, y: LANE_HEAD_PX + (ROW_PX - BAR_PX) / 2 })
    expect(bar('NEX-2').y).toBe(LANE_HEAD_PX + ROW_PX + (ROW_PX - BAR_PX) / 2)
    expect(bar('NEX-4').laneId).toBe(NONE)
    // the item without dates is not on the chart (it is in the Unscheduled list)
    expect(layout.bars.some((b) => b.item.key === 'NEX-5')).toBe(false)
    expect(layout.height).toBe(layout.lanes.reduce((h, l) => h + l.height, 0))
    expect(layout.width).toBe(w.days * DAY_PX.week)
    expect(laneAt(layout, 0)?.id).toBe('ph-1')
    expect(laneAt(layout, layout.lanes[1]!.top + 1)?.id).toBe('ph-2')
    expect(laneAt(layout, layout.height + 1)).toBeNull()
  })

  test('assignee lanes are by name with Unassigned last; spec lanes name the spec', () => {
    const items = [
      item(1, { assigneeId: 'u-zed', assigneeName: 'Zed', dueDate: '2026-12-02' }),
      item(2, { assigneeId: 'u-ana', assigneeName: 'Ana', dueDate: '2026-12-02' }),
      item(3, { assigneeId: null, dueDate: '2026-12-02' }),
    ]
    expect(layoutRoadmap(items, { lanes: 'assignee', zoom: 'month', window: w, phases, specs: new Map() }).lanes.map((l) => l.name)).toEqual(['Ana', 'Zed', null])
    const specs = new Map([['s-1', { name: 'Billing' }]])
    expect(layoutRoadmap([item(1, { specId: 's-1', dueDate: '2026-12-02' })], { lanes: 'spec', zoom: 'month', window: w, phases, specs }).lanes.map((l) => [l.id, l.name])).toEqual([
      ['s-1', 'Billing'],
      [NONE, null],
    ])
  })

  test('5,000 dated items: only the bars near the view are drawn', () => {
    const items = Array.from({ length: 5000 }, (_, i) => item(i + 1, { startDate: addDays('2026-11-16', i % 80), dueDate: addDays('2026-11-16', (i % 80) + 3), phaseId: i % 2 ? 'ph-1' : 'ph-2' }))
    const started = performance.now()
    const layout = layoutRoadmap(items, { lanes: 'phase', zoom: 'month', window: windowOf('month', '2026-12-03'), phases, specs: new Map() })
    const shown = visibleBars(layout.bars, { left: 0, right: 1200, top: 0, bottom: 640 })
    const ms = performance.now() - started
    expect(layout.bars.length).toBe(5000)
    expect(shown.length).toBeLessThan(600)
    expect(shown.every((b) => b.y <= 640 + 200)).toBe(true)
    expect(ms).toBeLessThan(500)
  })
})

describe('tiles', () => {
  const box = (n: number, x: number, y: number, width: number) => ({ item: item(n), laneId: 'l', row: 0, start: '2026-12-01', end: '2026-12-01', x, y, width })

  test('a bar is in the tile it starts in; a bar wider than a tile is apart', () => {
    const bars = [box(1, 10, 10, 40), box(2, TILE_W + 5, 10, 40), box(3, 10, TILE_H + 1, 40), box(4, 0, 0, TILE_W + 1)]
    const t = tileBars(bars)
    expect([...t.tiles.keys()].sort()).toEqual(['0:0', '0:1', '1:0'])
    expect(t.wide.map((b) => b.item.key)).toEqual(['NEX-4'])
    expect(tileKeyOf(bars[1]!)).toBe('1:0')
    expect(tileKeyOf(bars[3]!)).toBeNull()
  })

  test('the tiles drawn hold every bar in view (the column before the view too), and none far from it', () => {
    const bars = Array.from({ length: 400 }, (_, i) => box(i + 1, (i * 37) % 3000, Math.floor(i / 20) * 32 + 4, 20 + ((i * 53) % (TILE_W - 20))))
    const t = tileBars(bars)
    const view = { left: 900, right: 2100, top: 300, bottom: 700 }
    const range = tileRange(view)
    const drawn = new Set(tileKeys(t, range).flatMap((k) => t.tiles.get(k)!.map((b) => b.item.key)))
    for (const b of visibleBars(bars, view, 0)) expect(drawn.has(b.item.key)).toBe(true)
    for (const key of drawn) {
      const b = bars.find((x) => x.item.key === key)!
      expect(b.x).toBeGreaterThanOrEqual(view.left - 2 * TILE_W)
      expect(b.x).toBeLessThan(view.right + TILE_W)
    }
    expect(inRange('2:3', range)).toBe(true)
    expect(inRange('9:3', range)).toBe(false)
  })
})

describe('axis', () => {
  test('week zoom ticks every day with months as majors; month zoom ticks Mondays and months; quarter zoom months and quarters', () => {
    const label = (d: string, kind: string) => `${kind}:${d}`
    const week = ticksOf(windowOf('week', '2026-12-03'), 'week', label)
    expect(week.length).toBe(84)
    expect(week.filter((t) => t.major).map((t) => t.date)).toEqual(['2026-12-01', '2027-01-01', '2027-02-01'])
    const month = ticksOf(windowOf('month', '2026-12-03'), 'month', label)
    expect(month.filter((t) => t.major).length).toBe(9)
    expect(month.find((t) => !t.major)?.label).toBe('week:2026-11-02')
    const quarter = ticksOf(windowOf('quarter', '2026-12-03'), 'quarter', label)
    expect(quarter.length).toBe(24)
    expect(quarter.filter((t) => t.major).map((t) => t.label).slice(0, 2)).toEqual(['quarter:2026-07-01', 'quarter:2026-10-01'])
  })
})
