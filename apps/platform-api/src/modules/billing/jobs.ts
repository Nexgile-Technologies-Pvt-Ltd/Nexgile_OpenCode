/**
 * The billing jobs of the worker role (PLT-16):
 *
 * - `billing.apply` (payload `{ provider, eventId }`, enqueued by the webhook route with the dedupe key
 *   `billing:<provider>:<eventId>`): applies one received event; an error is retried with the queue's backoff, and after
 *   the 8th attempt the event is marked `failed` with the error;
 * - `billing.grace`, every 15 minutes: the reminder 2 days before a past-due grace ends, and the move to `default`
 *   after it or at the end of a cancelled period;
 * - `billing.cleanup`, daily: received events older than 90 days are deleted.
 *
 * With `PLATFORM_BILLING_PROVIDER=none` only `billing.cleanup` runs. Kill switch: with `PLATFORM_BILLING_APPLY_PAUSED=1`
 * the worker does not take `billing.apply` and `billing.grace` jobs: they stay queued (webhooks are still verified,
 * stored and acknowledged) and run in order once it is unset and the worker restarts.
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import type { BillingServices } from './service.ts'
import { APPLY_JOB } from './store.ts'

export const GRACE_JOB = 'billing.grace'
export const CLEANUP_JOB = 'billing.cleanup'
export const GRACE_EVERY_SECONDS = 900
export const CLEANUP_EVERY_SECONDS = 86_400
export const APPLY_MAX_ATTEMPTS = 8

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
