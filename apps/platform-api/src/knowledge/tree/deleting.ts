/**
 * KNW-2 (#1941): a page, a folder or a file is deleted with everything below it (deletions.ts says what becomes of it), in the caller's
 * transaction, which holds the organisation's knowledge lock (`lockKnowledge`).
 *
 * It is deleted only when there is still as much as the person was told. What only other people may open is not deleted by somebody who
 * does not see it (`hidden`), a connected source keeps what it has at the source (`connected`), and a file that proves an entry of a
 * document's earlier history stays (`file_is_proof`, JSY-5).
 *
 * After 30 days, or when somebody says so, the files go to `knowledge.purge`, as one that is deleted alone.
 */
import { isDbUnavailable, type Db, type OrgTx } from '@nexgile/db'
import type { KnowledgeDeletion, KnowledgeTreeCounts, KnowledgeTreeRef } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { everyFile, keepNames, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { forgetMeeting } from '../meetings/store.ts'
import { forgetProposalsOf } from '../proofs.ts'
import { enqueuePurge } from '../queue.ts'
import { readersMayDiffer } from '../readers/moved.ts'
import { forgetFollowed, replacedDue } from '../version-texts.ts'
import { forgotten } from '../withdrawals/store.ts'
import { deletionJson, recordTogether, requireDeletion, says, tooOld } from './deletions.ts'
import { inside } from './inside.ts'
import { isConnected, refuse } from './place.ts'

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

/** Deletes what `item` names with everything below it, when it is as much as `told`. */
export async function deleteTogether(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, projectId: string | null, item: KnowledgeTreeRef, told: KnowledgeTreeCounts, now: Date): Promise<KnowledgeDeletion> {
  const going = await inside(tx, projectId, item, { lock: true })
  const { counts, files } = going
  if (going.refused === 'connected') throw isConnected()
  if (going.refused === 'hidden') throw refuse('hidden', 'Something in it can only be opened by other people, so it is not deleted here.', { hidden: going.hidden })
  if (going.refused === 'proof') throw new ApiError('file_is_proof', undefined, { details: { entries: going.proves } })
  if (counts.pages !== told.pages || counts.files !== told.files || counts.folders !== told.folders) {
    throw refuse('changed', 'What is in it changed in the last moment. Look at the number once more.', { counts })
  }
  const id = Bun.randomUUIDv7()
  const [folderIds, fileIds] = [uuids(going.folders.map((f) => f.id)), files.map((f) => f.id)]
  await tx.named('knowledge.tree.deletion')`
    insert into knowledge_deletions (id, org_id, project_id, kind, name, parent_id, position, above, folders, deleted_by, deleted_at)
    select ${id}, ${tx.orgId}, ${projectId}::uuid, ${going.kind}, ${going.name}, ${going.parentId}::uuid, ${going.position}::text, ${uuids(going.above)}::uuid[],
      coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'parentId', k.parent_id, 'name', k.name, 'pageId', k.page_id, 'position', k.position, 'createdBy', k.created_by, 'createdAt', k.created_at,
        'takesMail', exists (select 1 from knowledge_mail_addresses m where m.org_id = k.org_id and m.folder_id = k.id)) order by g.n), '[]'), ${actor.userId}, ${now}
    from unnest(${folderIds}::uuid[]) with ordinality g(id, n) join knowledge_folders k on k.org_id = ${tx.orgId} and k.id = g.id`
  if (files.length > 0) {
    await tx.named('knowledge.tree.delete_files')`
      update knowledge_files f set deletion_id = ${id}, deleted_from = ${says(tx)}, status = 'deleted', name = 'deleted:' || f.id, folder_id = null, position = null,
        source_id = null, external_id = null, source_url = null, source_state = null, ${forgotten(tx)}, updated_at = ${now}
      where f.org_id = ${tx.orgId} and f.id = any(${uuids(fileIds)}::uuid[])`
    await tx.named('knowledge.tree.delete_documents')`
      update spec_documents set deleted_at = ${now} where org_id = ${tx.orgId} and id = any(${uuids(files.flatMap((f) => f.documentId ?? []))}::uuid[]) and deleted_at is null`
    await keepNames(tx, files)
    await forgetFollowed(tx, fileIds)
    await replacedDue(tx, fileIds)
  }
  await tx.named('knowledge.tree.delete_folders')`delete from knowledge_folders where org_id = ${tx.orgId} and id = any(${folderIds}::uuid[])`
  await readersMayDiffer(tx, projectId)
  await recordTogether(tx, ctx, actor, 'specs.knowledge.tree_deleted', { deletionId: id }, projectId, { project_id: projectId, ...counts })
  return deletionJson(await requireDeletion(tx, projectId, id, now))
}

/** Nothing can bring these files back any more: their rows and stored bytes go within minutes. */
async function letGo(tx: OrgTx, deletionId: string): Promise<void> {
  await tx.named('knowledge.tree.hold_deletion')`select 1 from knowledge_deletions where org_id = ${tx.orgId} and id = ${deletionId} for update`
  const files = await everyFile(tx, () => tx.named('knowledge.tree.let_go')<{ id: string }>`
    update knowledge_files set deletion_id = null, deleted_from = null where org_id = ${tx.orgId} and deletion_id = ${deletionId} returning id`)
  for (const { id } of files) {
    await forgetProposalsOf(tx, id)
    await forgetMeeting(tx, id)
    await enqueuePurge(tx, id)
  }
  await tx.named('knowledge.tree.forget_deletion')`delete from knowledge_deletions where org_id = ${tx.orgId} and id = ${deletionId}`
}

/** Deletes it for good now, because somebody said so. */
export async function deleteForGood(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, projectId: string | null, id: string, now: Date): Promise<void> {
  const { counts } = deletionJson(await requireDeletion(tx, projectId, id, now))
  await letGo(tx, id)
  await recordTogether(tx, ctx, actor, 'specs.knowledge.tree_purged', { deletionId: id }, projectId, { project_id: projectId, ...counts })
}

const BATCH = 100

/** What was deleted 30 days ago goes for good. One that cannot go keeps no other from it. */
export async function purgeDeletions(db: Db, nowMs: number, opts: { batch?: number } = {}): Promise<{ purged: number; failed: Array<{ orgId: string; kind: 'knowledge_deletion'; id: string; error: unknown }> }> {
  const cutoff = tooOld(new Date(nowMs))
  const batch = opts.batch ?? BATCH
  const out: Awaited<ReturnType<typeof purgeDeletions>> = { purged: 0, failed: [] }
  for (;;) {
    const due = await db.system(
      'retention.sweep',
      (tx) => tx.named('knowledge.tree.due')<{ orgId: string; id: string }>`
        select org_id as "orgId", id from knowledge_deletions where deleted_at <= ${cutoff} and id <> all(${uuids(out.failed.map((f) => f.id))}::uuid[]) order by deleted_at limit ${batch}`,
      { name: 'knowledge.tree.due' },
    )
    for (const { orgId, id } of due) {
      try {
        await db.withOrg(orgId, (tx) => letGo(tx, id), { name: 'knowledge.tree.purge', privateAreas: 'platform' })
        out.purged++
      } catch (error) {
        if (isDbUnavailable(error) && error.reason !== 'statement_timeout') throw error
        out.failed.push({ orgId, kind: 'knowledge_deletion', id, error })
      }
    }
    if (due.length < batch) return out
  }
}
