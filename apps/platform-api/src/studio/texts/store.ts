/** The shared texts in the database (#1771; migration 0393_studio_texts.sql says what the rows mean). Rules are in service.ts. Every function runs in the caller's organisation transaction. */
import { forNobody, type OrgTx } from '@nexgile/db'
import type { StudioTextInfo, StudioTextUse, StudioTextVersion } from '@nexgile/platform-client'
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
  ...unitOfThing(t),
})

/**
 * What stands in the newest version of each project under the name of a text: `same`, the newest version of the text that this file is to the
 * byte, and `taken`, up to which version the project took it over. With neither, it is a skill of the project's own. Read from the side of the
 * files: 500 projects with 100 texts are one pass over their skills.
 */
const inProjects = (tx: OrgTx) => tx.fragment`
  (select t.id as text_id, p.id, p.title, s.same, u.version as taken
    from studio_projects p
      join studio_files f on f.org_id = p.org_id and f.project_id = p.id and f.to_version is null and f.path >= 'skills/' and f.path < 'skills0'
      join studio_texts t on t.org_id = p.org_id and f.path = 'skills/' || t.name || '/SKILL.md'
      left join studio_text_uses u on u.org_id = p.org_id and u.project_id = p.id and u.text_id = t.id
      left join (select text_id, sha256, max(version) as same from studio_text_versions where org_id = ${tx.orgId} group by text_id, sha256) s on s.text_id = t.id and s.sha256 = f.sha256
    where p.org_id = ${tx.orgId} and p.deleted_at is null) h`

const textsWith = (tx: OrgTx) => tx.fragment`
  t.id, t.name, t.version, v.title, v.description, v.characters, v.note, v.written_by as "writtenBy", w.display_name as "writtenByName", v.written_at as "writtenAt",
  coalesce(n.projects, 0) as projects, coalesce(n.older, 0) as older, ${unitColumns(tx)}
  from studio_texts t join studio_text_versions v on v.org_id = t.org_id and v.text_id = t.id and v.version = t.version left join users w on w.id = v.written_by
    ${unitJoin(tx, tx.fragment`t.unit_id`)} left join (
      select h.text_id, count(*)::int as projects, (count(*) filter (where coalesce(h.same, h.taken) < newest.version))::int as older
      from ${inProjects(tx)} join studio_texts newest on newest.org_id = ${tx.orgId} and newest.id = h.text_id
      where h.same is not null or h.taken is not null group by h.text_id) n on n.text_id = t.id`

export const listTexts = (tx: OrgTx): Promise<TextRow[]> =>
  tx.named('studio.texts.list')<TextRow>`select ${textsWith(tx)} where t.org_id = ${tx.orgId} order by lower(v.title), t.id`

export async function findText(tx: OrgTx, id: string): Promise<TextRow | null> {
  const [row] = await tx.named('studio.texts.find')<TextRow>`select ${textsWith(tx)} where t.org_id = ${tx.orgId} and t.id = ${id}`
  return row ?? null
}

export type HeldText = Pick<TextRow, 'name' | 'version' | 'unitId'>
/** Holds the text until the end of the transaction: `change` alone, or `use` together with others who take it over. */
export async function lockText(tx: OrgTx, id: string, to: 'change' | 'use'): Promise<HeldText | null> {
  const [row] = to === 'change'
    ? await tx.named('studio.texts.lock')<HeldText>`select name, version, unit_id as "unitId" from studio_texts where org_id = ${tx.orgId} and id = ${id} for update`
    : await tx.named('studio.texts.hold')<HeldText>`select name, version, unit_id as "unitId" from studio_texts where org_id = ${tx.orgId} and id = ${id} for share`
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
  file: string
  sha256: string
  characters: number
  note: string
  userId: string
  at: Date
}

export async function insertText(tx: OrgTx, { id, name, unitId }: { id: string; name: string; unitId: UnitId }, v: NewVersion): Promise<void> {
  await tx.named('studio.texts.insert')`insert into studio_texts (id, org_id, name, version, created_by, created_at, unit_id) values (${id}, ${tx.orgId}, ${name}, ${v.version}, ${v.userId}, ${v.at}, ${unitId})`
  await insertVersion(tx, id, v)
}

async function insertVersion(tx: OrgTx, id: string, v: NewVersion): Promise<void> {
  await tx.named('studio.texts.insert_version')`
    insert into studio_text_versions (org_id, text_id, version, title, description, file, sha256, characters, note, written_by, written_at)
    values (${tx.orgId}, ${id}, ${v.version}, ${v.title}, ${v.description}, ${v.file}, ${v.sha256}, ${v.characters}, ${v.note}, ${v.userId}, ${v.at})`
}

/** Writes the next version, and leaves the newest `keep` ones and those that a project has or had when it changed the text. */
export async function addVersion(tx: OrgTx, id: string, v: NewVersion, keep: number): Promise<void> {
  await insertVersion(tx, id, v)
  await tx.named('studio.texts.advance')`update studio_texts set version = ${v.version} where org_id = ${tx.orgId} and id = ${id}`
  if (v.version <= keep) return
  // a project that is shut to the person has its version too
  await forNobody(tx, () => tx.named('studio.texts.forget')`
    delete from studio_text_versions v using studio_texts t
    where v.org_id = ${tx.orgId} and v.text_id = ${id} and t.org_id = v.org_id and t.id = v.text_id
      and v.version <= (select o.version from studio_text_versions o where o.org_id = v.org_id and o.text_id = v.text_id order by o.version desc offset ${keep} limit 1)
      and not exists (select 1 from studio_text_uses u where u.org_id = v.org_id and u.text_id = v.text_id and u.version = v.version)
      and not exists (select 1 from studio_projects p join studio_files f on f.org_id = p.org_id and f.project_id = p.id and f.to_version is null and f.path = 'skills/' || t.name || '/SKILL.md'
        where p.org_id = v.org_id and f.sha256 = v.sha256)`)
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
export async function findVersion(tx: OrgTx, id: string, version: number): Promise<{ title: string; description: string; file: string; sha256: string } | null> {
  const [row] = await tx.named('studio.texts.version')<{ title: string; description: string; file: string; sha256: string }>`
    select title, description, file, sha256 from studio_text_versions where org_id = ${tx.orgId} and text_id = ${id} and version = ${version}`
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
    select h.text_id as "textId", h.same, h.taken from ${inProjects(tx)} where h.id = ${projectId}`

export async function setUse(tx: OrgTx, projectId: string, textId: string, version: number, at: Date): Promise<void> {
  await tx.named('studio.texts.set_use')`
    insert into studio_text_uses (org_id, project_id, text_id, version, at) values (${tx.orgId}, ${projectId}, ${textId}, ${version}, ${at})
    on conflict (org_id, project_id, text_id) do update set version = excluded.version, at = excluded.at`
}

/** A copy of a project knows of the same texts. */
export async function copyUses(tx: OrgTx, from: string, to: string, at: Date): Promise<void> {
  await tx.named('studio.texts.copy_uses')`
    insert into studio_text_uses (org_id, project_id, text_id, version, at)
    select org_id, ${to}, text_id, version, ${at} from studio_text_uses where org_id = ${tx.orgId} and project_id = ${from}`
}
