/** The app store in the database (#1775; migration 0390_studio_store.sql says what the rows mean). Rules are in service.ts. Every function runs in the caller's organisation transaction. */
import type { KnownPerson, StoreSummary } from '@nexgile/agent-spec/app-store'
import { forNobody, type OrgTx } from '@nexgile/db'
import type { StudioFile, StudioStoreArea, StudioStoreEntry, StudioStoreVersion } from '@nexgile/platform-client'
import { uuidList } from '../lists.ts'
import { person } from '../projects/store.ts'
import { unitColumns, unitJoin, unitOfThing, type InUnit, type UnitId } from '../units/store.ts'

export interface EntryRow extends InUnit {
  id: string
  projectId: string | null
  lastNumber: number
  createdAt: Date
  withdrawnAt: Date | null
  withdrawnBy: string | null
  withdrawnByName: string | null
  uses: number
}

export interface VersionRow {
  entryId: string
  number: number
  state: StudioStoreVersion['state']
  title: string
  description: string
  area: StudioStoreArea
  note: string
  projectVersion: number
  summary: StoreSummary
  fileCount: number
  sizeBytes: number
  digest: string
  putInBy: string | null
  putInByName: string | null
  putInAt: Date
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: Date | null
  reason: string
}

export const versionJson = (v: VersionRow): StudioStoreVersion => ({
  number: v.number,
  state: v.state,
  title: v.title,
  description: v.description,
  area: v.area,
  note: v.note,
  projectVersion: v.projectVersion,
  summary: v.summary,
  files: v.fileCount,
  sizeBytes: v.sizeBytes,
  putInBy: person(v.putInBy, v.putInByName),
  putInAt: v.putInAt.toISOString(),
  decided: v.decidedAt ? { by: person(v.decidedBy, v.decidedByName), at: v.decidedAt.toISOString(), reason: v.reason } : null,
})

export const entryJson = (e: EntryRow, newest: VersionRow | null, open: VersionRow | null): StudioStoreEntry => ({
  id: e.id,
  projectId: e.projectId,
  newest: newest && versionJson(newest),
  open: open && versionJson(open),
  withdrawn: e.withdrawnAt ? { at: e.withdrawnAt.toISOString(), by: person(e.withdrawnBy, e.withdrawnByName) } : null,
  uses: e.uses,
  createdAt: e.createdAt.toISOString(),
  ...unitOfThing(e),
})

const entriesWith = (tx: OrgTx) => tx.fragment`
  e.id, p.id as "projectId", e.last_number as "lastNumber", e.created_at as "createdAt", e.withdrawn_at as "withdrawnAt", e.withdrawn_by as "withdrawnBy", w.display_name as "withdrawnByName",
  (select count(*)::int from studio_project_origins o join studio_projects made on made.org_id = o.org_id and made.id = o.project_id and made.branch_of is null and made.deleted_at is null
    where o.org_id = e.org_id and o.entry_id = e.id) as uses, ${unitColumns(tx)}
  from studio_store_entries e left join users w on w.id = e.withdrawn_by
    left join studio_projects p on p.org_id = e.org_id and p.id = e.project_id and p.deleted_at is null ${unitJoin(tx, tx.fragment`e.unit_id`)}`

export const listEntries = (tx: OrgTx): Promise<EntryRow[]> =>
  tx.named('studio.store.entries')<EntryRow>`select ${entriesWith(tx)} where e.org_id = ${tx.orgId} order by e.created_at desc, e.id`

export async function findEntry(tx: OrgTx, id: string): Promise<EntryRow | null> {
  const [row] = await tx.named('studio.store.entry')<EntryRow>`select ${entriesWith(tx)} where e.org_id = ${tx.orgId} and e.id = ${id}`
  return row ?? null
}

/** Holds the entry until the end of the transaction: what happens to one entry comes one after the other. */
export async function lockEntry(tx: OrgTx, id: string): Promise<EntryRow | null> {
  const [held] = await tx.named('studio.store.lock')`select 1 from studio_store_entries where org_id = ${tx.orgId} and id = ${id} for no key update`
  return held ? findEntry(tx, id) : null
}

