/**
 * The roadmap (SPC-11 step 5): a time axis (week, month or quarter zoom), lanes of phases (each with its band from its
 * start to its target date) or of people or specs, the items with dates as bars packed into rows, dependency lines
 * from an item to those that wait for it (in the error colour when one starts before the other is due), and today
 * marked. Items without dates are listed beside the chart ("Unscheduled"): dragged onto it, or given dates with
 * **Schedule…**, they get dates (and, in phase lanes, the phase they were dropped in).
 *
 * The chart holds a window of time (`windowOf`) that the page reads from the API (`dates=<from>..<to>`) with
 * **Earlier**, **Today** and **Later** to move it; only the bars in the visible part of the region are drawn, so 5,000
 * dated items stay smooth. The chart scrolls inside its own region, never the page.
 */
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type MutableRefObject, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkItemListItem } from '@nexgile/platform-client'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { dateTimeFormat } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useShellHash } from '../../shell/router'
import { openSheet } from '../components/sheet-address'
import { SheetLink } from '../components/SideSheet'
import { swallowClick } from '../components/swallow-click'
import { useFingerHolds, whenHeld } from '../../long-press'
import { textScale } from '../components/text-scale'
import { itemSheet } from '../items/ItemLink'
import { workItemPath } from '../paths'
import { projectKeyOf } from './cells'
import { DependencyLines } from './DependencyLines'
import { LANE_KEYS } from './model/board-model'
import { dependencyLines, type DependencyLine } from './model/dependency-lines'
import { phasesFor } from './model/from-past'
import type { Lanes, Zoom } from './model/query-url'
import {
  addDays,
  BAR_PX,
  DAY_PX,
  dayAt,
  datesOf,
  daysBetween,
  dayKind,
  LANE_HEAD_PX,
  laneAt,
  layoutRoadmap,
  movedSpan,
  phaseDayKinds,
  rangeArea,
  ROW_PX,
  sameRange,
  ticksOf,
  tileBars,
  tileKeyOf,
  tileKeys,
  tileRange,
  type BarTiles,
  TILE_H,
  TILE_W,
  visibleBars,
  xOf,
  type RoadmapBarBox,
  type RoadmapLane,
  type RoadmapWindow,
} from './model/roadmap-layout'
import { NONE, type Section } from './model/sections'
import { setInJira } from '../items/model'
import { roadmapBar, type BarPart, type RoadmapBarProps } from './RoadmapBar'
import { MoreCards } from './BoardColumn'
import { valueName } from './BoardView'
import { statusLabel } from '../items/statuses'
import { SetInJira } from '../items/ticket'
import type { ProjectPerson } from '../project-people'
import { usePrinting } from '../../printing'
import { RoadmapOnPaper } from './RoadmapOnPaper'

/** The names of the lanes and the line of the dates, at letters of 16 pixels. */
const LABEL_PX = 168
const AXIS_PX = 44
/** They grow with the letters, and the names leave the chart most of a small window. */
const labelPx = () => (typeof window === 'undefined' ? LABEL_PX : Math.round(Math.min(LABEL_PX * textScale(), Math.max(LABEL_PX, window.innerWidth * 0.3))))
const axisPx = () => Math.round(AXIS_PX * textScale())
/** Days an item dropped from "Unscheduled" gets. */
export const DROPPED_DAYS = 5
/** Key presses are gathered for this long before the dates are saved. */
const KEY_SETTLE_MS = 500
const ROADMAP_SELECT = 'h-9 min-w-0 max-w-full rounded-md border border-border bg-background px-2.5 text-label-sm'
const PERIOD_CONTROL = 'inline-flex h-8 items-center justify-center text-label-sm font-medium text-foreground hover:bg-fill-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'

/** A layout effect in the browser (the scroll is set before the first paint); nothing on the server. */
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

export interface PhaseInfo {
  id: string
  name: string
  startDate?: string | null
  targetDate?: string | null
  /** What was said about its time. */
  note?: string | undefined
  fromPast?: true | undefined
}

export interface ScheduleChange {
  startDate: string | null
  dueDate: string | null
  /** A drop in another phase's lane, or the phase picked with the dates. */
  phaseId?: string | null
}

export interface RoadmapViewProps {
  label: string
  zoom: Zoom
  lanes: Lanes
  window: RoadmapWindow
  today: string
  /** A new window opens on this day instead of today. */
  startsAt?: string | null
  items: readonly WorkItemListItem[]
  loading?: boolean
  /** More items have dates in the period than the page reads (`READ_ALL_PAGES`): `items` are the first of them. */
  cutOff?: boolean
  /** The items without dates, or null while they are read. */
  unscheduled: Section | null
  phases: readonly PhaseInfo[]
  specs: ReadonlyMap<string, { name: string }>
  /** The people of the project: tells a lane of somebody without a name from one of somebody who left. */
  people?: readonly Pick<ProjectPerson, 'userId'>[]
  editable: boolean
  saving: ReadonlySet<string>
  onZoom(zoom: Zoom): void
  onLanes(lanes: Lanes): void
  /** -1 earlier, 1 later, 0 back to today. */
  onShift(dir: -1 | 0 | 1): void
  onSchedule(item: WorkItemListItem, change: ScheduleChange, from: 'chart' | 'unscheduled'): void
  onLoadMoreUnscheduled(sectionId: string): void
  /** Opens the phases (create, rename, reorder, dates); absent without the right to change them. */
  onManagePhases?: () => void
  /** WRK-1: a bar and an item of "Unscheduled" open the item beside the roadmap; `shown` is the key of the one that is open. */
  orgSlug?: string
  shown?: string | null
  /** Tests: the region's size before the browser measures it. */
  initialRect?: { width: number; height: number }
}

interface Preview {
  id: string
  span: { start: string; end: string }
  laneId: string
  source: 'drag' | 'key'
}

interface Drag {
  item: WorkItemListItem
  part: BarPart
  x0: number
  y0: number
  span: { start: string; end: string }
  laneId: string
  barY: number
  moved: boolean
  pointerId: number
}

