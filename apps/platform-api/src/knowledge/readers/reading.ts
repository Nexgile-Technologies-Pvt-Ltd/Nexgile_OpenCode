/**
 * SRC-6.3 (#909): stores who may read the files of a source, as a connector found it out (../connectors/readers.ts). The sync
 * does it with each copy, the daily reading (daily.ts) for all files, and a check before an answer (fresh.ts) for a few.
 *
 * - **As of when.** A file's readers hold as of the moment its permissions were read, or the older one at which the people of
 *   a group in them were (`access_checked_at`). So a group that was read half an hour ago is not read again for each file,
 *   and yet nobody is shown a file by a group that was read longer ago than fresh.ts allows. All times are the database's.
 * - **At once for all.** The people of a group are stored once, so whoever left a group has lost every file of it as soon as
 *   one file with that group was read again.
 * - Only a source with the rule `source`, which has its connection, is written. An Admin who chose another rule while the
 *   source was asked wins: the caller holds the knowledge lock, as they did.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { textArray } from '../../modules/oauth/clients.ts'
import { SOURCE_BEING_REMOVED, SOURCE_DISCONNECTED } from '../connections/kinds.ts'
import type { FileReaders, ReadersAsked, ReadersFound, ReadersKnown, SourcePrincipal } from '../connectors/readers.ts'
import { API_SOURCE } from '../source-kind.ts'
import { noteChecked, readerList, setFileAccess, storeMembers, storePrincipals } from './store.ts'

/** Shorter than a check before an answer allows, so a check that finds a group known leaves the file checked for a while. */
const GROUPS_KNOWN_MINUTES = 45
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

/** What was read lately of a source, looked up as its connector asks: the questions of one moment in one query. */
export function readersKnown(db: Db, orgId: string, sourceId: string): ReadersKnown {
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
      const [clock] = await tx.named('knowledge.readers.known_since')<{ since: Date }>`select now() - make_interval(mins => ${GROUPS_KNOWN_MINUTES}) as since`
      return new Set([...asOf].flatMap(([id, at]) => (at && at > clock!.since ? [id] : [])))
    }),
    people: together(async (tx, ids) => {
      const rows = await tx.named('knowledge.readers.known_people')<{ externalId: string }>`
        select external_id as "externalId" from knowledge_principals
        where org_id = ${tx.orgId} and source_id = ${sourceId} and external_id = any(${textArray(ids)}::text[]) and kind = 'person' and read_at > now() - make_interval(hours => ${PEOPLE_KNOWN_HOURS})`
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
  for (const [id, group] of groups) await storeMembers(tx, idOf({ externalId: id }), group.members.map(idOf), asOf(group.readAt))
  const known = await groupsAsOf(tx, sourceId, named)

  // the files with the same readers have one list, and are written together
  const same = new Map<string, { readers: FileReaders; fileIds: string[] }>()
  for (const file of read) {
    const readers = of(file)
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
    const times = layersOf(readers).flat().filter((p) => p.kind === 'group').map((p) => known.get(p.externalId)?.getTime() ?? 0)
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
  await tx.readFilesAs('platform', () => tx.named('knowledge.readers.closed_again')`
    update knowledge_files set access_checked_at = null
    where org_id = ${tx.orgId} and source_id = any(${textArray(rows.map((r) => r.id))}::uuid[]) and access_state = 'unknown' and access_checked_at is not null`)
}

/** People and groups that no file of the source names any more, and no group that one names. */
export async function forgetPrincipals(tx: OrgTx, sourceId: string): Promise<number> {
  const gone = await tx.named('knowledge.readers.forget_principals')`
    delete from knowledge_principals p where p.org_id = ${tx.orgId} and p.source_id = ${sourceId} and p.kind in ('person', 'group')
      and coalesce(p.members_read_at, p.read_at, '-infinity') < now() - make_interval(hours => ${FORGOTTEN_AFTER_HOURS})
      and not exists (select 1 from knowledge_list_readers l where l.org_id = p.org_id and l.principal_id = p.id)
      and not exists (select 1 from knowledge_principal_members m where m.org_id = p.org_id and m.member_id = p.id)`
  return gone.count ?? 0
}
