/**
 * Who changed a document since its last version (SPC-06 step 2), kept on the document so compaction never loses it.
 *
 * `spec_documents.authors_since_version` and `sources_since_version` gather the people (`actor_user_id`) and the kinds
 * of server changes (`source_ref->>'kind'` of `source = 'server'` rows: `agent`, `import`, `restore`, …) of the stored
 * updates after `authors_upto_update_id`, which then moves to the last update read. Collected by compaction before it
 * deletes the updates it folds, and by `writeDocumentVersion`, which then copies both lists into the new version and
 * empties them (`resetAuthorsInTx`).
 *
 * The caller's transaction holds the document's row lock (a version write `for update`, compaction `for no key
 * update`), so two collections of one document never interleave and no group commit stores an update between the
 * state a version is made of and the collection.
 */
import type { OrgTx } from '@nexgile/db'

/** Adds the authors and sources of the updates not collected yet (up to `uptoUpdateId` when given) to the document's lists. */
export async function collectAuthorsInTx(tx: OrgTx, documentId: string, uptoUpdateId?: bigint): Promise<void> {
  const upto = uptoUpdateId === undefined ? null : uptoUpdateId.toString()
  await tx.named('specs.versions.authors.collect')`
    with fresh as (
      select u.id, u.actor_user_id, case when u.source = 'server' then u.source_ref->>'kind' end as kind
      from spec_document_updates u join spec_documents d on d.id = u.document_id and d.org_id = u.org_id
      where u.org_id = ${tx.orgId} and u.document_id = ${documentId} and u.id > d.authors_upto_update_id
        and (${upto}::bigint is null or u.id <= ${upto}::bigint)
    )
    update spec_documents s set
      authors_since_version = array(select distinct a from unnest(s.authors_since_version || array(select f.actor_user_id from fresh f where f.actor_user_id is not null)) a order by a),
      sources_since_version = array(select distinct k from unnest(s.sources_since_version || array(select f.kind from fresh f where f.kind is not null)) k order by k),
      authors_upto_update_id = greatest(s.authors_upto_update_id, (select max(f.id) from fresh f))
    where s.id = ${documentId} and s.org_id = ${tx.orgId} and exists (select 1 from fresh)`
}

/** Empties the document's lists once a new version holds them (the caller holds the row lock). */
export async function resetAuthorsInTx(tx: OrgTx, documentId: string): Promise<void> {
  await tx.named('specs.versions.authors.reset')`
    update spec_documents set authors_since_version = '{}', sources_since_version = '{}'
    where id = ${documentId} and org_id = ${tx.orgId} and (cardinality(authors_since_version) > 0 or cardinality(sources_since_version) > 0)`
}
