/**
 * Billing (WEB-18 step 3): `/o/<slug>/settings/billing`, for owners (`billing.manage`).
 *
 * - The subscription (`billing.get`): provider, status, plan, period end, "cancels at the end of the period", and the
 *   billing email (editable, `billing.email.update`). With billing off (`enabled: false`, or a 409 `billing_disabled`)
 *   the page says billing is managed by Nexgile and shows no buttons. `past_due` shows a warning with "Update payment
 *   method" (the portal).
 * - "Choose a plan" (`billing.plans.list`): name, price (`Intl.NumberFormat` from `amountMinor` and `currency`), a few
 *   limits; the current plan is marked, a plan that cannot be bought here has no button.
 * - "Manage billing" (`billing.portal`) and a plan's button (`billing.checkout` with its `planId` and an
 *   `Idempotency-Key`) go to the returned `url` only when its origin is in `allowedRedirectOrigins`
 *   (`billing-redirect.ts`); anything else is refused with `web.settings.billing.unexpectedRedirect` and reported.
 * - Refusals are worded (`billing-model.ts`): `already_subscribed` moves the focus to "Manage billing".
 * - Back from the provider (`?checkout=success`, or the note made before leaving), `billing.get` is read every 2 s for
 *   up to 30 s until it shows the change.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowUpRight, CreditCard, Layers } from 'lucide-react'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { serverNow } from '../../server-clock'
import { SettingsCard } from '../components/SettingsCard'
import { useTranslation } from 'react-i18next'
import { SettingsLoading } from '../components/SettingsLoading'
import { builtIn } from '@nexgile/shared/i18n/built-in'
import type { BillingPlanList } from '@nexgile/platform-client'
import type { z } from 'zod'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useStillHere } from '../../shell/use-still-here'
import { followBillingRedirect } from '../billing-redirect'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { useLoaded } from '../components/use-loaded'
import { formatDate } from '../format'
import { reportSettingsProblem } from '../settings-crash'
import { formatLimitValue, formatPrice } from '../usage-format'
import {
  BILLING_DISABLED_KEY,
  billingEnds,
  billingProblem,
  billingStatusKey,
  checkoutKey,
  checkoutReturnOf,
  forgetBillingLeave,
  hasSubscription,
  mayChoosePlan,
  pastDueWords,
  periodEndKey,
  pollBilling,
  readBillingLeave,
  rememberBillingLeave,
  withoutCheckoutReturn,
  type BillingProblem,
  type BillingViewData,
} from './billing-model'
import { LIMIT_KEYS, shownInSpace } from './usage-model'

type Plan = z.infer<typeof BillingPlanList>['items'][number]

/** The limits a plan card shows. */
const CARD_LIMITS = ['members.max', 'workspaces.max', 'runner.seconds.monthly', 'storage.bytes.max'] as const

function tabStorage(): Storage | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

type Waiting = { status: 'none' } | { status: 'waiting' } | { status: 'settled' } | { status: 'late' }

