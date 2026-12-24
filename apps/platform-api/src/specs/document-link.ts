/**
 * What a notification names a document by (SPC-16 step 9): the mail (`specsDocumentPath`) and the web app's inbox
 * (`specs/notification-links.ts`) build the address of the document's page from it.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecDocumentKind } from '@nexgile/spec-editor'

export interface DocumentLink {
  projectKey: string
  /** Null for a document of the project itself. */
  specSlug: string | null
  documentKind: SpecDocumentKind
  documentId: string
  /** An API contract's (DSI-1). */
  fileName?: string
  /** Of a document of the project itself, such as a feature: its page has it in its address. */
  docName?: string
}

export async function documentLink(tx: OrgTx, documentId: string): Promise<DocumentLink | null> {
  const [row] = await tx.named('specs.document_link')<Omit<DocumentLink, 'fileName' | 'docName'> & { name: string | null }>`
    select p.key as "projectKey", s.slug as "specSlug", d.kind as "documentKind", d.id as "documentId", d.name
    from spec_documents d join spec_projects p on p.id = d.project_id and p.org_id = d.org_id left join specs s on s.id = d.spec_id
    where d.id = ${documentId} and d.org_id = ${tx.orgId}`
  if (!row) return null
  const { name, ...link } = row
  if (name === null || link.documentKind === 'knowledge') return link
  if (link.documentKind === 'contract') return { ...link, fileName: name }
  return link.specSlug === null ? { ...link, docName: name } : link
}
