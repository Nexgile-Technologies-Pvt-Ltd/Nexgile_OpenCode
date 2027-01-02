/**
 * The settings pages' table (WEB-07 step 1): a caption and column headers, "Load more" for the next page of a cursor
 * list, a loading, an empty and an error state with Retry, and rows the keyboard moves through (Arrow Up and Down,
 * Home and End move the focus from row to row; Tab reaches the row's own controls). An optional filter narrows the
 * rows shown as the person types (workspace and repository searches).
 *
 * A row renders again only when its item, its place, its focus, the columns or `rowLabel` change, so "Load more"
 * renders the new page's rows only where the page keeps `columns` and `rowLabel` the same between renders
 * (`useMemo`, `useCallback`; WEB-18's audit log, read 25 at a time up to 10,000 events and more).
 *
 * "Load more" keeps the keyboard focus as the inbox's does (WEB-15): while a page loads it is `aria-disabled`, not
 * `disabled` (a focused button that becomes disabled drops the focus to the page in every browser). The first new row
 * has the focus afterwards: when the last page takes the button away this file moves it there, and when the new rows only
 * push the button out of sight the shell does (`focusNewLinesIn` of `@nexgile/ui/focus-new-lines`).
 */
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { hasGoneOn } from '@nexgile/ui/focus-soon'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { ListSearch } from './SettingsList'
import { SettingsTableSkeleton } from './SettingsLoading'
import { settingsProblem } from '../settings-errors'
import type { PagedListSnapshot } from './paged-list'

export interface SettingsColumn<T> {
  key: string
  header: ReactNode
  cell(row: T): ReactNode
  /**
   * The header and cells of this column hide below 768 px (`true`), 1024 px (`lg`) or 1280 px (`xl`) of the window, or
   * where the table itself has less than 672 px (`table`) or 512 px (`small-table`): for a table beside a panel that opens and closes. Hide a column
   * with this, not with `className`: that is on the cells alone, and a screen reader would still read out the header
   * of a column without cells.
   */
  wideOnly?: boolean | 'lg' | 'xl' | 'table' | 'small-table'
  /** Of a table that can be sorted by its headers: how it is sorted by this column. */
  sorted?: 'ascending' | 'descending' | 'none'
  /** On the cells, not on the header. */
  className?: string
}

/** `!`: the pages that lay a row out as a grid on narrow screens set the cells' display too. */
function hiddenBelow(wideOnly: SettingsColumn<unknown>['wideOnly']): string {
  if (!wideOnly) return ''
  if (wideOnly === 'table') return '@max-2xl:!hidden'
  if (wideOnly === 'small-table') return '@max-lg:!hidden'
  return wideOnly === 'xl' ? 'max-xl:!hidden' : wideOnly === 'lg' ? 'max-lg:!hidden' : 'max-md:!hidden'
}

export interface SettingsTableProps<T> {
  caption: string
  columns: readonly SettingsColumn<T>[]
  snapshot: PagedListSnapshot<T>
  rowKey(row: T): string
  /** What the row is, for the screen reader when the focus lands on it. */
  rowLabel(row: T): string
  emptyText: ReactNode
  onLoadMore(): void
  /** Retry after a failed first page (`load`) or "Load more" (`loadMore`). */
  onRetry(): void
  /** `onSearch`: told each text, by a page that also asks the server; then the field stays while its answer is loaded or empty. */
  filter?: { label: string; match(row: T, text: string): boolean; onSearch?(text: string): void }
  /** `data-settings-table` value, for the tests. */
  name?: string
  className?: string
}

