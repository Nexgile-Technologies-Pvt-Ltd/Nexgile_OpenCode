/** The searches that were: of one repository, or of all of them. */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CodeSearchRow } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDateTime, formatDollars, formatNumber, formatRelative } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { CARD } from '../looks'
import { NotRead, StatusMark } from './parts'
import { searchRefusal } from './problems'
import { useSearchRows, type SearchesClient } from './use-searches'
import { byWords, KIND_KEYS, SCOPE_KEYS, STATUS_KEYS } from './words'
import { useDrawnEachMinute } from '../../shell/use-now'

const REFRESH_MS = 60_000

function Entry({ row, href, isShown, withRepository }: { row: CodeSearchRow; href: string; isShown: boolean; withRepository: boolean }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const about = t('web.searches.history.about', { kind: t(KIND_KEYS[row.search].name), scope: t(SCOPE_KEYS[row.scope]) })
  return (
    <li className={`relative flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-4 py-2.5 hover:bg-fill-hover ${isShown ? 'bg-accent-tint' : ''}`} data-search-row={row.id} data-status={row.status}>
      <span className="flex min-w-0 flex-1 basis-full flex-col sm:basis-56">
        <ShellLink href={href} aria-current={isShown ? 'true' : undefined} className="text-label font-medium outline-none wrap-anywhere after:absolute after:inset-0 focus-visible:!ring-0 focus-visible:after:ring-2 focus-visible:after:ring-accent focus-visible:after:ring-inset">{withRepository ? `${written(row.repository.fullName)}: ${about}` : about}</ShellLink>
        <span className="text-label-sm text-secondary wrap-anywhere">{t('web.searches.history.line', { branch: written(row.branch), by: byWords(t, row) })} · <time dateTime={row.createdAt} title={formatDateTime(row.createdAt)}>{formatRelative(row.createdAt)}</time></span>
      </span>
      <span className="text-label-sm text-secondary tabular-nums sm:w-32 sm:text-end">{row.status === 'completed' && (row.counts.holds === 0 ? t('web.searches.history.noneHolds') : t('web.searches.history.holds', { count: row.counts.holds, number: formatNumber(row.counts.holds) }))}</span>
      <span className="text-label-sm text-secondary tabular-nums sm:w-28 sm:text-end">{formatDollars(row.costUsd)}</span>
      <span className="sm:w-24 sm:text-end"><StatusMark status={row.status}>{t(STATUS_KEYS[row.status])}</StatusMark></span>
    </li>
  )
}

/** `news`: changes when a search begins or ends, and then the list is read again. */
export function SearchHistory({ client, orgId, repositoryId, shownId, news, hrefOf, onOff }: { client: SearchesClient; orgId: string; repositoryId: string | null; shownId: string | null; news: string; hrefOf(row: CodeSearchRow): string; onOff(error: unknown): void }) {
  const { t } = useTranslation()
  const [isAll, setAll] = useState(repositoryId === null)
  const isOfAll = isAll || repositoryId === null
  const rows = useSearchRows(client, orgId, isOfAll ? null : repositoryId)
  const { items, again, error } = rows
  usePeriodicRefresh(again, REFRESH_MS)
  const [was, setWas] = useState(news)
  useEffect(() => {
    if (was === news) return
    setWas(news)
    again()
  }, [was, news, again])
  useEffect(() => { if (error !== null) onOff(error) }, [error, onOff])
  const refusal = rows.moreError === null ? null : searchRefusal(rows.moreError)
  return (
    <section aria-labelledby="search-history" className={`${CARD} flex flex-col`} data-search-history={items?.length}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
        <h2 id="search-history" className="text-label-lg font-semibold">{t('web.searches.history.title')}</h2>
        {repositoryId !== null && <label className="flex cursor-pointer items-center gap-2 text-label-sm"><input type="checkbox" checked={isAll} onChange={({ target }) => setAll(target.checked)} className="size-4 accent-[color:var(--accent-solid)]" data-all-repositories="" />{t('web.searches.history.all')}</label>}
      </div>
      {error !== null && <div className="px-4 pb-4"><NotRead error={error} reading={rows.reading} onRetry={again} /></div>}
      {items === null && error === null && <div className="px-4 pb-4"><LoadingRows label={t('web.searches.history.reading')} /></div>}
      {items?.length === 0 && !rows.isOther && <p className="border-t border-border px-4 py-5 text-label text-secondary" data-no-history="">{t(isOfAll ? 'web.searches.history.noneAtAll' : 'web.searches.history.none')}</p>}
      {items && items.length > 0 && <ul role="list" aria-busy={rows.isOther || undefined} className={`flex flex-col ${rows.isMore ? '' : '[&>li:last-child]:rounded-b-[0.6875rem] [&>li:last-child_a]:after:rounded-b-[0.6875rem]'} ${rows.isOther ? 'opacity-60' : ''}`}>{items.map((row) => <Entry key={row.id} row={row} href={hrefOf(row)} isShown={row.id === shownId} withRepository={isOfAll} />)}</ul>}
      {rows.isMore && !rows.isOther && (
        <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3">
          <SecondaryButton onClick={rows.more} disabled={rows.reading} data-more="">{t('web.searches.history.more')}</SecondaryButton>
          {refusal && <span role="alert" className="text-label-sm text-destructive">{t(refusal.key, refusal.values)}</span>}
        </div>
      )}
    </section>
  )
}
