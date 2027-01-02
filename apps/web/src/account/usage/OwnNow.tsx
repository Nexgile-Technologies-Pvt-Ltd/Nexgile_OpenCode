/** What is used and what is left now (CTL-1, CTL-12): the person's budgets, with asking for more of them (CTL-2), and what it went to in the time that the first of them counts. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Gauge } from 'lucide-react'
import { USE_SIGN_LATE_PERCENT, type BudgetPeriod, type OwnAsks as Asks, type OwnBudgets, type OwnUsePlace } from '@nexgile/platform-client'
import { budgetAmount } from '@nexgile/shared/budgets'
import { Bar, StateChip } from '../../budgets/parts'
import { PERIOD_KEYS, renewWords, usd, WORK_KEYS } from '../../budgets/model'
import { dateTimeFormat, formatPercent } from '../../format'
import { serverNow } from '../../server-clock'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsGuide } from '../../settings/components/SettingsGuide'
import { SettingsLoading } from '../../settings/components/SettingsLoading'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { useLoaded } from '../../settings/components/use-loaded'
import { useBeside } from '../../settings/components/use-beside'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { apart } from '../../shell/display'
import { platform } from '../../shell/platform'
import { sessionStore, useSession, type Membership } from '../../shell/session'
import { spaceName } from '../../shell/spaces'
import { NOW_KEYS, placeHref, placeName } from './model'
import { AskButton, OwnAsks } from './OwnAsks'
import { AsOf, Line } from './parts'
import { useDrawnEachMinute } from '../../shell/use-now'

export const REFRESH_MS = 30_000
const TOP = 5

/** The budgets with an amount, and the time that the first of them counts: that is what the card is about. */
export const limitedOf = (own: Pick<OwnBudgets, 'budgets'>) => own.budgets.filter(b => b.scope !== 'organization' && b.amountUsd !== null)
export const spanOfNow = (own: Pick<OwnBudgets, 'budgets'>): BudgetPeriod => limitedOf(own)[0]?.period ?? 'day'

interface Now { own: OwnBudgets; places: OwnUsePlace[]; /** Null: it could not be read, and the numbers stand without it. */ asks: Asks | null }

async function readNow(orgId: string): Promise<Now> {
  const [own, asks] = await Promise.all([platform.call('budgets.mine', { params: { orgId } }), platform.call('budgets.asks', { params: { orgId } }).catch(() => null)])
  const { items } = await platform.call('budgets.places', { params: { orgId }, query: { period: spanOfNow(own) } })
  return { own, places: items, asks }
}

export function OwnNow({ space, isAlone, onShow }: { space: Membership; /** It is the only one with these numbers. */ isAlone: boolean; onShow(period: BudgetPeriod): void }) {
  const { t, i18n } = useTranslation()
  const { state, reload, refresh, isLate } = useLoaded<Now>(`own-now:${space.orgId}`, () => readNow(space.orgId))
  usePeriodicRefresh(refresh, REFRESH_MS)
  const tellOthers = useBeside(`budgets:${space.orgId}`, refresh)
  const now = state.status === 'ready' ? state.data : null
  return (
    <SettingsCard
      id="account-usage"
      icon={Gauge}
      title={isAlone ? t('web.account.usage.title') : t('web.account.usage.titleOf', { space: apart(spaceName(space, t)) })}
      subtitle={<>{t('web.account.usage.subtitle')} <SettingsGuide guide="company-control" section="your-own-use" /></>}
      footer={now && limitedOf(now.own).length > 0 ? <SignChoice /> : undefined}
    >
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="account-usage" />}
      {now && (
        <>
          <OwnUse {...now} orgId={space.orgId} orgSlug={space.slug} onShow={onShow} onChanged={() => { refresh(); tellOthers() }} />
          <AsOf time={clockTime(now.own.asOf ?? null, i18n.language || 'en')} isLate={isLate} onRetry={refresh} />
        </>
      )}
    </SettingsCard>
  )
}

/** "9:40", by the clock of the person. */
export const clockTime = (at: string | null, locale: string): string => dateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(at ? new Date(at) : serverNow())

