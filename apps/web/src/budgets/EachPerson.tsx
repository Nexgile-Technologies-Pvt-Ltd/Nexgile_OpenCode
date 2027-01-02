/**
 * "What each person used" of Settings > Usage and plan (CTL-12): the sum of the month, for whoever may see the use of the organisation. It is the sum that the
 * person reads on their own page; what they worked on, and for how long, only they read.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { UseOfEach } from '@nexgile/platform-client'
import { SecondaryButton } from '../pages/page-parts'
import { ListSearch } from '../settings/components/SettingsList'
import { LoadFailed } from '../settings/components/LoadFailed'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { usePagedList, useSaidBeside } from '../settings/components/use-paged-list'
import { useBeside } from '../settings/components/use-beside'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { useSettled } from '../settings/components/use-settled'
import { useToldApartInOrg } from '../settings/told-apart-in-org'
import { nameProps } from '../shell/display'
import { platform } from '../shell/platform'
import { usd } from './model'

const REFRESH_MS = 30_000
const SEARCH_FROM = 8

export function EachPerson({ orgId }: { orgId: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [search, setSearch] = useState('')
  const q = useSettled(search.trim(), 250)
  const [snapshot, list] = usePagedList<UseOfEach['items'][number], UseOfEach>(
    `use-of-each:${orgId}:${q}`,
    cursor => platform.call('budgets.each', { params: { orgId }, query: { ...(q ? { q } : {}), ...(cursor ? { cursor } : {}) } }),
    { keyOf: line => line.user.id, quiet: true },
  )
  const isShown = useSaidBeside(snapshot)?.shown ?? true
  const items = useToldApartInOrg(orgId, snapshot.items, snapshot.items.length > 0)
  usePeriodicRefresh(() => void list.refresh(), REFRESH_MS)
  useBeside(`budgets:${orgId}`, () => void list.refresh())
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-background p-4 text-label-sm" data-use-of-each="">
      <h3 id={id} className="text-label font-semibold">{t('web.budgets.each.title')}</h3>
      <p className="text-secondary">{t('web.budgets.each.hint')}</p>
      {(snapshot.items.length > SEARCH_FROM || search !== '') && <ListSearch label={t('web.budgets.each.search')} value={search} onChange={setSearch} />}
      {snapshot.status === 'loading' && <SettingsLoading />}
      {snapshot.status === 'error' && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} name="use-of-each" />}
      {snapshot.status === 'ready' && snapshot.items.length === 0 && <p role="status" className="text-secondary" data-use-of-nobody="">{t(!isShown ? 'web.budgets.each.notShown' : q ? 'web.budgets.each.nobodyFound' : 'web.budgets.each.nobody')}</p>}
      {snapshot.items.length > 0 && (
        <ul className="divide-y divide-border">
          {items.map(({ user, usedUsd }) => (
            <li key={user.id} className="flex items-baseline justify-between gap-4 py-2" data-use-of={user.id}>
              <span className="min-w-0 wrap-anywhere" {...nameProps(user.name.trim() || t('web.budgets.somebody'), 200)} />
              <span className="shrink-0 tabular-nums">{usd(usedUsd, locale, t)}</span>
            </li>
          ))}
        </ul>
      )}
      {snapshot.hasMore && <SecondaryButton className="self-start" onClick={() => void list.loadMore()} disabled={snapshot.loadingMore} aria-busy={snapshot.loadingMore} data-use-of-each-more="">{t(snapshot.loadingMore ? 'web.shell.loading' : 'web.settings.table.loadMore')}</SecondaryButton>}
    </section>
  )
}
