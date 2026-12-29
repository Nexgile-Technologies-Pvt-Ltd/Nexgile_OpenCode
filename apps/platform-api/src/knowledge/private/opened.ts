/**
 * KNW-3: a new file of a project can be kept private while nobody but who added it has opened it (`knowledge_files.only_opened_by`).
 * Whoever else is let to the file or its document, or is shown a passage of it, ends that, once and for good. A list that names it does not.
 *
 * It is noted where rights are checked: `knowledgeFileScope` (the routes, the tools, the bytes), the resolver of a document
 * (`specs/authz.ts`), and the search. That is before the route takes the lock of the organisation's knowledge, so noting it takes
 * that lock first: a file's row held without it, and the lock asked for afterwards, waits for somebody who has the lock and
 * asks for the row (#1865). Nothing is locked when there is nothing to note, which is so from the second time on.
 */
import type { OrgTx } from '@nexgile/db'
import { textArray } from '../../modules/oauth/clients.ts'
import { lockKnowledge } from '../lock.ts'

const note = async (tx: OrgTx, userId: string | null, opened: ReadonlyArray<{ id: string }>): Promise<void> => {
  if (opened.length === 0) return
  await lockKnowledge(tx)
  await tx.named('knowledge.private.opened')`
    update knowledge_files set only_opened_by = null
    where org_id = ${tx.orgId} and id = any(${textArray(opened.map((f) => f.id))}::uuid[]) and only_opened_by is not null and only_opened_by is distinct from ${userId}::uuid`
}

/** `userId`: who opens it; null for a service token, which is nobody of the project by name. */
export async function noteFilesOpened(tx: OrgTx, userId: string | null, fileIds: readonly string[]): Promise<void> {
  if (fileIds.length === 0) return
  await note(tx, userId, await tx.named('knowledge.private.files_unopened')<{ id: string }>`
    select id from knowledge_files
    where org_id = ${tx.orgId} and id = any(${textArray(fileIds)}::uuid[]) and only_opened_by is not null and only_opened_by is distinct from ${userId}::uuid`)
}

export async function noteDocumentOpened(tx: OrgTx, userId: string | null, documentId: string): Promise<void> {
  await note(tx, userId, await tx.named('knowledge.private.document_unopened')<{ id: string }>`
    select id from knowledge_files
    where org_id = ${tx.orgId} and document_id = ${documentId} and only_opened_by is not null and only_opened_by is distinct from ${userId}::uuid`)
}
