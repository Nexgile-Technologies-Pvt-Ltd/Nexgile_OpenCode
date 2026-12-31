/**
 * `/account/usage` (CTL-1, docs/cloud/budgets.md): what the person used in money, today and this month, of which budget, how much is left and when it begins
 * anew: one card for each of their spaces in which `cloud.person_budgets` is on. Of a budget of the organisation a person learns only that it is used up;
 * how much it is reads whoever may see the use of the organisation.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Gauge } from 'lucide-react'
import type { OwnBudgets } from '@nexgile/platform-client'
import { Bar, StateChip } from '../budgets/parts'
import { BUDGETS_FLAG, PERIOD_KEYS, renewWords, usd, WORK_KEYS } from '../budgets/model'
import { budgetAmount } from '@nexgile/shared/budgets'
import { serverNow } from '../server-clock'
import { LoadFailed } from '../settings/components/LoadFailed'
import { SettingsCard } from '../settings/components/SettingsCard'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { useLoaded } from '../settings/components/use-loaded'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { useSetFlag } from '../shell/flags'
import { platform } from '../shell/platform'
import { useSession, type Membership } from '../shell/session'
import { spaceName } from '../shell/spaces'

const REFRESH_MS = 30_000

export default function UsageTab() {
  const { session } = useSession()
  if (!session) return null
  const spaces = session.memberships.filter(m => !m.suspended)
  return (
    <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(26rem,100%),1fr))] items-start gap-4 sm:gap-5" data-account-usage="">
      {spaces.map(space => <SpaceUsage key={space.orgId} space={space} isAlone={spaces.length === 1} />)}
    </div>
  )
}

function SpaceUsage({ space, isAlone }: { space: Membership; isAlone: boolean }) {
  return useSetFlag(BUDGETS_FLAG, space.orgId) ? <Card space={space} isAlone={isAlone} /> : null
}

function Card({ space, isAlone }: { space: Membership; isAlone: boolean }) {
  const { t } = useTranslation()
  const { state, reload, refresh } = useLoaded(`budgets-mine:${space.orgId}`, () => platform.call('budgets.mine', { params: { orgId: space.orgId } }))
  usePeriodicRefresh(refresh, REFRESH_MS)
  return (
    <div className="min-w-0" data-account-usage-of={space.slug}>
      <SettingsCard id={`account-usage-${space.slug}`} icon={Gauge} title={isAlone ? t('web.account.usage.title') : t('web.account.usage.titleOf', { space: spaceName(space, t) })} subtitle={t('web.account.usage.subtitle')}>
        {state.status === 'loading' && <SettingsLoading />}
        {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="account-usage" />}
        {state.status === 'ready' && <OwnUse own={state.data} />}
      </SettingsCard>
    </div>
  )
}

export function OwnUse({ own }: { own: OwnBudgets }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const now = serverNow()
  const mine = own.budgets.filter(b => b.scope !== 'organization')
  const shared = own.budgets.filter(b => b.scope === 'organization' && b.state === 'ended')
  const limited = mine.filter(b => b.amountUsd !== null)
  return (
    <div className="flex min-w-0 flex-col gap-5">
      {shared.map(b => (
        <p key={b.id} role="status" className="rounded-md border border-border bg-sunken px-3 py-2 text-label-sm" data-own-shared-end={b.period}>
          {t(`chat.budgetEnd.organization.${b.period}`)} {b.work !== 'all' && `${t('chat.budgetEnd.onlyFor', { work: t(`chat.budgetEnd.works.${b.work}`) })} `}{t('web.account.usage.sharedEnd', { renew: renewWords(b.resetsAt, own.timeZone, locale, t, now) })}
        </p>
      ))}
      {limited.length > 0 && (
        <ul className="flex flex-col gap-4" aria-label={t('web.account.usage.budgets')}>
          {limited.map(b => (
            <li key={b.id} className="flex flex-col gap-1.5" data-own-budget={b.work} data-own-period={b.period} data-own-state={b.state}>
              <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-label-sm">
                <span className="font-medium">{t(b.work === 'all' ? 'web.account.usage.everything' : WORK_KEYS[b.work])}</span>
                <span className="flex items-center gap-2 text-secondary"><StateChip state={b.state} />{t(PERIOD_KEYS[b.period].name)}</span>
              </span>
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-title font-semibold tabular-nums" data-own-used="">{usd(b.usedUsd ?? 0, locale, t)}</span>
                <span className="text-label-sm text-secondary">
                  {t('web.account.usage.of', { amount: budgetAmount(b.amountUsd!, locale), left: usd(Math.max(0, b.amountUsd! - (b.usedUsd ?? 0)), locale, t) })}, {renewWords(b.resetsAt, own.timeZone, locale, t, now)}
                </span>
              </span>
              <Bar used={b.usedUsd ?? 0} amount={b.amountUsd} state={b.state} />
            </li>
          ))}
        </ul>
      )}
      {limited.length === 0 && <p className="text-label-sm text-secondary" data-own-no-limit="">{t('web.account.usage.noLimit')}</p>}
      <div className="grid gap-x-8 gap-y-5 @md:grid-cols-2">
        <Works title={t('web.account.usage.today')} sum={own.today} name="today" />
        <Works title={t('web.account.usage.month')} sum={own.month} name="month" />
      </div>
    </div>
  )
}

/** What one stretch of time cost, by the kind of work. */
function Works({ title, sum, name }: { title: string; sum: OwnBudgets['today']; name: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const works = sum.byWork.filter(w => w.usedUsd > 0).sort((a, b) => b.usedUsd - a.usedUsd)
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col text-label-sm" data-own-use={name}>
      <h3 id={id} className="flex justify-between gap-3 border-b border-border pb-1.5 font-semibold"><span>{title}</span><span className="tabular-nums" data-own-sum="">{usd(sum.usedUsd, locale, t)}</span></h3>
      {works.length === 0 ? <p className="py-1.5 text-secondary">{t('web.account.usage.nothing')}</p> : (
        <ul className="divide-y divide-border">
          {works.map(w => <li key={w.work} className="flex justify-between gap-3 py-1.5" data-own-work={w.work}><span className="min-w-0">{t(WORK_KEYS[w.work])}</span><span className="tabular-nums">{usd(w.usedUsd, locale, t)}</span></li>)}
        </ul>
      )}
    </section>
  )
}
