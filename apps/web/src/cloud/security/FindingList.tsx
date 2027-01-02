/**
 * The findings as a list (SCN-1): one Tab stop, the arrow keys inside, and only the rows in view are drawn, because an organisation can have ten
 * thousand. The next ones are read before the end of the list comes into view.
 *
 * With the keyboard: up and down, Page Up and Page Down, Home and End go from row to row. Enter opens a finding, Space chooses it, with Shift all
 * between, and Tab goes to the button of the row.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual'
import { written } from '@nexgile/agent-spec/signs'
import type { CodeFindingRow } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useWhole } from '../../printing'
import { ShellLink } from '../../shell/ShellLink'
import { useListInPage } from '../../specs/components/long-list'
import { eachRow } from '../../specs/views/model/grid-nav'
import { SeverityMark, StateMark } from './parts'
import { canRepair } from './RepairDialog'
import { countedWords, cweWords, foundByWords, placeWords } from './words'

const ROW_HEIGHT = 72
/** The next page is asked for so many rows before the last one that is there. */
const AHEAD = 60
const PAGE_OF_ROWS = 10

export const COLUMNS = 'md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,9rem)_minmax(0,11rem)_4.75rem] xl:grid-cols-[minmax(0,1fr)_minmax(0,9rem)_minmax(0,13rem)_4.75rem] md:gap-x-4'

/** Where a key takes the focus from row `at` of `count`; null when the list does not move with it. */
export function nextRow(key: string, at: number, count: number): number | null {
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + PAGE_OF_ROWS, PageUp: at - PAGE_OF_ROWS, Home: 0, End: count - 1 }[key]
  return to === undefined ? null : Math.max(0, Math.min(to, count - 1))
}

