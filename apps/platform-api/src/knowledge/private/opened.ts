/**
 * KNW-3: a new file of a project can be kept private while nobody but who added it has opened it (`knowledge_files.only_opened_by`).
 * Whoever else is let to the file or its document, or is shown a passage of it, ends that, once and for good. A list that names it does not.
 *
 * It is noted where rights are checked: `knowledgeFileScope` (the routes, the tools, the bytes), the resolver of a document
 * (`specs/authz.ts`), and the search.
 */
import type { OrgTx } from '@nexgile/db'
import { textArray } from '../../modules/oauth/clients.ts'

/** `userId`: who opens it; null for a service token, which is nobody of the project by name. */
export async function noteFilesOpened(tx: OrgTx, userId: string | null, fileIds: readonly string[]): Promise<void> {
  if (fileIds.length === 0) return
  await tx.named('knowledge.private.opened')`
    update knowledge_files set only_opened_by = null
    where org_id = ${tx.orgId} and id = any(${textArray(fileIds)}::uuid[]) and only_opened_by is not null and only_opened_by is distinct from ${userId}::uuid`
}

export async function noteDocumentOpened(tx: OrgTx, userId: string | null, documentId: string): Promise<void> {
  await tx.named('knowledge.private.document_opened')`
    update knowledge_files set only_opened_by = null
    where org_id = ${tx.orgId} and document_id = ${documentId} and only_opened_by is not null and only_opened_by is distinct from ${userId}::uuid`
}
