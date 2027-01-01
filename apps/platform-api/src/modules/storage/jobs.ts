/**
 * The storage jobs of the worker role (PLT-17):
 * - `storage.verify` (queued by `complete`): size, type and SHA-256 of an upload; `ready` or `rejected` (step 8);
 * - `storage.delete` (queued by `ObjectsService.delete`): every version of a `deleting` object, then its row;
 * - `storage.reseal` and `storage.drop_copy` (CTL-9): one file that came while its organisation changed over to its own key or back, and the copy of a file
 *   under the key that it had in the storage before, an hour later;
 * - `storage.sweep` (hourly) and `storage.usage` (daily): lifecycle.ts (step 9).
 * All are safe to run twice. A store that does not answer fails the attempt (`ObjectStoreUnavailableError`) and the
 * job runs again with PLT-02's backoff; the object stays `verifying` or `deleting` until then.
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import { deleteEverywhere, recountUsage, sweepStorage, SWEEP_EVERY_SECONDS, SWEEP_JOB, USAGE_EVERY_SECONDS, USAGE_JOB, type LifecycleDeps } from './lifecycle.ts'
import { DELETE_JOB, DROP_COPY_JOB, RESEAL_JOB, VERIFY_JOB, type ObjectsService } from './objects-service.ts'

const objectIdOf = (payload: Record<string, unknown>, kind: string): string => {
  const id = payload.object_id
  if (typeof id !== 'string') throw new TypeError(`${kind}: payload.object_id is missing`)
  return id
}

export function registerStorageJobs(registry: JobRegistry, objects: ObjectsService, lifecycle?: Omit<LifecycleDeps, 'db' | 'log'>): void {
  if (!registry.has(VERIFY_JOB)) {
    registry.register(VERIFY_JOB, {
      samplePayload: { object_id: '0195d8a4-6c1e-7a00-8000-000000000001' },
      async handler(payload, ctx) {
        if (!ctx.orgId) throw new TypeError(`${VERIFY_JOB}: the job has no organisation`)
        const r = await objects.verify(ctx.orgId, objectIdOf(payload, VERIFY_JOB))
        ctx.log.debug('Upload checked', { event: 'storage_verify', state: r.state, ...(r.reason ? { reason: r.reason } : {}) })
      },
    })
  }
  if (!registry.has(DELETE_JOB)) {
    registry.register(DELETE_JOB, {
      samplePayload: { object_id: '0195d8a4-6c1e-7a00-8000-000000000001' },
      async handler(payload, ctx) {
        if (!ctx.orgId) throw new TypeError(`${DELETE_JOB}: the job has no organisation`)
        const r = await objects.purge(ctx.orgId, objectIdOf(payload, DELETE_JOB))
        ctx.log.debug('Object deleted', { event: 'storage_delete', deleted_versions: r.deletedVersions })
      },
      evenLocked: true,
    })
  }
  // CTL-9: files that an organisation's own key opens, or not any more
  if (!registry.has(RESEAL_JOB)) {
    registry.register(RESEAL_JOB, {
      samplePayload: { object_id: '0195d8a4-6c1e-7a00-8000-000000000001', sealed: true },
      async handler(payload, ctx) {
        if (!ctx.orgId) throw new TypeError(`${RESEAL_JOB}: the job has no organisation`)
        if ((await objects.reseal(ctx.orgId, objectIdOf(payload, RESEAL_JOB), payload.sealed === true)) === 'later') throw new Error(`${RESEAL_JOB}: the file changed meanwhile`)
      },
    })
  }
  if (lifecycle && !registry.has(DROP_COPY_JOB)) {
    registry.register(DROP_COPY_JOB, {
      samplePayload: { bucket: 'objects', key: 'orgs/0195d8a4-6c1e-7a00-8000-000000000001/export/0195d8a4-6c1e-7a00-8000-000000000002' },
      async handler({ bucket, key }, ctx) {
        if ((bucket !== 'objects' && bucket !== 'exports') || typeof key !== 'string' || !ctx.orgId || !key.startsWith(`orgs/${ctx.orgId}/`)) throw new TypeError(`${DROP_COPY_JOB}: no such key`)
        await deleteEverywhere(lifecycle, bucket, key)
      },
      evenLocked: true,
    })
  }
  if (lifecycle && !registry.has(SWEEP_JOB)) {
    registry.register(SWEEP_JOB, {
      samplePayload: {},
      schedule: { everySeconds: SWEEP_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        await sweepStorage({ ...lifecycle, db: ctx.db, log: ctx.log }, { now: ctx.now() })
      },
    })
  }
  if (lifecycle && !registry.has(USAGE_JOB)) {
    registry.register(USAGE_JOB, {
      samplePayload: {},
      schedule: { everySeconds: USAGE_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const r = await recountUsage({ ...lifecycle, db: ctx.db, log: ctx.log })
        ctx.log.info('Storage usage recounted', { event: 'storage_usage', organisations: r.organisations, drifted: r.drifted })
      },
    })
  }
}
