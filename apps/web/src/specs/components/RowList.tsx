/**
 * A list of rows of one line (UIK-4): one Tab stop, the arrow keys inside, choosing, a menu for each row, and only the rows in view
 * are drawn when there are many. `ListRow` draws a row; `rowOf` says what stands in it.
 *
 * With the keyboard: up and down, Page Up and Page Down, Home and End go from row to row, left and right between the name and the menu.
 * Enter opens. Space chooses, with Shift all between; Escape lets go of what is chosen. The key for menus, or the right button, opens
 * the menu of the row.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { usePrinting } from '../../printing'
import { eachRow, withRow } from '../views/model/grid-nav'
import { clickRow } from '../views/model/selection'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { hasMenu, ListRow, type RowAction, type RowStop, type RowWords } from './ListRow'

/** A longer list draws only the rows in view. */
export const ROWS_DRAWN_AT_ONCE = 200
const [ROW_HEIGHT, ROW_HEIGHT_TOUCH] = [32, 44]
const PAGE_OF_ROWS = 10
const NONE: ReadonlySet<string> = new Set()
const FINGER = '(pointer: coarse)'

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

export interface RowListProps<T> {
  items: readonly T[]
  rowOf(item: T): RowWords
  /** The name of the list, or the id of the heading that names it. */
  label?: string
  labelledBy?: string
  /** What is chosen, by the ids of the rows. Without it nothing can be chosen. */
  chosen?: ReadonlySet<string>
  onChosen?(chosen: ReadonlySet<string>): void
  /** What a refused action of a row says. */
  problemOf?(error: unknown): SpecsProblem
  className?: string
}

/** What scrolls the list: the nearest element around it that does. */
function scrollerOf(element: HTMLElement | null): HTMLElement | null {
  for (let box = element?.parentElement; box; box = box.parentElement) if (/auto|scroll/.test(getComputedStyle(box).overflowY)) return box
  return document.scrollingElement as HTMLElement | null
}

/** Where a key takes the focus from row `at` of `count`; null when the list does not move with it. */
export function nextRow(key: string, at: number, count: number): number | null {
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + PAGE_OF_ROWS, PageUp: at - PAGE_OF_ROWS, Home: 0, End: count - 1 }[key]
  return to === undefined ? null : Math.max(0, Math.min(to, count - 1))
}