/** What is chosen after a press on `id`; with Shift all between it and the one before. */
export function chosenAfter(order: readonly string[], chosen: ReadonlySet<string>, id: string, from: string | null, max: number): ReadonlySet<string> {
  const next = new Set(chosen)
  const [a, b] = [from === null ? -1 : order.indexOf(from), order.indexOf(id)]
  if (a !== -1 && b !== -1) for (const one of order.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(one)
  else if (!next.delete(id)) next.add(id)
  return new Set([...next].slice(0, max))
}

interface RowProps {
  row: CodeFindingRow
  href: string
  index: number
  isOpen: boolean
  isStop: boolean
  isChosen: boolean
  mayChoose: boolean
  mayRepair: boolean
  onPick(id: string, isRange: boolean): void
  onRepair(id: string): void
}

const Row = memo(function Row({ row, href, index, isOpen, isStop, isChosen, mayChoose, mayRepair, onPick, onRepair }: RowProps) {
  const { t } = useTranslation()
  const place = placeWords(row)
  // one rule finds the same at many places, and a list of the controls says only their names
  const where = `finding-${row.id}-where`
  return (
    <div className={`relative flex min-w-0 gap-3 border-b border-border px-3 py-2.5 sm:px-4 ${isOpen ? 'bg-fill-selected' : 'hover:bg-fill-hover'}`} data-finding={row.id} data-row-index={index}>
      {mayChoose && (
        <label className="relative z-10 -m-2 flex size-9 shrink-0 cursor-pointer items-start justify-center p-2 pt-2.5">
          <input type="checkbox" tabIndex={-1} checked={isChosen} onChange={() => undefined} onClick={(event) => onPick(row.id, event.shiftKey)} aria-label={t('web.security.list.choose', { title: written(row.title) })} aria-describedby={where} className="size-4 accent-[color:var(--accent-solid)]" data-choose="" />
        </label>
      )}
      <div className={`flex min-w-0 flex-1 flex-col gap-1.5 ${COLUMNS}`}>
        <div className="flex min-w-0 flex-col gap-0.5">
          <ShellLink href={href} dir="auto" tabIndex={isStop ? 0 : -1} aria-current={isOpen ? 'true' : undefined} aria-describedby={where} className="line-clamp-3 text-label font-semibold outline-none wrap-anywhere after:absolute after:inset-0 focus-visible:!ring-0 focus-visible:after:ring-2 focus-visible:after:ring-accent focus-visible:after:ring-inset" data-row-stop="">
            {written(row.title)}
          </ShellLink>
          <p id={where} dir="auto" className="text-label-sm text-secondary wrap-anywhere">{[written(row.repository.fullName), place, cweWords(row.cwe)].filter(Boolean).join(' · ')}{row.amount && <> · <span data-amount={row.amount.value}>{countedWords(t, row.amount)}</span></>}</p>
        </div>
        <p dir="auto" className="min-w-0 text-label-sm text-secondary wrap-anywhere md:text-label md:text-foreground"><span className="md:sr-only">{t('web.security.list.foundBy')}: </span>{foundByWords(t, row.foundBy)}</p>
        <p className="flex min-w-0 flex-wrap items-start gap-1.5"><SeverityMark severity={row.severity} /><StateMark finding={row} /></p>
        {mayRepair && canRepair(row)
          ? <PrimaryButton onClick={() => onRepair(row.id)} tabIndex={isStop ? 0 : -1} className="relative z-10 min-h-8 self-start justify-self-end !px-3 max-md:hidden" aria-label={t('web.security.repair.ofRow', { title: written(row.title) })} aria-describedby={where} data-repair-row="">{t('web.security.repair.short')}</PrimaryButton>
          // the whole row opens the finding: this only looks like the button that people expect here
          : <span aria-hidden="true" className="inline-flex min-h-8 items-center self-start justify-self-end rounded-lg border border-border bg-background px-3 text-label font-medium max-md:hidden">{t('web.security.list.open')}</span>}
      </div>
    </div>
  )
})

export interface FindingListProps {
  rows: readonly CodeFindingRow[]
  total: number
  isMore: boolean
  moreFailed: boolean
  onMore(): void
  hrefOf(id: string): string
  openId: string | null
  /** Null: this person changes nothing. */
  chosen: ReadonlySet<string> | null
  onChosen(chosen: ReadonlySet<string>): void
  /** Null: no agent of theirs may repair one. */
  onRepair: ((id: string) => void) | null
  most: number
  className?: string
}

export function FindingList({ rows, total, isMore, moreFailed, onMore, hrefOf, openId, chosen, onChosen, onRepair, most, className = '' }: FindingListProps) {
  const { t } = useTranslation()
  const region = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(0)
  const wantsFocus = useRef(false)
  const list = useRef<HTMLUListElement>(null)
  const isWhole = useWhole()
  // on a phone the page scrolls, beside an open finding the list itself
  const page = useListInPage(list, true)
  const stop = Math.max(0, Math.min(active, rows.length - 1))
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: page.scroller,
    scrollMargin: page.margin,
    initialRect: page.atFirst,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => rows[index]!.id,
    overscan: 8,
    // the row with the Tab stop is drawn also when it is scrolled away
    rangeExtractor: useCallback((range: Range) => { const drawn = defaultRangeExtractor(range); return isWhole ? eachRow(rows.length) : drawn.includes(stop) || rows.length === 0 ? drawn : [...drawn, stop].sort((a, b) => a - b) }, [isWhole, stop, rows.length]),
  })
  page.window.current = virtualizer
  const items = virtualizer.getVirtualItems()
  const last = items.at(-1)?.index ?? 0
  const lastInView = virtualizer.range?.endIndex ?? last
  useEffect(() => {
    if (isMore && !moreFailed && lastInView >= rows.length - AHEAD) onMore()
  }, [isMore, moreFailed, lastInView, rows.length, onMore])

  const latest = useRef({ rows, chosen, onChosen, onRepair })
  latest.current = { rows, chosen, onChosen, onRepair }
  const anchor = useRef<string | null>(null)
  const pick = useCallback((id: string, isRange: boolean) => {
    const { rows, chosen, onChosen } = latest.current
    if (!chosen) return
    onChosen(chosenAfter(rows.map((row) => row.id), chosen, id, isRange ? anchor.current : null, most))
    anchor.current = id
  }, [most])

  const repair = useCallback((id: string) => latest.current.onRepair?.(id), [])

  useLayoutEffect(() => {
    if (!wantsFocus.current) return
    wantsFocus.current = false
    region.current?.querySelector<HTMLElement>(`[data-row-index="${stop}"] [data-row-stop]`)?.focus({ preventScroll: true })
  })
  const rowAt = (target: EventTarget): number => Number((target as Element).closest<HTMLElement>('[data-row-index]')?.dataset.rowIndex ?? -1)
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const row = rows[stop]
    if (event.key === ' ' && chosen && row && (event.target as Element).matches('[data-row-stop]')) {
      event.preventDefault()
      return pick(row.id, event.shiftKey)
    }
    const next = nextRow(event.key, stop, rows.length)
    if (next === null || rows.length === 0) return
    event.preventDefault()
    virtualizer.scrollToIndex(next)
    wantsFocus.current = true
    setActive(next)
  }
  const onFocus = (event: FocusEvent) => {
    const at = rowAt(event.target)
    if (at >= 0 && at !== stop) setActive(at)
  }
  return (
    <div
      ref={region} role="region" aria-label={t('web.security.list.label', { count: total, number: formatNumber(total) })} className={`relative min-w-0 ${className}`}
      onKeyDown={onKeyDown} onFocus={onFocus} data-finding-list={rows.length}
    >
      <ul ref={list} role="list" className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {items.map(({ index, key, start }) => {
          const row = rows[index]!
          return (
            <li key={key} ref={virtualizer.measureElement} data-index={index} aria-setsize={total} aria-posinset={index + 1} className="absolute inset-x-0 top-0" style={{ transform: `translateY(${start - page.margin}px)` }}>
              <Row row={row} href={hrefOf(row.id)} index={index} isOpen={row.id === openId} isStop={index === stop} isChosen={chosen?.has(row.id) ?? false} mayChoose={chosen !== null} mayRepair={onRepair !== null} onPick={pick} onRepair={repair} />
            </li>
          )
        })}
      </ul>
      {isMore && (
        <p className="px-4 py-3 text-label-sm text-secondary" role="status">
          {moreFailed ? <span className="flex flex-wrap items-center gap-2">{t('web.security.list.moreFailed')}<SecondaryButton onClick={onMore} data-more-again="">{t('cloud.common.tryAgain')}</SecondaryButton></span> : t('web.security.list.readingMore')}
        </p>
      )}
    </div>
  )
}
