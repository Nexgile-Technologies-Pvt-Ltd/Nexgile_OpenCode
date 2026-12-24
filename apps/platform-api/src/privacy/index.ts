/**
 * Privacy (OPS-07): the worker's jobs. `privacy.deletion` (every 15 minutes) runs the deletion requests that are due;
 * `privacy.retention` (hourly) enforces the retention periods of docs/privacy/data-inventory.md; `privacy.export` (one
 * job per export) builds an export's archive. The routes are in handlers.ts and export-handlers.ts, the request rows
 * in requests.ts and exports.ts.
 */
import type { AuditMetrics } from '../audit/sink.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import type { RunnerProvider } from '../modules/runners/provider.ts'
import type { VolumeSnapshots } from '../modules/runners/volume-snapshots.ts'
import { registerDeletionJob, type DeletionDeps } from './deletion-job.ts'
import { registerExportJob, type ExportDeps } from './export-job.ts'
import { registerRetentionJob, type RetentionDeps } from './retention-job.ts'

export { DELETION_JOB, registerDeletionStep, StepWaiting, type DeletionStepContext, type DeletionStepFn } from './deletion-job.ts'
export { safeSegment } from './export-archive.ts'
export { registerExportPart, type ExportPartContext, type ExportPartFn } from './export-job.ts'
export { EXPORT_JOB } from './exports.ts'
export { RETENTION_JOB } from './retention-job.ts'

/** The volume snapshots of a runner provider that takes them itself (the hosted one), or null. */
export function providerSnapshots(provider: RunnerProvider | null | undefined): VolumeSnapshots | null {
  const p = provider as Partial<VolumeSnapshots> | null | undefined
  return p && typeof p.listSnapshots === 'function' && typeof p.deleteSnapshot === 'function' ? (p as VolumeSnapshots) : null
}

export type PrivacyJobDeps = Omit<DeletionDeps, 'runners'> &
  Pick<RetentionDeps, 'notifier'> & {
    runners: DeletionDeps['runners'] & ExportDeps['runners']
    objects: ExportDeps['objects']
    runnerCalls: ExportDeps['runnerCalls']
    auditMetrics: AuditMetrics
  }

export function registerPrivacyJobs(registry: JobRegistry, deps: () => PrivacyJobDeps): void {
  registerDeletionJob(registry, deps)
  registerRetentionJob(registry, () => {
    const d = deps()
    return { db: d.db, config: d.config, auditSink: d.auditSink, notifier: d.notifier, runners: d.runners, metrics: d.metrics }
  })
  registerExportJob(registry, () => {
    const d = deps()
    return {
      db: d.db,
      config: d.config,
      logger: d.logger,
      auditSink: d.auditSink,
      auditMetrics: d.auditMetrics,
      now: d.now,
      objects: d.objects,
      runnerCalls: d.runnerCalls,
      runners: d.runners,
      metrics: d.metrics,
    }
  })
}
