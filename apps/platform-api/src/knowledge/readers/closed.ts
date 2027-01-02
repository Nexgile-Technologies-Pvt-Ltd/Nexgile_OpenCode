/**
 * SRC-6 (#908), SRC-7 (#910): the copied files that nobody here can read, for who may manage connections: their names, why, and
 * how many there are in each source, so that a wrong rule and a missing right are noticed.
 *
 * Two kinds of files are among them: those that are closed (`access_state` `unknown`, with a reason), and those that have
 * readers at the source of whom none is here. Of the second it is looked up now, as `knowledge_readable()` would find it for each
 * member of the organisation: somebody who comes or goes, or changes their address, changes it at once.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeClosedFiles, KnowledgeUnreadFiles } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { API_SOURCE } from '../source-kind.ts'
import { NOT_READ_YET } from './store.ts'
import { compareNames } from '../../text-search/name-order.ts'

/** It has readers at the source, and none of them is here; `NOBODY_CHOSEN`: an Admin chose people, and none is here any more. */
export const NOBODY_HERE = 'nobody_here'
export const NOBODY_CHOSEN = 'nobody_chosen'
/** Sources that the page shows, those with the most files first. */
const SOURCES_SHOWN = 100

/**
 * The lists of these sources (null: of all) that no member of the organisation is in. Each principal gets a row of bits, one
 * for each member who is that principal or in it; the bits of a layer are those of its principals together, and a member who reads
 * has a bit in every layer.
 */
async function listsWithoutReaders(tx: OrgTx, sourceIds: readonly string[] | null): Promise<string[]> {
  const ours = sourceIds === null ? tx.fragment`true` : tx.fragment`source_id = any(${textArray(sourceIds)}::uuid[])`
  const rows = await tx.named('knowledge.readers.without_readers')<{ id: string }>`
    with recursive lists as materialized (select id, layers from knowledge_reader_lists where org_id = ${tx.orgId} and ${ours}),
    member as materialized (
      select u.id, case when u.email_verified then u.primary_email end as address, (row_number() over (order by u.id))::int - 1 as place
      from memberships ms join users u on u.id = ms.user_id where ms.org_id = ${tx.orgId} and u.deleted_at is null and u.disabled_at is null
    ),
    inside (place, id) as (
      (
        select m.place, p.id from member m join knowledge_principals p on p.org_id = ${tx.orgId} and p.address = m.address where ${ours}
        union
        select m.place, p.id from member m join knowledge_principals p on p.org_id = ${tx.orgId} and p.sign_in = m.address where ${ours}
        union
        select m.place, p.id from member m join knowledge_principals p on p.org_id = ${tx.orgId} and p.user_id = m.id where ${ours}
        union
        select m.place, p.id from member m join knowledge_principals p on p.org_id = ${tx.orgId} and p.kind = 'everyone' where ${ours}
      )
      union
      select i.place, g.group_id from inside i join knowledge_principal_members g on g.org_id = ${tx.orgId} and g.member_id = i.id
    ),
    row_of as materialized (select repeat('0', (select count(*)::int from member))::varbit as none),
    readers as (select i.id, bit_or(set_bit(r.none, i.place, 1)) as bits from inside i cross join row_of r group by i.id),
    layers as (
      select l.list_id, l.layer, bit_or(r.bits) as bits from lists s join knowledge_list_readers l on l.org_id = ${tx.orgId} and l.list_id = s.id join readers r on r.id = l.principal_id group by l.list_id, l.layer
    ),
    whole as (select list_id, count(*) as layers, bit_and(bits) as bits from layers group by list_id)
    select s.id from lists s left join whole w on w.list_id = s.id where w.layers is distinct from s.layers or position(B'1' in w.bits) = 0`
  return rows.map((r) => r.id)
}

/** Of a file `f` of the source `s`: nobody reads it. `lists`: those without readers. */
const isUnread = (tx: OrgTx, lists: readonly string[]) =>
  tx.fragment`f.status <> 'deleted' and (f.access_state = 'unknown' or (f.access_state = 'mirrored' and (f.readers_id is null or f.readers_id = any(${textArray(lists)}::uuid[]))))`
const reasonOf = (tx: OrgTx) =>
  tx.fragment`case when f.access_state = 'unknown' then coalesce(f.access_reason, ${NOT_READ_YET}) when s.readers_rule = 'people' then ${NOBODY_CHOSEN} else ${NOBODY_HERE} end`

