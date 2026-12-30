/**
 * Projects that organisations give to each other, in the database (LIB-4; migration 0544_studio_given.sql says what the rows mean). Rules are in service.ts. Every function runs in the caller's
 * organisation transaction. What another organisation gives comes only out of the functions `studio_given_…` of the database, which know nothing but approved versions.
 */
import type { StoreSummary } from '@nexgile/agent-spec/app-store'
import type { OrgTx } from '@nexgile/db'
import type { StudioFile, StudioGivenLicence, StudioGivenNote, StudioGivenProject, StudioGivenReported, StudioGivingVersion, StudioIndustry, StudioStoreArea } from '@nexgile/platform-client'
import { uuidList } from '../lists.ts'
import { person } from '../projects/store.ts'

type Files = Array<Pick<StudioFile, 'path' | 'content'>>

// ── what everybody sees ──────────────────────────────────────────────────────

export interface ShownRow {
  id: string
  number: number
  isNewest: boolean
  isOurs: boolean
  maker: string
  title: string
  description: string
  area: StudioStoreArea
  industry: StudioIndustry | null
  licence: StudioGivenLicence
  note: string
  summary: StoreSummary
  fileCount: number
  sizeBytes: number
  checkedAt: Date
}

export const shownJson = ({ isNewest: _, fileCount, checkedAt, ...row }: ShownRow): StudioGivenProject => ({ ...row, files: fileCount, checkedAt: checkedAt.toISOString() })

const shownWith = (tx: OrgTx, givenId: string | null) => tx.fragment`
  g.given_id as id, g.number, g.is_newest as "isNewest", g.is_ours as "isOurs", g.maker, g.title, g.description, g.area, g.industry, g.licence, g.note, g.summary, g.file_count as "fileCount",
  g.size_bytes as "sizeBytes", g.checked_at as "checkedAt" from studio_given_shown(${givenId}::uuid) g`

/** The newest approved version of each, the one that was checked last first. */
export const listShown = (tx: OrgTx): Promise<ShownRow[]> => tx.named('studio.given.shown')<ShownRow>`select ${shownWith(tx, null)} where g.is_newest order by g.checked_at desc, g.given_id`

/** All approved versions of one that are kept, the newest first. */
export const versionsShown = (tx: OrgTx, givenId: string): Promise<ShownRow[]> => tx.named('studio.given.versions')<ShownRow>`select ${shownWith(tx, givenId)} order by g.number desc`

/** Null: there is no such version for anybody. */
export async function filesShown(tx: OrgTx, givenId: string, number: number): Promise<Files | null> {
  const [row] = await tx.named('studio.given.files')<{ files: Files | null }>`select studio_given_files(${givenId}, ${number}) as files`
  return row?.files ?? null
}

/** Who of this organisation wrote in the versions after `after`, up to `number`. */
export async function writersHere(tx: OrgTx, givenId: string, number: number, after: number): Promise<string[]> {
  const rows = await tx.named('studio.given.writers')<{ id: string }>`select w.id from studio_given_writers(${givenId}, ${number}, ${after}) as w(id)`
  return rows.map(({ id }) => id)
}

/** What became of the one from which a project here was made. Null: its maker is not there any more. */
export interface OriginState {
  title: string
  maker: string
  endedAt: Date | null
  endedAs: 'maker' | 'nexgile' | null
  endReason: string
}
export async function originState(tx: OrgTx, givenId: string): Promise<OriginState | null> {
  const [row] = await tx.named('studio.given.origin')<OriginState>`select title, maker, ended_at as "endedAt", ended_as as "endedAs", end_reason as "endReason" from studio_given_origin(${givenId})`
  return row ?? null
}

// ── reports ──────────────────────────────────────────────────────────────────

interface ReportRow {
  id: string
  givenId: string
  title: string
  number: number
  kind: StudioGivenReported['kind']
  words: string
  at: Date
  answeredAt: Date | null
  answer: string
}
export const reportJson = ({ at, answeredAt, answer, ...row }: ReportRow): StudioGivenReported => ({ ...row, at: at.toISOString(), answer: answeredAt && { at: answeredAt.toISOString(), words: answer } })