export default function BillingPage() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const locale = i18n.language || 'en'
  const id = useId()
  const [returned] = useState(() => checkoutReturnOf(window.location.search))
  const [leave] = useState(() => readBillingLeave(tabStorage(), org.orgId, Date.now()))
  const billing = useLoaded(`billing:${org.orgId}`, () => platform.call('billing.get', { params: { orgId: org.orgId } }))
  const plans = useLoaded(`billing-plans:${org.orgId}`, () => platform.call('billing.plans.list', { params: { orgId: org.orgId } }))
  const [problem, setProblem] = useState<BillingProblem | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const stillHere = useStillHere()
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const [waiting, setWaiting] = useState<Waiting>({ status: 'none' })
  const manage = useRef<HTMLButtonElement>(null)
  const setBilling = billing.set
  const refreshPlans = plans.refresh

  // Back from the provider: wait for its webhook to show in billing.get, then take ?checkout= out of the address.
  // The plans were read before the change arrived, so they are read again when the wait ends (the current plan)
  useEffect(() => {
    const clean = withoutCheckoutReturn(window.location.href)
    if (clean) window.history.replaceState(window.history.state, '', clean)
    forgetBillingLeave(tabStorage(), org.orgId)
    if (returned === 'cancelled' || (returned !== 'success' && !leave)) return
    let stopped = false
    setWaiting({ status: 'waiting' })
    pollBilling(leave, {
      read: () => platform.call('billing.get', { params: { orgId: org.orgId } }),
      sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
      now: () => Date.now(),
      onView: view => {
        if (!stopped) setBilling(view)
      },
      cancelled: () => stopped,
    }).then(
      result => {
        if (stopped) return
        setWaiting({ status: result.settled ? 'settled' : 'late' })
        refreshPlans()
      },
      () => {
        if (!stopped) setWaiting({ status: 'late' })
      },
    )
    return () => {
      stopped = true
    }
  }, [returned, leave, org.orgId, setBilling, refreshPlans])

  const view = billing.state.status === 'ready' ? billing.state.data : null
  const disabled = (view && !view.enabled) || problem?.disabled === true
  const overdue = pastDueWords(view ?? { graceEndsAt: null }, serverNow())

  async function go(kind: 'portal' | 'checkout', planId?: string) {
    if (busy || !view) return
    const isHere = stillHere()
    setBusy(planId ?? kind)
    setProblem(null)
    try {
      const answer =
        kind === 'portal'
          ? await platform.call('billing.portal', { params: { orgId: org.orgId } })
          : await platform.call('billing.checkout', { params: { orgId: org.orgId }, body: { planId: planId! } }, { idempotencyKey: checkoutKey() })
      if (!isHere()) return setBusy(null)
      rememberBillingLeave(tabStorage(), org.orgId, view, Date.now())
      if (!followBillingRedirect(answer.url, view.allowedRedirectOrigins)) {
        forgetBillingLeave(tabStorage(), org.orgId)
        setProblem({ key: 'web.settings.billing.unexpectedRedirect' })
        setBusy(null)
      }
    } catch (error) {
      const worded = billingProblem(error)
      if (worded.key === 'web.common.unexpected' || worded.key === 'web.common.unexpectedWithId') reportSettingsProblem(error, 'billing')
      setProblem(worded)
      if (worded.hidePlan && planId) setHidden(prev => new Set([...prev, planId]))
      setBusy(null)
      if (worded.focusManage) focusSoon(() => manage.current)
    }
  }

  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.billing.title')}>{t('web.settings.billing.description')}</SettingsPageHeading>

      {returned === 'cancelled' && <Notice tone="info">{t('web.settings.billing.checkoutCancelled')}</Notice>}
      {waiting.status === 'waiting' && <p role="status" className="text-label-sm text-foreground/70" data-billing-waiting="">{t('web.settings.billing.waiting')}</p>}
      {waiting.status === 'settled' && view && <p role="status" className="text-label-sm text-foreground" data-billing-settled="">{t('web.settings.billing.settled', { status: t(billingStatusKey(view.status)) })}</p>}
      {waiting.status === 'late' && <Notice tone="info">{t('web.settings.billing.late')}</Notice>}

      {billing.state.status === 'loading' && <SettingsLoading />}
      {billing.state.status === 'error' && (billingProblem(billing.state.error).disabled ? <Notice tone="info">{t(BILLING_DISABLED_KEY)}</Notice> : <LoadFailed error={billing.state.error} onRetry={billing.reload} name="billing" />)}

      {view && (
        <>
          <SettingsCard
            icon={CreditCard}
            id={`${id}-subscription`}
            title={t('web.settings.billing.subscription')}
            toolbar={!disabled && (
              <div className="flex justify-end">
                <PrimaryButton ref={manage} onClick={() => void go('portal')} aria-disabled={busy !== null} className="min-h-9 gap-2 max-sm:w-full" data-billing-manage="">
                  <ArrowUpRight aria-hidden="true" className="size-4" />
                  {busy === 'portal' ? t('web.settings.billing.opening') : t('web.settings.billing.manage')}
                </PrimaryButton>
              </div>
            )}
          >
            {disabled && (
              <p className="rounded-md bg-sunken px-4 py-3 text-label-sm text-secondary" data-billing-disabled="">{t(BILLING_DISABLED_KEY)}</p>
            )}
            {view.status === 'past_due' && !disabled && (
              <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive" data-billing-past-due="">
                <span className="flex-1">{t(overdue.key, { date: (overdue.on && formatDate(overdue.on, locale)) ?? '' })}</span>
                <SecondaryButton onClick={() => void go('portal')} aria-disabled={busy !== null}>{t('web.settings.billing.updatePayment')}</SecondaryButton>
              </div>
            )}
            <dl className="grid gap-3 text-label-sm sm:grid-cols-2 xl:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]" data-billing-view="">
              <Row label={t('web.settings.billing.plan')}><span data-billing-plan={view.plan.id}>{builtIn(view.plan.name)}</span></Row>
              <Row label={t('web.settings.billing.statusLabel')}><span className={`inline-flex rounded-full px-2.5 py-1 text-caption font-medium ${view.status === 'past_due' ? 'bg-destructive-tint text-destructive' : view.status === 'active' ? 'bg-success-tint text-success' : 'bg-fill-selected text-secondary'}`} data-billing-status={view.status ?? 'none'}>{t(billingStatusKey(view.status))}</span></Row>
              {view.currentPeriodEnd && view.status !== 'past_due' && (
                <Row label={t(periodEndKey(view, serverNow()))}>{formatDate(view.currentPeriodEnd, locale) ?? ''}</Row>
              )}
              <Row label={t('web.settings.billing.provider')}><span data-billing-provider={view.provider}>{view.provider}</span></Row>
            </dl>
            {billingEnds(view) && Date.parse(view.currentPeriodEnd ?? '') > serverNow() && <p className="text-label-sm text-foreground/80" data-billing-cancels="">{t('web.settings.billing.cancelsAtPeriodEnd')}</p>}
            <ProblemNotice problem={problem && !problem.disabled ? problem : null} />
            {!disabled && <BillingEmail view={view} onSaved={email => billing.set({ ...view, billingEmail: email })} />}
          </SettingsCard>

          <SettingsCard icon={Layers} id={`${id}-plans`} title={t('web.settings.billing.choosePlan')}>
            {plans.state.status === 'loading' && <SettingsLoading />}
            {plans.state.status === 'error' && <LoadFailed error={plans.state.error} onRetry={plans.reload} name="billing-plans" />}
            {plans.state.status === 'ready' && (
              <ul className="grid gap-4 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))]" data-billing-plans="">
                {plans.state.data.items.map(plan => (
                  <PlanCard key={plan.id} plan={plan} locale={locale} canBuy={!disabled && mayChoosePlan(plan, view) && !hidden.has(plan.id)} busy={busy} change={hasSubscription(view)} onChoose={() => void (hasSubscription(view) ? go('portal') : go('checkout', plan.id))} />
                ))}
              </ul>
            )}
          </SettingsCard>
        </>
      )}
    </SettingsColumn>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-md bg-sunken px-4 py-3">
      <dt className="text-foreground/70">{label}</dt>
      <dd className="break-words text-label font-semibold">{children}</dd>
    </div>
  )
}

