/**
 * The billing page's rules (WEB-18 step 3), apart from React so they can be tested alone.
 *
 * - Refusals by `details.reason` (PLT-16 step 4): `billing_disabled` (billing is managed by Nexgile: no buttons),
 *   `plan_not_purchasable` (that plan's button goes), `already_subscribed` (the focus moves to "Manage billing", where
 *   a paid plan is changed), `no_customer` (the portal before any checkout).
 * - Coming back from the provider: before the page sends the browser to checkout or the portal it notes the status and
 *   plan in this tab's `sessionStorage` (`billingLeave`, no secret in it). Back on the page, with that note or PLT-16's
 *   `?checkout=success`, it reads `billing.get` every 2 s for up to 30 s until the status or plan differs from the
 *   note (with no note: until the status is `active` or `trialing`), then shows it. `?checkout=cancelled` reads once.
 */
import type { z } from 'zod'
import type { BillingStatus, BillingView } from '@nexgile/platform-client'
import { codeOf, reasonOf, statusOf } from '../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

export type BillingViewData = z.infer<typeof BillingView>

export interface BillingProblem extends SettingsProblem {
  /** Billing is off for this organisation (`billing_disabled`): the page shows the words and no buttons. */
  disabled?: boolean
  /** The plan cannot be bought here: its button goes. */
  hidePlan?: boolean
  /** Already on a paid plan: the focus moves to "Manage billing". */
  focusManage?: boolean
}

export const BILLING_DISABLED_KEY = 'web.settings.billing.disabled'

/** The words for a refused or failed billing call. */
export function billingProblem(error: unknown): BillingProblem {
  if (codeOf(error) === 'conflict' || statusOf(error) === 409) {
    switch (reasonOf(error)) {
      case 'billing_disabled':
        return { key: BILLING_DISABLED_KEY, disabled: true }
      case 'plan_not_purchasable':
        return { key: 'web.settings.billing.planNotPurchasable', hidePlan: true }
      case 'already_subscribed':
        return { key: 'web.settings.billing.alreadySubscribed', focusManage: true }
      case 'no_customer':
        return { key: 'web.settings.billing.noCustomer' }
    }
  }
  return settingsProblem(error)
}

export const BILLING_STATUS_KEYS: Readonly<Record<BillingStatus, string>> = {
  trialing: 'web.settings.billing.status.trialing',
  active: 'web.settings.billing.status.active',
  past_due: 'web.settings.billing.status.pastDue',
  canceled: 'web.settings.billing.status.canceled',
  incomplete: 'web.settings.billing.status.incomplete',
}

/** The words of a status; never subscribed: "No subscription". */
export function billingStatusKey(status: BillingStatus | null): string {
  return status ? BILLING_STATUS_KEYS[status] : 'web.settings.billing.status.none'
}

/** PLT-16's return parameter: `?checkout=success` or `?checkout=cancelled`, else null. */
export function checkoutReturnOf(search: string): 'success' | 'cancelled' | null {
  const value = new URLSearchParams(search).get('checkout')
  return value === 'success' || value === 'cancelled' ? value : null
}

/** The address without `checkout`, or null when it has none. */
export function withoutCheckoutReturn(href: string): string | null {
  const url = new URL(href)
  if (!url.searchParams.has('checkout')) return null
  url.searchParams.delete('checkout')
  return `${url.pathname}${url.search}${url.hash}`
}

/** What the page noted before leaving for the provider. */
export interface BillingLeave {
  status: BillingStatus | null
  planId: string
  cancelAtPeriodEnd: boolean
  at: number
}

export const BILLING_LEAVE_KEY = 'nexgile.web.billingLeave'
/** A note older than this is forgotten: the provider's own sessions last 30 minutes (PLT-16). */
export const BILLING_LEAVE_MAX_AGE_MS = 30 * 60_000

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function storageKey(orgId: string): string {
  return `${BILLING_LEAVE_KEY}:${orgId}`
}

/** Notes the status before the browser goes to checkout or the portal. */
export function rememberBillingLeave(storage: StorageLike | null, orgId: string, view: Pick<BillingViewData, 'status' | 'plan' | 'cancelAtPeriodEnd'>, now: number): void {
  try {
    storage?.setItem(storageKey(orgId), JSON.stringify({ status: view.status, planId: view.plan.id, cancelAtPeriodEnd: view.cancelAtPeriodEnd, at: now } satisfies BillingLeave))
  } catch {
    // No storage (a private window that refuses it): the page then waits only on ?checkout=success
  }
}

