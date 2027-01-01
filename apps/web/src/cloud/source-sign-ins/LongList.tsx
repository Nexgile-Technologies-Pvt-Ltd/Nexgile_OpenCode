/**
 * The rows of a list that is read page by page: its loading, its refusal with **Try again**, its empty sentence and **Load more** (CTL-7: up to 1,000
 * sources, and everybody who is signed in to one). When the last page takes the button away, the first row that it brought has the focus.
 */
import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { hasGoneOn } from '@nexgile/ui/focus-soon'
import { SecondaryButton } from '../../pages/page-parts'
import { LoadFailed } from '../../settings/components/LoadFailed'
import type { PagedListSnapshot } from '../../settings/components/paged-list'
import { SettingsTableSkeleton } from '../../settings/components/SettingsLoading'

export function LongList<T>({ rows, labelledBy, keyOf, onLoad, onMore, none, children, name }: {
  rows: PagedListSnapshot<T>
  labelledBy: string
  keyOf(row: T): string
  onLoad(): void
  onMore(): void
  none: ReactNode
  /** What stands in one row. */
  children(row: T): ReactNode
  /** `data-long-list`, for the tests. */
  name: string
}) {
  const { t } = useTranslation()
  const list = useRef<HTMLUListElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  /** How many there were when **Load more** was pressed with the focus on it. */
  const before = useRef<number | null>(null)
  useEffect(() => {
    if (before.current === null || rows.loadingMore) return
    const first = before.current
    before.current = null
    if (!rows.hasMore && rows.error === null && !hasGoneOn()) (list.current?.children[first] as HTMLElement | undefined)?.focus({ preventScroll: true })
  }, [rows.loadingMore, rows.hasMore, rows.error])

  if (rows.status === 'loading') return <SettingsTableSkeleton />
  if (rows.status === 'error') return <LoadFailed error={rows.error} onRetry={onLoad} name={name} />
  if (rows.items.length === 0) return <>{none}</>
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ul ref={list} role="list" aria-labelledby={labelledBy} className="flex min-w-0 flex-col divide-y divide-border border-y border-border" data-long-list={name}>
        {rows.items.map((row) => <li key={keyOf(row)} tabIndex={-1} className="min-w-0 rounded-sm py-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent">{children(row)}</li>)}
      </ul>
      {rows.error !== null && <LoadFailed error={rows.error} onRetry={onMore} name={name} />}
      {rows.hasMore && rows.error === null && (
        <SecondaryButton
          ref={more}
          className="self-start"
          aria-disabled={rows.loadingMore}
          onClick={() => {
            if (rows.loadingMore) return
            before.current = document.activeElement === more.current ? rows.items.length : null
            onMore()
          }}
          data-long-list-more=""
        >
          {t(rows.loadingMore ? 'web.shell.loading' : 'web.settings.table.loadMore')}
        </SecondaryButton>
      )}
    </div>
  )
}
