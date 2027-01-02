/**
 * The roadmap (SPC-11 step 5), apart from React: dates to pixels and back, the part of time the chart holds (its
 * window, which is also what the page asks the API for, `dates=<from>..<to>`), the lanes (phases in their order, or
 * people or specs), and each item's bar packed into rows of its lane so bars never overlap.
 *
 * Dates are calendar days (`YYYY-MM-DD`), counted in UTC so a bar never shifts with the person's time zone. A bar
 * covers its start day to its due day, both included; an item with only one of them is one day long.
 */
import { dateInTimeZone, type WorkItemListItem } from '@nexgile/platform-client'
import { serverNow } from '../../../server-clock'
import { viewerTimeZone, type Lanes, type Zoom } from './query-url'
import { NONE } from './sections'
import { compareNames } from '../../by-name'

/** Pixels a day takes at each zoom. */
export const DAY_PX: Readonly<Record<Zoom, number>> = { week: 40, month: 12, quarter: 3 }
export const ROW_PX = 32
export const LANE_HEAD_PX = 28
/** The bar inside its row. */
export const BAR_PX = 24

const DAY_MS = 86_400_000

export function toDay(date: string): number {
  return Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY_MS)
}

export function fromDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10)
}

export function addDays(date: string, n: number): string {
  return fromDay(toDay(date) + n)
}

export function daysBetween(a: string, b: string): number {
  return toDay(b) - toDay(a)
}

/** Today where the viewer is, as the API counts it for the `tz` of `withTimeZone`. */
export function todayOf(now: number = serverNow(), tz: string | null = viewerTimeZone()): string {
  return dateInTimeZone(now, tz ?? 'UTC')
}

/**
 * How the days of a period are written: `date` with the year, as soon as one of them is not in the year of today. Two
 * phases "Winter" of two years otherwise say the same "Jan 1 to Mar 31".
 */
export function dayKind(days: readonly (string | null | undefined)[], today: string): 'week' | 'date' {
  const year = today.slice(0, 4)
  return days.some((d) => d && d.slice(0, 4) !== year) ? 'date' : 'week'
}

/**
 * The same for the two days of a phase, which stand in a narrow column: less than a year after the first one the year is said once,
 * at the end ("Dec 14 to Jan 17, 2027"). With both years the end of the phase was cut off, which is what people look for.
 */
export function phaseDayKinds(start: string | null | undefined, end: string | null | undefined, today: string): { start: 'week' | 'date'; end: 'week' | 'date' } {
  const kind = dayKind([start, end], today)
  const isShort = !!start && !!end && start <= end && end < `${Number(start.slice(0, 4)) + 1}${start.slice(4)}`
  return { start: isShort ? 'week' : kind, end: kind }
}

function monday(date: string): string {
  const day = toDay(date)
  // 1970-01-01 was a Thursday: day 0 is weekday 3 counted from Monday
  return fromDay(day - ((day + 3) % 7))
}

function firstOfMonth(date: string, plusMonths = 0): string {
  const [y, m] = date.split('-').map(Number) as [number, number]
  const months = y * 12 + (m - 1) + plusMonths
  return `${String(Math.floor(months / 12)).padStart(4, '0')}-${String((months % 12) + 1).padStart(2, '0')}-01`
}

export interface RoadmapWindow {
  from: string
  /** The last day shown (included). */
  to: string
  days: number
}

/**
 * The part of time the chart holds around `anchor`: 12 weeks from two weeks before it (week), 9 months from the
 * month before it (month), 2 years from the quarter before it (quarter).
 */
export function windowOf(zoom: Zoom, anchor: string): RoadmapWindow {
  let from: string
  let to: string
  if (zoom === 'week') {
    from = addDays(monday(anchor), -14)
    to = addDays(from, 12 * 7 - 1)
  } else if (zoom === 'month') {
    from = firstOfMonth(anchor, -1)
    to = addDays(firstOfMonth(from, 9), -1)
  } else {
    const m = Number(anchor.slice(5, 7)) - 1
    from = firstOfMonth(firstOfMonth(anchor, -(m % 3)), -3)
    to = addDays(firstOfMonth(from, 24), -1)
  }
  return { from, to, days: daysBetween(from, to) + 1 }
}

