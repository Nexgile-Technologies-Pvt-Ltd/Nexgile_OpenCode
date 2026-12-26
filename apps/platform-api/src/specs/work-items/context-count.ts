/**
 * WI-3: how many links an item's Context holds, for its limit of 50 (`WORK_ITEM_LIMITS.contextLinksPerItem`): the rows
 * of `work_item_context_links` and the item's knowledge links (SAG-02's `knowledge_links`), each counted while its
 * target is there (a document of a live spec, a file that is not deleted), as the Context lists them. A link to a
 * deleted document or file is not shown and does not count; it comes back with its target (a restore), or goes with it
 * (the purge).
 *
 * Both writers take `lockItemLinks` first (context.ts and the knowledge route), so the count holds until they commit.
 */
import { wholeProject, type OrgTx } from '@nexgile/db'
import { countsIn } from '../../knowledge/shared/rule.ts'

/** One writer of an item's Context at a time (the key SAG-02's knowledge links already took for their own count). */
export async function lockItemLinks(tx: OrgTx, itemId: string): Promise<void> {
  await tx.named('specs.work_items.context_lock')`select pg_advisory_xact_lock(hashtextextended(${`knowledge-links:work_item:${itemId}`}, 0))`
}

/** The Context links of an item whose target is there: documents, feedback items and themes, and knowledge files, with `projectId` those that count in the item's project (SRC-8). */
export async function liveContextCount(tx: OrgTx, itemId: string, projectId: string | null): Promise<number> {
  const rows = await tx.named('specs.work_items.context_count')<{ n: number }>`
    select (
      (select count(*) from work_item_context_links c
         left join spec_documents d on d.id = c.document_id and d.org_id = c.org_id
         left join specs s on s.id = d.spec_id and s.org_id = d.org_id
       where c.org_id = ${tx.orgId} and c.item_id = ${itemId}
         and (c.document_id is null or (d.deleted_at is null and s.deleted_at is null)))
      + (select count(*) from knowledge_links k join knowledge_files f on f.id = k.file_id and f.org_id = k.org_id
         where k.org_id = ${tx.orgId} and k.target_type = 'work_item' and k.target_id = ${itemId} and f.status <> 'deleted' and ${countsIn(tx, projectId)})
    )::int as n`
  return rows[0]?.n ?? 0
}

/**
 * The same for the limit: a link takes a place too when this person may not read its file (SRC-6), when that is not shared with
 * the project any more, and when its target is outside their part of the project (SGN-7).
 */
export const countOfContext = (tx: OrgTx, itemId: string): Promise<number> => wholeProject(tx, () => tx.readFilesAs('platform', () => liveContextCount(tx, itemId, null)))