/** A recent note for the organisation, or null (the note stays: `forgetBillingLeave` removes it). */
export function readBillingLeave(storage: StorageLike | null, orgId: string, now: number): BillingLeave | null {
  let raw: string | null = null
  try {
    raw = storage?.getItem(storageKey(orgId)) ?? null
  } catch {
    return null
  }
  if (!raw) return null
  try {
    const note = JSON.parse(raw) as Partial<BillingLeave>
    if (typeof note.at !== 'number' || now - note.at > BILLING_LEAVE_MAX_AGE_MS || now < note.at) return null
    if (typeof note.planId !== 'string' || typeof note.cancelAtPeriodEnd !== 'boolean') return null
    return { status: (note.status ?? null) as BillingStatus | null, planId: note.planId, cancelAtPeriodEnd: note.cancelAtPeriodEnd, at: note.at }
  } catch {
    return null
  }
}

/** Removes the organisation's note. */
export function forgetBillingLeave(storage: StorageLike | null, orgId: string): void {
  try {
    storage?.removeItem(storageKey(orgId))
  } catch {
    // Nothing to remove where storage is refused
  }
}

/** Reads and removes the note: it serves one return only. */
export function takeBillingLeave(storage: StorageLike | null, orgId: string, now: number): BillingLeave | null {
  const note = readBillingLeave(storage, orgId, now)
  forgetBillingLeave(storage, orgId)
  return note
}

/** Whether the view shows what the provider did: it differs from the note, or (no note) a paid status. */
export function billingSettled(view: Pick<BillingViewData, 'status' | 'plan' | 'cancelAtPeriodEnd'>, before: BillingLeave | null): boolean {
  if (!before) return view.status === 'active' || view.status === 'trialing'
  return view.status !== before.status || view.plan.id !== before.planId || view.cancelAtPeriodEnd !== before.cancelAtPeriodEnd
}

/** The subscription was cancelled: its period ends and is not renewed, whether the provider says `canceled` at once or at the end. */
export const billingEnds = (view: Pick<BillingViewData, 'status' | 'cancelAtPeriodEnd'>): boolean => view.cancelAtPeriodEnd || view.status === 'canceled'

/** What the end of the paid period is called: the day it goes on, or the one it ends on, or ended on. */
export const periodEndKey = (view: Pick<BillingViewData, 'status' | 'cancelAtPeriodEnd' | 'currentPeriodEnd'>, now: number): string =>
  !billingEnds(view) ? 'web.settings.billing.renewsOn' : Date.parse(view.currentPeriodEnd ?? '') > now ? 'web.settings.billing.endsOn' : 'web.settings.billing.endedOn'

/** After a failed payment: until when the plan stays, or since when it is gone. */
export function pastDueWords(view: Pick<BillingViewData, 'graceEndsAt'>, now: number): { key: string; on: string | null } {
  if (!view.graceEndsAt) return { key: 'web.settings.billing.pastDue', on: null }
  return { key: Date.parse(view.graceEndsAt) > now ? 'web.settings.billing.pastDueUntil' : 'web.settings.billing.pastDueEnded', on: view.graceEndsAt }
}

/** A subscription that goes on (the API's rule for `already_subscribed`): another plan is taken in the billing portal, not in a checkout. */
export const hasSubscription = (view: Pick<BillingViewData, 'status'>): boolean => view.status === 'active' || view.status === 'trialing' || view.status === 'past_due'

/** A plan that can be bought: another one, or the one that was cancelled, to go on with it. */
export const mayChoosePlan = (plan: { purchasable: boolean; current: boolean }, view: Pick<BillingViewData, 'status'>): boolean => plan.purchasable && (!plan.current || view.status === 'canceled')

export const BILLING_POLL_EVERY_MS = 2000
export const BILLING_POLL_MAX_MS = 30_000

export interface PollDeps {
  read(): Promise<BillingViewData>
  sleep(ms: number): Promise<void>
  now(): number
  /** Each answer, as it arrives. */
  onView?(view: BillingViewData): void
  /** Stops the loop (the page closed). */
  cancelled?(): boolean
}

/**
 * Reads `billing.get` until it is settled or 30 s passed: `settled` true with the view that showed the change, false
 * with the last view after 30 s. A failed read ends the loop by throwing.
 */
export async function pollBilling(before: BillingLeave | null, deps: PollDeps, everyMs = BILLING_POLL_EVERY_MS, maxMs = BILLING_POLL_MAX_MS): Promise<{ settled: boolean; view: BillingViewData | null }> {
  const start = deps.now()
  let view: BillingViewData | null = null
  for (;;) {
    if (deps.cancelled?.()) return { settled: false, view }
    view = await deps.read()
    deps.onView?.(view)
    if (billingSettled(view, before)) return { settled: true, view }
    if (deps.now() - start + everyMs > maxMs) return { settled: false, view }
    await deps.sleep(everyMs)
  }
}

/** A fresh `Idempotency-Key` for one press of a plan's button. */
export function checkoutKey(random: () => string = () => crypto.randomUUID()): string {
  return `checkout-${random()}`
}