function PlanCard({ plan, locale, canBuy, busy, change, onChoose }: { plan: Plan; locale: string; canBuy: boolean; busy: string | null; /** Taken in the billing portal: a subscription goes on. */ change: boolean; onChoose(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const price = plan.displayPrice ? formatPrice(plan.displayPrice, locale) : null
  return (
    <li className={`flex min-w-0 flex-col gap-4 rounded-lg border p-5 ${plan.current ? 'border-accent/50 bg-accent-tint' : 'border-border bg-background'}`} data-billing-plan-card={plan.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-label font-semibold">{builtIn(plan.name)}</h3>
        {plan.current && <span className="rounded-full bg-raised px-2.5 py-1 text-caption font-medium text-accent" data-billing-current="">{t('web.settings.billing.currentPlan')}</span>}
      </div>
      <p className={price ? 'text-label-lg font-semibold tabular-nums' : 'text-label-sm text-secondary'} data-billing-price="">
        {price && plan.displayPrice ? t(plan.displayPrice.interval === 'year' ? 'web.settings.billing.pricePerYear' : 'web.settings.billing.pricePerMonth', { price }) : t('web.settings.billing.noPrice')}
      </p>
      <dl className="flex flex-col gap-2 border-t border-border pt-4 text-label-sm text-secondary">
        {CARD_LIMITS.filter(key => Object.hasOwn(plan.limits, key) && shownInSpace(key, org.personal)).map(key => (
          <div key={key} className="flex justify-between gap-2">
            <dt>{t(LIMIT_KEYS[key]!)}</dt>
            <dd className="text-right font-medium tabular-nums text-foreground">{formatLimitValue(key, plan.limits[key] ?? null, locale) ?? t('web.settings.usage.noLimit')}</dd>
          </div>
        ))}
      </dl>
      {canBuy && (
        <PrimaryButton onClick={onChoose} aria-disabled={busy !== null} className="mt-auto min-h-9" aria-label={t(change ? 'web.settings.billing.changeOf' : 'web.settings.billing.chooseOf', { name: builtIn(plan.name) })} data-billing-choose={plan.id}>
          {busy === plan.id ? t('web.settings.billing.opening') : t(change ? 'web.settings.billing.change' : 'web.settings.billing.choose')}
        </PrimaryButton>
      )}
    </li>
  )
}

function BillingEmail({ view, onSaved }: { view: BillingViewData; onSaved(email: string): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [email, setEmail] = useState(view.billingEmail ?? '')
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<BillingProblem | null>(null)
  const [saved, setSaved] = useState(false)
  const changed = email.trim() !== (view.billingEmail ?? '')

  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving || !changed) return
    setSaving(true)
    setProblem(null)
    setSaved(false)
    try {
      const answer = await platform.call('billing.email.update', { params: { orgId: org.orgId }, body: { billingEmail: email.trim() } })
      onSaved(answer.billingEmail)
      setSaved(true)
    } catch (error) {
      const worded = billingProblem(error)
      setProblem(worded.fields?.includes('billingEmail') ? { key: 'web.settings.billing.emailInvalid' } : worded)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form noValidate onSubmit={event => void save(event)} className="grid min-w-0 items-start gap-3 border-t border-border pt-4 lg:grid-cols-[minmax(0,1fr)_auto] [&_input]:min-w-0" data-billing-email-form="">
      <TextField
        id={`${id}-email`}
        type="email"
        label={t('web.settings.billing.email')}
        hint={t('web.settings.billing.emailHint')}
        value={email}
        autoComplete="email"
        maxLength={254}
        onChange={event => {
          setEmail(event.target.value)
          setSaved(false)
          setProblem(null)
        }}
        error={problem?.key === 'web.settings.billing.emailInvalid' ? t(problem.key) : null}
      />
      <div className="flex flex-wrap items-center gap-3 lg:mt-6">
        <SecondaryButton type="submit" className="min-h-9 max-sm:w-full" aria-disabled={saving || !changed} data-billing-email-save="">{saving ? t('web.settings.billing.emailSaving') : t('web.settings.billing.emailSave')}</SecondaryButton>
        <span role="status" data-press-result="" className="text-label-sm text-foreground/70">{saved ? t('web.settings.billing.emailSaved') : ''}</span>
      </div>
      <ProblemNotice problem={problem && problem.key !== 'web.settings.billing.emailInvalid' ? problem : null} />
    </form>
  )
}
