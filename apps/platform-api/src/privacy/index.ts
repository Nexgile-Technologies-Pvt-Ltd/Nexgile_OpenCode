/**
 * Privacy (OPS-07): the worker's jobs. `privacy.deletion` (every 15 minutes) runs the deletion requests that are due;
 * `privacy.retention` (hourly) enforces the retention periods of docs/privacy/data-inventory.md. The routes are in
 * handlers.ts and the request rows in requests.ts.
 */
import type { JobRegistry } from '../jobs/registry.ts'
import type { RunnerProvider } from '../modules/runners/provider.ts'
import type { VolumeSnapshots } from '../modules/runners/volume-snapshots.ts'
import { registerDeletionJob, type DeletionDeps } from './deletion-job.ts'
import { registerRetentionJob, type RetentionDeps } from './retention-job.ts'

export { DELETION_JOB, registerDeletionStep, StepWaiting, type DeletionStepContext, type DeletionStepFn } from './deletion-job.ts'
export { RETENTION_JOB } from './retention-job.ts'

/** The volume snapshots of a runner provider that takes them itself (the hosted one), or null. */
export function providerSnapshots(provider: RunnerProvider | null | undefined): VolumeSnapshots | null {
  const p = provider as Partial<VolumeSnapshots> | null | undefined
  return p && typeof p.listSnapshots === 'function' && typeof p.deleteSnapshot === 'function' ? (p as VolumeSnapshots) : null
}

export function registerPrivacyJobs(registry: JobRegistry, deps: () => DeletionDeps & Pick<RetentionDeps, 'notifier'>): void {
  registerDeletionJob(registry, deps)
  registerRetentionJob(registry, () => {
    const d = deps()
    return { db: d.db, config: d.config, auditSink: d.auditSink, notifier: d.notifier, runners: d.runners, metrics: d.metrics }
  })
}
