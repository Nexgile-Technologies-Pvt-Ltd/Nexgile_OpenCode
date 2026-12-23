/**
 * What a model did not get because of a file's label (SRC-15). The policy `kept_from_model` hides those files from every query
 * of a transaction that reads for a model; here is asked how many there are, so that the agent and the person who asked it can
 * say so. Nothing here answers a name or a word of such a file: only ids, for counting.
 */
import type { OrgTx } from '@nexgile/db'
import { textArray } from '../../modules/oauth/clients.ts'
import type { KnowledgeReader } from '../outline/reads.ts'

/**
 * Of these files, those that the model of `tx` does not get and that the person it reads for could open. Those that the person left
 * out themselves (TRC-9) are among them only with `leftOut`: no label keeps them.
 */
export async function keptAmong(tx: OrgTx, fileIds: readonly string[], opts: { leftOut?: boolean } = {}): Promise<string[]> {
  if (tx.model === null || fileIds.length === 0) return []
  const visible = async (ids: readonly string[]) =>
    (await tx.named('knowledge.labels.visible')<{ id: string }>`select id from knowledge_files where org_id = ${tx.orgId} and id = any(${textArray(ids)}::uuid[]) and status <> 'deleted'`).map((r) => r.id)
  const given = new Set(await visible([...new Set(fileIds)]))
  const rest = [...new Set(fileIds)].filter((id) => !given.has(id))
  if (rest.length === 0) return []
  const readable = await tx.readForModel(null, () => visible(rest))
  if (opts.leftOut || tx.leftOut.length === 0 || readable.length === 0) return readable
  const [out] = await tx.named('knowledge.labels.left_out')<{ ids: string[] }>`select left_out_files() as ids`
  return readable.filter((id) => !out!.ids.includes(id))
}

/** Of these documents, the notes written in the editor that the model does not get: each with its file. */
export async function keptNotes(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, string>> {
  if (tx.model === null || documentIds.length === 0) return new Map()
  const files = await tx.readForModel(null, () => tx.named('knowledge.labels.note_files')<{ id: string; documentId: string }>`
    select id, document_id as "documentId" from knowledge_files where org_id = ${tx.orgId} and document_id = any(${textArray(documentIds)}::uuid[])`)
  const kept = new Set(await keptAmong(tx, files.map((r) => r.id)))
  return new Map(files.flatMap((f) => (kept.has(f.id) ? [[f.documentId, f.id] as const] : [])))
}

/** Whether a label keeps any file of the organisation from the model of `tx`: without one there is nothing to count. */
export async function keepsAny(tx: OrgTx): Promise<boolean> {
  if (tx.model === null) return false
  const [row] = await tx.named('knowledge.labels.keeps_any')<{ any: boolean }>`select cardinality(kept_labels()) > 0 as any`
  return row?.any === true
}

/**
 * Notes for an answer that is being written, or a job that runs, which files it got words of and which were kept from it. A note
 * written in the editor may be named by its document.
 */
export async function noteFiles(tx: OrgTx, reader: KnowledgeReader, files: { given?: readonly string[]; kept?: readonly string[] }): Promise<void> {
  const [given, kept] = [textArray([...new Set(files.given ?? [])]), textArray([...new Set(files.kept ?? [])])]
  if ('jobId' in reader) {
    await tx.named('knowledge.labels.note_job')`
      update agent_jobs set given_files = array(select unnest(given_files) union select id from knowledge_files where org_id = ${tx.orgId} and (id = any(${given}::uuid[]) or document_id = any(${given}::uuid[]))), kept_files = array(select distinct unnest(kept_files || ${kept}::uuid[]))
      where org_id = ${tx.orgId} and id = ${reader.jobId} and status in ('queued', 'dispatched', 'running') and not (given_files @> ${given}::uuid[] and kept_files @> ${kept}::uuid[])`
    return
  }
  await tx.named('knowledge.labels.note_answer')`
    update spec_agent_chat_messages set
      given_files = array(select unnest(given_files) union select id from knowledge_files where org_id = ${tx.orgId} and (id = any(${given}::uuid[]) or document_id = any(${given}::uuid[]))),
      kept_files = array(select distinct unnest(kept_files || ${kept}::uuid[]))
    where org_id = ${tx.orgId} and id = ${reader.messageId} and status = 'streaming' and not (given_files @> ${given}::uuid[] and kept_files @> ${kept}::uuid[])`
}

/** "1 file is not available to the agent because of its label." */
export const keptSentence = (n: number): string =>
  n === 1 ? '1 file is not available to the agent because of its label.' : `${n} files are not available to the agent because of their labels.`