type DateKind = 'day' | 'week' | 'date' | 'month' | 'quarter'

function useDateLabel(): (date: string, kind: DateKind) => string {
  const { t, i18n } = useTranslation()
  // one formatter per kind, kept by format.ts: making one is slow, and the lanes' dates are written on every redraw
  const lang = i18n.resolvedLanguage || i18n.language
  const formats = useMemo(
    () => ({
      day: dateTimeFormat(lang, { day: 'numeric', timeZone: 'UTC' }),
      week: dateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' }),
      date: dateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }),
      month: dateTimeFormat(lang, { month: 'short', year: 'numeric', timeZone: 'UTC' }),
    }),
    [lang],
  )
  return useCallback(
    (date: string, kind: DateKind) => {
      const d = new Date(`${date}T00:00:00Z`)
      if (kind === 'quarter') return t('specs.views.roadmap.quarter', { quarter: Math.floor(d.getUTCMonth() / 3) + 1, year: d.getUTCFullYear() })
      return formats[kind].format(d)
    },
    [t, formats],
  )
}

export function RoadmapView(props: RoadmapViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const { zoom, lanes, window: w, items, phases, editable } = props
  const isPrinting = usePrinting()
  const px = DAY_PX[zoom]
  const label = useDateLabel()
  const layout = useMemo(() => layoutRoadmap(items, { lanes, zoom, window: w, phases, specs: props.specs }), [items, lanes, zoom, w, phases, props.specs])
  const ticks = useMemo(() => ticksOf(w, zoom, label), [w, zoom, label])
  const allLines = useMemo(() => dependencyLines(layout.bars), [layout.bars])
  const todayX = props.today >= w.from && props.today <= w.to ? xOf(props.today, w, zoom) : null

  // ── the part of the chart on screen ─────────────────────────────────────────
  const region = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const whole = useRef<HTMLDivElement>(null)
  useFingerHolds(whole, editable)
  // the bars' layer reads the part on screen (see ScrolledBars); a new window or zoom asks it again at once
  const measure = useRef<(() => void) | null>(null)
  const startsAt = props.startsAt && props.startsAt >= w.from && props.startsAt <= w.to ? props.startsAt : null
  // a new window opens on the day asked for, or on today (or on its start)
  useBeforePaint(() => {
    const el = region.current
    if (!el) return
    el.scrollLeft = Math.max(0, startsAt ? xOf(startsAt, w, zoom) - ROW_PX : (todayX ?? 0) - Math.max(0, el.clientWidth - labelPx()) / 3)
    measure.current?.()
    // only when the window or the zoom changes
  }, [w.from, w.to, zoom, startsAt])

  // The source of a statement in a one-page summary, and a link in a document, lead to a phase: `#phase-<id>`
  const hash = useShellHash()
  const askedLane = hash.startsWith('#phase-') && lanes === 'phase' ? layout.lanes.find((lane) => `#phase-${lane.id}` === hash) : undefined
  const asked = useRef(askedLane)
  asked.current = askedLane
  const askedId = askedLane?.id
  useEffect(() => {
    const [el, lane] = [region.current, asked.current]
    if (!el || !lane || !askedId) return
    const from = lane.band?.start ?? lane.band?.end
    if (from && from >= w.from && from <= w.to) el.scrollLeft = Math.max(0, xOf(from, w, zoom) - ROW_PX)
    el.scrollTop = lane.top
    el.scrollIntoView?.({ block: 'nearest' })
    el.querySelector<HTMLElement>(`[data-roadmap-lane="${CSS.escape(askedId)}"] [tabindex]`)?.focus({ preventScroll: true })
    // only when the address names another phase, not at each change of the chart
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash, askedId])

  // ── drags and key presses ───────────────────────────────────────────────────
  const [preview, setPreview] = useState<Preview | null>(null)
  const [focused, setFocused] = useState<string | null>(null)
  const drag = useRef<Drag | null>(null)
  const dragged = useRef(false)
  const latest = useRef(props)
  latest.current = props
  const boxOf = useCallback((itemId: string) => layout.bars.find((b) => b.item.id === itemId) ?? null, [layout.bars])
  const laneOfId = (laneId: string) => layout.lanes.find((l) => l.id === laneId) ?? null

  const commit = useCallback(
    (item: WorkItemListItem, span: { start: string; end: string }, laneId: string, fromLaneId: string) => {
      const p = latest.current
      const moveLane = p.lanes === 'phase' && laneId !== fromLaneId
      const lane = layout.lanes.find((l) => l.id === laneId)
      p.onSchedule(item, { ...datesOf(item, span), ...(moveLane && lane ? { phaseId: lane.value } : {}) }, 'chart')
    },
    [layout.lanes],
  )

  const onBarPointerDown = useCallback(
    (item: WorkItemListItem, part: BarPart, e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 || latest.current.saving.has(item.id)) return
      const box = boxOf(item.id)
      if (!box) return
      const target = e.currentTarget.closest('[data-roadmap-bar]') as HTMLElement | null
      const { pointerId, pointerType, clientX: x0, clientY: y0 } = e
      const span = { start: box.start, end: box.end }
      whenHeld(e.nativeEvent, () => {
        target?.setPointerCapture(pointerId)
        drag.current = { item, part, x0, y0, span, laneId: box.laneId, barY: box.y, moved: false, pointerId }
        // It looks taken before it moves: without that nobody knows how long to rest
        if (pointerType === 'touch') setPreview({ id: item.id, span, laneId: box.laneId, source: 'drag' })
      })
    },
    [boxOf],
  )
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current
      if (!d || e.pointerId !== d.pointerId) return
      const dx = e.clientX - d.x0
      const dy = e.clientY - d.y0
      if (!d.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return
      d.moved = true
      const days = Math.round(dx / px)
      const lane = latest.current.lanes === 'phase' && d.part === 'both' ? laneAt(layout, d.barY + dy + BAR_PX / 2) : null
      const laneId = lane ? lane.id : d.laneId
      setPreview((p) => {
        const span = movedSpan(d.span, d.part, days)
        if (p && p.id === d.item.id && p.span.start === span.start && p.span.end === span.end && p.laneId === laneId) return p
        return { id: d.item.id, span, laneId, source: 'drag' }
      })
    }
    const up = (e: PointerEvent) => {
      const d = drag.current
      if (!d || e.pointerId !== d.pointerId) return
      drag.current = null
      if (!d.moved) return setPreview(null)
      // swallows the click that ends this drag only: when the pointer is let go off the bar there is no click, and
      // the next Enter or click must open the dates
      dragged.current = true
      setTimeout(() => {
        dragged.current = false
      }, 0)
      const days = Math.round((e.clientX - d.x0) / px)
      const lane = latest.current.lanes === 'phase' && d.part === 'both' ? laneAt(layout, d.barY + (e.clientY - d.y0) + BAR_PX / 2) : null
      const laneId = lane ? lane.id : d.laneId
      const span = movedSpan(d.span, d.part, days)
      if (span.start !== d.span.start || span.end !== d.span.end || laneId !== d.laneId) commit(d.item, span, laneId, d.laneId)
      setPreview(null)
    }
    const cancel = () => {
      drag.current = null
      setPreview(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
    }
  }, [layout, px, commit])

  const keyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const keyMove = useRef<{ item: WorkItemListItem; span: { start: string; end: string }; laneId: string } | null>(null)
  const settleKeys = useCallback(() => {
    const k = keyMove.current
    if (!k) return
    if (latest.current.saving.has(k.item.id)) {
      keyTimer.current = setTimeout(settleKeys, 200)
      return
    }
    keyMove.current = null
    keyTimer.current = null
    const box = layout.bars.find((b) => b.item.id === k.item.id)
    if (box && (box.start !== k.span.start || box.end !== k.span.end)) commit(box.item, k.span, k.laneId, k.laneId)
    setPreview(null)
  }, [layout.bars, commit])
  useEffect(() => () => {
    if (keyTimer.current) clearTimeout(keyTimer.current)
  }, [])
  // the bar the keys move takes the focus back when the move draws it in another tile (RoadmapBar's `refocus`); a
  // press of the pointer anywhere ends that
  const refocus = useRef<string | null>(null)
  useEffect(() => {
    const clear = () => {
      refocus.current = null
    }
    window.addEventListener('pointerdown', clear, true)
    return () => window.removeEventListener('pointerdown', clear, true)
  }, [])
  const onKeyMove = useCallback(
    (item: WorkItemListItem, days: number) => {
      const box = boxOf(item.id)
      if (!box) return
      refocus.current = item.id
      const from = keyMove.current?.item.id === item.id ? keyMove.current.span : { start: box.start, end: box.end }
      const span = movedSpan(from, 'both', days)
      keyMove.current = { item, span, laneId: box.laneId }
      setPreview({ id: item.id, span, laneId: box.laneId, source: 'key' })
      if (keyTimer.current) clearTimeout(keyTimer.current)
      keyTimer.current = setTimeout(settleKeys, KEY_SETTLE_MS)
    },
    [boxOf, settleKeys],
  )
  // a bar moved with the keys stays in sight
  useEffect(() => {
    if (preview?.source !== 'key') return
    const el = region.current?.querySelector<HTMLElement>(`[data-roadmap-bar="${CSS.escape(items.find((i) => i.id === preview.id)?.key ?? '')}"]`)
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [preview, items])

  // ── dates typed in ──────────────────────────────────────────────────────────
  const [dialog, setDialog] = useState<{ item: WorkItemListItem; from: 'chart' | 'unscheduled' } | null>(null)
  const { orgSlug = '', shown = null } = props
  const onOpen = useCallback((item: WorkItemListItem, event: ReactMouseEvent) => {
    if (dragged.current) {
      dragged.current = false
      event.preventDefault()
      return
    }
    // A new tab or window: the browser's own way with a link
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    pressed.current = item.key
    openSheet(itemSheet(item.key))
  }, [])
  // The bar of the open item comes into sight, unless it was pressed there: then nothing moves
  const pressed = useRef<string | null>(null)
  const shownBox = shown === null ? undefined : layout.bars.find((b) => b.item.key === shown)
  const latestBox = useRef(shownBox)
  latestBox.current = shownBox
  const isInChart = shownBox !== undefined
  useEffect(() => {
    const [el, box] = [region.current, latestBox.current]
    const wasPressed = pressed.current === shown
    pressed.current = null
    if (!el || shown === null || wasPressed) return
    if (!box) {
      // Without `return`: the newest browsers answer a scroll with a promise, which an effect must not give back
      el.closest('[data-roadmap]')?.querySelector(`[data-unscheduled="${CSS.escape(shown)}"]`)?.scrollIntoView({ block: 'nearest' })
      return
    }
    const [width, height] = [el.clientWidth - labelPx(), el.clientHeight - axisPx()]
    if (box.x < el.scrollLeft || box.x + Math.min(box.width, width) > el.scrollLeft + width) el.scrollLeft = Math.max(0, box.x - ROW_PX)
    if (box.y < el.scrollTop || box.y + BAR_PX > el.scrollTop + height) el.scrollTop = Math.max(0, box.y - height / 2)
  }, [shown, isInChart])

  // ── "Unscheduled" dragged onto the chart ────────────────────────────────────
  const [ghost, setGhost] = useState<{ item: WorkItemListItem; x: number; y: number } | null>(null)
  const startGhost = (item: WorkItemListItem, e: ReactPointerEvent<HTMLElement>) => {
    if (!editable || e.button !== 0 || props.saving.has(item.id) || setInJira(item, 'dueDate')) return
    const { pointerId, pointerType, clientX: x0, clientY: y0 } = e
    let moving = false
    const over = new AbortController()
    const end = () => {
      over.abort()
      setGhost(null)
    }
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      if (!moving && Math.abs(ev.clientX - x0) < 4 && Math.abs(ev.clientY - y0) < 4) return
      moving = true
      setGhost({ item, x: ev.clientX, y: ev.clientY })
    }
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      end()
      if (!moving) return
      swallowClick()
      const box = canvas.current?.getBoundingClientRect()
      const seen = region.current?.getBoundingClientRect()
      if (!box || !seen || ev.clientX < seen.left + labelPx() || ev.clientX > seen.right || ev.clientY < seen.top + axisPx() || ev.clientY > seen.bottom) return
      const x = ev.clientX - box.left
      const y = ev.clientY - box.top
      if (x < 0 || x >= layout.width) return
      const day = dayAt(x, w, zoom)
      const lane = laneAt(layout, y)
      latest.current.onSchedule(
        item,
        { startDate: day, dueDate: addDays(day, DROPPED_DAYS - 1), ...(latest.current.lanes === 'phase' && lane ? { phaseId: lane.value } : {}) },
        'unscheduled',
      )
    }
    whenHeld(e.nativeEvent, () => {
      window.addEventListener('pointermove', move, { signal: over.signal })
      window.addEventListener('pointerup', up, { signal: over.signal })
      window.addEventListener('pointercancel', (ev) => { if (ev.pointerId === pointerId) end() }, { signal: over.signal })
      if (pointerType === 'touch') setGhost({ item, x: x0, y: y0 })
    })
  }

  // ── what is drawn ───────────────────────────────────────────────────────────
  const tiles = useMemo(() => tileBars(layout.bars), [layout.bars])
  // the bars that must stay drawn: the one with the focus, the one being moved and the one that is open beside the roadmap
  const keepIds = useMemo(() => [focused, preview?.id, shownBox?.item.id].filter((x): x is string => !!x), [focused, preview?.id, shownBox?.item.id])
  const placeOf = useCallback(
    (b: RoadmapBarBox, p: Preview) => {
      const lane = layout.lanes.find((l) => l.id === p.laneId) ?? null
      const y = lane && lane.id !== b.laneId ? lane.top + LANE_HEAD_PX + (ROW_PX - BAR_PX) / 2 : b.y
      return { ...b, start: p.span.start, end: p.span.end, x: xOf(p.span.start, w, zoom), width: (daysBetween(p.span.start, p.span.end) + 1) * px, y }
    },
    [layout.lanes, w, zoom, px],
  )
  // the tile of the bar being moved, which is the only one redrawn while it moves
  const previewTile = useMemo(() => {
    const b = preview ? layout.bars.find((x) => x.item.id === preview.id) : undefined
    return b ? tileKeyOf(b) : null
  }, [layout.bars, preview])
  // the axis, the lanes' names and the chart behind the bars stay as they are while the chart scrolls (only the bars
  // in view change), so they are made once per layout
  const axisRow = useMemo(
    () => (
      <div className="sticky top-0 z-20 flex border-b border-border bg-sunken" style={{ height: axisPx() }}>
        <div className="sticky left-0 z-30 flex shrink-0 items-center border-r border-border bg-sunken px-3 text-label-sm font-medium" style={{ width: labelPx() }}>
          {t(LANE_KEYS[lanes])}
        </div>
        <div className="relative shrink-0" style={{ width: layout.width }} aria-hidden="true" data-roadmap-axis="">
          {ticks.map((tk) => (
            <span key={tk.date} className={`absolute whitespace-nowrap border-l border-border ps-1.5 text-caption ${tk.major ? 'top-0 font-semibold' : 'bottom-0 text-muted-foreground'}`} style={{ left: tk.x, height: tk.major ? axisPx() : axisPx() / 2 }}>
              {tk.label}
            </span>
          ))}
        </div>
      </div>
    ),
    [t, lanes, layout.width, ticks],
  )
  const notes = useMemo(() => new Map(phases.flatMap((p) => (p.note ? [[p.id, p.note.replaceAll('\n', '; ')] as const] : []))), [phases])
  const datesOfLane = useCallback(({ band }: Pick<RoadmapLane, 'band'>): string | null => {
    if (!band?.start && !band?.end) return null
    const kinds = phaseDayKinds(band.start, band.end, props.today)
    return t('specs.views.roadmap.phaseDates', { from: band.start ? label(band.start, kinds.start) : '…', to: band.end ? label(band.end, kinds.end) : '…' })
  }, [t, label, props.today])
  const laneColumn = useMemo(
    () => (
      <div className="sticky left-0 z-10 shrink-0 border-r border-border bg-background" style={{ width: labelPx(), height: layout.height }}>
        {layout.lanes.map((lane) => (
          <div key={lane.id} className="absolute w-full border-b border-border px-3 py-1.5" style={{ top: lane.top, height: lane.height }} data-roadmap-lane={lane.id}>
            <p tabIndex={-1} className="truncate rounded-sm text-label-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent">{valueName(t, lanes, lane, props.people)}</p>
            {datesOfLane(lane) !== null && <p className="truncate text-caption text-foreground/70" data-phase-dates="">{datesOfLane(lane)}</p>}
            {lanes === 'phase' && notes.has(lane.id) && <p className="truncate text-caption text-foreground/70" data-phase-said="">{notes.get(lane.id)}</p>}
          </div>
        ))}
      </div>
    ),
    [t, lanes, layout.lanes, layout.height, datesOfLane, props.people, notes],
  )
  const backdrop = useMemo(
    () => (
      <>
      {ticks
        .filter((tk) => tk.major)
        .map((tk) => (
          <span key={tk.date} aria-hidden="true" className="absolute top-0 h-full w-px bg-border" style={{ left: tk.x }} />
        ))}
      {layout.lanes.map((lane) => {
        const band = lane.band
        const from = band?.start ?? band?.end
        const to = band?.end ?? band?.start
        const x1 = from ? Math.max(0, xOf(from, w, zoom)) : 0
        const x2 = to ? Math.min(layout.width, xOf(to, w, zoom) + px) : 0
        return (
          <div key={lane.id} aria-hidden="true">
            <span className="absolute left-0 w-full border-b border-border" style={{ top: lane.top + lane.height - 1 }} />
            {band && from && to && x2 > x1 && <span className="absolute rounded-sm bg-accent/10" style={{ left: x1, width: x2 - x1, top: lane.top + 2, height: lane.height - 4 }} data-phase-band={lane.id} />}
          </div>
        )
      })}
      {todayX !== null && (
        <span className="absolute top-0 z-[1] h-full w-0.5 bg-accent-solid" style={{ left: todayX + px / 2 }} data-roadmap-today-line={props.today}>
          <span className="sr-only">{t('specs.views.roadmap.today')}</span>
        </span>
      )}
      </>
    ),
    [t, ticks, layout.lanes, layout.width, w, zoom, px, todayX, props.today],
  )
  const ghostRef = useRef(startGhost)
  ghostRef.current = startGhost
  const unscheduledItems = props.unscheduled?.items
  const unscheduledList = useMemo(
    () => (
      <ul className="flex flex-col gap-1.5">
        {(unscheduledItems ?? []).map((item) => (
          <li
            key={item.id}
            onPointerDown={(e) => ghostRef.current(item, e)}
            className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-label-sm ${item.key === shown ? 'border-accent bg-accent-tint' : 'border-border bg-background'} ${editable && !setInJira(item, 'dueDate') ? 'cursor-grab touch-manipulation [-webkit-touch-callout:none]' : ''}`}
            data-unscheduled={item.key}
          >
            <SheetLink sheet={itemSheet(item.key)} href={workItemPath(orgSlug, projectKeyOf(item.key), item.key)} draggable={false} className="min-w-0 truncate rounded-sm underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
              <span className="font-mono text-foreground/70">{item.key}</span> {item.title}
            </SheetLink>
            {editable && (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setDialog({ item, from: 'unscheduled' })}
                disabled={props.saving.has(item.id)}
                aria-label={t('specs.views.roadmap.scheduleLabel', { key: item.key })}
                className="shrink-0 rounded-sm text-caption underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                data-schedule={item.key}
              >
                {t('specs.views.roadmap.schedule')}
              </button>
            )}
          </li>
        ))}
      </ul>
    ),
    [unscheduledItems, editable, props.saving, t, orgSlug, shown],
  )
  // a bar's words, made once per item and span (bars come and go as the chart scrolls), again in another language
  const barLabel = useMemo(() => {
    const made = new WeakMap<WorkItemListItem, Map<string, string>>()
    return (item: WorkItemListItem, start: string, end: string) => {
      let spans = made.get(item)
      if (!spans) made.set(item, (spans = new Map()))
      const key = `${start}|${end}`
      let words = spans.get(key)
      if (words === undefined) {
        words = t('specs.views.roadmap.barLabel', { key: item.key, title: item.title ?? '', status: item.status ? statusLabel(t, { status: item.status, statusName: item.statusName ?? null }) : '', start, end })
        if (item.fromPast) words += `. ${t('specs.pastWork.mark')}`
        spans.set(key, words)
      }
      return words
    }
  }, [t])
  const hrefOf = useCallback((item: WorkItemListItem) => workItemPath(orgSlug, projectKeyOf(item.key), item.key), [orgSlug])
  const barProps = { editable, saving: props.saving, labelOf: barLabel, placeOf, onPointerDown: onBarPointerDown, onKeyMove, onOpen, refocus, hrefOf, shown: isInChart ? shown : null }
  const height = Math.min(layout.height + axisPx() + 2, 640)
  const unscheduled = props.unscheduled
  const unscheduledEmpty = unscheduled?.complete && unscheduled.items.length === 0
  const showUnscheduled = unscheduled && !unscheduledEmpty
  const unscheduledTotal = unscheduled?.complete ? unscheduled.items.length : (unscheduled?.count ?? null)
  // nobody counts them: what was read so far is not how many there are
  const unscheduledCount =
    unscheduled && (unscheduledTotal === null ? t('specs.views.board.countOver', { count: unscheduled.items.length }) : t('specs.views.board.count', { count: unscheduledTotal }))
  const periodEmpty = !props.loading && layout.bars.length === 0
  const earlier = t('specs.views.roadmap.earlier')
  const later = t('specs.views.roadmap.later')
  const range = t('specs.views.roadmap.range', { from: label(w.from, dayKind([w.from, w.to], props.today)), to: label(w.to, dayKind([w.from, w.to], props.today)) })

  return (
    <div ref={whole} className="min-w-0 rounded-lg border border-border bg-background" data-roadmap="">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-3 sm:px-4" data-roadmap-toolbar="" data-print-hide="">
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
          <div data-specs-segments="compact" className="flex flex-wrap items-center gap-0.5 border border-border bg-sunken" role="group" aria-label={t('specs.views.roadmap.period')}>
            <button type="button" className={`${PERIOD_CONTROL} size-8`} onClick={() => props.onShift(-1)} aria-label={earlier} title={earlier} data-roadmap-earlier="">
              <ChevronLeft aria-hidden="true" className="size-4" />
            </button>
            <button
              type="button"
              className={`${PERIOD_CONTROL} px-2.5`}
              onClick={() => {
                if (todayX === null) props.onShift(0)
                else region.current?.scrollTo({ left: Math.max(0, todayX - Math.max(0, region.current.clientWidth - labelPx()) / 3) })
              }}
              data-roadmap-today=""
            >
              {t('specs.views.roadmap.today')}
            </button>
            <button type="button" className={`${PERIOD_CONTROL} size-8`} onClick={() => props.onShift(1)} aria-label={later} title={later} data-roadmap-later="">
              <ChevronRight aria-hidden="true" className="size-4" />
            </button>
          </div>
          <span className="inline-flex min-w-0 items-center gap-2 text-label-sm font-medium tabular-nums" aria-live="polite" data-roadmap-range={`${w.from}..${w.to}`}>
            <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            {range}
          </span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
          <label className="flex min-w-0 items-center gap-1.5 text-label-sm">
            {t('specs.views.roadmap.zoom')}
            <select value={zoom} onChange={(e) => props.onZoom(e.target.value as Zoom)} className={ROADMAP_SELECT} data-roadmap-zoom="">
              <option value="week">{t('specs.views.roadmap.zoomWeek')}</option>
              <option value="month">{t('specs.views.roadmap.zoomMonth')}</option>
              <option value="quarter">{t('specs.views.roadmap.zoomQuarter')}</option>
            </select>
          </label>
          <label className="flex min-w-0 items-center gap-1.5 text-label-sm">
            {t('specs.views.roadmap.lanes')}
            <select value={lanes} onChange={(e) => props.onLanes(e.target.value as Lanes)} className={ROADMAP_SELECT} data-roadmap-lanes="">
              <option value="phase">{t('specs.views.lanes.phase')}</option>
              <option value="assignee">{t('specs.views.lanes.assignee')}</option>
              <option value="spec">{t('specs.views.lanes.spec')}</option>
            </select>
          </label>
          {props.onManagePhases && (
            <SecondaryButton className="h-9 !px-3 text-label-sm" onClick={props.onManagePhases} data-roadmap-phases="">{t('specs.views.phases.manage')}</SecondaryButton>
          )}
        </div>
      </div>
      <div className="flex min-w-0 flex-col lg:flex-row lg:items-start">
        {/* isolate: the axis and the lanes' names (z-10 to z-30) stay below the page's menus. Not on the region itself:
            there it makes the browser paint the whole roadmap again for each tile that scrolls into view. The region
            keeps a background of its own: without one its layers are see-through, and each frame blends them all */}
        <div className="isolate min-w-0 flex-1">
          {isPrinting && (
            <RoadmapOnPaper
              label={props.label}
              range={range}
              lanes={lanes}
              layout={layout}
              people={props.people}
              dayOf={(date) => label(date, 'date')}
              datesOf={(laneId) => { const lane = laneOfId(laneId); return lane && datesOfLane(lane) }}
            />
          )}
          <div
            ref={region}
            role="region"
            aria-label={props.label}
            tabIndex={0}
            onFocus={(e) => {
              const key = (e.target as HTMLElement).closest('[data-roadmap-bar]')?.getAttribute('data-roadmap-bar')
              setFocused(key ? (items.find((i) => i.key === key)?.id ?? null) : null)
            }}
            data-keeps-place="roadmap"
            className="relative min-w-0 overflow-auto bg-background focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
            style={{ height, maxHeight: '70vh' }}
            data-roadmap-region=""
            data-print-hide=""
          >
            <div className="relative" style={{ width: labelPx() + layout.width }}>
              {axisRow}
              <div className="flex">
                {laneColumn}
                <div ref={canvas} className="relative shrink-0" style={{ width: layout.width, height: layout.height, contain: 'strict' }} data-roadmap-canvas="">
                  {backdrop}
                  <ScrolledBars
                    region={region}
                    measure={measure}
                    initialRect={props.initialRect}
                    tiles={tiles}
                    bars={layout.bars}
                    lines={allLines}
                    width={layout.width}
                    height={layout.height}
                    keepIds={keepIds}
                    preview={preview}
                    previewTile={previewTile}
                    {...barProps}
                  />
                </div>
              </div>
            </div>
          </div>
          {props.cutOff && (
            <p className="border-t border-border px-3 py-2.5 text-label-sm text-muted-foreground sm:px-4" data-roadmap-cut-off="">
              {t('specs.views.roadmap.cutOff', { count: props.items.length })}
            </p>
          )}
          {(periodEmpty || unscheduledEmpty) && (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-border px-3 py-2.5 text-label-sm text-muted-foreground sm:px-4">
              {periodEmpty && <p data-roadmap-empty="">{t('specs.views.roadmap.empty')}</p>}
              {unscheduledEmpty && (
                <p className="ms-auto flex items-baseline gap-2" data-roadmap-unscheduled="" data-unscheduled-empty="">
                  <span className="font-medium text-foreground">{t('specs.views.roadmap.unscheduled')}</span>
                  <span className="tabular-nums" data-unscheduled-count={0}>{unscheduledCount}</span>
                </p>
              )}
            </div>
          )}
        </div>
        {showUnscheduled && (
          <aside className="flex w-full shrink-0 flex-col gap-3 rounded-b-lg border-t border-border bg-sunken p-3 lg:w-64 lg:self-stretch lg:rounded-es-none lg:border-s lg:border-t-0" aria-labelledby={`${id}-unscheduled`} data-roadmap-unscheduled="">
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <h3 id={`${id}-unscheduled`} className="text-label-sm font-semibold">{t('specs.views.roadmap.unscheduled')}</h3>
              <span className="rounded-full bg-background px-2 py-0.5 text-caption text-muted-foreground tabular-nums" data-unscheduled-count={unscheduled.items.length}>{unscheduledCount}</span>
            </div>
            {editable && <p className="text-caption text-muted-foreground">{t('specs.views.roadmap.unscheduledHint')}</p>}
            {/* The place that asks for more moves with the list: below it, a window that shows it would read all of them at once */}
            <div className="max-h-[60vh] overflow-y-auto">
              {unscheduledList}
              {!unscheduled.complete && <MoreCards section={unscheduled} onLoadMore={props.onLoadMoreUnscheduled} />}
            </div>
          </aside>
        )}
      </div>
      {ghost && (
        <div className="pointer-events-none fixed z-modal rounded-md border border-accent bg-background px-2 py-1 text-label-sm shadow-elev-2" style={{ left: ghost.x + 8, top: ghost.y + 8 }} aria-hidden="true" data-unscheduled-ghost="">
          {ghost.item.key}
        </div>
      )}
      {dialog && (
        <DatesDialog
          item={dialog.item}
          phases={phases}
          onClose={() => setDialog(null)}
          onSave={(change) => {
            props.onSchedule(dialog.item, change, dialog.from)
            setDialog(null)
          }}
          editable={editable}
        />
      )}
    </div>
  )
}

/** An item's dates (and phase) typed in: the keyboard's way to schedule an item or change its bar. */
function DatesDialog(props: { item: WorkItemListItem; phases: readonly PhaseInfo[]; editable: boolean; onClose(): void; onSave(change: ScheduleChange): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { item } = props
  const [start, setStart] = useState(item.startDate ?? '')
  const [due, setDue] = useState(item.dueDate ?? '')
  const [phase, setPhase] = useState(item.phaseId ?? NONE)
  const ok = /^\d{4}-\d{2}-\d{2}$/
  // both left empty takes the item off the chart, back to "Unscheduled"
  const valid = (start === '' || ok.test(start)) && (due === '' || ok.test(due)) && (start === '' || due === '' || start <= due)
  const field = 'rounded-md border border-border bg-background px-3 py-1.5 text-label-sm'
  return (
    <SettingsDialog
      title={t('specs.views.roadmap.datesTitle', { key: item.key })}
      name="roadmap-dates"
      onClose={props.onClose}
      onSubmit={() => {
        if (!valid || !props.editable) return
        const phaseId = phase === NONE ? null : phase
        props.onSave({ startDate: start || null, dueDate: due || null, ...(phaseId !== (item.phaseId ?? null) ? { phaseId } : {}) })
      }}
      actions={
        <>
          <SecondaryButton onClick={props.onClose}>{t('specs.views.cancel')}</SecondaryButton>
          {props.editable && <PrimaryButton type="submit" disabled={!valid} data-dates-save="">{t('specs.views.roadmap.saveDates')}</PrimaryButton>}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="break-words text-label-sm">{item.title}</p>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-start`} className="text-label-sm font-medium">{t('specs.workItems.field.startDate')}</label>
            <input id={`${id}-start`} type="date" value={start} onChange={(e) => setStart(e.target.value)} disabled={!props.editable} className={field} data-dates-start="" />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-due`} className="text-label-sm font-medium">{t('specs.workItems.field.dueDate')}</label>
            <input id={`${id}-due`} type="date" value={due} onChange={(e) => setDue(e.target.value)} disabled={!props.editable || setInJira(item, 'dueDate')} className={field} data-dates-due="" />
            <SetInJira item={item} field="dueDate" />
          </div>
        </div>
        {start !== '' && due !== '' && start > due && <p className="text-label-sm text-destructive">{t('specs.views.roadmap.datesOrder')}</p>}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-phase`} className="text-label-sm font-medium">{t('specs.workItems.field.phase')}</label>
          <select id={`${id}-phase`} value={phase} onChange={(e) => setPhase(e.target.value)} disabled={!props.editable || setInJira(item, 'phase')} className={field} data-dates-phase="">
            <option value={NONE}>{t('specs.views.groups.noPhase')}</option>
            {phasesFor(props.phases, item).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <SetInJira item={item} field="phase" />
        </div>
      </div>
    </SettingsDialog>
  )
}

const NO_BARS: readonly RoadmapBarBox[] = []
/** Room (px) around a tile's bars in its box, for a bar's focus ring. */
const TILE_SLACK = 4
/** Tiles added to the chart in one frame while it scrolls (a tile holds a few bars). */
const TILES_PER_FRAME = 3

interface BarTileProps {
  /** The tile (`column:row`) the bars are in, or none for bars drawn one by one. */
  tile?: string
  bars: readonly RoadmapBarBox[]
  /** The bar being dragged or moved with the keys, when it is in this tile. */
  preview: Preview | null
  editable: boolean
  saving: ReadonlySet<string>
  labelOf(item: WorkItemListItem, start: string, end: string): string
  placeOf(bar: RoadmapBarBox, preview: Preview): RoadmapBarBox
  onPointerDown: RoadmapBarProps['onPointerDown']
  onKeyMove: RoadmapBarProps['onKeyMove']
  onOpen: RoadmapBarProps['onOpen']
  refocus: NonNullable<RoadmapBarProps['refocus']>
  /** WRK-1: a bar is a link to its item's page, and `shown` is the key of the one that is open beside the roadmap. */
  hrefOf: ((item: WorkItemListItem) => string) | null
  shown: string | null
}

interface ScrolledBarsProps extends Omit<BarTileProps, 'tile' | 'bars' | 'preview'> {
  region: RefObject<HTMLDivElement | null>
  /** Set to a function that reads the part on screen now (after the chart is scrolled by the page). */
  measure: MutableRefObject<(() => void) | null>
  initialRect?: { width: number; height: number }
  tiles: BarTiles
  bars: readonly RoadmapBarBox[]
  lines: readonly DependencyLine[]
  width: number
  height: number
  keepIds: readonly string[]
  preview: Preview | null
  previewTile: string | null
}

/**
 * The bars and dependency lines near the part of the chart on screen. It follows the scroll itself, so a scroll redraws
 * only this layer, and only when a row or column of tiles comes near (see tileBars); nothing else on the page.
 */
const ScrolledBars = memo(function ScrolledBars({ region, measure, initialRect, tiles, bars, lines, width, height, keepIds, preview, previewTile, ...bar }: ScrolledBarsProps) {
  const [range, setRange] = useState(() => tileRange({ left: 0, top: 0, right: (initialRect?.width ?? 1200) + TILE_W, bottom: (initialRect?.height ?? 600) + TILE_H }))
  // the middle of the part on screen: the tiles nearest it are drawn first
  const centre = useRef({ x: 0, y: 0 })
  const read = useCallback(() => {
    const el = region.current
    if (!el) return
    const w = el.clientWidth - labelPx()
    const h = el.clientHeight - axisPx()
    centre.current = { x: el.scrollLeft + w / 2, y: el.scrollTop + h / 2 }
    // half a tile around the part on screen, so tiles are drawn before they come into view
    const next = tileRange({ left: el.scrollLeft - TILE_W / 2, top: el.scrollTop - TILE_H / 2, right: el.scrollLeft + w + TILE_W / 2, bottom: el.scrollTop + h + TILE_H / 2 })
    setRange((r) => (sameRange(r, next) ? r : next))
  }, [region])
  useBeforePaint(() => {
    measure.current = read
    return () => {
      measure.current = null
    }
  }, [measure, read])
  useEffect(() => {
    const el = region.current
    if (!el) return
    let frame = 0
    const onScroll = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        read()
      })
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    // the part on screen grows without a scroll too: with the lanes that come after the first read, a new phase, a larger
    // window. Its lower lanes would show no bars until somebody scrolled
    const resized = new ResizeObserver(onScroll)
    resized.observe(el)
    read()
    return () => {
      resized.disconnect()
      el.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [region, read])

  const area = useMemo(() => rangeArea(range), [range])
  // the tiles to draw: those near the view, and the ones holding a bar that must stay
  const target = useMemo(() => {
    const keys = tileKeys(tiles, range)
    for (const id of keepIds) {
      const b = bars.find((x) => x.item.id === id)
      const key = b ? tileKeyOf(b) : null
      if (key !== null && !keys.includes(key)) keys.push(key)
    }
    return keys
  }, [tiles, range, keepIds, bars])
  // bars drawn one by one: the wide ones near the view, and a wide one that must stay
  const loose = useMemo(() => {
    const out = visibleBars(tiles.wide, area, 0)
    for (const id of keepIds) {
      const b = tiles.wide.find((x) => x.item.id === id)
      if (b && !out.includes(b)) out.push(b)
    }
    return out
  }, [tiles, area, keepIds])
  const shownLines = useMemo(() => {
    const { left, right, top, bottom } = area
    return lines.filter((x) => Math.max(x.x1, x.x2) >= left && Math.min(x.x1, x.x2) <= right && Math.max(x.y1, x.y2) >= top && Math.min(x.y1, x.y2) <= bottom)
  }, [lines, area])
  return (
    <>
      <DependencyLines lines={shownLines} width={width} height={height} />
      <TileLayer tiles={tiles} target={target} centre={centre} preview={preview} previewTile={previewTile} {...bar} />
      {loose.length > 0 && <BarTile bars={loose} preview={preview} {...bar} />}
    </>
  )
})

interface TileLayerProps extends Omit<BarTileProps, 'tile' | 'bars' | 'preview'> {
  tiles: BarTiles
  /** The tiles to draw. */
  target: readonly string[]
  /** The middle of the part on screen. */
  centre: { readonly current: { x: number; y: number } }
  preview: Preview | null
  previewTile: string | null
}

/**
 * The tiles drawn: new ones come a few per frame, nearest the middle of the view first, so no frame draws a whole row
 * of tiles; a new layout (another window, zoom, lanes or items) draws its tiles at once. Its own state, so adding a
 * tile redraws only this layer.
 */
const TileLayer = memo(function TileLayer({ tiles, target, centre, preview, previewTile, ...bar }: TileLayerProps) {
  const [drawn, setDrawn] = useState(() => ({ tiles, keys: target }))
  const keys = drawn.tiles === tiles ? drawn.keys : target
  useEffect(() => {
    if (drawn.tiles !== tiles) {
      setDrawn({ tiles, keys: target })
      return
    }
    const want = new Set(target)
    const have = new Set(drawn.keys)
    const missing = target.filter((k) => !have.has(k))
    if (missing.length === 0 && drawn.keys.every((k) => want.has(k))) return
    const step = requestAnimationFrame(() => {
      const { x, y } = centre.current
      const far = (k: string) => {
        const [c, r] = k.split(':').map(Number) as [number, number]
        return Math.abs((c + 0.5) * TILE_W - x) + Math.abs((r + 0.5) * TILE_H - y)
      }
      // new tiles first; the ones left behind go a few at a time once nothing is missing
      if (missing.length > 0) {
        const add = missing.sort((a, b) => far(a) - far(b)).slice(0, TILES_PER_FRAME)
        setDrawn({ tiles, keys: [...drawn.keys, ...add] })
        return
      }
      const gone = new Set(drawn.keys.filter((k) => !want.has(k)).sort((a, b) => far(b) - far(a)).slice(0, 2 * TILES_PER_FRAME))
      setDrawn({ tiles, keys: drawn.keys.filter((k) => !gone.has(k)) })
    })
    return () => cancelAnimationFrame(step)
  }, [tiles, target, drawn, centre])
  return (
    <>
      {keys.map((key) => (
        <BarTile key={key} tile={key} bars={tiles.tiles.get(key) ?? NO_BARS} preview={previewTile === key ? preview : null} {...bar} />
      ))}
    </>
  )
})

/** The bars of one tile: a tile that stays in view is not redrawn while the chart scrolls. */
const BarTile = memo(function BarTile(props: BarTileProps) {
  const [c, r] = props.tile ? (props.tile.split(':').map(Number) as [number, number]) : [0, 0]
  // a tile's box has room around its bars for a focus ring
  const left = props.tile ? c * TILE_W - TILE_SLACK : 0
  const top = props.tile ? r * TILE_H - TILE_SLACK : 0
  const bars = props.bars.map((b) => {
    const p = props.preview && props.preview.id === b.item.id ? props.placeOf(b, props.preview) : b
    return roadmapBar({
      item: b.item,
      start: p.start,
      end: p.end,
      x: p.x - left,
      y: p.y - top,
      width: p.width,
      label: props.labelOf(b.item, p.start, p.end),
      editable: props.editable,
      saving: props.saving.has(b.item.id),
      moving: p !== b,
      onPointerDown: props.onPointerDown,
      onKeyMove: props.onKeyMove,
      onOpen: props.onOpen,
      refocus: props.refocus,
      ...(props.hrefOf ? { href: props.hrefOf(b.item), isShown: b.item.key === props.shown } : {}),
    })
  })
  if (!props.tile) return <>{bars}</>
  // a tile is a box of its own for the browser (its bars, at most a tile wide, may reach into the next one): a new
  // tile is laid out and painted without the others; while a bar of it is dragged it may be drawn outside it. The box
  // is twice a tile wide, so the next tile's box lies over the end of this one's bars: the boxes take no pointer, only
  // the bars do (RoadmapBar), or a press on a bar's end would land on the next tile
  return (
    <div
      className="pointer-events-none absolute"
      style={{ left, top, width: 2 * TILE_W + 2 * TILE_SLACK, height: TILE_H + BAR_PX + 2 * TILE_SLACK, contain: props.preview ? 'size layout style' : 'strict' }}
      data-roadmap-tile={props.tile}
    >
      {bars}
    </div>
  )
})
