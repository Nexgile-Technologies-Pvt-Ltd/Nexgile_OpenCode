/** The shared texts in the database (#1771, LIB-2; the migrations 0393_studio_texts.sql and 0512_studio_skills.sql say what the rows mean). Rules are in service.ts. Every function runs in the caller's organisation transaction. */
import { isProgram } from '@nexgile/agent-spec/schema'
import type { SkillNotice } from '@nexgile/agent-spec/skills'
import { forNobody, type OrgTx } from '@nexgile/db'
import type { StudioSkillSource, StudioTextInfo, StudioTextRead, StudioTextUse, StudioTextVersion } from '@nexgile/platform-client'
import { textList } from '../lists.ts'
import { person } from '../projects/store.ts'
import { unitColumns, unitJoin, unitOfThing, type InUnit, type UnitId } from '../units/store.ts'

export interface TextRow extends InUnit {
  id: string
  name: string
  version: number
  title: string
  description: string
  characters: number
  note: string
  writtenBy: string | null
  writtenByName: string | null
  writtenAt: Date
  projects: number
  older: number
  /** `open`: projects can take it. A text of which no version is open yet is shown with its newest one (LIB-2). */
  state: VersionState
  /** The newest version of all, when it waits for somebody to look at it. */
  waiting: number | null
  /** For new projects (LIB-3), with how their agents read it. */
  proposed: StudioTextRead | null
}
export type VersionState = 'open' | 'waits' | 'refused'

/** A file of a skill beside its text, seen from the folder of the skill (LIB-2). */
export interface FolderFile {
  path: string
  content: string
  sha256: string
  sizeBytes: number
}

export const textJson = (t: TextRow): StudioTextInfo => ({
  id: t.id,
  name: t.name,
  title: t.title,
  description: t.description,
  version: t.version,
  characters: t.characters,
  note: t.note,
  writtenBy: person(t.writtenBy, t.writtenByName),
  writtenAt: t.writtenAt.toISOString(),
  projects: t.projects,
  older: t.older,
  ...(t.waiting !== null && { waiting: t.waiting }),
  ...unitOfThing(t),
  ...(t.proposed !== null && { proposed: t.proposed }),
})

/**
 * What stands in the newest version of each project under the name of a text: `same`, the newest version of the text that this folder is to the
 * byte, and `taken`, up to which version the project took it over. With neither, it is a skill of the project's own. Read from the side of the
 * files: 500 projects with 100 texts are one pass over their skills, made once however the query goes on. `only`: in this project alone.
 */
export const inProjects = (tx: OrgTx, only: string | null = null) => tx.fragment`
  (with folders as materialized (
      select t.id as text_id, f.project_id, case when count(*) = 1 then min(f.sha256)
          else encode(sha256(convert_to(string_agg(f.path || ' ' || f.sha256, chr(10) order by f.path collate "C"), 'UTF8')), 'hex') end as sum
      from studio_files f join studio_texts t on t.org_id = f.org_id and t.name = split_part(f.path, '/', 2)
      where f.org_id = ${tx.orgId} and f.to_version is null and f.path >= 'skills/' and f.path < 'skills0' ${only === null ? tx.fragment`` : tx.fragment`and f.project_id = ${only}`}
      group by t.id, f.project_id having bool_or(f.path = 'skills/' || t.name || '/SKILL.md')),
    known as materialized (select text_id, coalesce(folder_sha256, sha256) as sum, max(version) as same from studio_text_versions where org_id = ${tx.orgId} group by 1, 2)
    select f.text_id, p.id, p.title, s.same, u.version as taken
    from studio_projects p join folders f on f.project_id = p.id ${only === null ? tx.fragment`and p.branch_of is null` : tx.fragment``}
      left join studio_text_uses u on u.org_id = p.org_id and u.project_id = p.id and u.text_id = f.text_id
      left join known s on s.text_id = f.text_id and s.sum = f.sum
    where p.org_id = ${tx.orgId} and p.deleted_at is null) h`

