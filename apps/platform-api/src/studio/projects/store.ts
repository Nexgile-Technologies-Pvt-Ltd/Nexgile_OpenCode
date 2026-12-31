/**
 * Studio's projects in the database (STU-2; migration 0357_studio_projects.sql says how versions share their files). Rules are in
 * service.ts. Every function runs in the caller's organisation transaction.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_PROJECT_LIMITS as L,  type StudioFile, type StudioFileChange, type StudioFileInfo, type StudioMadeBy, type StudioPerson, type StudioProject, type StudioProjectAccessKind, type StudioVersion } from '@nexgile/platform-client'
import { standingOfRow } from '../../authz/own-roles.ts'
import { type Standing } from '../../authz/policy.ts'
import { grantOf } from '../../authz/studio-project.ts'
import { encodeCursor, type Cursor } from '../../modules/orgs/store.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { intList, textList, uuidList } from '../lists.ts'
import type { PackageFile } from './files.ts'

const DAY_MS = 86_400_000

/** `token`: the name of the API token through which they did it. */
export const person = (id: string | null, name: string | null, token: string | null = null): StudioPerson | null => (id ? { id, name: name?.slice(0, 200) ?? null, ...(token !== null && { token }) } : null)

// ── projects ─────────────────────────────────────────────────────────────────

export interface ProjectRow {
  id: string
  title: string
  description: string
  version: number
  fileCount: number
  sizeBytes: number
  storedBytes: number
  createdAt: Date
  createdBy: string | null
  createdByName: string | null
  updatedAt: Date
  updatedBy: string | null
  updatedByName: string | null
  deletedAt: Date | null
  deletedBy: string | null
  deletedByName: string | null
  /** Who sees it (ORG-1), and what the reader of the transaction has there: a right by its members page or in its unit, 1 to 4, and who they are in the organisation. */
  access: StudioProjectAccessKind
  entry: number | null
  who: Standing | null
  /** The unit that it belongs to (ORG-3). Null: the whole organisation. The name is null for whoever does not see the unit. */
  unitId: string | null
  unitName: string | null
  /** The project of its main branch (BLD-8). Null: it is the main one, or the only one. */
  branchOf: string | null
  /** Its name. Null for a project that has never had a second branch. */
  branchName: string | null
}

export const projectJson = (p: ProjectRow): StudioProject => ({
  id: p.id,
  title: p.title,
  description: p.description,
  version: p.version,
  files: p.fileCount,
  sizeBytes: p.sizeBytes,
  createdAt: p.createdAt.toISOString(),
  createdBy: person(p.createdBy, p.createdByName),
  updatedAt: p.updatedAt.toISOString(),
  updatedBy: person(p.updatedBy, p.updatedByName),
  deleted: p.deletedAt ? { at: p.deletedAt.toISOString(), by: person(p.deletedBy, p.deletedByName), goneAt: new Date(p.deletedAt.getTime() + L.deletedDays * DAY_MS).toISOString() } : null,
  ...(p.who && grantOf({ access: p.access, inUnit: p.unitId !== null }, p.entry, p.who)),
  ...(p.unitId !== null && { unit: { id: p.unitId, name: p.unitName } }),
})

const projectsWith = (tx: OrgTx) => tx.fragment`
  p.id, p.title, p.description, p.version, p.file_count as "fileCount", p.size_bytes as "sizeBytes", p.stored_bytes::float8 as "storedBytes",
  p.created_at as "createdAt", p.created_by as "createdBy", c.display_name as "createdByName", p.updated_at as "updatedAt",
  v.created_by as "updatedBy", u.display_name as "updatedByName", p.deleted_at as "deletedAt", p.deleted_by as "deletedBy", d.display_name as "deletedByName",
  p.access, mine.may::int as entry, (select ${standingOfRow(tx)} from memberships m where m.org_id = ${tx.orgId} and m.user_id = studio_reader()) as who, p.unit_id as "unitId", unit.name::text as "unitName", p.branch_of as "branchOf", p.branch_name as "branchName"
  from studio_projects p left join org_units unit on unit.org_id = p.org_id and unit.id = p.unit_id left join studio_project_rights(${tx.orgId}, studio_reader()) mine on mine.project_id = p.id join studio_versions v on v.org_id = p.org_id and v.project_id = p.id and v.version = p.version
    left join users c on c.id = p.created_by left join users u on u.id = v.created_by left join users d on d.id = p.deleted_by`

