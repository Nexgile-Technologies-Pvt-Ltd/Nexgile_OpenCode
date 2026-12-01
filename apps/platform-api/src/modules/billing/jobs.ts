/**
 * The billing jobs of the worker role (PLT-16):
 *
 * - `billing.apply` (payload `{ provider, eventId }`, enqueued by the webhook route with the dedupe key
 *   `billing:<provider>:<eventId>`): applies one received event; an error is retried with the queue's backoff, and after
 *   the 8th attempt the event is marked `failed` with the error;
 * - `billing.grace`, every 15 minutes: the reminder 2 days before a past-due grace ends, and the move to `default`
 *   after it or at the end of a cancelled period;
 * - `billing.cleanup`, daily: received events older than 90 days are deleted;
 * - `billing.report_usage`, hourly: enqueues one `billing.report_usage_day` job per organisation, metered meter and day
 *   (yesterday from 02:00 UTC, and the day before as a catch-up; dedupe key `billing.usage:<org>:<meter>:<day>`), which
 *   sends that day's total with the idempotency key `<org>:<meter>:<day>` and records it, so a day is reported once.
 *   A day that still fails after its 8th attempt is logged at error and counted in `billing_usage_report_failures_total`.
 *
 * `registerBillingOrgHooks` adds PLT-04's `onOrgDeleted` hook: the organisation's subscriptions that are not `canceled`
 * are cancelled at the provider (`cancel:<subscription id>`); a failure fails the `org.on_deleted` job, which is retried.
 *
 * With `PLATFORM_BILLING_PROVIDER=none` only `billing.cleanup` runs. Kill switch: with `PLATFORM_BILLING_APPLY_PAUSED=1`
 * the worker does not take `billing.apply` and `billing.grace` jobs: they stay queued (webhooks are still verified,
 * stored and acknowledged) and run in order once it is unset and the worker restarts. Usage reporting goes on.
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import { registerOnOrgDeleted } from '../orgs/hooks.ts'
import { REPORT_DAY_JOB, type BillingServices } from './service.ts'
import { APPLY_JOB } from './store.ts'

export const GRACE_JOB = 'billing.grace'
export const CLEANUP_JOB = 'billing.cleanup'
export const GRACE_EVERY_SECONDS = 900
export const CLEANUP_EVERY_SECONDS = 86_400
export const APPLY_MAX_ATTEMPTS = 8
export const REPORT_JOB = 'billing.report_usage'
export const REPORT_EVERY_SECONDS = 3600

/** The job kinds the pause holds back. */
export const PAUSABLE_JOBS = [APPLY_JOB, GRACE_JOB] as const

export function registerBillingJobs(registry: JobRegistry, billing: BillingServices, logger: Logger): void {
  if (!billing.enabled) {
    // billing off: nothing to apply; events received while it was on still age out
  } else if (billing.config.applyPaused) {
    logger.warn('Billing events are stored but not applied: PLATFORM_BILLING_APPLY_PAUSED=1', { event: 'billing_apply_paused', jobs: [...PAUSABLE_JOBS] })
  } else {
    if (!registry.has(APPLY_JOB)) {
      registry.register(APPLY_JOB, {
        samplePayload: { provider: 'fake', eventId: 'fake_evt_3dJq0w7mYk2r9TfLx8VbNg' },
        maxAttempts: APPLY_MAX_ATTEMPTS,
        async handler(payload, ctx) {
          const provider = String(payload.provider ?? '')
          const eventId = String(payload.eventId ?? '')
          try {
            await billing.applyEvent(provider, eventId, { log: ctx.log })
          } catch (err) {
            if (ctx.attempt >= ctx.maxAttempts) await billing.failEvent(provider, eventId, err).catch(() => {})
            throw err
          }
        },
      })
    }
    if (!registry.has(GRACE_JOB)) {
      registry.register(GRACE_JOB, {
        samplePayload: {},
        schedule: { everySeconds: GRACE_EVERY_SECONDS },
        maxAttempts: 3,
        async handler(_payload, ctx) {
          await billing.runGrace({ log: ctx.log })
        },
      })
    }
  }
  if (billing.enabled && !registry.has(REPORT_JOB)) {
    registry.register(REPORT_JOB, {
      samplePayload: {},
      schedule: { everySeconds: REPORT_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const n = await billing.enqueueUsageReports()
        if (n > 0) ctx.log.debug('Usage report days checked', { event: 'billing_usage_report_queued', days: n })
      },
    })
    registry.register(REPORT_DAY_JOB, {
      samplePayload: { orgId: '01934f5e-7a1b-7c3d-8e9f-00000000000a', meter: 'runner.seconds', day: '2026-11-29', subscriptionRef: 'fake_sub_6yJp2Lq0' },
      maxAttempts: 8,
      async handler(payload, ctx) {
        const input = { orgId: String(payload.orgId ?? ''), meter: String(payload.meter ?? ''), day: String(payload.day ?? ''), subscriptionRef: String(payload.subscriptionRef ?? '') }
        try {
          const r = await billing.reportUsageDay(input)
          if (r === 'reported') ctx.log.info('Usage reported to the billing provider', { event: 'billing_usage_reported', org_id: input.orgId, meter: input.meter, day: input.day })
        } catch (err) {
          if (ctx.attempt >= ctx.maxAttempts) {
            billing.metrics.usageReportFailures.inc()
            ctx.log.error('A day of usage could not be reported to the billing provider', { event: 'billing_usage_report_failed', org_id: input.orgId, meter: input.meter, day: input.day, err })
          }
          throw err
        }
      },
    })
  }
  if (!registry.has(CLEANUP_JOB)) {
    registry.register(CLEANUP_JOB, {
      samplePayload: {},
      schedule: { everySeconds: CLEANUP_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const deleted = await billing.cleanup()
        if (deleted > 0) ctx.log.info('Old billing events deleted', { event: 'billing_cleanup', deleted })
      },
    })
  }
}

let orgHookRemover: (() => void) | null = null

/** PLT-04's `onOrgDeleted`: the deleted organisation's subscriptions are cancelled at the provider. */
export function registerBillingOrgHooks(billing: BillingServices): () => void {
  orgHookRemover?.()
  const remove = registerOnOrgDeleted('billing.subscriptions', async (orgId, ctx) => {
    await billing.cancelOrgSubscriptions(orgId, ctx.log)
  })
  orgHookRemover = () => {
    remove()
    orgHookRemover = null
  }
  return orgHookRemover
}
