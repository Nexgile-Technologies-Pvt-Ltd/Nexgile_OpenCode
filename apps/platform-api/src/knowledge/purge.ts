/**
 * The purge job (SAG-02 step 3, `knowledge.purge` `{ fileId }`), queued by the delete route in the transaction that
 * marks the file `deleted`: PLT-17's `delete` for each version's object and then the file's rows, in one
 * transaction; then, at once, PLT-17's `purge` of each object, so the stored bytes are gone within minutes (the
 * `storage.delete` jobs `delete` queued find nothing left). PLT-02 retries a failure with its backoff, always well
 * within 24 hours. A second run finds no file and does nothing.
 */
import type { JobContext } from '../jobs/registry.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import { PURGE_JOB } from './queue.ts'
import { releaseRecordings } from './recordings/store.ts'
import { dropFilesQuoting } from '../specs/old-system-files/store.ts'

export interface PurgeDeps {
  objects: Pick<ObjectsService, 'delete' | 'purge'>
}

export type PurgeOutcome = { status: 'purged'; objects: number } | { status: 'skipped' }

function fileIdOf(payload: Record<string, unknown>): string {
  const fileId = payload.fileId
  if (typeof fileId !== 'string' || !/^[0-9a-f-]{36}$/.test(fileId)) throw new TypeError(`${PURGE_JOB}: payload needs fileId`)
  return fileId
}

export function createPurgeHandler(deps: PurgeDeps | (() => PurgeDeps)) {
  const get = typeof deps === 'function' ? deps : () => deps
  return async function purge(payload: Record<string, unknown>, ctx: Pick<JobContext, 'orgId' | 'db' | 'log'>): Promise<PurgeOutcome> {
    const d = get()
    if (!ctx.orgId) throw new TypeError(`${PURGE_JOB}: the job has no organisation`)
    const orgId = ctx.orgId
    const fileId = fileIdOf(payload)
    const objectIds = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const file = await tx.named('knowledge.purge.lock')<{ status: string; canComeBack: boolean }>`select status, deletion_id is not null as "canComeBack" from knowledge_files where id = ${fileId} and org_id = ${orgId} for update`
        // Gone already (a second run), or not deleted (never queued for a live file, or one that can be brought back): nothing to do.
        if (file[0]?.status !== 'deleted' || file[0].canComeBack) return null
        // a version refused for its personal data has no object any more
        const versions = await tx.named('knowledge.purge.versions')<{ objectId: string }>`
          select object_id as "objectId" from knowledge_versions where file_id = ${fileId} and org_id = ${orgId} and object_id is not null`
        // OLD-7: with its words go the files of published old systems that quote it; before any bytes are given free, as in removal/job.ts
        const quoting = await dropFilesQuoting(tx, fileId)
        for (const v of versions) await d.objects.delete(tx, orgId, v.objectId)
        for (const id of quoting) await d.objects.delete(tx, orgId, id)
        // DRD-14: a recording that is kept beside its transcript
        const recordings = await releaseRecordings(tx, d.objects, fileId)
        await tx.named('knowledge.purge.rows')`delete from knowledge_files where id = ${fileId} and org_id = ${orgId}`
        return [...versions.map((v) => v.objectId), ...quoting, ...recordings]
      },
      { name: 'knowledge.purge', files: 'platform' },
    )
    if (!objectIds) {
      ctx.log.debug('Knowledge purge skipped', { event: 'knowledge.purge_skipped', file_id: fileId })
      return { status: 'skipped' }
    }
    for (const id of objectIds) await d.objects.purge(orgId, id)
    ctx.log.info('Knowledge file purged', { event: 'knowledge.purge_finished', file_id: fileId, objects: objectIds.length })
    return { status: 'purged', objects: objectIds.length }
  }
}
