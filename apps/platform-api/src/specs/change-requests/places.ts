/**
 * SCP-3: what a person can name as the place of a change: the requirements of the project (the search of SCP-1), and
 * its documents by their title, each with the suggestions that wait in it, which a request can take along. With
 * `documentId`, that document alone: a form that is opened about a phase or a suggestion names it.
 */
import type { OrgTx } from '@nexgile/db'
import { CHANGE_REQUEST_LIMITS, type ChangePlaceList, type OpenPointDocument } from '@nexgile/platform-client'
import { placeWords, searchRequirements } from '../demands/links.ts'
import { holdsWords } from '../../text-search/looked-for.ts'
import { compareNames } from '../../text-search/name-order.ts'

const MAX = CHANGE_REQUEST_LIMITS.foundPlaces

export async function searchPlaces(tx: OrgTx, projectId: string, { q = '', documentId }: { q?: string | undefined; documentId?: string | undefined }): Promise<ChangePlaceList> {
  const words = placeWords(q)
  let has = tx.fragment``
  if (documentId) has = tx.fragment`and d.id = ${documentId}`
  has = tx.fragment`${has} and ${holdsWords(tx, tx.fragment`concat_ws(' ', s.title, d.title, d.kind)`, words.join(' '))}`
  const documents = await tx.named('specs.change_requests.search_documents')<OpenPointDocument & { suggestions: number }>`
    select d.id, d.kind, d.name, left(d.title, 1000) as title, s.slug as "specSlug", left(s.title, 1000) as "specTitle",
      (select count(*)::int from spec_suggestions g where g.org_id = d.org_id and g.document_id = d.id and g.status = 'pending') as suggestions
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind in ('requirements', 'bugfix', 'design', 'tasks', 'contract', 'feature') and d.deleted_at is null and d.retired_at is null and (d.spec_id is null or s.deleted_at is null) ${has}
    order by coalesce(s.updated_at, d.updated_at) desc, s.id, array_position(array['requirements', 'bugfix', 'design', 'contract', 'tasks', 'feature'], d.kind), d.id limit ${MAX + 1}`
  const found = documentId ? { items: [], isMore: false } : await searchRequirements(tx, projectId, q)
  return {
    requirements: found.items.slice(0, MAX),
    // those that changed last, where not all fit; they stand by name, the documents of one spec together
    documents: documents.slice(0, MAX).sort((a, b) => compareNames(a.specTitle ?? a.title, b.specTitle ?? b.title) || (a.specSlug ?? '').localeCompare(b.specSlug ?? '')).map(({ suggestions, ...document }) => ({ document, suggestions })),
    isMore: found.isMore || found.items.length > MAX || documents.length > MAX,
  }
}
