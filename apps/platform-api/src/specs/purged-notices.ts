/**
 * The notices about what goes for good (`specs.purge`, jobs.ts). A notice names what it is about by the project's key and by an id, and the
 * inbox asks each time whether that project is shut to the reader (notifications/inbox.ts). Once the project is gone nothing says so any
 * more: its notices would be back in the inbox of somebody who had lost their access, and under a key that the next project may take. So they
 * go with what they are about. While it can still be brought back they stay, and come back with it.
 */
import type { OrgTx } from '@nexgile/db'
import { signedContract, signedSpec } from './signatures/keep.ts'

/** So many go in one statement; `forgetProjectNotices` is asked again until it answers fewer. */
export const NOTICES_AT_ONCE = 5_000

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`

/** Those of a project or of a private area: about itself, a document of it, or questions that were sent from it. How many went. */
export async function forgetProjectNotices(tx: OrgTx, projectId: string, atOnce = NOTICES_AT_ONCE): Promise<number> {
  const gone = await tx.named('specs.purge.project_notices')`
    delete from notifications where org_id = ${tx.orgId} and id = any(array(
      select n.id from notifications n
      where n.org_id = ${tx.orgId} and (
        n.payload ->> 'projectId' = ${projectId}
        or n.payload ->> 'documentId' in (select d.id::text from spec_documents d where d.org_id = ${tx.orgId} and d.project_id = ${projectId})
        or n.payload ->> 'setId' in (select q.id::text from question_sets q where q.org_id = ${tx.orgId} and q.project_id = ${projectId}))
      limit ${atOnce}))
    returning 1`
  return gone.length
}

/**
 * Those of the specs and documents that are deleted next in the same transaction, and of the work items that go with a spec. The conditions are
 * those of the deletion: what was brought back in between, or stays because of a signature, keeps its notices.
 */
export async function forgetNoticesOf(tx: OrgTx, due: { specs: readonly string[]; documents: readonly string[] }, cutoff: Date): Promise<number> {
  const specs = tx.fragment`select s.id, s.project_id, s.slug, s.deleted_at from specs s where s.org_id = ${tx.orgId} and s.id = any(${uuidArray(due.specs)}::uuid[]) and s.deleted_at <= ${cutoff} and not ${signedSpec(tx)}`
  const gone = await tx.named('specs.purge.notices')`
    with going as (${specs})
    delete from notifications n where n.org_id = ${tx.orgId} and (
      n.payload ->> 'documentId' in (
        select d.id::text from spec_documents d where d.org_id = ${tx.orgId} and d.spec_id in (select id from going)
        union all
        select d.id::text from spec_documents d where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(due.documents)}::uuid[]) and (d.spec_id is null or d.kind = 'contract') and d.deleted_at <= ${cutoff} and not ${signedContract(tx)})
      or (n.payload ->> 'projectId', split_part(n.payload ->> 'itemKey', '-', 2)) in (
        select w.project_id::text, w.number::text from work_items w where w.org_id = ${tx.orgId} and w.spec_id in (select id from going))
      -- a newer spec may have the short name since the day on which this one was deleted
      or (n.payload ? 'specSlug' and exists (
        select 1 from going g where g.project_id::text = n.payload ->> 'projectId' and g.slug = n.payload ->> 'specSlug' and n.created_at <= g.deleted_at)))
    returning 1`
  return gone.length
}