/** How many files of each of these sources nobody here can read. */
export async function unreadCounts(tx: OrgTx, sourceIds: readonly string[]): Promise<Map<string, number>> {
  if (sourceIds.length === 0) return new Map()
  const lists = await listsWithoutReaders(tx, sourceIds)
  const rows = await tx.readFilesAs('platform', () => tx.named('knowledge.readers.unread_counts')<{ id: string; files: number }>`
    select s.id, count(*)::int as files from knowledge_sources s join knowledge_files f on f.org_id = s.org_id and f.source_id = s.id
    where s.org_id = ${tx.orgId} and s.id = any(${textArray(sourceIds)}::uuid[]) and ${isUnread(tx, lists)} group by s.id`)
  return new Map(rows.map((r) => [r.id, Number(r.files)]))
}

const CLOSED_CURSOR = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The files of a source that nobody may read: a name and why, and nothing else. `reason`: only those with it. */
export async function closedFiles(tx: OrgTx, sourceId: string, q: { limit: number; cursor?: string; reason?: string }): Promise<KnowledgeClosedFiles> {
  if (q.cursor !== undefined && !CLOSED_CURSOR.test(q.cursor)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  const lists = await listsWithoutReaders(tx, [sourceId])
  const rows = await tx.readFilesAs('platform', () => tx.named('knowledge.readers.closed_files')<{ id: string; name: string; reason: string }>`
    select f.id, f.name, ${reasonOf(tx)} as reason from knowledge_sources s join knowledge_files f on f.org_id = s.org_id and f.source_id = s.id
    where s.org_id = ${tx.orgId} and s.id = ${sourceId} and ${isUnread(tx, lists)}
      and ${q.cursor === undefined ? tx.fragment`true` : tx.fragment`f.id > ${q.cursor}::uuid`} and ${q.reason === undefined ? tx.fragment`true` : tx.fragment`${reasonOf(tx)} = ${q.reason}`}
    order by f.id limit ${q.limit + 1}`)
  const items = rows.slice(0, q.limit).map((r) => ({ id: r.id, name: r.name, reason: r.reason }))
  return { items, nextCursor: rows.length > q.limit ? items[items.length - 1]!.id : null }
}

/** SRC-7: every source of the organisation with files that nobody here can read, and how many for each reason. */
export async function unreadFiles(tx: OrgTx): Promise<KnowledgeUnreadFiles> {
  const lists = await listsWithoutReaders(tx, null)
  const rows = await tx.readFilesAs('platform', () => tx.named('knowledge.readers.unread_files')<{ id: string; name: string; kind: string; projectId: string | null; projectKey: string | null; projectName: string | null; reason: string; files: number }>`
    select s.id, s.name, s.kind, p.id as "projectId", p.key as "projectKey", p.name as "projectName", ${reasonOf(tx)} as reason, count(*)::int as files
    from knowledge_sources s join knowledge_files f on f.org_id = s.org_id and f.source_id = s.id left join spec_projects p on p.org_id = s.org_id and p.id = s.project_id
    where s.org_id = ${tx.orgId} and s.kind <> ${API_SOURCE} and p.archived_at is null and ${isUnread(tx, lists)}
    group by s.id, s.name, s.kind, p.id, p.key, p.name, reason`)
  const sources = new Map<string, KnowledgeUnreadFiles['sources'][number]>()
  for (const { id, name, kind, projectId, projectKey, projectName, reason, files } of rows) {
    const source = sources.get(id) ?? { id, name, kind, project: projectId ? { id: projectId, key: projectKey!, name: projectName! } : null, files: 0, reasons: [] }
    source.files += Number(files)
    source.reasons.push({ reason, files: Number(files) })
    sources.set(id, source)
  }
  const all = [...sources.values()].sort((a, b) => b.files - a.files || compareNames(a.name, b.name) || (a.id < b.id ? -1 : 1))
  for (const { reasons } of all) reasons.sort((a, b) => b.files - a.files || (a.reason < b.reason ? -1 : 1))
  return { files: all.reduce((n, s) => n + s.files, 0), sourceCount: all.length, sources: all.slice(0, SOURCES_SHOWN) }
}
