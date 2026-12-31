/**
 * SRC-6.3 (#909): stores who may read the files of a source, as a connector found it out (../connectors/readers.ts). The sync
 * does it with each copy, the daily reading (daily.ts) for all files, and a check before an answer (fresh.ts) for a few.
 *
 * - **As of when.** A file's readers hold as of the moment its permissions were read, or the older one at which the people of
 *   a group in them were (`access_checked_at`). So a group that was read half an hour ago is not read again for each file,
 *   and yet nobody is shown a file by a group that was read longer ago than fresh.ts allows. All times are the database's.
 * - **At once for all.** The people of a group are stored once, so whoever left a group has lost every file of it as soon as
 *   one file with that group was read again.
 * - **A group that goes too far closes its files** (SRC-7): more than 10 levels of groups in groups, which a ring of groups always
 *   is, more than 50,000 people, or a kind of member we do not know. That is worked out here, over all that is stored of a
 *   group, whoever read which part of it. A layer in which nobody could be found closes the file too, with the reason why.
 * - Only a source with the rule `source`, which has its connection, is written. An Admin who chose another rule while the
 *   source was asked wins: the caller holds the knowledge lock, as they did.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { textArray } from '../../modules/oauth/clients.ts'
import { SOURCE_BEING_REMOVED, SOURCE_DISCONNECTED } from '../connections/kinds.ts'
import { GROUP_LEVELS_MAX, GROUP_PEOPLE_MAX } from '../connectors/reader-rules.ts'
import { isCompany, type ClosedReason, type FileReaders, type GroupProblem, type ReadersAsked, type ReadersFound, type ReadersKnown, type SourcePrincipal } from '../connectors/readers.ts'
import { API_SOURCE } from '../source-kind.ts'
import { countMembers, noteChecked, readerList, setFileAccess, storeMembers, storePrincipals } from './store.ts'

/** Shorter than a check before an answer allows, so a check that finds a group known leaves the file checked for a while. */
const GROUPS_KNOWN_SECONDS = 45 * 60
/** The same for a file by itself. */
const GROUPS_KNOWN_ALONE_SECONDS = 30
/** An address changes seldom. Shorter than what `forgetPrincipals` waits for. */
const PEOPLE_KNOWN_HOURS = 24
const FORGOTTEN_AFTER_HOURS = 48

/** A file with what its source is asked for. */
export interface FileAsked extends ReadersAsked {
  fileId: string
}

/** The sources whose permissions count, among those in a query named `s`. */
export const asksSource = (tx: OrgTx) =>
  tx.fragment`(s.kind <> ${API_SOURCE} and coalesce(s.readers_rule, 'source') = 'source' and s.connection_id is not null and s.state not in (${SOURCE_DISCONNECTED}, ${SOURCE_BEING_REMOVED}))`

/** As of when the people of these groups, and of the groups in them, are known; null: they are not. */
async function groupsAsOf(tx: OrgTx, sourceId: string, externalIds: Iterable<string>): Promise<Map<string, Date | null>> {
  const rows = await tx.named('knowledge.readers.groups_as_of')<{ externalId: string; asOf: Date | null }>`
    with recursive inside (top, id) as (
      select p.external_id, p.id from knowledge_principals p where p.org_id = ${tx.orgId} and p.source_id = ${sourceId} and p.external_id = any(${textArray([...externalIds])}::text[]) and p.kind = 'group'
      union
      select i.top, g.id from inside i join knowledge_principal_members m on m.org_id = ${tx.orgId} and m.group_id = i.id join knowledge_principals g on g.org_id = m.org_id and g.id = m.member_id and g.kind = 'group'
    )
    select i.top as "externalId", case when bool_and(p.members_read_at is not null) then min(p.members_read_at) end as "asOf"
    from inside i join knowledge_principals p on p.org_id = ${tx.orgId} and p.id = i.id group by i.top`
  return new Map(rows.map((r) => [r.externalId, r.asOf]))
}

/** What is stored of a group and of the groups in it. */
interface GroupStand {
  asOf: Date | null
  /** How deep it goes; a ring has no end, so it is deeper than counts. */
  levels: number
  problems: GroupProblem[]
  people: number
  /** Among them are people of the source who are not here at all: somebody is in it. */
  hasPeople: boolean
}