/** How many projects have each text, how many of them an older version of it, and the oldest one among these. Made once for a list, however long it is. */
export const inUse = (tx: OrgTx) => tx.fragment`
  (with used as materialized (
      select h.text_id, count(*)::int as projects, (count(*) filter (where coalesce(h.same, h.taken) < newest.version))::int as older,
        min(coalesce(h.same, h.taken)) filter (where coalesce(h.same, h.taken) < newest.version) as oldest
      from ${inProjects(tx)} join studio_texts newest on newest.org_id = ${tx.orgId} and newest.id = h.text_id
      where h.same is not null or h.taken is not null group by h.text_id)
    select * from used) n`

/** The sum over a folder with more files than its text, as `inProjects` makes it of the files of a project. A text alone has the sum of its file. */
export function sumOfFolder(name: string, files: ReadonlyArray<Pick<FolderFile, 'path' | 'sha256'>>): string {
  const lines = files.map(({ path, sha256 }) => ({ key: Buffer.from(`skills/${name}/${path}`), sha256 })).sort((a, b) => Buffer.compare(a.key, b.key))
  return new Bun.CryptoHasher('sha256').update(lines.map(({ key, sha256 }) => `${key} ${sha256}`).join('\n')).digest('hex')
}

/** The number of the newest version of the text `t`, when it waits. */
export const newestOf = (tx: OrgTx) => tx.fragment`(select case when n.state = 'waits' then n.version end from studio_text_versions n where n.org_id = t.org_id and n.text_id = t.id order by n.version desc limit 1)`

const textsWith = (tx: OrgTx) => tx.fragment`
  t.id, t.name, t.version, v.title, v.description, v.characters, v.note, v.written_by as "writtenBy", w.display_name as "writtenByName", v.written_at as "writtenAt",
  coalesce(n.projects, 0) as projects, coalesce(n.older, 0) as older, v.state, ${newestOf(tx)} as waiting, t.proposed, ${unitColumns(tx)}
  from studio_texts t join studio_text_versions v on v.org_id = t.org_id and v.text_id = t.id and v.version = t.version left join users w on w.id = v.written_by
    ${unitJoin(tx, tx.fragment`t.unit_id`)} left join ${inUse(tx)} on n.text_id = t.id`

export const listTexts = (tx: OrgTx): Promise<TextRow[]> =>
  tx.named('studio.texts.list')<TextRow>`select ${textsWith(tx)} where t.org_id = ${tx.orgId} order by lower(v.title), t.id`

export async function findText(tx: OrgTx, id: string): Promise<TextRow | null> {
  const [row] = await tx.named('studio.texts.find')<TextRow>`select ${textsWith(tx)} where t.org_id = ${tx.orgId} and t.id = ${id}`
  return row ?? null
}

export interface HeldText extends Pick<TextRow, 'name' | 'version' | 'unitId' | 'state'> {
  /** The number of the newest version, whatever became of it. */
  newest: number
  audience: 'everybody' | 'projects'
  proposed: StudioTextRead | null
}
/** Holds the text until the end of the transaction: `change` alone, or `use` together with others who take it over. */
export async function lockText(tx: OrgTx, id: string, to: 'change' | 'use'): Promise<HeldText | null> {
  const [held] = to === 'change'
    ? await tx.named('studio.texts.lock')`select 1 from studio_texts where org_id = ${tx.orgId} and id = ${id} for update`
    : await tx.named('studio.texts.hold')`select 1 from studio_texts where org_id = ${tx.orgId} and id = ${id} for share`
  if (!held) return null
  // read once it is held: a version that somebody wrote or approved meanwhile counts
  const [row] = await tx.named('studio.texts.held')<HeldText>`
    select t.name, t.version, t.unit_id as "unitId", t.audience, t.proposed, v.state, (select max(version) from studio_text_versions n where n.org_id = t.org_id and n.text_id = t.id) as newest
    from studio_texts t join studio_text_versions v on v.org_id = t.org_id and v.text_id = t.id and v.version = t.version where t.org_id = ${tx.orgId} and t.id = ${id}`
  return row ?? null
}