/** The anchor of the window before (-1) or after (1) this one: half a window away, so the two overlap. */
export function shiftAnchor(zoom: Zoom, anchor: string, dir: -1 | 1): string {
  if (zoom === 'week') return addDays(anchor, dir * 6 * 7)
  if (zoom === 'month') return firstOfMonth(anchor, dir * 4)
  return firstOfMonth(anchor, dir * 12)
}

/** The API's `dates` filter for a window, within the view's own `dates` filter when it has one (null: nothing fits). */
export function windowFilter(w: RoadmapWindow, own?: string): string | null {
  if (!own) return `${w.from}..${w.to}`
  const [a, b] = own.split('..') as [string, string]
  const from = a > w.from ? a : w.from
  const to = b < w.to ? b : w.to
  return from <= to ? `${from}..${to}` : null
}

export function xOf(date: string, w: RoadmapWindow, zoom: Zoom): number {
  return daysBetween(w.from, date) * DAY_PX[zoom]
}

/** The day under a point of the chart (from its left edge). */
export function dayAt(x: number, w: RoadmapWindow, zoom: Zoom): string {
  return addDays(w.from, Math.floor(x / DAY_PX[zoom]))
}

/** An item's days on the chart, or null without dates. */
export function spanOf(item: Pick<WorkItemListItem, 'startDate' | 'dueDate'>): { start: string; end: string } | null {
  const start = item.startDate ?? item.dueDate ?? null
  const end = item.dueDate ?? item.startDate ?? null
  if (start === null || end === null) return null
  return start <= end ? { start, end } : { start: end, end: start }
}

/** A bar moved by `days` (both dates), or one edge moved (`start` or `end`), never shorter than one day. */
export function movedSpan(span: { start: string; end: string }, part: 'both' | 'start' | 'end', days: number): { start: string; end: string } {
  if (part === 'both') return { start: addDays(span.start, days), end: addDays(span.end, days) }
  if (part === 'start') {
    const start = addDays(span.start, days)
    return { start: start > span.end ? span.end : start, end: span.end }
  }
  const end = addDays(span.end, days)
  return { start: span.start, end: end < span.start ? span.start : end }
}

/** The dates to save for a span: an item that had one date keeps one when the bar is still one day long. */
export function datesOf(item: Pick<WorkItemListItem, 'startDate' | 'dueDate'>, span: { start: string; end: string }): { startDate: string | null; dueDate: string | null } {
  if (span.start === span.end && (item.startDate ?? null) === null && item.dueDate) return { startDate: null, dueDate: span.end }
  if (span.start === span.end && (item.dueDate ?? null) === null && item.startDate) return { startDate: span.start, dueDate: null }
  return { startDate: span.start, dueDate: span.end }
}

export interface RoadmapLane {
  /** `NONE` for no phase, assignee or spec. */
  id: string
  value: string | null
  name: string | null
  /** A phase's band (its start and target dates), where the lanes are phases. */
  band: { start: string | null; end: string | null } | null
  top: number
  rows: number
  height: number
}

export interface RoadmapBarBox {
  item: WorkItemListItem
  laneId: string
  row: number
  start: string
  end: string
  x: number
  y: number
  width: number
}

export interface RoadmapLayout {
  lanes: RoadmapLane[]
  bars: RoadmapBarBox[]
  height: number
  width: number
}

interface PhaseLike {
  id: string
  name: string
  startDate?: string | null
  targetDate?: string | null
}

function laneValue(item: WorkItemListItem, lanes: Lanes): string | null {
  if (lanes === 'phase') return item.phaseId ?? null
  if (lanes === 'assignee') return item.assigneeId ?? null
  return item.specId ?? null
}

/**
 * The chart: one lane per phase (in the project's order, each with its band, empty ones too) or per person or spec
 * (by name), then the lane of items without one; in each lane, bars in rows, the earliest first, each in the first row
 * where it fits. Only items with dates are placed.
 */