/** What this person reported, about one project or about all, the newest first. */
export const reportsOf = (tx: OrgTx, givenId: string | null, userId: string, limit: number): Promise<ReportRow[]> =>
  tx.named('studio.given.reported')<ReportRow>`
    select id, given_id as "givenId", title, number, kind, words, reported_at as at, answered_at as "answeredAt", answer from studio_given_reports
    where org_id = ${tx.orgId} and (${givenId}::uuid is null or given_id = ${givenId}) and reported_by = ${userId} order by reported_at desc, id desc limit ${limit}`

/** How many of the organisation nobody has answered. One report about it at a time, so that two of them cannot both be the last. */
export async function openReports(tx: OrgTx, givenId: string): Promise<number> {
  await tx.named('studio.given.report_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-given-report:${tx.orgId}:${givenId}`}, 0))`
  const [row] = await tx.named('studio.given.open_reports')<{ n: number }>`select count(*)::int as n from studio_given_reports where org_id = ${tx.orgId} and given_id = ${givenId} and answered_at is null`
  return row!.n
}

export async function insertReport(tx: OrgTx, r: { id: string; givenId: string; title: string; number: number; kind: string; words: string; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.given.report')`
    insert into studio_given_reports (id, org_id, given_id, title, number, kind, words, reported_by, reported_at) values (${r.id}, ${tx.orgId}, ${r.givenId}, ${r.title}, ${r.number}, ${r.kind}, ${r.words}, ${r.userId}, ${r.at})`
}

// ── what the organisation gives ──────────────────────────────────────────────

export interface GivingRow {
  allowedBy: string | null
  allowedByName: string | null
  allowedAt: Date
}
export async function findGiving(tx: OrgTx): Promise<GivingRow | null> {
  const [row] = await tx.named('studio.giving.allowed')<GivingRow>`
    select g.allowed_by as "allowedBy", u.display_name as "allowedByName", g.allowed_at as "allowedAt" from studio_giving g left join users u on u.id = g.allowed_by where g.org_id = ${tx.orgId}`
  return row ?? null
}
/** What the organisation gives changes one after the other: whether it may at all, and how much there is. */
export async function holdGiving(tx: OrgTx): Promise<void> {
  await tx.named('studio.giving.lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-giving:${tx.orgId}`}, 0))`
}
export async function allowGiving(tx: OrgTx, userId: string, at: Date): Promise<void> {
  await tx.named('studio.giving.allow')`insert into studio_giving (org_id, allowed_by, allowed_at) values (${tx.orgId}, ${userId}, ${at})`
}
export async function stopGiving(tx: OrgTx): Promise<void> {
  await tx.named('studio.giving.stop')`delete from studio_giving where org_id = ${tx.orgId}`
}

/** Under which name everybody sees them. Nobody answers for a personal space but its owner, whose name would stand there: it gives nothing. */
export async function makerOf(tx: OrgTx): Promise<{ name: string; personal: boolean }> {
  const [row] = await tx.named('studio.giving.maker')<{ name: string; personal: boolean }>`select name::text as name, personal from organizations where id = ${tx.orgId}`
  return row!
}

export interface GivenRow {
  id: string
  entryId: string | null
  lastNumber: number
  createdBy: string | null
  endedAt: Date | null
  endedAs: 'maker' | 'nexgile' | null
  endedBy: string | null
  endedByName: string | null
  endReason: string
  uses: number
}
const givenWith = (tx: OrgTx) => tx.fragment`
  g.id, g.entry_id as "entryId", g.last_number as "lastNumber", g.created_by as "createdBy", g.ended_at as "endedAt", g.ended_as as "endedAs", g.ended_by as "endedBy", e.display_name as "endedByName",
  g.end_reason as "endReason", coalesce(s.uses, 0) as uses
  from studio_given_projects g left join users e on e.id = g.ended_by left join studio_given_uses() s on s.given_id = g.id`

export const listGiven = (tx: OrgTx): Promise<GivenRow[]> => tx.named('studio.giving.list')<GivenRow>`select ${givenWith(tx)} where g.org_id = ${tx.orgId} order by g.created_at desc, g.id`

/** One that the caller sees, held until the end of the transaction. */
export async function lockGiven(tx: OrgTx, by: { id: string } | { entryId: string }): Promise<GivenRow | null> {
  const which = 'id' in by ? tx.fragment`g.id = ${by.id}` : tx.fragment`g.entry_id = ${by.entryId}`
  const [held] = await tx.named('studio.giving.hold')<{ id: string }>`select g.id from studio_given_projects g where g.org_id = ${tx.orgId} and ${which} for no key update`
  if (!held) return null
  const [row] = await tx.named('studio.giving.one')<GivenRow>`select ${givenWith(tx)} where g.org_id = ${tx.orgId} and g.id = ${held.id}`
  return row ?? null
}

export async function insertGiven(tx: OrgTx, g: { id: string; entryId: string; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.giving.insert')`insert into studio_given_projects (id, org_id, entry_id, created_by, created_at) values (${g.id}, ${tx.orgId}, ${g.entryId}, ${g.userId}, ${g.at})`
}

/** Nobody else sees it any more. The files of all its versions are deleted, and what was decided about them stays. */
export async function endGiven(tx: OrgTx, id: string, end: { as: 'maker' | 'nexgile'; userId: string; at: Date; reason: string }): Promise<void> {
  await tx.named('studio.giving.end')`update studio_given_projects set ended_at = ${end.at}, ended_as = ${end.as}, ended_by = ${end.userId}, end_reason = ${end.reason} where org_id = ${tx.orgId} and id = ${id}`
  await tx.named('studio.giving.end_versions')`update studio_given_versions set state = 'ended', files = null where org_id = ${tx.orgId} and given_id = ${id} and state = 'approved'`
}
export async function deleteGiven(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.giving.delete')`delete from studio_given_projects where org_id = ${tx.orgId} and id = ${id}`
}

// ── its versions ─────────────────────────────────────────────────────────────

export interface VersionRow {
  givenId: string
  number: number
  state: StudioGivingVersion['state'] | 'ended'
  title: string
  description: string
  area: StudioStoreArea
  industry: StudioIndustry | null
  licence: StudioGivenLicence
  note: string
  storeNumber: number
  summary: StoreSummary
  notes: StudioGivenNote[]
  fileCount: number
  sizeBytes: number
  digest: string
  sentBy: string | null
  sentByName: string | null
  sentAt: Date
  decidedAt: Date | null
  reason: string
}

export const versionJson = (v: VersionRow): StudioGivingVersion => ({
  number: v.number, state: v.state as StudioGivingVersion['state'], title: v.title, description: v.description, area: v.area, industry: v.industry, licence: v.licence, note: v.note, storeNumber: v.storeNumber,
  summary: v.summary, files: v.fileCount, sizeBytes: v.sizeBytes, sentBy: person(v.sentBy, v.sentByName), sentAt: v.sentAt.toISOString(),
  decided: v.decidedAt && { at: v.decidedAt.toISOString(), reason: v.reason }, notes: v.notes,
})

const versionsWith = (tx: OrgTx) => tx.fragment`
  v.given_id as "givenId", v.number, v.state, v.title, v.description, v.area, v.industry, v.licence, v.note, v.store_number as "storeNumber", v.summary, v.notes, v.file_count as "fileCount",
  v.size_bytes as "sizeBytes", v.digest, v.sent_by as "sentBy", u.display_name as "sentByName", v.sent_at as "sentAt", v.decided_at as "decidedAt", v.reason
  from studio_given_versions v left join users u on u.id = v.sent_by`

/** Of each of these the newest approved version, the open one, and for one that has ended the newest that others saw. */
export function newestOf(tx: OrgTx, ids: readonly string[]): Promise<VersionRow[]> {
  return tx.named('studio.giving.newest')<VersionRow>`
    select ${versionsWith(tx)} where v.org_id = ${tx.orgId} and v.given_id = any(${uuidList(tx, ids)})
      and (v.state in ('waiting', 'refused') or v.number = (select max(n.number) from studio_given_versions n where n.org_id = v.org_id and n.given_id = v.given_id and n.state in ('approved', 'ended')))`
}

export interface NewVersion extends Pick<VersionRow, 'number' | 'title' | 'description' | 'area' | 'industry' | 'licence' | 'note' | 'storeNumber' | 'summary' | 'notes' | 'digest' | 'sizeBytes'> {
  files: Files
  userId: string
  at: Date
}
/** Puts a version in, which waits from now on. Who wrote in it stands in the store of the organisation. */
export async function insertVersion(tx: OrgTx, givenId: string, entryId: string, v: NewVersion): Promise<void> {
  await tx.named('studio.giving.insert_version')`
    insert into studio_given_versions (org_id, given_id, number, state, title, description, area, industry, licence, note, store_number, files, file_count, size_bytes, digest, summary, notes, sent_by, sent_at, written_by)
    values (${tx.orgId}, ${givenId}, ${v.number}, 'waiting', ${v.title}, ${v.description}, ${v.area}, ${v.industry}, ${v.licence}, ${v.note}, ${v.storeNumber}, ${JSON.stringify(v.files)}::text::json, ${v.files.length},
      ${v.sizeBytes}, ${v.digest}, ${v.summary}::jsonb, (${{ list: v.notes }}::jsonb)->'list', ${v.userId}, ${v.at},
      array(select distinct w.id from studio_store_versions s cross join lateral unnest(s.written_by) as w(id)
        where s.org_id = ${tx.orgId} and s.entry_id = ${entryId} and s.number <= ${v.storeNumber} and s.state = 'approved' and w.id is not null))`
  await tx.named('studio.giving.last_number')`update studio_given_projects set last_number = ${v.number} where org_id = ${tx.orgId} and id = ${givenId}`
}

export async function deleteVersion(tx: OrgTx, givenId: string, number: number): Promise<void> {
  await tx.named('studio.giving.delete_version')`delete from studio_given_versions where org_id = ${tx.orgId} and given_id = ${givenId} and number = ${number}`
}

/** How much the organisation gives, or wants to: the projects that have not ended, and the bytes of all files. */
export async function roomOf(tx: OrgTx): Promise<{ projects: number; sizeBytes: number }> {
  const [row] = await tx.named('studio.giving.room')<{ projects: number; sizeBytes: number }>`
    select (select count(*)::int from studio_given_projects g where g.org_id = ${tx.orgId} and exists (
        select 1 from studio_given_versions v where v.org_id = g.org_id and v.given_id = g.id and v.state <> 'ended')) as projects,
      (select coalesce(sum(size_bytes), 0)::float8 from studio_given_versions where org_id = ${tx.orgId} and state <> 'ended') as "sizeBytes"`
  return row!
}

/** How the newest tests of this version of a project came out, as Studio knows it. Null: nobody has run them, or the project is gone. */
export async function testsOfVersion(tx: OrgTx, projectId: string | null, version: number): Promise<string | null> {
  if (projectId === null) return null
  const [row] = await tx.named('studio.giving.tests')<{ result: string | null }>`
    select result from studio_test_numbers where org_id = ${tx.orgId} and project_id = ${projectId} and project_version = ${version} order by id desc limit 1`
  return row?.result ?? null
}

/** Who looks after the organisation. */
export async function ownersAndAdmins(tx: OrgTx): Promise<string[]> {
  const rows = await tx.named('studio.given.admins')<{ id: string }>`select user_id as id from memberships where org_id = ${tx.orgId} and role in ('owner', 'admin') and (ends_at is null or ends_at > now())`
  return rows.map(({ id }) => id)
}

/** The projects of this organisation that were made from it and are there. */
export const copiesHere = (tx: OrgTx, givenId: string): Promise<Array<{ projectId: string; name: string }>> =>
  tx.named('studio.given.copies')<{ projectId: string; name: string }>`
    select p.id as "projectId", p.title as name from studio_project_origins o join studio_projects p on p.org_id = o.org_id and p.id = o.project_id and p.branch_of is null and p.deleted_at is null
    where o.org_id = ${tx.orgId} and o.given_id = ${givenId} order by p.id`
