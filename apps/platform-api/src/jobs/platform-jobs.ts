/**
 * The worker's own recurring jobs (PLT-02):
 * - `retention.sweep`, daily: deletes `done` and `dead` jobs that finished more than 7 days ago, those that the clock queues at least
 *   once an hour and that went well after a day (OPS-07 owns the retention policy and may change the period), and rate-limit
 *   windows that have ended;
 * - `rate_limit.cleanup`, every 5 minutes: deletes rate-limit windows that have ended;
 * - `idempotency.cleanup`, hourly: deletes stored Idempotency-Key answers older than 24 hours (PLT-13);
 * - `identity.cleanup`, daily: deletes sign-in attempts and codes of the sign-in by email (ADR 0013) older than a day,
 *   and sessions revoked or expired more than 30 days ago (PLT-03);
 * - the organisation jobs `org.on_deleted`, `invitations.cleanup` and `org_slugs.cleanup` (PLT-04, modules/orgs/jobs.ts);
 * - the audit jobs `audit.seal`, `audit.verify`, `audit.anchor` and `audit.retention` (PLT-10, audit/jobs.ts).
 */
import { createJobQueue, PostgresRateLimitStore } from '@nexgile/db'
import { IDEMPOTENCY_CLEANUP_EVERY_SECONDS, PostgresIdempotencyStore } from '../http/middleware/idempotency.ts'
import { registerAuditJobs } from '../audit/jobs.ts'
import { cleanupIdentity } from '../modules/identity/store.ts'
import type { MetricsRegistry } from '../observability/metrics.ts'
import { registerOrgJobs } from '../modules/orgs/jobs.ts'
import { defaultJobRegistry, type JobRegistry } from './registry.ts'

export const FINISHED_JOB_RETENTION_DAYS = 7
/** What the clock queues at least once an hour is nine of ten jobs, also when nobody uses the platform: of those, what went well is kept a day. */
export const TICK_AT_LEAST_EVERY_SECONDS = 3_600
export const TICK_RETENTION_DAYS = 1
export const RETENTION_SWEEP_EVERY_SECONDS = 86_400
export const RATE_LIMIT_CLEANUP_EVERY_SECONDS = 300
export const IDENTITY_CLEANUP_EVERY_SECONDS = 86_400

export interface PlatformJobOptions {
  /** PLATFORM_AUDIT_RETENTION_DAYS (default 400). */
  auditRetentionDays?: number
  /** PLATFORM_ACTIVITY_RETENTION_DAYS (default 90). */
  activityRetentionDays?: number
  /** Where the jobs' metrics are counted (the service's registry). */
  metrics?: MetricsRegistry
}

export function registerPlatformJobs(registry: JobRegistry = defaultJobRegistry, options: PlatformJobOptions = {}): void {
  if (!registry.has('retention.sweep')) {
    registry.register('retention.sweep', {
      samplePayload: {},
      schedule: { everySeconds: RETENTION_SWEEP_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const now = ctx.now()
        const before = (days: number) => new Date(now.getTime() - days * 86_400_000)
        const ticks = registry.entries().flatMap(([kind, { schedule }]) => (schedule && schedule.everySeconds <= TICK_AT_LEAST_EVERY_SECONDS ? [kind] : []))
        const jobs = await createJobQueue(ctx.db).deleteFinished(before(FINISHED_JOB_RETENTION_DAYS), { kinds: ticks, before: before(TICK_RETENTION_DAYS) })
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
  if (!registry.has('identity.cleanup')) {
    registry.register('identity.cleanup', {
      samplePayload: {},
      schedule: { everySeconds: IDENTITY_CLEANUP_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const { attempts, emailCodes, sessions } = await cleanupIdentity(ctx.db, ctx.now().getTime())
        ctx.log.info('Identity cleanup done', { event: 'identity_cleanup', sign_in_attempts_deleted: attempts, email_codes_deleted: emailCodes, sessions_deleted: sessions })
      },
    })
  }
  registerOrgJobs(registry)
  registerAuditJobs(registry, { auditRetentionDays: options.auditRetentionDays ?? 400, activityRetentionDays: options.activityRetentionDays ?? 90, metrics: options.metrics })
}