/** The row index the key moves the focus to, or null for another key. */
export function rowFocusTarget(key: string, index: number, count: number): number | null {
  if (count === 0) return null
  switch (key) {
    case 'ArrowDown':
      return Math.min(count - 1, index + 1)
    case 'ArrowUp':
      return Math.max(0, index - 1)
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}

export function SettingsTable<T>({ caption, columns, snapshot, rowKey, rowLabel, emptyText, onLoadMore, onRetry, filter, name, className = '' }: SettingsTableProps<T>) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const rows = useMemo(() => {
    const needle = text.trim()
    return filter && needle ? snapshot.items.filter(row => filter.match(row, needle)) : snapshot.items
  }, [filter, snapshot.items, text])
  const problem = snapshot.error ? settingsProblem(snapshot.error) : null
  const isSearching = filter?.onSearch !== undefined && text.trim() !== ''
  const count = useRef(0)
  count.current = rows.length

  const more = useRef<HTMLButtonElement>(null)
  const body = useRef<HTMLTableSectionElement>(null)
  // The number of items before a "Load more" pressed with the focus on it: the next one is the first it adds
  const focusFrom = useRef<number | null>(null)
  const loadMore = () => {
    if (snapshot.loadingMore) return
    focusFrom.current = document.activeElement === more.current ? snapshot.items.length : null
    onLoadMore()
  }
  useEffect(() => {
    const from = focusFrom.current
    if (from === null || snapshot.loadingMore) return
    focusFrom.current = null
    // While there is more (or the page failed), the button is still there and keeps the focus for now. So does what
    // somebody went on to meanwhile, such as the search
    if (snapshot.hasMore || snapshot.status !== 'ready' || hasGoneOn()) return
    const added = new Set(snapshot.items.slice(from).map(rowKey))
    const index = rows.findIndex(row => added.has(rowKey(row)))
    const target = index < 0 ? null : body.current?.children[index] as HTMLElement | undefined
    if (!target) return
    setActive(index)
    // It is where the button was, so usually in view: then the page does not scroll
    const box = target.getBoundingClientRect()
    target.focus({ preventScroll: box.top >= 0 && box.bottom <= window.innerHeight })
  }, [snapshot.loadingMore, snapshot.hasMore, snapshot.status, snapshot.items, rows, rowKey])

  const onRowFocus = useCallback((index: number) => setActive(index), [])
  const onRowKey = useCallback((event: KeyboardEvent<HTMLTableRowElement>, index: number) => {
    if (event.target !== event.currentTarget) return
    const next = rowFocusTarget(event.key, index, count.current)
    if (next === null) return
    event.preventDefault()
    setActive(next)
    const body = event.currentTarget.parentElement
    ;(body?.children[next] as HTMLElement | undefined)?.focus()
  }, [])

  return (
    <div className={`flex min-w-0 flex-col ${filter ? 'gap-3' : 'gap-2'} ${columns.some((c) => c.wideOnly === 'table') ? '@container' : ''} ${className}`} data-settings-table={name}>
      {filter && (isSearching || (snapshot.status === 'ready' && snapshot.items.length > 0)) && (
        <ListSearch label={filter.label} value={text} onChange={(next) => { setText(next); filter.onSearch?.(next) }} />
      )}
      {snapshot.status === 'loading' && <SettingsTableSkeleton />}
      {snapshot.status === 'error' && problem && !problem.silent && (
        <div className="flex flex-col items-start gap-2">
          <Notice>{t(problem.key, problem.values)}</Notice>
          <SecondaryButton onClick={onRetry}>{t('cloud.common.retry')}</SecondaryButton>
        </div>
      )}
      {snapshot.status === 'ready' && snapshot.items.length === 0 && <p className="text-label-sm text-foreground/70">{isSearching ? t('web.settings.table.noMatch') : emptyText}</p>}
      {snapshot.status === 'ready' && snapshot.items.length > 0 && (
        // WEB-12: relative keeps the table's hidden texts (sr-only, absolutely placed) inside the region it scrolls in;
        // placed against the page's root, they would widen it past the window
        <div className="relative overflow-x-auto rounded-md border border-border" role="region" aria-labelledby={`${id}-caption`} tabIndex={0}>
          <table className="w-full border-collapse text-left text-label-sm">
            <caption id={`${id}-caption`} className="sr-only">{caption}</caption>
            <thead className="bg-foreground/[0.03] text-foreground/70">
              <tr className="max-[16rem]:flex max-[16rem]:flex-wrap">
                {columns.map(column => (
                  <th key={column.key} scope="col" aria-sort={column.sorted} className={`px-3 py-2 font-medium ${hiddenBelow(column.wideOnly)}`}>{column.header}</th>
                ))}
              </tr>
            </thead>
            <tbody ref={body}>
              {rows.map((row, index) => (
                <SettingsRow
                  key={rowKey(row)}
                  row={row}
                  rowKey={rowKey(row)}
                  index={index}
                  focusable={index === Math.min(active, rows.length - 1)}
                  columns={columns}
                  rowLabel={rowLabel}
                  onRowFocus={onRowFocus}
                  onRowKey={onRowKey}
                />
              ))}
            </tbody>
          </table>
          {filter && rows.length === 0 && <p className="px-3 py-2 text-label-sm text-foreground/70">{t('web.settings.table.noMatch')}</p>}
        </div>
      )}
      {snapshot.status === 'ready' && snapshot.error !== null && problem && !problem.silent && (
        <div className="flex flex-col items-start gap-2">
          <Notice>{t(problem.key, problem.values)}</Notice>
          <SecondaryButton onClick={onRetry}>{t('cloud.common.retry')}</SecondaryButton>
        </div>
      )}
      {snapshot.status === 'ready' && snapshot.hasMore && (
        <div>
          <SecondaryButton ref={more} onClick={loadMore} aria-disabled={snapshot.loadingMore} className={snapshot.loadingMore ? 'cursor-wait opacity-50' : ''}>
            {snapshot.loadingMore ? t('web.shell.loading') : t('web.settings.table.loadMore')}
          </SecondaryButton>
        </div>
      )}
    </div>
  )
}

interface SettingsRowProps<T> {
  row: T
  rowKey: string
  index: number
  /** The row the Tab key reaches (one row of the table at a time). */
  focusable: boolean
  columns: readonly SettingsColumn<T>[]
  rowLabel(row: T): string
  onRowFocus(index: number): void
  onRowKey(event: KeyboardEvent<HTMLTableRowElement>, index: number): void
}

function SettingsRowView<T>({ row, rowKey, index, focusable, columns, rowLabel, onRowFocus, onRowKey }: SettingsRowProps<T>) {
  return (
    <tr
      data-row-key={rowKey}
      tabIndex={focusable ? 0 : -1}
      aria-label={rowLabel(row)}
      onFocus={(event) => { if (event.target === event.currentTarget) onRowFocus(index) }}
      onKeyDown={event => onRowKey(event, index)}
      // with letters of twice the size a phone has no room for two columns: one cell stands below the other
      className="border-t border-border align-middle outline-none max-[16rem]:flex max-[16rem]:flex-col focus-visible:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
    >
      {columns.map(column => (
        <td key={column.key} className={`px-3 py-2 ${hiddenBelow(column.wideOnly)} ${column.className ?? ''}`}>{column.cell(row)}</td>
      ))}
    </tr>
  )
}

const SettingsRow = memo(SettingsRowView) as typeof SettingsRowView
