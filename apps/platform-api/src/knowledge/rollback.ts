/**
 * Withdrawing SAG-02 (`scripts/knowledge-rollback.ts`): deletes the stored copy of every version of every knowledge
 * file, in every organisation, with PLT-17's `delete` (the object becomes `deleting`, the organisation's storage
 * usage goes down, a `storage.delete` job is queued and `object.deleted` audited) and then its `purge` (every stored
 * version, then the `objects` row, whose cascade removes the `knowledge_versions` row), so no stored bytes outlive the
 * knowledge tables. The repository's migrations are forward only (docs/cloud/database.md), so SAG-02 has no down
 * file: the tables go in a later contract migration, run after this.
 *
 * The objects are found across organisations through `db.system('knowledge.rollback')` (SYSTEM_DB_USES.md): object
 * ids and organisation ids only, never a file name. Each delete runs in its organisation's `withOrg`. Safe to run
 * again: a stopped run leaves objects `deleting` or as they were, and the next run deletes and purges what is left.
 */
import type { Db } from '@nexgile/db'
import type { ObjectsService } from '../modules/storage/objects-service.ts'

/** PLT-17's class of knowledge objects (src/knowledge/object-class.ts). */
const KNOWLEDGE_CLASS = 'knowledge'
/** Objects listed (and deleted) per round. */
export const ROLLBACK_BATCH = 500

export interface KnowledgeObjectsCount {
  organisations: number
  objects: number
}

export interface KnowledgeRollbackResult extends KnowledgeObjectsCount {
  /** Stored versions removed (an object can hold several in a versioned bucket). */
  versions: number
  /** Objects whose purge failed (still `deleting`; the next run purges them). */
  failed: number
}

/** What a run would remove: the knowledge objects of every organisation, counted. */
export async function countKnowledgeObjects(db: Db): Promise<KnowledgeObjectsCount> {
  const [row] = await db.system(
    'knowledge.rollback',
    (tx) => tx.named('knowledge.rollback.count')<{ organisations: number; objects: number }>`
      select count(distinct org_id)::int as organisations, count(*)::int as objects from objects where class = ${KNOWLEDGE_CLASS}`,
    { name: 'knowledge.rollback.count' },
  )
  return { organisations: row?.organisations ?? 0, objects: row?.objects ?? 0 }
}

/**
 * Deletes and purges every knowledge object, `batch` at a time in id order. A purge that fails (the store refused) is
 * counted in `failed` and the run goes on; `onBatch` is called after each round with the totals so far.
 */
export async function removeKnowledgeObjects(
  deps: { db: Db; objects: Pick<ObjectsService, 'delete' | 'purge'> },
  opts: { batch?: number; onBatch?: (sofar: KnowledgeRollbackResult) => void } = {},
): Promise<KnowledgeRollbackResult> {
  const batch = opts.batch ?? ROLLBACK_BATCH
  const organisations = new Set<string>()
  const result: KnowledgeRollbackResult = { organisations: 0, objects: 0, versions: 0, failed: 0 }
  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    const rows = await deps.db.system(
      'knowledge.rollback',
      (tx) => tx.named('knowledge.rollback.list')<{ id: string; orgId: string }>`
        select id, org_id as "orgId" from objects where class = ${KNOWLEDGE_CLASS} and id > ${after}::uuid order by id limit ${batch}`,
      { name: 'knowledge.rollback.list' },
    )
    if (rows.length === 0) break
    after = rows[rows.length - 1]!.id
    const byOrg = new Map<string, string[]>()
    for (const r of rows) byOrg.set(r.orgId, [...(byOrg.get(r.orgId) ?? []), r.id])
    for (const [orgId, ids] of byOrg) {
      organisations.add(orgId)
      await deps.db.withOrg(
        orgId,
        async (tx) => {
          for (const id of ids) await deps.objects.delete(tx, orgId, id)
        },
        { name: 'knowledge.rollback.delete', files: 'platform' },
      )
      for (const id of ids) {
        try {
          result.versions += (await deps.objects.purge(orgId, id)).deletedVersions
          result.objects += 1
        } catch {
          result.failed += 1
        }
      }
    }
    result.organisations = organisations.size
    opts.onBatch?.({ ...result })
    if (rows.length < batch) break
  }
  return result
}
