/** JSY-2.1 (#1090): the jobs that keep work items and tickets in step. */
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Counter } from '../../observability/metrics.ts'
import { createApplyHandler, type ApplyDeps } from './apply.ts'
import { createHearHandler, type HearDeps } from './hear.ts'
import { lookAfterWebhooks, type HookDeps } from './hooks.ts'
import { TRACKER_APPLY_JOB, TRACKER_HEAR_JOB, TRACKER_WEBHOOKS_JOB } from './queue.ts'

export interface TrackerSyncJobDeps extends Omit<HearDeps, 'apply'>, Pick<HookDeps, 'auditSink' | 'publicUrl'> {
  enabled(orgId: string): boolean
  onActivityJob?: (subscriber: string) => void
  /** `tracker_changes_total{result}` and `tracker_webhook_checks_total{result}` */
  syncMetrics?: { changes: Counter; checks: Counter }
}

const TRACKER = '01a2273d-97a2-7000-9e62-918f72541c90'

export function registerTrackerSyncJobs(registry: JobRegistry, deps: TrackerSyncJobDeps): void {
  if (registry.has(TRACKER_APPLY_JOB)) return
  const { connections, enabled, comments, auditSink, publicUrl, onActivityJob, syncMetrics, metrics } = deps
  const applying: ApplyDeps = { enabled, auditSink, ...(onActivityJob ? { onActivityJob } : {}), ...(syncMetrics ? { changes: syncMetrics.changes } : {}) }
  const apply = createApplyHandler(applying)
  registry.register(TRACKER_APPLY_JOB, {
    samplePayload: { trackerId: TRACKER },
    async handler(payload, ctx) {
      await apply(payload, ctx)
    },
  })
  const hear = createHearHandler({ connections, comments, apply: applying, ...(metrics ? { metrics } : {}) })
  registry.register(TRACKER_HEAR_JOB, {
    samplePayload: { trackerId: TRACKER, failures: 0 },
    async handler(payload, ctx) {
      await hear(payload, ctx)
    },
  })
  registry.register(TRACKER_WEBHOOKS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 600 },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      await lookAfterWebhooks({ db: ctx.db, auditSink, connections, publicUrl, enabled, now: () => ctx.now().getTime(), ...(syncMetrics ? { checks: syncMetrics.checks } : {}) }, ctx)
    },
  })
}