/** What was deleted before this goes for good (`jobs.ts`). Nobody can bring it back, because parts of it may be gone already. */
export const goneBefore = (nowMs: number): Date => new Date(nowMs - L.deletedDays * DAY_MS)

/**
 * How many open notes stand on the pictures of each project (FLW-8). A note is closed when its file has a field `closed` at its edge, or in
 * a file that somebody wrote in one pair of braces, anywhere in it. The page of a project reads the notes themselves.
 */
export async function countOpenNotes(tx: OrgTx): Promise<Map<string, number>> {
  const rows = await tx.named('studio.projects.open_notes')<{ id: string; n: number }>`
    select p.id, notes.n from studio_projects p cross join lateral (
      select count(*)::int as n from studio_files f where f.org_id = p.org_id and f.project_id = p.id and f.to_version is null and f.path >= 'notes/' and f.path < 'notes0'
        and f.content !~ '(^|\\n)["'']?closed["'']?[ \\t]*:' and not (f.content ~ '^\\s*\\{' and f.content ~ '[{,]\\s*["'']?closed["'']?\\s*:')) notes
    where p.org_id = ${tx.orgId} and p.branch_of is null and p.deleted_at is null and notes.n > 0`
  return new Map(rows.map(({ id, n }) => [id, n]))
}

/**
 * The organisation's projects, each once and without its other branches, or with `deletedSince` the ones that somebody deleted since then: the last changed first. With `limit` a page
 * of them, and `next` is where the page after it begins. A project that somebody changes meanwhile comes to the front.
 */
export async function listProjects(tx: OrgTx, deletedSince: Date | null, { limit = L.projects, after = null }: { limit?: number; after?: Cursor | null } = {}): Promise<{ rows: ProjectRow[]; next: string | null }> {
  const at = tx.fragment`coalesce(p.deleted_at, p.updated_at)`
  const rows = await tx.named('studio.projects.list')<ProjectRow & { atUs: string }>`
    select (extract(epoch from ${at}) * 1000000)::bigint::text as "atUs", ${projectsWith(tx)}
    where p.org_id = ${tx.orgId} and p.branch_of is null and (p.deleted_at is not null) = ${deletedSince !== null} and (${deletedSince === null} or p.deleted_at >= ${deletedSince}::timestamptz)
      and (${after === null} or (extract(epoch from ${at}) * 1000000)::bigint < ${after?.us ?? '0'}::bigint or ((extract(epoch from ${at}) * 1000000)::bigint = ${after?.us ?? '0'}::bigint and p.id > ${after?.id ?? null}::uuid))
    order by ${at} desc, p.id limit ${limit + 1}`
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return { rows: page.map(({ atUs: _, ...row }) => row), next: rows.length > limit && last ? encodeCursor(last.atUs, last.id) : null }
}

export async function findProject(tx: OrgTx, id: string): Promise<ProjectRow | null> {
  const [row] = await tx.named('studio.projects.get')<ProjectRow>`select ${projectsWith(tx)} where p.org_id = ${tx.orgId} and p.id = ${id}`
  return row ?? null
}

/** Holds the project until the end of the transaction, then reads it: what a save before this one wrote is in it. */
export async function lockProject(tx: OrgTx, id: string): Promise<ProjectRow | null> {
  const [held] = await tx.named('studio.projects.lock')`select 1 from studio_projects where org_id = ${tx.orgId} and id = ${id} for no key update`
  return held ? findProject(tx, id) : null
}

/**
 * How many projects count for the limit, without their branches: also those that are shut to the person, of whom the count alone is asked. One new project at a time
 * in an organisation, so that two of them cannot both be the last.
 */
