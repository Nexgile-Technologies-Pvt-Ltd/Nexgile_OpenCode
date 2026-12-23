/**
 * Keeping what a frozen release holds when its document is deleted for good (SCP-4 step 4; `specs.purge` in ../jobs.ts).
 *
 * A deleted spec or project document is purged after 30 days, and its versions with it. A version a release holds must
 * stay, so before the purge deletes such a document, its held versions, the images and files their text shows, the
 * sources of the requirements in them (TRC-1) and what was taken over as the document's history (JSY-5) move to a kept
 * document: a row without text, without a spec, deleted from the start (so no list, count, search or editor
 * ever finds it), named `frozen-<its own id>`. Everything else of the purged document goes as it always did: its other
 * versions, comments, suggestions, editing rows, approvals and its name.
 *
 * A kept document is itself due for the purge from its first day: the purge passes it over for as long as a release
 * holds one of its versions, and deletes it, with its versions and files, in the first run after the last such release
 * is deleted. A project's purge or an organisation's deletion takes kept documents and releases alike.
 *
 * Which documents were changed by whom, and what else happened to them, is not kept: a release holds text and states.
 */
import type { OrgTx } from '@nexgile/db'

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`
const EMPTY_SHA256 = new Bun.CryptoHasher('sha256').update('').digest('hex')

export const keptDocumentName = (id: string) => `frozen-${id}`

/** Whether the document `d` is a kept one that a release still needs (a condition of the purge's due list). */
export const stillKept = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`(d.name = 'frozen-' || d.id::text and exists (
  select 1 from spec_document_versions v join spec_release_documents h on h.version_id = v.id where v.org_id = d.org_id and v.document_id = d.id))`

/**
 * Moves the held versions of these specs' documents, and of these project documents and API contracts (a contract is
 * deleted on its own, DSI-1), to kept documents, with their files.
 * Only of rows deleted at or before `cutoff`, whose rows it locks. Returns how many documents it kept. Run in the
 * transaction that then deletes them.
 */
export async function keepHeldVersions(tx: OrgTx, due: { specs: readonly string[]; documents: readonly string[] }, cutoff: Date): Promise<number> {
  await tx.named('specs.purge.lock_specs')`select 1 from specs where org_id = ${tx.orgId} and id = any(${uuidArray(due.specs)}::uuid[]) and deleted_at <= ${cutoff} order by id for update`
  const held = await tx.named('specs.purge.held')<{ id: string; projectId: string; title: string; deletedAt: Date }>`
    select d.id, d.project_id as "projectId", d.title, coalesce(d.deleted_at, s.deleted_at) as "deletedAt"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId}
      and ((d.spec_id = any(${uuidArray(due.specs)}::uuid[]) and s.deleted_at <= ${cutoff}) or (d.id = any(${uuidArray(due.documents)}::uuid[]) and (d.spec_id is null or d.kind = 'contract') and d.deleted_at <= ${cutoff}))
      and exists (select 1 from spec_document_versions v join spec_release_documents h on h.version_id = v.id where v.org_id = d.org_id and v.document_id = d.id)
    order by d.id for update of d`
  for (const d of held) {
    const kept = Bun.randomUUIDv7()
    await tx.named('specs.purge.keep_document')`
      insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes, deleted_at)
      values (${kept}, ${tx.orgId}, ${d.projectId}, null, 'steering', ${keptDocumentName(kept)}, ${d.title}, '', ${EMPTY_SHA256}, 0, ${d.deletedAt})`
    await tx.named('specs.purge.keep_versions')`
      update spec_document_versions v set document_id = ${kept}
      where v.org_id = ${tx.orgId} and v.document_id = ${d.id} and exists (select 1 from spec_release_documents h where h.version_id = v.id)`
    // the files a kept text shows, by their address in it (attachmentUrl); the others go with the document
    await tx.named('specs.purge.keep_attachments')`
      update spec_attachments a set document_id = ${kept}, target_id = ${kept}
      where a.org_id = ${tx.orgId} and a.document_id = ${d.id} and a.target_type = 'document'
        and exists (select 1 from spec_document_versions v where v.org_id = a.org_id and v.document_id = ${kept}
                      and strpos(v.markdown, '/api/v1/orgs/' || a.org_id::text || '/attachments/' || a.id::text) > 0)`
    // the history from before Nexgile (JSY-5), which the release's export names
    await tx.named('specs.purge.keep_past_versions')`
      update spec_past_versions set document_id = ${kept} where org_id = ${tx.orgId} and document_id = ${d.id} and state = 'taken_over'`
    // the sources a held version lists, and those the releases that hold it recorded in their moment
    await tx.named('specs.purge.keep_sources')`
      update requirement_sources r set document_id = ${kept}
      where r.org_id = ${tx.orgId} and r.document_id = ${d.id} and r.id in (
        select (s ->> 'id')::uuid from spec_document_versions v cross join jsonb_array_elements(v.requirement_sources) s where v.org_id = ${tx.orgId} and v.document_id = ${kept}
        union
        select (s ->> 'id')::uuid from spec_release_documents h
          join spec_document_versions v on v.id = h.version_id and v.document_id = ${kept}
          join spec_release_records c on c.org_id = h.org_id and c.release_id = h.release_id and c.section = 'sources'
          cross join jsonb_array_elements(c.entries) e cross join jsonb_array_elements(e -> 'sources') s
          where h.org_id = ${tx.orgId} and e ->> 'documentId' = h.document_id::text)`
  }
  return held.length
}