export function RowList<T>({ items, rowOf, label, labelledBy, chosen, onChosen, problemOf = specsProblem, className = '' }: RowListProps<T>) {
  const { t } = useTranslation()
  const list = useRef<HTMLUListElement>(null)
  const rows = useMemo(() => items.map(rowOf), [items, rowOf])
  const order = useMemo(() => rows.map((row) => row.id), [rows])
  const latest = useRef({ rows, order, chosen, onChosen, problemOf })
  latest.current = { rows, order, chosen, onChosen, problemOf }

  // --- The Tab stop ------------------------------------------------------------------------------------------------------------------------

  const [active, setActive] = useState<{ id: string | null; index: number; stop: RowStop }>({ id: null, index: 0, stop: 'name' })
  const found = active.id === null ? -1 : order.indexOf(active.id)
  // The row is gone: the one that took its place has the Tab stop
  const at = found !== -1 ? found : Math.max(0, Math.min(active.index, rows.length - 1))
  const stop: RowStop = active.stop === 'menu' && rows[at] && hasMenu(rows[at]) ? 'menu' : 'name'
  const wantsFocus = useRef(false)
  const wasInside = useRef(false)
  // A dialog that closes gives the focus back while React changes the page, and React tells nobody of a focus that moves then
  useEffect(() => {
    const box = list.current
    const cameIn = () => {
      wasInside.current = true
    }
    box?.addEventListener('focusin', cameIn)
    return () => box?.removeEventListener('focusin', cameIn)
  }, [])
  const focusStop = useCallback(() => list.current?.querySelector<HTMLElement>('[data-row-stop][tabindex="0"]')?.focus(), [])
  useBeforePaint(() => {
    if (!wantsFocus.current) return
    wantsFocus.current = false
    focusStop()
  }, [active, focusStop])
  // Somebody else took the row away, perhaps with its menu open: the focus stays in the list
  useEffect(() => {
    if (active.id === null || found !== -1) return
    setActive({ id: order[at] ?? null, index: at, stop: 'name' })
    if (wasInside.current && isFocusLost()) wantsFocus.current = true
  }, [active.id, found, at, order])

  const go = (index: number, next: RowStop) => {
    wantsFocus.current = true
    setActive({ id: order[index] ?? null, index, stop: next })
  }
  const rowAt = (target: EventTarget): number => Number((target as Element).closest<HTMLElement>('[data-row-index]')?.dataset.rowIndex ?? -1)
  const onFocus = (event: FocusEvent<HTMLUListElement>) => {
    const index = rowAt(event.target)
    if (index < 0 || !event.currentTarget.contains(event.target)) return
    const next = (event.target as HTMLElement).dataset.rowStop as RowStop | undefined
    if (index !== at || (next ?? stop) !== stop) setActive({ id: order[index]!, index, stop: next ?? 'name' })
    else if (active.id === null) setActive({ id: order[index]!, index, stop })
  }
  const onBlur = (event: FocusEvent<HTMLUListElement>) => {
    // Without a new place the focus is lost, or in another window
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) wasInside.current = event.relatedTarget.closest('[data-row-actions]') !== null
  }

  // --- Choosing ----------------------------------------------------------------------------------------------------------------------------

  const anchor = useRef<string | null>(null)
  const [said, setSaid] = useState('')
  const tell = useCallback((next: ReadonlySet<string>) => {
    const { order, onChosen } = latest.current
    const count = order.filter((id) => next.has(id)).length
    setSaid(count === 0 ? t('specs.rows.noneChosen') : t('specs.rows.chosen', { count }))
    onChosen?.(next)
  }, [t])
  const choose = useCallback((id: string, isRange: boolean) => {
    const { chosen, order } = latest.current
    if (!chosen) return
    const next = clickRow({ ids: chosen, anchor: anchor.current }, id, order, isRange)
    anchor.current = next.anchor
    tell(next.ids)
  }, [tell])

  /** Before the button of a menu sees the key: the arrow down goes to the next row there too. */
  const onKeyDownCapture = (event: KeyboardEvent<HTMLUListElement>) => {
    // Keys of an open menu come here too, although it is drawn elsewhere
    if (event.altKey || event.ctrlKey || event.metaKey || !event.currentTarget.contains(event.target as Node)) return
    const take = () => {
      event.preventDefault()
      event.stopPropagation()
    }
    const isBack = getComputedStyle(event.currentTarget).direction === 'rtl'
    if (event.key === 'Escape') {
      if (!chosen || !order.some((id) => chosen.has(id))) return
      take()
      anchor.current = null
      return tell(new Set([...chosen].filter((id) => !order.includes(id))))
    }
    const row = rows[at]
    if (!row) return
    if (event.key === ' ') {
      // On the button of the menu it opens the menu
      if (!chosen || stop === 'menu') return
      take()
      return choose(row.id, event.shiftKey)
    }
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      take()
      const next = (event.key === 'ArrowRight') !== isBack ? 'menu' : 'name'
      if (next !== stop && (next === 'name' || hasMenu(row))) go(at, next)
      return
    }
    const next = nextRow(event.key, at, rows.length)
    if (next === null) return
    take()
    if (next !== at) go(next, stop)
  }

  // --- Actions -----------------------------------------------------------------------------------------------------------------------------

  const running = useRef(new Set<string>())
  const isOpen = useRef(true)
  useEffect(() => {
    isOpen.current = true
    return () => {
      isOpen.current = false
    }
  }, [])
  const [busy, setBusy] = useState<ReadonlySet<string>>(NONE)
  const [refused, setRefused] = useState<{ id: string; problem: SpecsProblem } | null>(null)
  const run = useCallback(async ({ id }: RowWords, action: RowAction) => {
    if (!action.run || running.current.has(id)) return
    setRefused(null)
    running.current.add(id)
    try {
      const answer = action.run()
      if (!answer) return
      setBusy(new Set(running.current))
      await answer
    } catch (error) {
      if (isOpen.current) setRefused({ id, problem: latest.current.problemOf(error) })
    } finally {
      running.current.delete(id)
      if (isOpen.current) setBusy((now) => (now.has(id) ? new Set(running.current) : now))
    }
  }, [])

  // --- What is drawn -----------------------------------------------------------------------------------------------------------------------

  const isLong = rows.length > ROWS_DRAWN_AT_ONCE
  const isPrinting = usePrinting()
  const [margin, setMargin] = useState(0)
  const rowHeight = isLong && window.matchMedia(FINGER).matches ? ROW_HEIGHT_TOUCH : ROW_HEIGHT
  const window_ = useVirtualizer<HTMLElement, HTMLLIElement>({
    count: rows.length,
    enabled: isLong,
    getScrollElement: () => scrollerOf(list.current),
    estimateSize: () => rowHeight,
    getItemKey: (index) => order[index]!,
    overscan: 14,
    scrollMargin: margin,
    // The row with the Tab stop is drawn also when it is out of sight, so that Tab finds the list
    rangeExtractor: useCallback((range: Range) => (isPrinting ? eachRow(rows.length) : withRow(defaultRangeExtractor(range), at)), [isPrinting, rows.length, at]),
  })
  // The list does not begin where its page does, and what stands above it can grow
  useBeforePaint(() => {
    const [box, scroller] = [list.current, isLong ? scrollerOf(list.current) : null]
    if (!box || !scroller) return
    const top = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top
    const next = Math.round(box.getBoundingClientRect().top - top + scroller.scrollTop)
    if (Math.abs(next - margin) > 1) setMargin(next)
  })

  const isChoosing = chosen !== undefined && order.some((id) => chosen.has(id))
  const drawn = (index: number) => {
    const row = rows[index]!
    return (
      <ListRow
        row={row}
        isChosen={chosen?.has(row.id)}
        isChoosing={isChoosing}
        isBusy={busy.has(row.id)}
        problem={refused?.id === row.id ? refused.problem : null}
        stop={index === at ? stop : null}
        onChoose={choose}
        onRun={run}
      />
    )
  }
  return (
    <div className={`@container min-w-0 ${className}`} data-row-list={rows.length}>
      <ul
        ref={list}
        role="list"
        aria-label={label}
        aria-labelledby={labelledBy}
        className={isLong ? 'relative' : undefined}
        style={isLong ? { height: window_.getTotalSize() } : undefined}
        onKeyDownCapture={onKeyDownCapture}
        onFocus={onFocus}
        onBlur={onBlur}
      >
        {isLong
          ? window_.getVirtualItems().map(({ index, key, start }) => (
              <li key={key} ref={window_.measureElement} data-index={index} data-row-index={index} data-row={rows[index]!.id} aria-setsize={rows.length} aria-posinset={index + 1} className="absolute inset-x-0 top-0" style={{ transform: `translateY(${start - margin}px)` }}>
                {drawn(index)}
              </li>
            ))
          : rows.map((row, index) => <li key={row.id} data-row-index={index} data-row={row.id}>{drawn(index)}</li>)}
      </ul>
      {chosen !== undefined && <p role="status" className="sr-only" data-rows-said="">{said}</p>}
    </div>
  )
}
