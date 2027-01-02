/** Where it went (CTL-12): one day, week or month by day, kind of work, model and workspace, and each chat and thread with its costs and its time. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChartColumn, ChevronLeft, ChevronRight, ListTree } from 'lucide-react'
import { OWN_USE_DAYS_KEPT, type BudgetPeriod, type OwnUse, type OwnUsePlace } from '@nexgile/platform-client'
import { usd, WORK_KEYS } from '../../budgets/model'
import { dateTimeFormat, formatLongDay, formatRelative } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { ListEmpty, ListSearch } from '../../settings/components/SettingsList'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsLoading } from '../../settings/components/SettingsLoading'
import { useLoaded } from '../../settings/components/use-loaded'
import { usePagedList } from '../../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useSettled } from '../../settings/components/use-settled'
import { apart } from '../../shell/display'
import { platform } from '../../shell/platform'
import type { Membership } from '../../shell/session'
import { after, before, namelessWorkspace, placeHref, placeKind, placeName, spanWords, timeWords, workspaceHref } from './model'
import { clockTime, REFRESH_MS } from './OwnNow'
import { AsOf, Line, Lines, PeriodChoice } from './parts'
import { useDrawnEachMinute } from '../../shell/use-now'

interface WhereProps {
  space: Membership
  period: BudgetPeriod
  at: string | null
  onChoose(period: BudgetPeriod, at: string | null): void
}

const STEP = 'grid size-9 shrink-0 place-items-center rounded-md border border-border bg-background text-secondary hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-40'

export function WhereItWent({ space, period, at, onChoose }: WhereProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const query = { period, ...(at ? { at } : {}) }
  const { state, reload, refresh, isLate } = useLoaded<OwnUse>(`own-use:${space.orgId}:${period}:${at ?? ''}`, () => platform.call('budgets.use', { params: { orgId: space.orgId }, query }))
  usePeriodicRefresh(refresh, REFRESH_MS)
  const use = state.status === 'ready' ? state.data : null
  const now = serverNow()
  const today = use ? dateTimeFormat('en-CA', { timeZone: use.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now) : ''
  const [earlier, later] = use ? [before(use, now, OWN_USE_DAYS_KEPT), after(use, now)] : [null, null]
  const toolbar = (
    <span className="flex flex-wrap items-center gap-2">
      <PeriodChoice period={period} onChoose={p => onChoose(p, at)} />
      <span className="flex gap-1">
        <button type="button" className={STEP} aria-label={t('web.account.usage.earlier')} aria-disabled={!earlier} onClick={() => earlier && onChoose(period, earlier)} data-use-earlier=""><ChevronLeft aria-hidden="true" className="size-4" /></button>
        <button type="button" className={STEP} aria-label={t('web.account.usage.later')} aria-disabled={!later} onClick={() => later && use && onChoose(period, later)} data-use-later=""><ChevronRight aria-hidden="true" className="size-4" /></button>
      </span>
    </span>
  )
  return (
    <SettingsCard id="account-usage-where" icon={ChartColumn} title={t('web.account.usage.where')} subtitle={<span aria-live="polite" data-use-span="">{use ? spanWords(use, today, locale, t) : ' '}</span>} toolbar={toolbar}>
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="account-usage-where" />}
      {use && (
        <>
          <Sums use={use} today={today} orgSlug={space.slug} onDay={day => onChoose('day', day)} />
          <Places key={`${use.from}:${use.to}`} space={space} period={period} at={at} isEmpty={use.usedUsd === use.onTheWayUsd && use.models.length === 0} />
          <AsOf time={clockTime(use.asOf, locale)} isLate={isLate} onRetry={refresh} />
        </>
      )}
    </SettingsCard>
  )
}

function Sums({ use, today, orgSlug, onDay }: { use: OwnUse; today: string; orgSlug: string; onDay(day: string): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const time = timeWords(use.seconds, t)
  const of = use.usedUsd
  return (
    <>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-title font-semibold tabular-nums" data-use-sum="">{usd(use.usedUsd, locale, t)}</span>
        <span className="text-label-sm text-secondary">{time ? t('web.account.usage.dollarsAndTime', { time }) : t('web.account.usage.dollars')}</span>
      </p>
      {use.onTheWayUsd > 0 && <p className="text-label-sm text-secondary" data-use-on-the-way="">{t('web.account.usage.withOnTheWay', { amount: usd(use.onTheWayUsd, locale, t) })}</p>}
      {(use.days.length > 0 || use.models.length > 0) && (
        <div className="grid min-w-0 gap-x-8 gap-y-5 @2xl:grid-cols-2">
          {use.period !== 'day' && <Lines name="day" title={t('web.account.usage.by.day')} of={of} lines={use.days.toReversed().map(d => ({ key: d.day, name: formatLongDay(d.day, today, { locale }), onPress: () => onDay(d.day), ...d }))} />}
          <Lines name="work" title={t('web.account.usage.by.work')} of={of} lines={use.works.map(w => ({ key: w.work, name: t(WORK_KEYS[w.work]), ...w }))} />
          <Lines name="model" title={t('web.account.usage.by.model')} of={of} lines={use.models.map(m => ({
            key: m.isRest ? 'rest' : (m.model ?? 'unknown'),
            name: m.isRest ? t('web.account.usage.rest') : (m.model ?? t('web.account.usage.unknownModel')),
            ...(m.hasPrice ? {} : { detail: t('web.account.usage.noPrice') }),
            usedUsd: m.usedUsd,
            seconds: m.seconds,
          }))} />
          <Lines name="workspace" title={t('web.account.usage.by.workspace')} of={of} lines={use.workspaces.map(w => ({
            key: w.isRest ? 'rest' : (w.id ?? 'none'),
            name: w.isRest ? t('web.account.usage.rest') : w.id === null ? t('web.account.usage.noWorkspace') : (w.name ?? namelessWorkspace(w, t)),
            isTyped: w.name !== null,
            href: workspaceHref(w, orgSlug),
            ...(w.isGone && w.name !== null ? { detail: t('web.account.usage.gone') } : {}),
            usedUsd: w.usedUsd,
            seconds: w.seconds,
          }))} />
        </div>
      )}
    </>
  )
}

const SEARCH_FROM = 8

function Places({ space, period, at, isEmpty }: Omit<WhereProps, 'onChoose'> & { isEmpty: boolean }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const id = useId()
  const [search, setSearch] = useState('')
  const q = useSettled(search.trim(), 250)
  const [snapshot, list] = usePagedList<OwnUsePlace>(
    `own-places:${space.orgId}:${period}:${at ?? ''}:${q}`,
    cursor => platform.call('budgets.places', { params: { orgId: space.orgId }, query: { period, ...(at ? { at } : {}), ...(q ? { q } : {}), ...(cursor ? { cursor } : {}) } }),
    { keyOf: place => place.key, quiet: true },
  )
  usePeriodicRefresh(() => void list.refresh(), REFRESH_MS)
  if (isEmpty && snapshot.items.length === 0 && !search) return <div data-use-empty=""><ListEmpty icon={ListTree} title={t('web.account.usage.empty')}>{t('web.account.usage.emptyHint')}</ListEmpty></div>
  const detail = (place: OwnUsePlace): string => {
    const where = place.workspace && (place.workspace.name === null ? namelessWorkspace(place.workspace, t) : place.workspace.isGone ? t('web.account.usage.goneNamed', { name: apart(place.workspace.name) }) : apart(place.workspace.name))
    return [placeKind(place, t), where, formatRelative(place.lastAt), place.hasPrice ? null : t('web.account.usage.noPrice')].filter(Boolean).join(' · ')
  }
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1 text-label-sm" data-use-places="">
      <span className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border pb-1.5">
        <h3 id={id} className="font-semibold">{t('web.account.usage.by.place')}</h3>
        {(snapshot.items.length > SEARCH_FROM || search !== '') && <ListSearch label={t('web.account.usage.search')} value={search} onChange={setSearch} />}
      </span>
      {snapshot.status === 'loading' && <SettingsLoading />}
      {snapshot.status === 'error' && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} name="account-usage-places" />}
      {snapshot.status === 'ready' && snapshot.items.length === 0 && <p role="status" className="py-2 text-secondary" data-use-none-found="">{t(q ? 'web.account.usage.noneFound' : 'web.account.usage.nothing')}</p>}
      {snapshot.items.length > 0 && (
        <ul className="divide-y divide-border">
          {snapshot.items.map(place => <Line key={place.key} line={{ key: place.key, name: placeName(place, t), isTyped: place.title !== null, href: placeHref(place, space.slug), detail: detail(place), usedUsd: place.usedUsd, seconds: place.seconds }} />)}
        </ul>
      )}
      {snapshot.hasMore && <SecondaryButton className="self-start" onClick={() => void list.loadMore()} disabled={snapshot.loadingMore} aria-busy={snapshot.loadingMore} data-use-more="">{t(snapshot.loadingMore ? 'web.shell.loading' : 'web.settings.table.loadMore')}</SecondaryButton>}
    </section>
  )
}