async function groupStands(tx: OrgTx, sourceId: string, externalIds: Iterable<string>): Promise<Map<string, GroupStand>> {
  const ids = textArray([...externalIds])
  // a group on several levels counts on its deepest; the levels end the walk, also in a ring
  const inside = tx.fragment`inside (top, id, level) as (
      select p.external_id, p.id, 1 from knowledge_principals p where p.org_id = ${tx.orgId} and p.source_id = ${sourceId} and p.external_id = any(${ids}::text[]) and p.kind = 'group'
      union
      select i.top, g.id, i.level + 1 from inside i join knowledge_principal_members m on m.org_id = ${tx.orgId} and m.group_id = i.id join knowledge_principals g on g.org_id = m.org_id and g.id = m.member_id and g.kind = 'group'
      where i.level <= ${GROUP_LEVELS_MAX}
    ), of_top as (select top, id, max(level) as level from inside group by top, id)`
  const rows = await tx.named('knowledge.readers.group_stands')<{ externalId: string; asOf: Date | null; levels: number; problems: GroupProblem[]; people: number; hasPeople: boolean }>`
    with recursive ${inside}
    select t.top as "externalId", case when bool_and(p.members_read_at is not null) then min(p.members_read_at) end as "asOf", max(t.level)::int as levels,
      coalesce(array_agg(distinct p.members_problem) filter (where p.members_problem is not null), '{}') as problems, sum(n.members)::int as people, bool_or(n.has_people) as "hasPeople"
    from of_top t join knowledge_principals p on p.org_id = ${tx.orgId} and p.id = t.id
      cross join lateral (
        select (select count(*) from knowledge_principal_members m where m.org_id = ${tx.orgId} and m.group_id = t.id) as members,
          exists (select 1 from knowledge_principal_members m join knowledge_principals q on q.org_id = m.org_id and q.id = m.member_id and q.kind <> 'group' where m.org_id = ${tx.orgId} and m.group_id = t.id) as has_people
      ) n
    group by t.top`
  const stands = new Map(rows.map(({ externalId, ...stand }) => [externalId, stand]))
  // somebody in several of its groups was counted in each: count people where that decides
  const large = rows.filter((r) => r.people > GROUP_PEOPLE_MAX).map((r) => r.externalId)
  if (large.length > 0) {
    const counted = await tx.named('knowledge.readers.group_people')<{ externalId: string; people: number }>`
      with recursive ${tx.fragment`inside (top, id) as (
        select p.external_id, p.id from knowledge_principals p where p.org_id = ${tx.orgId} and p.source_id = ${sourceId} and p.external_id = any(${textArray(large)}::text[]) and p.kind = 'group'
        union
        select i.top, g.id from inside i join knowledge_principal_members m on m.org_id = ${tx.orgId} and m.group_id = i.id join knowledge_principals g on g.org_id = m.org_id and g.id = m.member_id and g.kind = 'group'
      )`}
      select i.top as "externalId", count(distinct m.member_id)::int as people
      from inside i join knowledge_principal_members m on m.org_id = ${tx.orgId} and m.group_id = i.id join knowledge_principals q on q.org_id = m.org_id and q.id = m.member_id and q.kind <> 'group' group by i.top`
    for (const { externalId, people } of counted) stands.get(externalId)!.people = people
  }
  return stands
}

/** Why nobody reads a file with these readers; null when somebody could. */
function closedBy(readers: Extract<FileReaders, { layers: unknown }>, stands: ReadonlyMap<string, GroupStand>): ClosedReason | null {
  const groupsIn = (layer: readonly SourcePrincipal[]) => layer.flatMap((p) => (p.kind === 'group' ? [{ id: p.externalId, stand: stands.get(p.externalId)! }] : []))
  const all = readers.layers.flatMap(groupsIn)
  if (all.some((g) => g.stand.problems.includes('unknown_kind'))) return 'unknown_kind'
  if (all.some((g) => g.stand.levels > GROUP_LEVELS_MAX)) return 'group_levels'
  if (all.some((g) => g.stand.people > GROUP_PEOPLE_MAX || g.stand.problems.includes('group_too_large'))) return 'group_too_large'
  for (const layer of readers.layers) {
    const groups = groupsIn(layer)
    if (layer.some((p) => p.kind !== 'group') || groups.some((g) => g.stand.hasPeople)) continue
    const unread = groups.filter((g) => g.stand.problems.includes('unread'))
    if (unread.length > 0) return unread.some((g) => isCompany(g.id)) ? 'company_unread' : 'groups_unread'
    return readers.anyoneLink ? 'only_anyone_link' : 'nobody_named'
  }
  return readers.layers.length === 0 ? 'nobody_named' : null
}

