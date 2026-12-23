/**
 * SRC-13 (#916): the threads that people saved (`knowledge_threads`): which there are, and which a sync has to read.
 *
 * A thread is `due` from the moment somebody sends it until a run has read it. A run that began with a sent thread reads the ones
 * that are due and leaves the others to the hour, so a new file is there soon, however many threads a project has.
 */
import type { OrgTx } from '@nexgile/db'
import { isChatKind } from '@nexgile/platform-client'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { forgetCited } from '../passages/store.ts'
import type { VersionRef } from '../page-store.ts'

export interface SavedThread {
  id: string
  externalId: string
  url: string | null
  savedAt: Date
}

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

/** The next threads for the run, in the order they came: all, or those that are due. The ones it read already count when it asks for the same page once more. */
export async function threadsToRead(tx: OrgTx, sourceId: string, of: { runId: string; after: string | null; whole: boolean; limit: number }): Promise<SavedThread[]> {
  return tx.named('knowledge.threads.to_read')<SavedThread>`
    select id, external_id as "externalId", url, saved_at as "savedAt" from knowledge_threads
    where org_id = ${tx.orgId} and source_id = ${sourceId} and (${of.after}::uuid is null or id > ${of.after}::uuid) and (${of.whole} or due or looked_in = ${of.runId}::uuid)
    order by id limit ${of.limit}`
}

/** The run read these. One that was sent once more meanwhile stays due. */
export async function threadsRead(tx: OrgTx, sourceId: string, runId: string, threads: readonly SavedThread[]): Promise<void> {
  if (threads.length === 0) return
  await tx.named('knowledge.threads.read')`
    update knowledge_threads t set due = false, looked_in = ${runId}
    from jsonb_to_recordset(${{ rows: threads.map((t) => ({ id: t.id, at: t.savedAt.toISOString() })) }}::jsonb -> 'rows') as r(id uuid, at timestamptz)
    where t.org_id = ${tx.orgId} and t.source_id = ${sourceId} and t.id = r.id and date_trunc('milliseconds', t.saved_at) = r.at`
}

export async function anyDue(tx: OrgTx, sourceId: string): Promise<boolean> {
  const [row] = await tx.named('knowledge.threads.due')`select 1 from knowledge_threads where org_id = ${tx.orgId} and source_id = ${sourceId} and due limit 1`
  return row !== undefined
}

/** Threads that are gone and of which no file came: there is nothing to keep them for. One with a file goes with it (`forgetThread`). */
export async function forgetWithoutFile(tx: OrgTx, sourceId: string, externalIds: readonly string[]): Promise<void> {
  if (externalIds.length === 0) return
  await tx.readFilesAs('platform', () => tx.named('knowledge.threads.without_file')`
    delete from knowledge_threads t where t.org_id = ${tx.orgId} and t.source_id = ${sourceId}
      and t.external_id in (select jsonb_array_elements_text(${{ ids: externalIds }}::jsonb -> 'ids'))
      and not exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.source_id = t.source_id and f.external_id = t.external_id and f.status <> 'deleted')`)
}

/** The file is deleted here: its thread is not read any more, and comes back only when somebody sends it again. Before the file forgets its source. */
export async function forgetThread(tx: OrgTx, fileId: string): Promise<void> {
  await tx.readFilesAs('platform', () => tx.named('knowledge.threads.forget')`
    delete from knowledge_threads t using knowledge_files f
    where f.id = ${fileId} and f.org_id = ${tx.orgId} and t.org_id = f.org_id and t.source_id = f.source_id and t.external_id = f.external_id`)
}

/** The sources lost their connection: nobody reads the threads any more. */
export async function forgetThreadsOf(tx: OrgTx, sourceIds: readonly string[]): Promise<void> {
  await tx.named('knowledge.threads.forget_sources')`delete from knowledge_threads where org_id = ${tx.orgId} and source_id = any(${uuids(sourceIds)}::uuid[])`
}

/**
 * Of a thread only what it says now is kept: what somebody took back or changed there stands in no earlier version here, in no
 * text that was kept of one, and in no passage that an answer cited. Called with the file locked, when its new version takes the
 * place of the one before; answers how many versions went. What a person quoted in a requirement is the requirement's.
 */
export async function forgetEarlier(tx: OrgTx, objects: Pick<ObjectsService, 'delete'>, at: VersionRef): Promise<number> {
  const earlier = await tx.named('knowledge.threads.earlier')<{ version: number; objectId: string | null; kind: string }>`
    select v.version, v.object_id as "objectId", s.kind from knowledge_files f
      join knowledge_sources s on s.org_id = f.org_id and s.id = f.source_id
      join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version < ${at.version}
    where f.id = ${at.fileId} and f.org_id = ${tx.orgId}`
  if (earlier.length === 0 || !isChatKind(earlier[0]!.kind)) return 0
  for (const { version, objectId } of earlier) {
    await tx.named('knowledge.versions.delete')`delete from knowledge_versions where file_id = ${at.fileId} and org_id = ${tx.orgId} and version = ${version}`
    if (objectId) await objects.delete(tx, tx.orgId, objectId)
  }
  await forgetCited(tx, at.fileId)
  return earlier.length
}
