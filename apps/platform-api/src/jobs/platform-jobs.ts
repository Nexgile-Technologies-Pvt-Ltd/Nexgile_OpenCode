/**
 * The worker's own recurring jobs (PLT-02):
 * - `retention.sweep`, daily: deletes `done` and `dead` jobs that finished more than 7 days ago (OPS-07 owns the
 *   retention policy and may change the period) and rate-limit windows that have ended;
 * - `rate_limit.cleanup`, every 5 minutes: deletes rate-limit windows that have ended;
 * - `idempotency.cleanup`, hourly: deletes stored Idempotency-Key answers older than 24 hours (PLT-13).
 */
import { createJobQueue, PostgresRateLimitStore } from '@nexgile/db'
import { IDEMPOTENCY_CLEANUP_EVERY_SECONDS, PostgresIdempotencyStore } from '../http/middleware/idempotency.ts'
import { defaultJobRegistry, type JobRegistry } from './registry.ts'

export const FINISHED_JOB_RETENTION_DAYS = 7
export const RETENTION_SWEEP_EVERY_SECONDS = 86_400
export const RATE_LIMIT_CLEANUP_EVERY_SECONDS = 300

export function registerPlatformJobs(registry: JobRegistry = defaultJobRegistry): void {
  if (!registry.has('retention.sweep')) {
    registry.register('retention.sweep', {
      samplePayload: {},
      schedule: { everySeconds: RETENTION_SWEEP_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const now = ctx.now()
        const jobs = await createJobQueue(ctx.db).deleteFinished(new Date(now.getTime() - FINISHED_JOB_RETENTION_DAYS * 86_400_000))
        const windows = await new PostgresRateLimitStore(ctx.db).deleteOld(now)
        ctx.log.info('Retention sweep done', { event: 'retention_sweep', jobs_deleted: jobs, rate_limit_windows_deleted: windows })
      },
    })
  }
  if (!registry.has('rate_limit.cleanup')) {
    registry.register('rate_limit.cleanup', {
      samplePayload: {},
      schedule: { everySeconds: RATE_LIMIT_CLEANUP_EVERY_SECONDS },
      maxAttempts: 2,
      async handler(_payload, ctx) {
        const windows = await new PostgresRateLimitStore(ctx.db).deleteOld(ctx.now())
        if (windows > 0) ctx.log.debug('Old rate-limit windows deleted', { event: 'rate_limit_cleanup', rate_limit_windows_deleted: windows })
      },
    })
  }
  if (!registry.has('idempotency.cleanup')) {
    registry.register('idempotency.cleanup', {
      samplePayload: {},
      schedule: { everySeconds: IDEMPOTENCY_CLEANUP_EVERY_SECONDS },
      maxAttempts: 2,
      async handler(_payload, ctx) {
        const keys = await new PostgresIdempotencyStore(ctx.db, { now: () => ctx.now().getTime() }).deleteExpired()
        if (keys > 0) ctx.log.debug('Expired idempotency keys deleted', { event: 'idempotency_cleanup', idempotency_keys_deleted: keys })
      },
    })
  }
}