export function layoutRoadmap(
  items: readonly WorkItemListItem[],
  opts: { lanes: Lanes; zoom: Zoom; window: RoadmapWindow; phases: readonly PhaseLike[]; specs: ReadonlyMap<string, { name: string }> },
): RoadmapLayout {
  const { lanes, zoom, window: w } = opts
  const groups = new Map<string, { value: string | null; name: string | null; items: Array<{ item: WorkItemListItem; start: string; end: string }> }>()
  const add = (id: string, value: string | null, name: string | null) => {
    if (!groups.has(id)) groups.set(id, { value, name, items: [] })
    return groups.get(id)!
  }
  if (lanes === 'phase') for (const p of opts.phases) add(p.id, p.id, p.name)
  for (const item of items) {
    const span = spanOf(item)
    if (!span) continue
    const v = laneValue(item, lanes)
    const id = v ?? NONE
    const name = v === null ? null : lanes === 'assignee' ? (item.assigneeName ?? null) : lanes === 'spec' ? (opts.specs.get(v)?.name ?? null) : (opts.phases.find((p) => p.id === v)?.name ?? null)
    add(id, v, name).items.push({ item, ...span })
  }
  let order = [...groups.entries()].filter(([id]) => id !== NONE)
  if (lanes === 'phase') {
    const place = new Map(opts.phases.map((p, i) => [p.id, i]))
    order.sort((a, b) => (place.get(a[0]) ?? 1e9) - (place.get(b[0]) ?? 1e9))
  } else {
    order = order.sort((a, b) => compareNames(a[1].name, b[1].name))
  }
  const none = groups.get(NONE)
  order.push([NONE, none ?? { value: null, name: null, items: [] }])

  const outLanes: RoadmapLane[] = []
  const bars: RoadmapBarBox[] = []
  let top = 0
  for (const [id, g] of order) {
    const sorted = [...g.items].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : a.item.number - b.item.number))
    const rowEnds: string[] = []
    for (const b of sorted) {
      let row = rowEnds.findIndex((end) => end < b.start)
      if (row < 0) {
        row = rowEnds.length
        rowEnds.push(b.end)
      } else rowEnds[row] = b.end
      const x = xOf(b.start, w, zoom)
      bars.push({ item: b.item, laneId: id, row, start: b.start, end: b.end, x, y: top + LANE_HEAD_PX + row * ROW_PX + (ROW_PX - BAR_PX) / 2, width: (daysBetween(b.start, b.end) + 1) * DAY_PX[zoom] })
    }
    const rows = Math.max(1, rowEnds.length)
    const phase = lanes === 'phase' && id !== NONE ? opts.phases.find((p) => p.id === id) : undefined
    const height = LANE_HEAD_PX + rows * ROW_PX
    outLanes.push({ id, value: g.value, name: g.name, band: phase ? { start: phase.startDate ?? null, end: phase.targetDate ?? null } : null, top, rows, height })
    top += height
  }
  return { lanes: outLanes, bars, height: top, width: w.days * DAY_PX[zoom] }
}

/** The lane under a point of the chart (from its top edge). */
export function laneAt(layout: RoadmapLayout, y: number): RoadmapLane | null {
  return layout.lanes.find((l) => y >= l.top && y < l.top + l.height) ?? null
}

/** The bars that touch a part of the chart (with `margin` pixels around it): only those are drawn. */
export function visibleBars(bars: readonly RoadmapBarBox[], view: { left: number; right: number; top: number; bottom: number }, margin = 200): RoadmapBarBox[] {
  const l = view.left - margin
  const r = view.right + margin
  const t = view.top - margin
  const b = view.bottom + margin
  return bars.filter((bar) => bar.x + bar.width >= l && bar.x <= r && bar.y + BAR_PX >= t && bar.y <= b)
}

/** The part of a bar a pointer takes: both dates, or one edge. */
export type BarPart = 'both' | 'start' | 'end'

/** How near an edge (px) a press drags that edge instead of the bar. */
export const EDGE_PX = 8

/** Which part of a bar a pointer at `x` (from the bar's left) takes: an edge, or the whole bar when it is too short. */
export function partAt(x: number, width: number): BarPart {
  if (width < 3 * EDGE_PX) return 'both'
  if (x < EDGE_PX) return 'start'
  if (x > width - EDGE_PX) return 'end'
  return 'both'
}

/** Bars are drawn tile by tile: a tile holds the bars that start in it, so a scroll adds and drops whole tiles. */
export const TILE_W = 320
export const TILE_H = 160

