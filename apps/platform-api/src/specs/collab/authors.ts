/**
 * Who changed a document since its last version (SPC-06 step 2), kept on the document so compaction never loses it.
 *
 * `spec_documents.authors_since_version` and `sources_since_version` gather the people (`actor_user_id`) and the kinds
 * of server changes (`source_ref->>'kind'` of `source = 'server'` rows: `agent`, `import`, `restore`, …) of the stored
 * updates after `authors_upto_update_id`, which then moves to the last update read. Collected by compaction before it
 * deletes the updates it folds, and by `writeDocumentVersion`, which then copies both lists into the new version and
 * empties them (`resetAuthorsInTx`).
 *
 * AGT-2.4: `agent_chats_since_version` gathers the Ask the agent chats of the suggestions those updates of source
 * `agent` inserted (at most `VERSION_LIMITS.agentChats`), which the version keeps as `agent_chats`.
 *
 * The caller's transaction holds the document's row lock (a version write `for update`, compaction `for no key
 * update`), so two collections of one document never interleave and no group commit stores an update between the
 * state a version is made of and the collection.
 *
 * `onlyChangedBySince` answers for an approval whether what came after the text on the page is the approver's own.
 */
import type { OrgTx } from '@nexgile/db'
import { VERSION_LIMITS } from '@nexgile/platform-client'

const UUID_PATTERN = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
/** The most chats a version keeps (a version seldom takes in more than one or two chats' suggestions). */
const MAX_VERSION_CHATS = VERSION_LIMITS.agentChats

/** Adds the authors and sources of the updates not collected yet (up to `uptoUpdateId` when given) to the document's lists. */
export async function collectAuthorsInTx(tx: OrgTx, documentId: string, uptoUpdateId?: bigint): Promise<void> {
  const upto = uptoUpdateId === undefined ? null : uptoUpdateId.toString()
  // AGT-2.4: an update of source `agent` names the suggestion it inserted (`ref`); its chat is that suggestion's
  // `sourceRef.agentChatId`. Other server changes of kind `agent` name no suggestion and add no chat.
  await tx.named('specs.versions.authors.collect')`
    with fresh as (
      select u.id, u.actor_user_id, case when u.source = 'server' then u.source_ref->>'kind' end as kind,
        case when u.source = 'server' and u.source_ref->>'kind' = 'agent' and u.source_ref->>'ref' ~ ${UUID_PATTERN}
          then (u.source_ref->>'ref')::uuid end as suggestion_id
      from spec_document_updates u join spec_documents d on d.id = u.document_id and d.org_id = u.org_id
      where u.org_id = ${tx.orgId} and u.document_id = ${documentId} and u.id > d.authors_upto_update_id
        and (${upto}::bigint is null or u.id <= ${upto}::bigint)
    ),
    chats as (
      select distinct (g.source_ref->>'agentChatId')::uuid as chat_id
      from fresh f join spec_suggestions g on g.org_id = ${tx.orgId} and g.id = f.suggestion_id
      where g.source = 'agent' and g.source_ref->>'agentChatId' ~ ${UUID_PATTERN}
    )
    update spec_documents s set
      authors_since_version = array(select distinct a from unnest(s.authors_since_version || array(select f.actor_user_id from fresh f where f.actor_user_id is not null)) a order by a),
      sources_since_version = array(select distinct k from unnest(s.sources_since_version || array(select f.kind from fresh f where f.kind is not null)) k order by k),
      agent_chats_since_version = (array(select distinct c from unnest(s.agent_chats_since_version || array(select c.chat_id from chats c)) c order by c))[1:${MAX_VERSION_CHATS}::int],
      authors_upto_update_id = greatest(s.authors_upto_update_id, (select max(f.id) from fresh f))
    where s.id = ${documentId} and s.org_id = ${tx.orgId} and exists (select 1 from fresh)`
}

/** Empties the document's lists once a new version holds them (the caller holds the row lock). */
export async function resetAuthorsInTx(tx: OrgTx, documentId: string): Promise<void> {
  await tx.named('specs.versions.authors.reset')`
    update spec_documents set authors_since_version = '{}', sources_since_version = '{}', agent_chats_since_version = '{}'
    where id = ${documentId} and org_id = ${tx.orgId}
      and (cardinality(authors_since_version) > 0 or cardinality(sources_since_version) > 0 or cardinality(agent_chats_since_version) > 0)`
}

/**
 * A group commit that began before a revision was written can be stored after it, with the earlier time of its beginning: so many
 * seconds before the revision also count as after it.
 */
const OVERLAP_SECONDS = 5

/**
 * Whether everything that was stored in the document after `revision` is this person's own: typed by them, or a suggestion they decided.
 * False for a change of anybody else or of an agent, and when it is not known: the revision has no row in the activity, or the updates after
 * it were compacted. The caller's transaction holds the document's row lock.
 */
export async function onlyChangedBySince(tx: OrgTx, { specId, documentId, revision, userId }: { specId: string; documentId: string; revision: number; userId: string }): Promise<boolean> {
  const [row] = await tx.named('specs.collab.authors.only_since')<{ own: boolean }>`
    with seen as (
      select case when ${revision}::int = 1
        then (select d.created_at from spec_documents d where d.org_id = ${tx.orgId} and d.id = ${documentId})
        else (select max(a.at) from spec_activity a
              where a.org_id = ${tx.orgId} and a.spec_id = ${specId} and a.document_id = ${documentId}
                and a.verb = 'specs.document.changed' and a.data->>'revision' = ${String(revision)})
        end - make_interval(secs => ${OVERLAP_SECONDS}) as at
    ),
    later as (
      select u.actor_user_id, u.source_ref->>'kind' as kind from spec_document_updates u, seen
      where u.org_id = ${tx.orgId} and u.document_id = ${documentId} and u.created_at > seen.at
    )
    select exists (select 1 from later)
      and not exists (select 1 from later where actor_user_id is distinct from ${userId}::uuid or kind = 'agent')
      and not exists (select 1 from spec_document_snapshots s, seen where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.upto_update_id > 0 and s.created_at > seen.at) as own`
  return row?.own ?? false
}