/** The names of all texts, also of those that are shut to the person. One new text at a time, so that two of them do not get the same name, or both be the last. */
export async function namesInUse(tx: OrgTx): Promise<Set<string>> {
  await tx.named('studio.texts.room_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-texts:${tx.orgId}`}, 0))`
  return new Set((await forNobody(tx, () => tx.named('studio.texts.names')<{ name: string }>`select name from studio_texts where org_id = ${tx.orgId}`)).map(({ name }) => name))
}

export interface NewVersion {
  version: number
  title: string
  description: string
  /** The whole SKILL.md, and its sum. */
  file: string
  sha256: string
  characters: number
  /** What stands beside it, all of it. */
  files: readonly FolderFile[]
  /** `waits`: no project can take it before somebody has approved it. */
  state: Exclude<VersionState, 'refused'>
  notices: readonly SkillNotice[]
  source: StudioSkillSource
  /**
   * Where it stands beside the repository that a skill came from (BLD-7). It came from there now, with this sum of its folder, and `upstream` are the
   * files that stand otherwise there. Or it was made from this version, and stands where that one does. Null: neither.
   */
  from: { sum: string; upstream: ReadonlyArray<{ path: string; content: string | null }> | null } | number | null
  note: string
  userId: string
  at: Date
}

export interface NewText {
  id: string
  name: string
  unitId: UnitId
  owner?: { id: string | null; role: string | null }
}

export async function insertText(tx: OrgTx, { id, name, unitId, owner = { id: null, role: null } }: NewText, v: NewVersion): Promise<void> {
  await tx.named('studio.texts.insert')`
    insert into studio_texts (id, org_id, name, version, created_by, created_at, unit_id, owner_id, owner_role)
    values (${id}, ${tx.orgId}, ${name}, ${v.version}, ${v.userId}, ${v.at}, ${unitId}, ${owner.id}, ${owner.role})`
  await insertVersion(tx, id, name, v)
}

async function insertVersion(tx: OrgTx, id: string, name: string, v: NewVersion): Promise<void> {
  const own = Buffer.byteLength(v.file)
  const [folder, size] = [v.files.length === 0 ? null : sumOfFolder(name, [{ path: 'SKILL.md', sha256: v.sha256 }, ...v.files]), v.files.reduce((sum, { sizeBytes }) => sum + sizeBytes, own)]
  await tx.named('studio.texts.insert_version')`
    insert into studio_text_versions (org_id, text_id, version, title, description, file, sha256, characters, note, written_by, written_at, state, folder_sha256, files, size_bytes, programs, notices, source, origin, origin_sum, upstream)
    values (${tx.orgId}, ${id}, ${v.version}, ${v.title}, ${v.description}, ${v.file}, ${v.sha256}, ${v.characters}, ${v.note}, ${v.userId}, ${v.at}, ${v.state}, ${folder}, ${v.files.length + 1}, ${size},
      ${v.files.filter(({ path }) => isProgram(path)).length}, (${{ list: v.notices }}::jsonb)->'list', ${v.source.kind === 'hand' ? null : v.source}::jsonb,
      ${typeof v.from === 'number' ? tx.fragment`(select o.origin from studio_text_versions o where o.org_id = ${tx.orgId} and o.text_id = ${id} and o.version = ${v.from})` : tx.fragment`${v.from && v.version}::int`},
      ${typeof v.from === 'number' ? null : v.from?.sum ?? null}, (${typeof v.from === 'number' || !v.from?.upstream ? null : { list: v.from.upstream }}::jsonb)->'list')`
  await putFiles(tx, id, v.version, v.files)
}

/** This version is what stands in a repository (BLD-7), which nobody knew when it came in. */
export async function setOrigin(tx: OrgTx, id: string, version: number, sum: string): Promise<void> {
  await tx.named('studio.texts.set_origin')`
    update studio_text_versions set origin = version, origin_sum = ${sum}, upstream = null where org_id = ${tx.orgId} and text_id = ${id} and version = ${version}`
}

/** Keeps the files of a new version: those that are the same as in the version before it stay where they are. */
async function putFiles(tx: OrgTx, id: string, version: number, files: readonly FolderFile[]): Promise<void> {
  const before = new Map((await tx.named('studio.texts.files_before')<{ path: string; sha256: string }>`
    select path, sha256 from studio_text_files where org_id = ${tx.orgId} and text_id = ${id} and to_version is null`).map(({ path, sha256 }) => [path, sha256]))
  const after = new Map(files.map((file) => [file.path, file]))
  const [gone, added] = [[...before].filter(([path, sum]) => after.get(path)?.sha256 !== sum).map(([path]) => path), files.filter(({ path, sha256 }) => before.get(path) !== sha256)]
  if (gone.length > 0) {
    await tx.named('studio.texts.end_files')`
      update studio_text_files set to_version = ${version} where org_id = ${tx.orgId} and text_id = ${id} and to_version is null and path = any(${textList(tx, gone)})`
  }
  for (const { path, content, sha256, sizeBytes } of added) {
    await tx.named('studio.texts.insert_file')`
      insert into studio_text_files (id, org_id, text_id, path, from_version, content, sha256, size_bytes) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${id}, ${path}, ${version}, ${content}, ${sha256}, ${sizeBytes})`
  }
}

/** The files of a skill beside its text, as they are in this version, by their paths. */
export const filesAt = (tx: OrgTx, id: string, version: number): Promise<FolderFile[]> =>
  tx.named('studio.texts.files')<FolderFile>`
    select path, content, sha256, size_bytes as "sizeBytes" from studio_text_files
    where org_id = ${tx.orgId} and text_id = ${id} and from_version <= ${version} and (to_version is null or to_version > ${version}) order by path collate "C"`

/** Writes the next version. One that is open is from now on the one that projects take. */
export async function addVersion(tx: OrgTx, id: string, name: string, v: NewVersion, keep: number): Promise<void> {
  await insertVersion(tx, id, name, v)
  // while no version is open yet, the newest one is shown
  await tx.named('studio.texts.advance')`
    update studio_texts t set version = ${v.version} where t.org_id = ${tx.orgId} and t.id = ${id}
      and (${v.state === 'open'} or not exists (select 1 from studio_text_versions o where o.org_id = t.org_id and o.text_id = t.id and o.version = t.version and o.state = 'open'))`
  if (v.version > keep) await forgetOldest(tx, id, keep)
}

/** Leaves the newest `keep` versions, the one that projects take, those that a project has or had when it changed the text, and those that came from a repository while a later one stands on them (BLD-7). */
async function forgetOldest(tx: OrgTx, id: string, keep: number): Promise<void> {
  // a project that is shut to the person has its version too
  await forNobody(tx, async () => {
    await tx.named('studio.texts.forget')`
      delete from studio_text_versions v using studio_texts t
      where v.org_id = ${tx.orgId} and v.text_id = ${id} and t.org_id = v.org_id and t.id = v.text_id and v.version <> t.version
        and v.version <= (select o.version from studio_text_versions o where o.org_id = v.org_id and o.text_id = v.text_id order by o.version desc offset ${keep} limit 1)
        and not exists (select 1 from studio_text_versions l where l.org_id = v.org_id and l.text_id = v.text_id and l.origin = v.version and l.version > v.version)
        and not exists (select 1 from studio_text_uses u where u.org_id = v.org_id and u.text_id = v.text_id and u.version = v.version)
        and v.version <> all(array(select h.same from ${inProjects(tx)} where h.text_id = ${id} and h.same is not null))`
    await tx.named('studio.texts.forget_files')`
      delete from studio_text_files f where f.org_id = ${tx.orgId} and f.text_id = ${id} and f.to_version is not null
        and not exists (select 1 from studio_text_versions v where v.org_id = f.org_id and v.text_id = f.text_id and v.version >= f.from_version and v.version < f.to_version)`
  })
}

export async function deleteText(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.texts.delete')`delete from studio_texts where org_id = ${tx.orgId} and id = ${id}`
}

export async function versionsOf(tx: OrgTx, id: string): Promise<StudioTextVersion[]> {
  const rows = await tx.named('studio.texts.versions')<Pick<TextRow, 'version' | 'title' | 'characters' | 'note' | 'writtenBy' | 'writtenByName' | 'writtenAt'>>`
    select v.version, v.title, v.characters, v.note, v.written_by as "writtenBy", w.display_name as "writtenByName", v.written_at as "writtenAt"
    from studio_text_versions v left join users w on w.id = v.written_by where v.org_id = ${tx.orgId} and v.text_id = ${id} order by v.version desc`
  return rows.map(({ version, title, characters, note, writtenBy, writtenByName, writtenAt }) => ({ version, title, characters, note, writtenBy: person(writtenBy, writtenByName), writtenAt: writtenAt.toISOString() }))
}

/** One version with its whole file. */
export async function findVersion(tx: OrgTx, id: string, version: number): Promise<{ title: string; description: string; file: string; sha256: string; state: VersionState } | null> {
  const [row] = await tx.named('studio.texts.version')<{ title: string; description: string; file: string; sha256: string; state: VersionState }>`
    select title, description, file, sha256, state from studio_text_versions where org_id = ${tx.orgId} and text_id = ${id} and version = ${version}`
  return row ?? null
}

/** Everybody who wrote a version after `after`, up to `version`. */
export async function writersOf(tx: OrgTx, id: string, version: number, after: number): Promise<string[]> {
  const rows = await tx.named('studio.texts.writers')<{ id: string }>`
    select distinct written_by as id from studio_text_versions where org_id = ${tx.orgId} and text_id = ${id} and version > ${after} and version <= ${version} and written_by is not null`
  return rows.map(({ id: writer }) => writer)
}

// ── projects that have one ───────────────────────────────────────────────────

/** The projects that have the text: those with an older version first. */
export async function usesOf(tx: OrgTx, id: string): Promise<StudioTextUse[]> {
  const rows = await tx.named('studio.texts.uses')<{ id: string; title: string; version: number; changed: boolean }>`
    select h.id, h.title, coalesce(h.same, h.taken) as version, h.same is null as changed
    from studio_texts t join ${inProjects(tx)} on h.text_id = t.id
    where t.org_id = ${tx.orgId} and t.id = ${id} and (h.same is not null or h.taken is not null)
    order by coalesce(h.same, h.taken) < t.version desc, lower(h.title), h.id`
  return rows.map(({ id: projectId, title, version, changed }) => ({ project: { id: projectId, title }, version, changed }))
}

/** More projects that have it and that the reader does not see. `seen`: how many they see. */
export const unseenUses = async (tx: OrgTx, id: string, seen: number): Promise<number> => (await forNobody(tx, () => usesOf(tx, id))).length - seen

/** What stands under the name of a text in one project. `same` and `taken` are null in a skill of its own. */
export interface Standing {
  textId: string
  /** The newest version of the text that this file is. */
  same: number | null
  /** The version up to which the project took it over. */
  taken: number | null
}

export const standingIn = (tx: OrgTx, projectId: string): Promise<Standing[]> =>
  tx.named('studio.texts.standing')<Standing>`
    select h.text_id as "textId", h.same, h.taken from ${inProjects(tx, projectId)}`

/** The texts that are for some projects, and not for this one (LIB-2). */
export const notFor = async (tx: OrgTx, projectId: string): Promise<Set<string>> =>
  new Set((await tx.named('studio.texts.not_for')<{ id: string }>`
    select t.id from studio_texts t where t.org_id = ${tx.orgId} and t.audience = 'projects'
      and not exists (select 1 from studio_text_shares s where s.org_id = t.org_id and s.text_id = t.id and s.project_id = studio_main_project(${projectId}::uuid))`).map(({ id }) => id))

export async function setUse(tx: OrgTx, projectId: string, textId: string, version: number, at: Date): Promise<void> {
  await tx.named('studio.texts.set_use')`
    insert into studio_text_uses (org_id, project_id, text_id, version, at) values (${tx.orgId}, ${projectId}, ${textId}, ${version}, ${at})
    on conflict (org_id, project_id, text_id) do update set version = excluded.version, at = excluded.at`
}

/** A copy of a project knows of the same texts. */
export async function copyUses(tx: OrgTx, from: string, to: string, at: Date): Promise<void> {
  await tx.named('studio.texts.copy_uses')`
    insert into studio_text_uses (org_id, project_id, text_id, version, at)
    select org_id, ${to}, text_id, version, ${at} from studio_text_uses where org_id = ${tx.orgId} and project_id = ${from}
    on conflict (org_id, project_id, text_id) do update set version = excluded.version, at = excluded.at where excluded.version > studio_text_uses.version`
}
