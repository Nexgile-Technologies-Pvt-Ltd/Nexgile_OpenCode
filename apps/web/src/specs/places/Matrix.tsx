/**
 * RPL-7: the matrix: the features as rows, the places as columns in their groups, and in each cell the state in a word with
 * its sign and colour. Only the rows and columns in view are in the page, so 1,000 features in 300 places are as quick as
 * ten.
 *
 * It is a grid: one stop for the Tab key, and the arrow keys go from cell to cell, over the names of the places and features
 * too (`moved`). For somebody who may change the states, Shift with an arrow key, a drag, or a click with Shift chooses a
 * block of cells; Space the cell, Shift+Space the row, Ctrl+Space the column, Ctrl+A everything shown, and Enter opens the
 * form for what is chosen.
 */
import { latinOf } from '@nexgile/ui/letter-key'
import { useCallback, useEffect, useRef, type CSSProperties, type FocusEvent, type KeyboardEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual'
import { Ban, Check, CheckCheck, FlaskConical, X } from 'lucide-react'
import type { PlaceState } from '@nexgile/platform-client'
import type { PlaceCell } from '@nexgile/spec-model/places'
import { formatNumber } from '../../format'
import { usePrinting } from '../../printing'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { eachRow } from '../views/model/grid-nav'
import { cellAt, cellWords, clampAt, everything, inside, moved, STATE_KEYS, wholeColumns, wholeRow, type At, type Block, type Column, type Matrix as MatrixData, type Size } from './model'

const ROW = 44
const COLUMN = 116
const GROUPS = 28
/** The name of a group may take the width of its places; more than that of three would hide where it is when the table moves. */
const label = (places: number) => Math.min(places, 3) * COLUMN - 4
const NAMES = 60

const LOOK = {
  not_yet: { icon: null, look: 'text-foreground/70' },
  pilot: { icon: FlaskConical, look: 'bg-info-tint' },
  live: { icon: Check, look: 'bg-accent-tint font-medium text-accent' },
  off: { icon: X, look: 'bg-foreground/[0.06]' },
  not_planned: { icon: Ban, look: 'text-foreground/70' },
} as const satisfies Record<PlaceState, unknown>

/** A state by its word and its sign, never by colour alone. */
export function StateSign({ state }: { state: PlaceState }) {
  const { t } = useTranslation()
  const { icon: Icon } = LOOK[state]
  return (
    <>
      {Icon && <Icon aria-hidden="true" className="size-3.5 shrink-0" />}
      <span className="truncate">{t(STATE_KEYS[state])}</span>
    </>
  )
}
export const stateLook = (state: PlaceState): string => LOOK[state].look

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent'
const HEAD = 'var(--places-head)'
const id = (at: At) => `${at.row}:${at.column}`
/** The rows or columns in view, and the one with the grid's Tab stop, which is always there. */
const withStop = (range: Range, stop: number) => {
  const list = defaultRangeExtractor(range)
  return stop < 0 || stop >= range.count || list.includes(stop) ? list : [...list, stop].sort((a, b) => a - b)
}

export interface MatrixProps {
  matrix: MatrixData
  /** Runs of columns with the same group; one without a name means that no place has a group. */
  groups: ReadonlyArray<{ name: string | null; from: number; count: number }>
  /** Of all features and places, also those the filters leave out: what the counts are of. */
  totals: { features: number; places: number }
  mayEdit: boolean
  at: At
  block: Block | null
  nameOf(column: Column): string
  hrefOf(feature: string): string
  day(ymd: string): string
  onMove(at: At): void
  onChoose(block: Block | null): void
  /** Opens the form for the block, or for the one cell. */
  onOpen(block: Block): void
  /** For the tests, where nothing has a size. */
  initialRect?: { width: number; height: number }
}

export function Matrix({ matrix, groups, totals, mayEdit, at: wanted, block, nameOf, hrefOf, day, onMove, onChoose, onOpen, initialRect }: MatrixProps) {
  const { t } = useTranslation()
  const region = useRef<HTMLDivElement>(null)
  const { rows, columns } = matrix
  const grouped = groups.some((g) => g.name !== null)
  const size: Size = { rows: rows.length, columns: columns.length, groups: grouped }
  // rows or columns that went away do not take the grid's one Tab stop with them
  const at = clampAt(wanted, size)
  const head = (grouped ? GROUPS : 0) + NAMES
  const before = grouped ? 2 : 1

  const isPrinting = usePrinting()
  const down = useVirtualizer({
    count: rows.length,
    getScrollElement: () => region.current,
    estimateSize: () => ROW,
    overscan: 8,
    rangeExtractor: useCallback((range: Range) => (isPrinting ? eachRow(rows.length) : withStop(range, at.row)), [at.row, isPrinting, rows.length]),
    ...(initialRect ? { initialRect } : {}),
  })
  const across = useVirtualizer({
    horizontal: true,
    count: columns.length,
    getScrollElement: () => region.current,
    estimateSize: () => COLUMN,
    overscan: 3,
    rangeExtractor: useCallback((range: Range) => (isPrinting ? eachRow(columns.length) : withStop(range, at.column)), [at.column, columns.length, isPrinting]),
    ...(initialRect ? { initialRect } : {}),
  })

  const move = useRef(false)
  const stop = id(at)
  useEffect(() => {
    if (!move.current) return
    move.current = false
    region.current?.querySelector<HTMLElement>(`[data-at="${stop}"]`)?.focus()
  }, [stop])

  /** What the header at this place stands for: a row, a column, a group's columns, or everything. */
  function headed(to: At): Block | null {
    if (to.row >= 0 && to.column >= 0) return null
    if (to.row >= 0) return wholeRow(to.row, size)
    if (to.column < 0) return everything(size)
    const group = to.row === -2 ? groups.find((g) => to.column >= g.from && to.column < g.from + g.count) : undefined
    return wholeColumns(group?.from ?? to.column, group ? group.from + group.count - 1 : to.column, size)
  }
  const same = (a: Block, b: Block | null) => b !== null && id(a.from) === id(b.from) && id(a.to) === id(b.to)
  const chooseHead = (to: At) => {
    const wide = headed(to)
    if (!wide || !mayEdit) return
    onMove(to)
    if (same(wide, block)) onOpen(wide)
    else onChoose(wide)
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.altKey || !(event.target instanceof HTMLElement) || !event.target.matches('[data-at]')) return
    const ctrl = event.ctrlKey || event.metaKey
    const inCells = at.row >= 0 && at.column >= 0
    const next = moved(at, event.key, ctrl, size, groups)
    if (next) {
      event.preventDefault()
      const extends_ = event.shiftKey && mayEdit && inCells
      const to = extends_ ? { row: Math.max(0, next.row), column: Math.max(0, next.column) } : next
      if (extends_) onChoose({ from: block && id(block.to) === id(at) ? block.from : at, to })
      if (id(to) === id(at)) return
      move.current = true
      onMove(to)
      return
    }
    if (!mayEdit) return
    if (latinOf(event) === 'a' && ctrl) {
      event.preventDefault()
      onChoose(everything(size))
    } else if (event.key === ' ') {
      event.preventDefault()
      const one = headed(at)
      if (ctrl && at.column >= 0) onChoose(wholeColumns(at.column, at.column, size))
      else if (event.shiftKey && at.row >= 0) onChoose(wholeRow(at.row, size))
      else if (one) chooseHead(at)
      else onChoose({ from: at, to: at })
    } else if (event.key === 'Enter' && inCells) {
      event.preventDefault()
      onOpen(block && inside(block, at) ? block : { from: at, to: at })
    } else if (event.key === 'Enter' && at.row < 0) {
      event.preventDefault()
      chooseHead(at)
    } else if (event.key === 'Escape' && block) {
      event.preventDefault()
      onChoose(null)
    }
  }
  const atOf = (target: EventTarget | null): At | null => {
    const [row, column] = (target instanceof Element ? (target.closest<HTMLElement>('[data-at]')?.dataset.at ?? '') : '').split(':').map(Number)
    return row === undefined || column === undefined || Number.isNaN(row) ? null : { row, column }
  }
  const dragging = useRef(false)
  useEffect(() => {
    const up = () => {
      dragging.current = false
    }
    window.addEventListener('pointerup', up)
    return () => window.removeEventListener('pointerup', up)
  }, [])
  const pressCell = (to: At, more: boolean) => {
    onMove(to)
    onChoose({ from: more && block ? block.from : to, to })
  }
  const pointer = mayEdit
    ? {
        onPointerDown: (event: PointerEvent) => {
          const to = atOf(event.target)
          if (!to || to.row < 0 || to.column < 0 || event.button !== 0 || event.pointerType !== 'mouse') return
          dragging.current = true
          pressCell(to, event.shiftKey)
        },
        onPointerOver: (event: PointerEvent) => {
          const to = dragging.current ? atOf(event.target) : null
          if (to && to.row >= 0 && to.column >= 0 && block && id(to) !== id(block.to)) onChoose({ from: block.from, to })
        },
        // a finger or a pen scrolls the grid, and chooses a cell with a tap
        onClick: (event: { target: EventTarget; nativeEvent: MouseEvent }) => {
          const to = atOf(event.target)
          if (to && to.row >= 0 && to.column >= 0 && (event.nativeEvent as globalThis.PointerEvent).pointerType !== 'mouse') pressCell(to, false)
        },
        onDoubleClick: (event: { target: EventTarget }) => {
          const to = atOf(event.target)
          if (to && to.row >= 0 && to.column >= 0) onOpen({ from: to, to })
        },
      }
    : {}

  const cell = (to: At) => ({
    tabIndex: id(to) === stop ? 0 : -1,
    onFocus: (_: FocusEvent) => {
      if (id(to) !== stop) onMove(to)
    },
    'data-at': id(to),
  })
  const left = (n: number): CSSProperties => ({ position: 'absolute', top: 0, left: `calc(${HEAD} + ${n * COLUMN}px)` })
  const wide = `calc(${HEAD} + ${columns.length * COLUMN}px)`
  const shown = across.getVirtualItems()
  const [first, last] = [shown[0]?.index ?? 0, shown.at(-1)?.index ?? 0]
  const corner = 'sticky left-0 z-10 border-r border-border bg-background'
  const chosenColumn = (n: number) => block !== null && inside(block, { row: Math.min(block.from.row, block.to.row), column: n })

  return (
    <div className="@container min-w-0">
      <div
        ref={region}
        data-keeps-place="places"
        role="grid"
        // One cell takes the Tab key; without this Firefox stops at the box that scrolls, too
        tabIndex={-1}
        aria-label={t('specs.places.matrix.label')}
        aria-rowcount={rows.length + before}
        aria-colcount={columns.length + 1}
        aria-multiselectable={mayEdit || undefined}
        className="relative max-h-[70vh] min-h-40 overflow-auto rounded-md border border-border outline-none"
        style={{ '--places-head': 'clamp(8rem, 38cqi, 17rem)', scrollPaddingLeft: HEAD, scrollPaddingTop: head } as CSSProperties}
        onKeyDown={onKeyDown}
        {...pointer}
        data-places-matrix={`${rows.length}x${columns.length}`}
      >
        <div role="rowgroup" className="sticky top-0 z-20 bg-background" style={{ width: wide }}>
          {grouped && (
            <div role="row" aria-rowindex={1} className="relative border-b border-border" style={{ height: GROUPS }}>
              <div role="columnheader" aria-colindex={1} className={`${corner} flex h-full items-center px-3 text-label-sm text-foreground/70 ${FOCUS}`} style={{ width: HEAD }} {...cell({ row: -2, column: -1 })}>{t('specs.places.group.label')}</div>
              {groups.map((g) => {
                if (g.from > last || g.from + g.count - 1 < first) return null
                const name = g.name ?? t('specs.places.group.none')
                const to = { row: -2, column: g.from }
                const here = at.row === -2 && at.column >= g.from && at.column < g.from + g.count
                return (
                  <div key={g.from} role="columnheader" aria-colindex={g.from + 2} aria-colspan={g.count} className="h-full border-l border-border" style={{ ...left(g.from), width: g.count * COLUMN }}>
                    {mayEdit ? (
                      <button type="button" {...cell(to)} tabIndex={here ? 0 : -1} className={`sticky truncate rounded-sm px-2 py-1 text-left text-label-sm font-semibold hover:bg-foreground/5 ${FOCUS}`} style={{ left: HEAD, maxWidth: label(g.count) }} aria-label={t('specs.places.matrix.chooseGroup', { group: name })} onClick={() => chooseHead(to)} data-places-group={g.count}>
                        <span {...nameProps(name, 100)} />
                      </button>
                    ) : (
                      <span {...cell(to)} tabIndex={here ? 0 : -1} className={`sticky inline-block truncate px-2 py-1 text-label-sm font-semibold ${FOCUS}`} style={{ left: HEAD, maxWidth: label(g.count) }} data-places-group={g.count}><span {...nameProps(name, 100)} /></span>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          <div role="row" aria-rowindex={before} className="relative border-b border-border" style={{ height: NAMES }}>
            <div role="columnheader" aria-colindex={1} className={`${corner} flex h-full items-end px-3 py-1.5 text-label-sm font-semibold ${FOCUS}`} style={{ width: HEAD }} {...cell({ row: -1, column: -1 })}>{t('specs.places.feature')}</div>
            {shown.map((v) => {
              const column = columns[v.index]!
              const name = nameOf(column)
              const to = { row: -1, column: v.index }
              const words = (
                <>
                  <span className="line-clamp-2 font-medium wrap-anywhere"><span {...nameProps(name, 200)} /></span>
                  <span className="truncate text-foreground/70">{t('specs.places.matrix.liveHere', { live: formatNumber(column.live), all: formatNumber(totals.features) })}</span>
                </>
              )
              const look = `flex h-full w-full min-w-0 flex-col justify-end px-2 py-1 text-left text-caption ${FOCUS}`
              return (
                <div key={column.place.id} role="columnheader" aria-colindex={v.index + 2} className={`h-full border-l border-border ${chosenColumn(v.index) ? 'bg-accent/10' : ''}`} style={{ ...left(v.index), width: COLUMN }} data-places-column={column.place.id}>
                  {mayEdit ? <button type="button" {...cell(to)} className={`${look} hover:bg-foreground/5`} title={t('specs.places.matrix.chooseColumn', { place: name })} onClick={() => chooseHead(to)}>{words}</button> : <div {...cell(to)} className={look} title={name}>{words}</div>}
                </div>
              )
            })}
          </div>
        </div>
        <div role="rowgroup" className="relative" style={{ height: down.getTotalSize(), width: wide }}>
          {down.getVirtualItems().map((v) => {
            const row = rows[v.index]!
            const title = row.feature.title
            const chosen = block !== null && inside(block, { row: v.index, column: Math.min(block.from.column, block.to.column) })
            return (
              <div key={row.feature.id} role="row" aria-rowindex={v.index + before + 1} className="absolute left-0 top-0 border-b border-border" style={{ height: ROW, width: wide, transform: `translateY(${v.start}px)` }} data-places-feature={row.feature.name}>
                <div role="rowheader" aria-colindex={1} className={`${corner} flex h-full min-w-0 items-center gap-1 pr-2 ${mayEdit ? 'pl-1.5' : 'pl-3'}`} style={{ width: HEAD }}>
                  {chosen && <span aria-hidden="true" className="absolute inset-0 bg-accent/10" />}
                  {mayEdit && (
                    <button type="button" tabIndex={-1} className="relative grid size-6 shrink-0 place-items-center rounded-sm text-foreground/70 hover:bg-foreground/5 hover:text-accent" title={t('specs.places.matrix.chooseRow', { feature: title })} aria-label={t('specs.places.matrix.chooseRow', { feature: title })} onClick={() => { onMove({ row: v.index, column: -1 }); onChoose(wholeRow(v.index, size)) }} data-places-choose-row="">
                      <CheckCheck aria-hidden="true" className="size-3.5" />
                    </button>
                  )}
                  <span className="relative flex min-w-0 flex-1 flex-col text-label-sm" style={{ paddingInlineStart: `${Math.min(row.feature.level - 1, 3) * 0.5}rem` }}>
                    <ShellLink href={hrefOf(row.feature.name)} className={`truncate rounded-sm font-medium underline-offset-2 hover:text-accent hover:underline ${FOCUS}`} title={title} {...cell({ row: v.index, column: -1 })}><span {...nameProps(title, 200)} /></ShellLink>
                    <span className="truncate text-caption text-foreground/70" data-places-live={row.live}>{t('specs.places.matrix.liveIn', { live: formatNumber(row.live), all: formatNumber(totals.places) })}</span>
                  </span>
                </div>
                {shown.map((c) => {
                  const column = columns[c.index]!
                  const to = { row: v.index, column: c.index }
                  const now: PlaceCell = cellAt(row, column)
                  const inBlock = block !== null && inside(block, to)
                  const words = cellWords(now, t, day)
                  return (
                    <div
                      key={column.place.id}
                      role="gridcell"
                      aria-colindex={c.index + 2}
                      aria-selected={mayEdit ? inBlock : undefined}
                      aria-label={t('specs.places.matrix.cell', { feature: title, place: nameOf(column), state: words })}
                      title={words}
                      className={`flex h-full min-w-0 items-center gap-1 border-l border-border px-2 text-caption ${stateLook(now.state)} ${mayEdit ? 'cursor-pointer select-none' : ''} ${FOCUS}`}
                      style={{ ...left(c.index), width: COLUMN }}
                      {...cell(to)}
                      data-state={now.state}
                    >
                      {inBlock && <span aria-hidden="true" className="absolute inset-0 border border-accent bg-accent/20" />}
                      <StateSign state={now.state} />
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
