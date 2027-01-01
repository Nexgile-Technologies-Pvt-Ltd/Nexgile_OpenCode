/** KNW-3: the text of a page as it is right now, with what its editors sent in the last second, in the caller's transaction. */
import type { OrgTx } from '@nexgile/db'
import { yjsAdapter } from '@nexgile/spec-editor'
import { docOf, loadDocumentInTx } from '../../specs/collab/persistence.ts'

/**
 * `lock`: nobody writes to the page until the transaction ends. An open suggestion is not part of it (a proposed deletion still is).
 * Null when the document is gone.
 */
export async function liveText(tx: OrgTx, documentId: string, lock: boolean): Promise<string | null> {
  if (lock) await tx.named('knowledge.private.lock_document')`select 1 from spec_documents where id = ${documentId} and org_id = ${tx.orgId} for no key update`
  const loaded = await loadDocumentInTx(tx, documentId)
  if (!loaded) return null
  const doc = docOf(loaded)
  try {
    return yjsAdapter.toMarkdown(doc, loaded.kind)
  } finally {
    doc.destroy()
  }
}

export async function openSuggestions(tx: OrgTx, documentId: string): Promise<number> {
  const [row] = await tx.named('knowledge.private.open_suggestions')<{ n: number }>`
    select count(*)::int as n from spec_suggestions where org_id = ${tx.orgId} and document_id = ${documentId} and status = 'pending'`
  return row?.n ?? 0
}