/** What was read lately of a source, looked up as its connector asks: the questions of one moment in one query. */
export function readersKnown(db: Db, orgId: string, sourceId: string, { alone = false }: { alone?: boolean } = {}): ReadersKnown {
  const together = (read: (tx: OrgTx, ids: string[]) => Promise<Set<string>>) => {
    let next: { ids: Set<string>; found: Promise<ReadonlySet<string>> } | null = null
    return (ids: readonly string[]): Promise<ReadonlySet<string>> => {
      if (!next) {
        const asked = new Set<string>()
        const found = Promise.resolve().then(() => {
          next = null
          return db.withOrg(orgId, (tx) => read(tx, [...asked]), { name: 'knowledge.readers.known' })
        })
        next = { ids: asked, found }
      }
      for (const id of ids) next.ids.add(id)
      return next.found
    }
  }
  return {
    groups: together(async (tx, ids) => {
      const asOf = await groupsAsOf(tx, sourceId, ids)
      const [clock] = await tx.named('knowledge.readers.known_since')<{ since: Date }>`select now() - make_interval(secs => ${alone ? GROUPS_KNOWN_ALONE_SECONDS : GROUPS_KNOWN_SECONDS}) as since`
      return new Set([...asOf].flatMap(([id, at]) => (at && at > clock!.since ? [id] : [])))
    }),
    people: together(async (tx, ids) => {
      const rows = await tx.named('knowledge.readers.known_people')<{ externalId: string }>`
        select external_id as "externalId" from knowledge_principals
        where org_id = ${tx.orgId} and source_id = ${sourceId} and external_id = any(${textArray(ids)}::text[]) and kind in ('person', 'everyone') and read_at > now() - make_interval(hours => ${PEOPLE_KNOWN_HOURS})`
      return new Set(rows.map((r) => r.externalId))
    }),
  }
}

/**
 * Stores what was found about these files; `now`: the time of the clock the connector read. Answers how many files have other
 * readers now, and how many were read. A file that is not in the answer stays as it is. The caller holds the knowledge lock.
 */
export async function storeFound(tx: OrgTx, sourceId: string, asked: readonly FileAsked[], found: ReadersFound, now: Date): Promise<{ changed: number; read: number }> {
  const read = asked.filter((f) => found.files.has(f.externalId))
  if (read.length === 0) return { changed: 0, read: 0 }
  const [source] = await tx.named('knowledge.readers.asked_source')<{ at: Date }>`select now() as at from knowledge_sources s where s.id = ${sourceId} and s.org_id = ${tx.orgId} and ${asksSource(tx)}`
  if (!source) return { changed: 0, read: 0 }
  const asOf = (readAt: Date) => new Date(source.at.getTime() - Math.max(0, now.getTime() - readAt.getTime()))

  const of = (file: FileAsked) => found.files.get(file.externalId)!
  const named = new Set(read.flatMap((file) => layersOf(of(file)).flat()).filter((p) => p.kind === 'group').map((p) => p.externalId))
  // a group that somebody else read at the same time, and later, stays as they stored it
  const before = await groupsAsOf(tx, sourceId, found.groups.keys())
  const groups = [...found.groups].filter(([id, group]) => (before.get(id)?.getTime() ?? 0) < asOf(group.readAt).getTime())

  const principals = new Map<string, SourcePrincipal>()
  const add = (p: SourcePrincipal) => {
    const there = principals.get(p.externalId)
    if (!there || (there.kind === 'person' && there.address === undefined)) principals.set(p.externalId, p)
  }
  for (const [id, group] of found.groups) add({ kind: 'group', externalId: id, name: group.name })
  for (const [, group] of groups) for (const member of group.members) add(member)
  for (const file of read) for (const layer of layersOf(of(file))) for (const p of layer) add(p)
  const ids = await storePrincipals(tx, sourceId, [...principals.values()])
  const idOf = (p: { externalId: string }) => ids.get(p.externalId)!
  for (const [id, group] of groups) await storeMembers(tx, idOf({ externalId: id }), group.members.map(idOf), asOf(group.readAt), group.problem ?? null)
  await countMembers(tx, groups.reduce((sum, [, group]) => sum + group.members.length, 0))
  const stands = await groupStands(tx, sourceId, named)
  const readersOf = (file: FileAsked): FileReaders => {
    const readers = of(file)
    const reason = 'reason' in readers ? null : closedBy(readers, stands)
    return reason ? { reason } : readers
  }

  // the files with the same readers have one list, and are written together
  const same = new Map<string, { readers: FileReaders; fileIds: string[] }>()
  for (const file of read) {
    const readers = readersOf(file)
    const key = JSON.stringify('reason' in readers ? readers : readers.layers.map((layer) => layer.map((p) => p.externalId).sort()))
    const those = same.get(key)
    if (those) those.fileIds.push(file.fileId)
    else same.set(key, { readers, fileIds: [file.fileId] })
  }
  let changed = 0
  for (const { readers, fileIds } of same.values()) {
    if ('reason' in readers) {
      changed += await setFileAccess(tx, fileIds, { state: 'unknown', reason: readers.reason })
      await noteChecked(tx, fileIds, source.at)
      continue
    }
    changed += await setFileAccess(tx, fileIds, await readerList(tx, sourceId, readers.layers.map((layer) => layer.map(idOf))))
    const times = layersOf(readers).flat().filter((p) => p.kind === 'group').map((p) => stands.get(p.externalId)?.asOf?.getTime() ?? 0)
    await noteChecked(tx, fileIds, new Date(Math.min(source.at.getTime(), ...times)))
  }
  return { changed, read: read.length }
}