export async function countProjects(tx: OrgTx): Promise<number> {
  await tx.named('studio.projects.count_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-projects:${tx.orgId}`}, 0))`
  const [row] = await forNobody(tx, () => tx.named('studio.projects.count')<{ n: number }>`select count(*)::int as n from studio_projects where org_id = ${tx.orgId} and branch_of is null and deleted_at is null`)
  return row!.n
}

export interface PackageSize {
  count: number
  sizeBytes: number
}

export async function insertProject(tx: OrgTx, p: { id: string; title: string; description: string; userId: string | null; at: Date; access: StudioProjectAccessKind; unitId: string | null }, size: PackageSize): Promise<void> {
  await tx.named('studio.projects.insert')`
    insert into studio_projects (id, org_id, title, description, version, file_count, size_bytes, stored_bytes, created_by, created_at, updated_at, access, unit_id)
    values (${p.id}, ${tx.orgId}, ${p.title}, ${p.description}, 1, ${size.count}, ${size.sizeBytes}, ${size.sizeBytes}, ${p.userId}, ${p.at}, ${p.at}, ${p.access}, ${p.unitId})`
}

/** Another name is no new version: when the project changed last, and by whom, stays what the newest version says. */
export async function describeProject(tx: OrgTx, id: string, to: { title: string; description: string }): Promise<void> {
  await tx.named('studio.projects.describe')`
    update studio_projects set title = ${to.title}, description = ${to.description} where org_id = ${tx.orgId} and id = ${id}`
}

/** Deletes the project (`by` set) or brings it back. */
export async function markDeleted(tx: OrgTx, id: string, by: { userId: string | null; at: Date } | null): Promise<void> {
  await tx.named('studio.projects.mark_deleted')`
    update studio_projects set deleted_at = ${by?.at ?? null}, deleted_by = ${by?.userId ?? null} where org_id = ${tx.orgId} and id = ${id}`
}

/** Whether a release of the project is published (STU-8). */
export async function isInUse(tx: OrgTx, id: string): Promise<boolean> {
  return (await tx.named('studio.projects.in_use')`select 1 from studio_releases where org_id = ${tx.orgId} and project_id = ${id} and state = 'published' limit 1`).length > 0
}

// ── versions ─────────────────────────────────────────────────────────────────

export interface VersionRow {
  version: number
  madeBy: StudioMadeBy
  createdBy: string | null
  createdByName: string | null
  tokenName: string | null
  createdAt: Date
  message: string
  basedOn: number | null
  joined: boolean
  restoredFrom: number | null
  fileCount: number
  sizeBytes: number
  changedCount: number
  previous: number | null
  standsFor: number
  withOthers: boolean
}

export const versionJson = (v: VersionRow): StudioVersion => ({
  version: v.version,
  madeBy: v.madeBy,
  author: person(v.createdBy, v.createdByName, v.tokenName),
  at: v.createdAt.toISOString(),
  message: v.message,
  basedOn: v.basedOn,
  joined: v.joined,
  restoredFrom: v.restoredFrom,
  files: v.fileCount,
  sizeBytes: v.sizeBytes,
  changedFiles: v.changedCount,
  previous: v.previous,
  standsFor: v.standsFor,
  withOthers: v.withOthers,
})

export const versionsWith = (tx: OrgTx) => tx.fragment`
  v.version, v.made_by as "madeBy", v.created_by as "createdBy", u.display_name as "createdByName", api_token_name(v.org_id, v.token_id) as "tokenName", v.created_at as "createdAt", v.message, v.based_on as "basedOn",
  v.joined, v.restored_from as "restoredFrom", v.file_count as "fileCount", v.size_bytes as "sizeBytes", v.changed_count as "changedCount", v.stands_for as "standsFor",
  v.stands_for > 1 and cardinality(array_remove(v.written_by, v.created_by)) > 0 as "withOthers",
  (select max(b.version) from studio_versions b where b.org_id = v.org_id and b.project_id = v.project_id and b.version < v.version) as previous
  from studio_versions v left join users u on u.id = v.created_by`

/** The newest versions first, those before `before` only. */
export function listVersions(tx: OrgTx, projectId: string, before: number | null, limit: number): Promise<VersionRow[]> {
  return tx.named('studio.versions.list')<VersionRow>`
    select ${versionsWith(tx)} where v.org_id = ${tx.orgId} and v.project_id = ${projectId} and (${before}::int is null or v.version < ${before}::int)
    order by v.version desc limit ${limit}`
}

/** The numbers from `first` to `last` that the project has. Some are missing where versions were put together (`sittings.ts`). */
export async function versionNumbers(tx: OrgTx, projectId: string, first: number, last: number): Promise<number[]> {
  const rows = await tx.named('studio.versions.numbers')<{ version: number }>`
    select version from studio_versions where org_id = ${tx.orgId} and project_id = ${projectId} and version between ${first} and ${last} order by version`
  return rows.map(({ version }) => version)
}

export async function findVersion(tx: OrgTx, projectId: string, version: number): Promise<VersionRow | null> {
  const [row] = await tx.named('studio.versions.get')<VersionRow>`select ${versionsWith(tx)} where v.org_id = ${tx.orgId} and v.project_id = ${projectId} and v.version = ${version}`
  return row ?? null
}

export interface NewVersion extends Omit<VersionRow, 'createdByName' | 'tokenName' | 'previous' | 'standsFor' | 'withOthers'> {
  /** Everybody beside `createdBy` whose words this version brings in. Null: somebody nobody knows any more. */
  writtenBy?: ReadonlyArray<string | null>
  /** The API token through which `createdBy` saved it. */
  tokenId?: string | null
  /** A person wrote `message`. */
  named?: boolean
}

const writersArray = (ids: ReadonlyArray<string | null>): string => {
  const known = uuidArray(ids.filter((id) => id !== null)).slice(1, -1)
  return `{${[...(known ? [known] : []), ...(ids.includes(null) ? ['NULL'] : [])].join(',')}}`
}

export async function insertVersion(tx: OrgTx, projectId: string, v: NewVersion): Promise<void> {
  await tx.named('studio.versions.insert')`
    insert into studio_versions (org_id, project_id, version, made_by, created_by, created_at, message, based_on, joined, restored_from, file_count, size_bytes, changed_count, written_by, kept_for, token_id)
    values (${tx.orgId}, ${projectId}, ${v.version}, ${v.madeBy}, ${v.createdBy}, ${v.createdAt}, ${v.message}, ${v.basedOn}, ${v.joined}, ${v.restoredFrom}, ${v.fileCount}, ${v.sizeBytes}, ${v.changedCount},
      ${writersArray(v.writtenBy ?? [])}::uuid[], case when ${v.named ?? false}::boolean then '{words}'::text[] else '{}' end, ${v.tokenId ?? null})`
}

/** The project's newest version is `v` now. `storedBytes`: what it added. */
export async function advanceProject(tx: OrgTx, projectId: string, v: NewVersion, storedBytes: number): Promise<void> {
  await tx.named('studio.projects.advance')`
    update studio_projects set version = ${v.version}, file_count = ${v.fileCount}, size_bytes = ${v.sizeBytes}, stored_bytes = stored_bytes + ${storedBytes}, updated_at = ${v.createdAt}
    where org_id = ${tx.orgId} and id = ${projectId}`
}

/** The version that has exactly the files that a program sent last (OPN-1), or null. Notes of people may stand beside them. */
export async function sentVersionOf(tx: OrgTx, projectId: string): Promise<number | null> {
  const [row] = await tx.named('studio.projects.sent_version')<{ sent: number | null }>`select sent_version as sent from studio_projects where org_id = ${tx.orgId} and id = ${projectId}`
  return row?.sent ?? null
}
export async function setSentVersion(tx: OrgTx, projectId: string, version: number | null): Promise<void> {
  await tx.named('studio.projects.set_sent_version')`update studio_projects set sent_version = ${version} where org_id = ${tx.orgId} and id = ${projectId}`
}

// ── files ────────────────────────────────────────────────────────────────────

const standsIn = (tx: OrgTx, projectId: string, version: number) =>
  tx.fragment`f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.from_version <= ${version} and (f.to_version is null or f.to_version > ${version})`

/**
 * The files of a version. Without `notes`, those of the notes on the pictures are left out (FLW-8): a release, a test, a try, the assistant and the
 * store never get one. Only what shows, saves or copies the project itself asks for them.
 */
export function filesOf(tx: OrgTx, projectId: string, version: number, { notes = false }: { notes?: boolean } = {}): Promise<StudioFileInfo[]> {
  return tx.named('studio.files.list')<StudioFileInfo>`
    select f.path, f.size_bytes as "sizeBytes", f.sha256, f.from_version as since from studio_files f
    where ${standsIn(tx, projectId, version)} and (${notes} or f.path not like 'notes/%') order by f.path`
}

/** The files of a version with their content: all of them, or those of `paths`. Without the notes too, unless somebody asks for them. */
export function readFiles(tx: OrgTx, projectId: string, version: number, paths: readonly string[] | null = null, { notes = false }: { notes?: boolean } = {}): Promise<StudioFile[]> {
  return tx.named('studio.files.read')<StudioFile>`
    select f.path, f.size_bytes as "sizeBytes", f.sha256, f.from_version as since, f.content from studio_files f
    where ${standsIn(tx, projectId, version)} and (${notes} or f.path not like 'notes/%') and (${paths === null} or f.path = any(${textList(tx, paths ?? [])}))
    order by f.path`
}

/** What the agents of a version have, and its judges: enough to say which judges fit, without its tests and what else can be large (EVA-2). */
export function readAgentFiles(tx: OrgTx, projectId: string, version: number): Promise<Array<{ path: string; content: string }>> {
  return tx.named('studio.files.read_agents')<{ path: string; content: string }>`
    select f.path, f.content from studio_files f where ${standsIn(tx, projectId, version)} and f.path like any(array['agents/%', 'judges/%', 'ontology/reads/%', 'ontology/actions/%', 'ontology/objects/%'])
    order by f.path`
}

/**
 * Each file that is different in two versions, or is only in one of them. `before` and `after` are the texts of files of the map, where a decision of
 * a person is no change of what an entry says; of the others, and where the file is not there, they are null.
 */
export function differentFiles(tx: OrgTx, projectId: string, from: number, to: number): Promise<Array<{ path: string; before: string | null; after: string | null }>> {
  return tx.named('studio.files.different')<{ path: string; before: string | null; after: string | null }>`
    select path, case when path like 'ontology/%' then b.content end as before, case when path like 'ontology/%' then a.content end as after
    from (select f.path, f.sha256, f.content from studio_files f where ${standsIn(tx, projectId, from)}) b
    full join (select f.path, f.sha256, f.content from studio_files f where ${standsIn(tx, projectId, to)}) a using (path)
    where a.sha256 is distinct from b.sha256 order by path`
}

/** What a version added, changed and deleted. A content that still stands has no `to_version`: `bool_and` would leave its null out. */
export function changesOf(tx: OrgTx, projectId: string, version: number): Promise<StudioFileChange[]> {
  return tx.named('studio.files.changes')<StudioFileChange>`
    select f.path, case when bool_and(f.from_version = ${version}) then 'added' when bool_and(f.to_version is not distinct from ${version}) then 'deleted' else 'changed' end as change
    from studio_files f where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and (f.from_version = ${version} or f.to_version = ${version})
    group by f.path order by f.path`
}

export interface FileRow {
  path: string
  fromVersion: number
  toVersion: number | null
  sizeBytes: number
}

/** Each content that the files `paths` had in the versions from `first` to `last`, the oldest first. */
export function contentsBetween(tx: OrgTx, projectId: string, first: number, last: number, paths: readonly string[]): Promise<FileRow[]> {
  return tx.named('studio.files.between')<FileRow>`
    select f.path, f.from_version as "fromVersion", f.to_version as "toVersion", f.size_bytes as "sizeBytes" from studio_files f
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.from_version <= ${last} and (f.to_version is null or f.to_version > ${first})
      and f.path = any(${textList(tx, paths)}) order by f.path, f.from_version`
}

/** Each content that a file ever had in these projects, the oldest of each project first. */
export function pastOfFile(tx: OrgTx, projectIds: readonly string[], path: string): Promise<Array<{ projectId: string; from: number; to: number | null; sha256: string }>> {
  return tx.named('studio.files.past')<{ projectId: string; from: number; to: number | null; sha256: string }>`
    select f.project_id as "projectId", f.from_version as "from", f.to_version as "to", f.sha256 from studio_files f
    where f.org_id = ${tx.orgId} and f.project_id = any(${uuidList(tx, projectIds)}) and f.path = ${path} order by f.project_id, f.from_version`
}

/** The texts of these contents, by path and first version. */
export async function readContents(tx: OrgTx, projectId: string, rows: ReadonlyArray<Pick<FileRow, 'path' | 'fromVersion'>>): Promise<Map<string, string>> {
  if (rows.length === 0) return new Map()
  const found = await tx.named('studio.files.read_contents')<{ path: string; fromVersion: number; content: string }>`
    select f.path, f.from_version as "fromVersion", f.content from studio_files f
      join jsonb_to_recordset((${{ rows: rows.map(({ path, fromVersion }) => ({ path, fromVersion })) }}::jsonb)->'rows') as r(path text, "fromVersion" int) on r.path = f.path and r."fromVersion" = f.from_version
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId}`
  return new Map(found.map(({ path, fromVersion, content }) => [`${fromVersion} ${path}`, content]))
}

/** These versions, the newest first. */
export function findVersions(tx: OrgTx, projectId: string, versions: readonly number[]): Promise<VersionRow[]> {
  return tx.named('studio.versions.some')<VersionRow>`
    select ${versionsWith(tx)} where v.org_id = ${tx.orgId} and v.project_id = ${projectId} and v.version = any(${intList(tx, versions)})
    order by v.version desc`
}

/** Characters of content in one statement: the database and this process hold a part of a large save at a time. */
const PART_CHARS = 4 * 1024 * 1024

/** Writes what version `version` changed: `gone` ends with the version before, and `files` begin with it. */
export async function writeFiles(tx: OrgTx, projectId: string, version: number, gone: readonly string[], files: readonly PackageFile[]): Promise<void> {
  if (gone.length > 0) {
    await tx.named('studio.files.end')`
      update studio_files set to_version = ${version}
      where org_id = ${tx.orgId} and project_id = ${projectId} and to_version is null and path = any(${textList(tx, gone)})`
  }
  for (let start = 0; start < files.length; ) {
    const rows: PackageFile[] = []
    for (let chars = 0; start < files.length && (rows.length === 0 || chars + files[start]!.content.length <= PART_CHARS); start++) {
      rows.push(files[start]!)
      chars += files[start]!.content.length
    }
    await tx.named('studio.files.insert')`
      insert into studio_files (org_id, project_id, path, from_version, content, sha256, size_bytes)
      select ${tx.orgId}, ${projectId}, r.path, ${version}, r.content, r.sha256, r."sizeBytes"
      from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as r(path text, content text, sha256 text, "sizeBytes" int)`
  }
}

/** The files of a version of one branch stand in the first version of another (BLD-8), without a way through this process. */
export async function copyFiles(tx: OrgTx, from: string, version: number, to: string): Promise<void> {
  await tx.named('studio.files.copy')`
    insert into studio_files (org_id, project_id, path, from_version, content, sha256, size_bytes)
    select f.org_id, ${to}, f.path, 1, f.content, f.sha256, f.size_bytes from studio_files f where ${standsIn(tx, from, version)}`
}

/** Lets the files `paths` of version `from` stand again in version `version`. */
export async function takeAgain(tx: OrgTx, projectId: string, version: number, from: number, paths: readonly string[]): Promise<void> {
  if (paths.length === 0) return
  await tx.named('studio.files.take_again')`
    insert into studio_files (org_id, project_id, path, from_version, content, sha256, size_bytes)
    select f.org_id, f.project_id, f.path, ${version}, f.content, f.sha256, f.size_bytes from studio_files f
    where ${standsIn(tx, projectId, from)} and f.path = any(${textList(tx, paths)})`
}