export function OwnUse({ own, places, asks, orgId, orgSlug, onShow, onChanged }: Now & { orgId: string; orgSlug: string; onShow(period: BudgetPeriod): void; onChanged(): void }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const now = serverNow()
  const shared = own.budgets.filter(b => b.scope === 'organization' && b.state === 'ended')
  const limited = limitedOf(own)
  const period = spanOfNow(own)
  const onTheWay = own.onTheWayUsd ?? 0
  return (
    <div className="flex min-w-0 flex-col gap-5">
      {shared.map(b => (
        <div key={b.id} className="flex flex-col gap-2 rounded-md border border-border bg-sunken px-3 py-2 text-label-sm" data-own-shared-end={b.period}>
          <p role="status">{t(`chat.budgetEnd.organization.${b.period}`)} {b.work !== 'all' && `${t('chat.budgetEnd.onlyFor', { work: t(`chat.budgetEnd.works.${b.work}`) })} `}{t('web.account.usage.sharedEnd', { renew: renewWords(b.resetsAt, own.timeZone, locale, t, now) })}</p>
          {asks && <AskButton orgId={orgId} own={asks} budgetId={b.id} onChanged={onChanged} />}
        </div>
      ))}
      {limited.length > 0 && (
        <ul className="flex flex-col gap-4" aria-label={t('web.account.usage.budgets')}>
          {limited.map(b => (
            <li key={b.id} className="flex flex-col gap-1.5" data-own-budget={b.work} data-own-scope={b.scope} data-own-period={b.period} data-own-state={b.state}>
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
              {b.group && <span className="text-label-sm text-secondary wrap-anywhere" data-own-group={b.group.id}>{t(b.scope === 'group' ? 'web.account.usage.sharedBy' : 'web.account.usage.eachOf', { group: apart(b.group.name) })}</span>}
              {asks && <AskButton orgId={orgId} own={asks} budgetId={b.id} onChanged={onChanged} />}
            </li>
          ))}
        </ul>
      )}
      {limited.length === 0 && (
        <p className="flex flex-wrap items-baseline gap-x-2" data-own-no-limit="">
          <span className="text-title font-semibold tabular-nums" data-own-used="">{usd(own.today.usedUsd, locale, t)}</span>
          <span className="text-label-sm text-secondary">{t('web.account.usage.noLimit')}</span>
        </p>
      )}
      {asks && <OwnAsks orgId={orgId} own={asks} onChanged={onChanged} />}
      <section aria-labelledby="account-usage-places" className="flex min-w-0 flex-col text-label-sm" data-own-places={period}>
        <h3 id="account-usage-places" className="border-b border-border pb-1.5 font-semibold">{t(NOW_KEYS[period])}</h3>
        {places.length === 0 && onTheWay === 0 ? <p className="py-2 text-secondary" data-own-nothing="">{t('web.account.usage.nothing')}</p> : (
          <ul className="divide-y divide-border">
            {onTheWay > 0 && <Line line={{ key: 'on-the-way', name: t('web.account.usage.onTheWay'), detail: t('web.account.usage.onTheWayHint'), usedUsd: onTheWay, seconds: 0 }} />}
            {places.slice(0, TOP).map(place => <Line key={place.key} line={{ key: place.key, name: placeName(place, t), isTyped: place.title !== null, href: placeHref(place, orgSlug), usedUsd: place.usedUsd, seconds: 0 }} />)}
          </ul>
        )}
        {places.length > TOP && <button type="button" className="self-start py-1.5 font-medium text-accent underline-offset-2 hover:underline" onClick={() => onShow(period)} data-own-more="">{t('web.account.usage.more')}</button>}
      </section>
    </div>
  )
}

/** Whether the sign at the box where one writes comes from the warning on, or only near the end. */
function SignChoice() {
  const { t } = useTranslation()
  const { session } = useSession()
  // what was chosen, until the session that is read again says so
  const [chosen, setChosen] = useState<boolean | null>(null)
  const [isNotSaved, setNotSaved] = useState(false)
  const isQuiet = chosen ?? session?.user.quietUseSign ?? false
  const choose = async (quietUseSign: boolean) => {
    setChosen(quietUseSign)
    setNotSaved(false)
    try {
      await platform.call('me.update', { body: { quietUseSign } })
      await sessionStore.refresh()
    } catch {
      setNotSaved(true)
    }
    setChosen(null)
  }
  return (
    <div className="flex flex-col gap-1 text-label-sm" data-use-sign-choice={isQuiet ? 'late' : 'warned'}>
      <span className="flex items-center justify-between gap-4">
        <span id="use-sign-name">{t('web.account.usage.sign.name')}</span>
        <SettingsSwitch checked={!isQuiet} onChange={e => void choose(!e.target.checked)} aria-labelledby="use-sign-name" aria-describedby="use-sign-hint" />
      </span>
      <span id="use-sign-hint" className="text-caption text-secondary">{t('web.account.usage.sign.hint', { percent: formatPercent(USE_SIGN_LATE_PERCENT) })}</span>
      {isNotSaved && <span role="alert" className="text-destructive">{t('web.account.usage.sign.notSaved')}</span>}
    </div>
  )
}
