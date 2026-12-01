/**
 * `file_transfers.sweep` (hourly, WEB-14): transfers past their day that never finished become `expired` (their
 * objects are deleted by PLT-17's `storage.sweep`, and the parts of an expired download are dropped here; S3's
 * lifecycle rule would drop them a day later anyway), and rows are deleted 30 days after they were created, or once
 * their workspace is deleted and they finished. Across organisations, through `Db.system('file_transfers.sweep')`
 * (SYSTEM_DB_USES.md): ids and states only, in batches of 1,000 per run. Safe to run twice.
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import type { ObjectsService } from '../storage/objects-service.ts'
import { sweepTransfers } from './store.ts'

export const TRANSFER_SWEEP_JOB = 'file_transfers.sweep'
export const TRANSFER_SWEEP_EVERY_SECONDS = 3600

export function registerFileTransferJobs(registry: JobRegistry, objects: Pick<ObjectsService, 'abortServerUpload'>): void {
  if (registry.has(TRANSFER_SWEEP_JOB)) return
  registry.register(TRANSFER_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: TRANSFER_SWEEP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const counts = await ctx.db.system('file_transfers.sweep', (tx) => sweepTransfers(tx, ctx.now()), { name: 'file_transfers.sweep' })
      let dropped = 0
      for (const a of counts.abandoned) {
        // Best effort: an upload the storage service cannot drop now goes with its lifecycle rule.
        const ok = await objects
          .abortServerUpload({ orgId: a.orgId, class: 'workspace_download', objectId: a.objectId, uploadId: a.uploadId })
          .then(() => true)
          .catch(() => false)
        if (ok) dropped++
      }
      ctx.log.info('File transfers swept', { event: 'file_transfers_sweep', expired: counts.expired, deleted: counts.deleted, parts_dropped: dropped })
    },
  })
}