const layersOf = (readers: FileReaders): ReadonlyArray<readonly SourcePrincipal[]> => ('reason' in readers ? [] : readers.layers)

/**
 * What a file's permissions may have changed with (its bytes, its name, its folder): the readers of before hold on, and
 * nobody is shown it before they were read again (fresh.ts), which happens soon (daily.ts).
 */
export async function readAgain(tx: OrgTx, fileId: string): Promise<void> {
  await tx.named('knowledge.readers.again')`
    update knowledge_files set access_checked_at = least(coalesce(access_checked_at, now()), now() - make_interval(hours => ${READ_AGAIN_HOURS}))
    where org_id = ${tx.orgId} and id = ${fileId} and access_state = 'mirrored'`
}

/** How old the permissions of a file are when they are read again: time enough for 50,000 files to be done within the day. */
export const READ_AGAIN_HOURS = 18

/** The files of these sources are read next, those that nobody may read first of all: something changed that decides what we may ask. */
export async function readSoon(tx: OrgTx, which: { sourceId: string } | { connectionId: string }): Promise<void> {
  const those = 'sourceId' in which ? tx.fragment`s.id = ${which.sourceId}` : tx.fragment`s.connection_id = ${which.connectionId}`
  const rows = await tx.named('knowledge.readers.soon')<{ id: string }>`
    update knowledge_sources s set readers_next_at = now() where s.org_id = ${tx.orgId} and ${those} and ${asksSource(tx)} returning s.id`
  if (rows.length === 0 || 'sourceId' in which) return
  // the right that was missing may be there now: these groups are asked for again, however short ago we were refused
  await tx.named('knowledge.readers.groups_again')`
    update knowledge_principals set members_read_at = null
    where org_id = ${tx.orgId} and source_id = any(${textArray(rows.map((r) => r.id))}::uuid[]) and kind = 'group' and members_problem = 'unread' and members_read_at is not null`
  await tx.readFilesAs('platform', () => tx.named('knowledge.readers.closed_again')`
    update knowledge_files set access_checked_at = null
    where org_id = ${tx.orgId} and source_id = any(${textArray(rows.map((r) => r.id))}::uuid[]) and access_state = 'unknown' and access_checked_at is not null`)
}

/** People and groups that no file of the source names any more, and no group that one names. */
export async function forgetPrincipals(tx: OrgTx, sourceId: string): Promise<number> {
  const gone = await tx.named('knowledge.readers.forget_principals')`
    delete from knowledge_principals p where p.org_id = ${tx.orgId} and p.source_id = ${sourceId} and p.kind in ('person', 'group', 'everyone')
      and coalesce(p.members_read_at, p.read_at, '-infinity') < now() - make_interval(hours => ${FORGOTTEN_AFTER_HOURS})
      and not exists (select 1 from knowledge_list_readers l where l.org_id = p.org_id and l.principal_id = p.id)
      and not exists (select 1 from knowledge_principal_members m where m.org_id = p.org_id and m.member_id = p.id)`
  return gone.count ?? 0
}
