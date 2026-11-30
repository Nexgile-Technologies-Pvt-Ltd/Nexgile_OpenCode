/** The flags' daily clean-up job (OPS-16), run by the worker role: `feature_flag_changes` rows older than a year go. */
import type { JobRegistry } from '../jobs/registry.ts'
import { deleteOldFlagChanges } from './store.ts'

export const FLAG_CHANGES_CLEANUP_JOB = 'flags.changes_cleanup'

export function registerFlagJobs(registry: JobRegistry): void {
  if (registry.has(FLAG_CHANGES_CLEANUP_JOB)) return
  registry.register(FLAG_CHANGES_CLEANUP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const deleted = await deleteOldFlagChanges(ctx.db, ctx.now())
      ctx.log.info('Old feature flag changes deleted', { event: 'flags_changes_cleanup', rows_deleted: deleted })
    },
  })
}