/** How much the store of the organisation holds. One new version at a time, so that two of them cannot both be the last. */
export async function roomOf(tx: OrgTx): Promise<{ entries: number; sizeBytes: number }> {
  await tx.named('studio.store.room_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-store:${tx.orgId}`}, 0))`
  // what belongs to a unit that is shut to the person takes its room too
  const [row] = await forNobody(tx, () => tx.named('studio.store.room')<{ entries: number; sizeBytes: number }>`
    select (select count(*)::int from studio_store_entries where org_id = ${tx.orgId}) as entries,
      (select coalesce(sum(size_bytes), 0)::float8 from studio_store_versions where org_id = ${tx.orgId}) as "sizeBytes"`)
  return row!
}

export async function insertEntry(tx: OrgTx, e: { id: string; userId: string; at: Date; unitId: UnitId }): Promise<void> {
  await tx.named('studio.store.insert_entry')`insert into studio_store_entries (id, org_id, created_by, created_at, unit_id) values (${e.id}, ${tx.orgId}, ${e.userId}, ${e.at}, ${e.unitId})`
}

export async function markWithdrawn(tx: OrgTx, id: string, by: { userId: string; at: Date } | null): Promise<void> {
  await tx.named('studio.store.withdraw')`update studio_store_entries set withdrawn_at = ${by?.at ?? null}, withdrawn_by = ${by?.userId ?? null} where org_id = ${tx.orgId} and id = ${id}`
}

export async function deleteEntry(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.store.delete_entry')`delete from studio_store_entries where org_id = ${tx.orgId} and id = ${id}`
}

// ── versions ─────────────────────────────────────────────────────────────────

const versionsWith = (tx: OrgTx) => tx.fragment`
  v.entry_id as "entryId", v.number, v.state, v.title, v.description, v.area, v.note, v.project_version as "projectVersion", v.summary, v.file_count as "fileCount", v.size_bytes as "sizeBytes", v.digest,
  v.put_in_by as "putInBy", p.display_name as "putInByName", v.put_in_at as "putInAt", v.decided_by as "decidedBy", d.display_name as "decidedByName", v.decided_at as "decidedAt", v.reason
  from studio_store_versions v left join users p on p.id = v.put_in_by left join users d on d.id = v.decided_by`

/** Of each of these entries the newest approved version, and the open one. */
export function newestOf(tx: OrgTx, entries: readonly string[]): Promise<VersionRow[]> {
  return tx.named('studio.store.newest')<VersionRow>`
    select ${versionsWith(tx)} where v.org_id = ${tx.orgId} and v.entry_id = any(${uuidList(tx, entries)})
      and (v.state <> 'approved' or v.number = (select max(n.number) from studio_store_versions n where n.org_id = v.org_id and n.entry_id = v.entry_id and n.state = 'approved'))`
}

export async function findVersion(tx: OrgTx, entryId: string, number: number): Promise<VersionRow | null> {
  const [row] = await tx.named('studio.store.version')<VersionRow>`select ${versionsWith(tx)} where v.org_id = ${tx.orgId} and v.entry_id = ${entryId} and v.number = ${number}`
  return row ?? null
}

export interface NewVersion extends Pick<VersionRow, 'number' | 'title' | 'description' | 'area' | 'note' | 'projectVersion' | 'summary' | 'digest' | 'sizeBytes'> {
  files: ReadonlyArray<Pick<StudioFile, 'path' | 'content'>>
  userId: string
  at: Date
  writtenBy: ReadonlyArray<string | null>
}

/** Puts a version in, which waits from now on. `project_id` is the project that the newest version comes from. */
export async function insertVersion(tx: OrgTx, entryId: string, projectId: string, v: NewVersion): Promise<void> {
  await tx.named('studio.store.insert_version')`
    insert into studio_store_versions (org_id, entry_id, number, state, title, description, area, note, project_version, files, file_count, size_bytes, digest, summary, put_in_by, put_in_at, written_by)
    values (${tx.orgId}, ${entryId}, ${v.number}, 'waiting', ${v.title}, ${v.description}, ${v.area}, ${v.note}, ${v.projectVersion}, ${JSON.stringify(v.files)}::text::json, ${v.files.length}, ${v.sizeBytes}, ${v.digest},
      ${v.summary}::jsonb, ${v.userId}, ${v.at}, array(select jsonb_array_elements_text((${{ list: v.writtenBy }}::jsonb)->'list')::uuid))`
  await tx.named('studio.store.last_number')`update studio_store_entries set last_number = ${v.number}, project_id = ${projectId} where org_id = ${tx.orgId} and id = ${entryId}`
}

export async function setDecided(tx: OrgTx, entryId: string, number: number, by: { state: 'approved' | 'refused'; userId: string; at: Date; reason: string }): Promise<void> {
  await tx.named('studio.store.decide')`
    update studio_store_versions set state = ${by.state}, decided_by = ${by.userId}, decided_at = ${by.at}, reason = ${by.reason}
    where org_id = ${tx.orgId} and entry_id = ${entryId} and number = ${number}`
}

export async function deleteVersion(tx: OrgTx, entryId: string, number: number): Promise<void> {
  await tx.named('studio.store.delete_version')`delete from studio_store_versions where org_id = ${tx.orgId} and entry_id = ${entryId} and number = ${number}`
}

/** Leaves the newest `keep` approved versions of an entry. */
export async function forgetOldest(tx: OrgTx, entryId: string, keep: number): Promise<void> {
  await tx.named('studio.store.forget')`
    delete from studio_store_versions where org_id = ${tx.orgId} and entry_id = ${entryId} and number in (
      select number from studio_store_versions where org_id = ${tx.orgId} and entry_id = ${entryId} and state = 'approved' order by number desc offset ${keep})`
}

export async function readFiles(tx: OrgTx, entryId: string, number: number): Promise<Array<Pick<StudioFile, 'path' | 'content'>>> {
  const [row] = await tx.named('studio.store.files')<{ files: Array<Pick<StudioFile, 'path' | 'content'>> }>`
    select files from studio_store_versions where org_id = ${tx.orgId} and entry_id = ${entryId} and number = ${number}`
  return row?.files ?? []
}

/** Everybody who wrote something in the approved versions after `after`, up to `number`. Null: somebody nobody knows any more. */
export async function writersOf(tx: OrgTx, entryId: string, number: number, after = 0): Promise<Array<string | null>> {
  const rows = await tx.named('studio.store.writers')<{ id: string | null }>`
    select distinct w.id from studio_store_versions v cross join lateral unnest(v.written_by) as w(id)
    where v.org_id = ${tx.orgId} and v.entry_id = ${entryId} and v.state = 'approved' and v.number > ${after} and v.number <= ${number}`
  return rows.map(({ id }) => id)
}

// ── projects made from it ────────────────────────────────────────────────────

export interface OriginRow {
  readyId: string | null
  entryId: string | null
  /** A project that another organisation gave (`../given`). */
  givenId: string | null
  number: number | null
}

export async function findOrigin(tx: OrgTx, projectId: string): Promise<OriginRow | null> {
  const [row] = await tx.named('studio.store.origin')<OriginRow>`
    select ready_id as "readyId", entry_id as "entryId", given_id as "givenId", number from studio_project_origins where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row ?? null
}

export async function setOrigin(tx: OrgTx, projectId: string, { readyId = null, entryId = null, givenId = null, number = null }: Partial<OriginRow>, at: Date): Promise<void> {
  await tx.named('studio.store.set_origin')`
    insert into studio_project_origins (org_id, project_id, ready_id, entry_id, given_id, number, at) values (${tx.orgId}, ${projectId}, ${readyId}, ${entryId}, ${givenId}, ${number}, ${at})
    on conflict (org_id, project_id) do update set ready_id = excluded.ready_id, entry_id = excluded.entry_id, given_id = excluded.given_id, number = excluded.number, at = excluded.at`
}

/** Everybody in the organisation, with the names and addresses that must not stand in what all of them copy. */
export const membersOf = (tx: OrgTx): Promise<KnownPerson[]> =>
  tx.named('studio.store.members')<{ name: string | null; email: string | null }>`
    select u.display_name as name, u.primary_email::text as email from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId}`
