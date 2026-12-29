/**
 * What a file with one document is called when a person saves it: what it is about, and which document of it. Two specs have a
 * document `requirements.md` each in a repository, where the folder says whose it is; in a folder with downloads nothing would.
 */
import type { OrgTx, SpecDocumentRow } from '@nexgile/db'
import { savedName } from '@nexgile/spec-model/spec-names'
import { projectDocumentPath } from './repo-sync/layout.ts'

export interface NamedDocument extends Pick<SpecDocumentRow, 'kind' | 'name' | 'title'> {
  /** Null for a document of the project. */
  spec: { slug: string; title: string } | null
}

/** The document, a deleted one too: its versions are read for as long as it can come back. */
export async function namedDocument(tx: OrgTx, documentId: string): Promise<NamedDocument | null> {
  const [row] = await tx.named('specs.document.saved_name')<Omit<NamedDocument, 'spec'> & { slug: string | null; specTitle: string | null }>`
    select d.kind, d.name, d.title, s.slug, s.title as "specTitle"
    from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.id = ${documentId} and d.org_id = ${tx.orgId}`
  if (!row) return null
  const { slug, specTitle, ...document } = row
  return { ...document, spec: slug === null ? null : { slug, title: specTitle ?? '' } }
}

/** The name and its ending: `saved-basket-requirements` and `.md`; an API contract keeps its own (`orders.openapi` and `.yaml`). */
export function savedDocumentName({ kind, name, title, spec }: NamedDocument): { stem: string; ending: string } {
  if (kind === 'contract' && name) {
    const dot = name.lastIndexOf('.')
    return { stem: name.slice(0, dot), ending: name.slice(dot) }
  }
  if (spec) return { stem: `${savedName(spec.slug, spec.title)}-${kind}`, ending: '.md' }
  if (kind === 'skill' && name) return { stem: name, ending: '.md' }
  const path = projectDocumentPath({ steeringRoot: '.' }, { kind, name: name && savedName(name, title) }) ?? `${kind}.md`
  return { stem: path.slice(path.lastIndexOf('/') + 1, -'.md'.length), ending: '.md' }
}
