/**
 * The bytes of knowledge files whose rows are gone. A deleted file takes its bytes along (`knowledge.purge`); a project that is deleted for
 * good, or a private area (KNW-3), takes the rows of its files along and nothing of the store. So once a day (`specs.purge`) each object
 * of a knowledge file or a recording that no version names any more is deleted, and leaves the organisation's space.
 *
 * An object and the row that names it are made in one transaction. The day before one is looked at leaves time for an upload that is still
 * under way.
 */
import type { Db } from '@nexgile/db'
import type { ObjectsService } from '../modules/storage/objects-service.ts'

const LEFT_ALONE_MS = 86_400_000
const BATCH = 200

/** Deletes them and says how many; the job `storage.delete` of each removes the bytes. */
export async function deleteUnnamedFiles(db: Db, objects: Pick<ObjectsService, 'delete'>, nowMs: number, opts: { batch?: number } = {}): Promise<number> {
  const before = new Date(nowMs - LEFT_ALONE_MS)
  const batch = opts.batch ?? BATCH
  let deleted = 0
  for (let after = '00000000-0000-0000-0000-000000000000'; ; ) {
    const found = await db.system(
      'retention.sweep',
      (tx) => tx.named('knowledge.stored.unnamed')<{ id: string; orgId: string }>`
        select o.id, o.org_id as "orgId" from objects o
        where o.class in ('knowledge', 'knowledge_recording') and o.state in ('ready', 'verifying') and o.created_at <= ${before} and o.id > ${after}
          and not exists (select 1 from knowledge_versions v where v.object_id = o.id) and not exists (select 1 from knowledge_recordings r where r.object_id = o.id)
        order by o.id limit ${batch}`,
      { name: 'knowledge.stored.unnamed' },
    )
    for (const [orgId, rows] of Map.groupBy(found, (o) => o.orgId)) {
      deleted += await db.withOrg(
        orgId,
        async (tx) => {
          for (const { id } of rows) await objects.delete(tx, orgId, id)
          return rows.length
        },
        { name: 'knowledge.stored.delete' },
      )
    }
    if (found.length < batch) return deleted
    after = found.at(-1)!.id
  }
}