export interface BarTiles {
  /** By tile (`column:row`), the bars that start in it and are no wider than a tile. */
  tiles: ReadonlyMap<string, readonly RoadmapBarBox[]>
  /** The bars wider than a tile, drawn when they touch the view. */
  wide: readonly RoadmapBarBox[]
}

/** The columns and rows of tiles that may hold a bar in view. */
export interface TileRange {
  c0: number
  c1: number
  r0: number
  r1: number
}

/** The tile a bar belongs to, or null for a bar wider than a tile. */
export function tileKeyOf(bar: RoadmapBarBox): string | null {
  return bar.width > TILE_W ? null : `${Math.floor(bar.x / TILE_W)}:${Math.floor(bar.y / TILE_H)}`
}

export function tileBars(bars: readonly RoadmapBarBox[]): BarTiles {
  const tiles = new Map<string, RoadmapBarBox[]>()
  const wide: RoadmapBarBox[] = []
  for (const bar of bars) {
    const key = tileKeyOf(bar)
    if (key === null) wide.push(bar)
    else {
      const tile = tiles.get(key)
      if (tile) tile.push(bar)
      else tiles.set(key, [bar])
    }
  }
  return { tiles, wide }
}

/**
 * The tiles whose bars may touch a part of the chart: a bar starts in its tile and is at most a tile wide, so the
 * column before the view counts too.
 */
export function tileRange(view: { left: number; right: number; top: number; bottom: number }): TileRange {
  return {
    c0: Math.floor(view.left / TILE_W) - 1,
    c1: Math.floor(view.right / TILE_W),
    r0: Math.floor((view.top - BAR_PX) / TILE_H),
    r1: Math.floor(view.bottom / TILE_H),
  }
}

export function sameRange(a: TileRange, b: TileRange): boolean {
  return a.c0 === b.c0 && a.c1 === b.c1 && a.r0 === b.r0 && a.r1 === b.r1
}

/** The tiles in a range that hold bars, row by row. */
export function tileKeys(t: BarTiles, range: TileRange): string[] {
  const out: string[] = []
  for (let r = range.r0; r <= range.r1; r++) {
    for (let c = range.c0; c <= range.c1; c++) {
      const key = `${c}:${r}`
      if (t.tiles.has(key)) out.push(key)
    }
  }
  return out
}

/** Whether a tile is in a range. */
export function inRange(key: string, range: TileRange): boolean {
  const [c, r] = key.split(':').map(Number) as [number, number]
  return c >= range.c0 && c <= range.c1 && r >= range.r0 && r <= range.r1
}

/** The part of the chart a range covers (the wide bars and the dependency lines drawn are the ones touching it). */
export function rangeArea(range: TileRange): { left: number; right: number; top: number; bottom: number } {
  return { left: (range.c0 + 1) * TILE_W, right: (range.c1 + 1) * TILE_W, top: range.r0 * TILE_H, bottom: (range.r1 + 1) * TILE_H }
}

export interface Tick {
  date: string
  x: number
  label: string
  major: boolean
}

/**
 * The time axis: months (major) with days (week zoom) or weeks starting on Monday (month zoom); quarters (major) with
 * months (quarter zoom). `label` formats a date for the axis.
 */
export function ticksOf(w: RoadmapWindow, zoom: Zoom, label: (date: string, kind: 'day' | 'week' | 'month' | 'quarter') => string): Tick[] {
  const out: Tick[] = []
  if (zoom === 'quarter') {
    for (let m = firstOfMonth(w.from); m <= w.to; m = firstOfMonth(m, 1)) {
      if (m < w.from) continue
      const major = (Number(m.slice(5, 7)) - 1) % 3 === 0
      out.push({ date: m, x: xOf(m, w, zoom), label: label(m, major ? 'quarter' : 'month'), major })
    }
    return out
  }
  for (let d = w.from; d <= w.to; d = addDays(d, 1)) {
    const first = d.endsWith('-01')
    if (zoom === 'week') out.push({ date: d, x: xOf(d, w, zoom), label: label(d, first ? 'month' : 'day'), major: first })
    else if (first) out.push({ date: d, x: xOf(d, w, zoom), label: label(d, 'month'), major: true })
    else if (monday(d) === d) out.push({ date: d, x: xOf(d, w, zoom), label: label(d, 'week'), major: false })
  }
  return out
}
