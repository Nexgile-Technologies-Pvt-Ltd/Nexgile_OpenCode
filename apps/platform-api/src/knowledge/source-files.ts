/**
 * SRC-11 (#914): the files of a connected source of which only the text is kept, and what is read of them again after a sync:
 * the ones the source did not give for their first reading, and those that an older converter read (DRD-1), so that nobody
 * has to start it. The latter are at most `READ_AGAIN_A_DAY` a day (reconvert.ts), so that the source is not asked for
 * everything at once.
 */
import type { OrgTx } from '@nexgile/db'
import { ownerRefOf } from './object-ref.ts'
import { enqueueIngest, enqueueReadAgain } from './queue.ts'
import { KNOWLEDGE_CONVERTER_VERSION } from './reading-report.ts'

/** Files of a source that an improved converter reads again in a day: 50,000 of them in ten days. */
export const READ_AGAIN_A_DAY = 5_000
/** Files one sync asks for again that the source did not give before. */
export const UNREAD_BATCH = 500

/** `with recursive ${filesOfSource(…)}`: the ids of a source's files, `mine`, with those attached to its emails, which have no source of their own. */
export const filesOfSource = (tx: OrgTx, sourceId: string) => tx.fragment`mine as (
  select f.id from knowledge_files f where f.org_id = ${tx.orgId} and f.source_id = ${sourceId} and f.status <> 'deleted'
  union
  select f.id from knowledge_files f join mine on f.attached_to = mine.id where f.org_id = ${tx.orgId} and f.source_id is null and f.status <> 'deleted'
)`

/** The original of a version that was at its source is stored from now on, as `object`; its text stays as it is. */
export async function storeOriginal(tx: OrgTx, at: { fileId: string; version: number }, object: { objectId: string; sizeBytes: number; sha256: string }): Promise<void> {
  await tx.named('knowledge.originals.owner')`update objects set owner_ref = ${ownerRefOf(at.fileId)} where id = ${object.objectId} and org_id = ${tx.orgId}`
  await tx.named('knowledge.originals.store')`
    update knowledge_versions set object_id = ${object.objectId}, original_ref = null, text_bytes = null, size_bytes = ${object.sizeBytes}, sha256 = ${object.sha256}, sent_sha256 = null
    where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
}

/** At the end of a sync, in its transaction. Answers how many files go to their first conversion again. */
export async function readAfterSync(tx: OrgTx, sourceId: string, now: Date): Promise<number> {
  const unread = await tx.named('knowledge.originals.unread')<{ fileId: string; version: number }>`
    with recursive ${filesOfSource(tx, sourceId)}, unread as (
      select f.id from mine join knowledge_files f on f.id = mine.id and f.org_id = ${tx.orgId}
      where f.status = 'failed' and f.failed_reason = 'source_unavailable' order by f.id limit ${UNREAD_BATCH}
    )
    update knowledge_files f set status = 'processing', failed_reason = null, updated_at = now()
    from unread, knowledge_versions v
    where f.id = unread.id and f.org_id = ${tx.orgId} and v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version and v.original_ref is not null
    returning f.id as "fileId", v.version`
  for (const file of unread) await enqueueIngest(tx, { orgId: tx.orgId, fileId: file.fileId, version: file.version, synced: true, suffix: `unread-${Bun.randomUUIDv7()}` })
  const [old] = await tx.named('knowledge.originals.old')`
    with recursive ${filesOfSource(tx, sourceId)}
    select 1 from mine join knowledge_files f on f.id = mine.id and f.org_id = ${tx.orgId}
      join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where f.status = 'ready' and v.original_ref is not null and coalesce(v.converter_version, 0) < ${KNOWLEDGE_CONVERTER_VERSION} limit 1`
  if (old) await enqueueReadAgain(tx, { sourceId, day: now.toISOString().slice(0, 10), left: READ_AGAIN_A_DAY })
  return unread.length
}
