/**
 * The copies of ready skills in the database (BLD-6). Nothing is kept about them beside themselves: the head of a skill says which ready skill and which version it is a copy of, so this
 * is right after a way back to an old version of a project, through Git or a zip, and in a branch. Migration 0592_ready_skill_copies.sql has the index that finds them.
 * Every function runs in the caller's organisation transaction, and sees the projects and skills that the person sees.
 */
import type { OrgTx } from '@nexgile/db'
import type {  StudioProjectAccessKind } from '@nexgile/platform-client'
import { type Standing } from '../../../authz/policy.ts'
import { grantOf, type StudioProjectGrant } from '../../../authz/studio-project.ts'
import { unitColumns, unitJoin, type InUnit } from '../../units/store.ts'

/** What the field in the head of this file says, such as `meeting-minutes 1.0 en`. Null: it is no copy. The same field as `readyCopyOf` of `@nexgile/agent-spec/skills/ready` reads. */
export const saidIn = (tx: Pick<OrgTx, 'fragment'>, file: ReturnType<OrgTx['fragment']>) =>
  tx.fragment`substring(split_part(left(${file}, 4000), ${'\n---'}, 1) from ${`nexgile-skill["']?:[ ]*["']?([a-z][a-z0-9-]* [0-9]{1,3}[.][0-9]{1,3} (?:en|de))`})`

/** The texts of all copies that stand in the newest versions of projects. The words of the condition are those of the index. */
const inProjects = (tx: OrgTx) => tx.fragment`
  (select f.project_id, p.title, split_part(f.path, '/', 2) as name, ${saidIn(tx, tx.fragment`f.content`)} as said,
      exists (select 1 from studio_text_uses u join studio_texts t on t.org_id = u.org_id and t.id = u.text_id where u.org_id = f.org_id and u.project_id = f.project_id and t.name = split_part(f.path, '/', 2)) as is_shared
    from studio_files f join studio_projects p on p.org_id = f.org_id and p.id = f.project_id
    where f.org_id = ${tx.orgId} and f.to_version is null and f.path >= 'skills/' and f.path < 'skills0' and strpos(left(f.content, 4000), 'nexgile-skill') > 0
      and split_part(f.path, '/', 3) = 'SKILL.md' and p.deleted_at is null) c`

/** How often each version of each stands somewhere. `isKept`: nobody is offered a newer version there from here, but where it came from. */
export interface CopyCount {
  in: 'library' | 'project'
  said: string
  isKept: boolean
  n: number
}
export const countCopies = (tx: OrgTx): Promise<CopyCount[]> => tx.named('studio.ready.count')<CopyCount>`
  select 'project' as in, c.said, c.is_shared as "isKept", count(*)::int as n from ${inProjects(tx)} join studio_projects m on m.org_id = ${tx.orgId} and m.id = c.project_id and m.branch_of is null
    where c.said is not null group by 2, 3
  union all
  select 'library', l.said, l.follows, count(*)::int from ${inLibrary(tx)} where l.said is not null group by 2, 3`

/** The newest version of each skill of the library that nobody has refused. */
const inLibrary = (tx: OrgTx) => tx.fragment`
  (select t.id, t.name, v.title, t.unit_id, ${saidIn(tx, tx.fragment`v.file`)} as said, exists (select 1 from studio_skill_follows f where f.org_id = t.org_id and f.text_id = t.id) as follows
    from studio_texts t join lateral (select e.title, e.file from studio_text_versions e where e.org_id = t.org_id and e.text_id = t.id order by (e.state <> 'refused') desc, e.version desc limit 1) v on true
    where t.org_id = ${tx.orgId}) l`

export async function countLibrary(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('studio.ready.library')<{ n: number }>`select count(*)::int as n from studio_texts where org_id = ${tx.orgId}`
  return row!.n
}

export interface PlaceRow {
  in: 'library' | 'project'
  id: string
  title: string
  name: string
  said: string
  isKept: boolean
}
export interface LibraryPlace extends PlaceRow, InUnit {
  in: 'library'
}
export interface ProjectPlace extends PlaceRow {
  in: 'project'
  grant: StudioProjectGrant | null
}

export const copiesInLibrary = (tx: OrgTx, readyId: string): Promise<LibraryPlace[]> => tx.named('studio.ready.in_library')<LibraryPlace>`
  select 'library' as in, l.id, l.title, l.name, l.said, l.follows as "isKept", ${unitColumns(tx)}
  from ${inLibrary(tx)} ${unitJoin(tx, tx.fragment`l.unit_id`)} where l.said like ${`${readyId} %`} order by lower(l.title), l.id`

export async function copiesInProjects(tx: OrgTx, readyId: string, by: Standing & { userId: string }): Promise<ProjectPlace[]> {
  const rows = await tx.named('studio.ready.in_projects')<PlaceRow & { access: StudioProjectAccessKind; inUnit: boolean; may: number | null }>`
    select 'project' as in, c.project_id as id, c.title, c.name, c.said, c.is_shared as "isKept", g.access, g.in_unit as "inUnit", g.may::int as may
    from ${inProjects(tx)} join studio_projects m on m.org_id = ${tx.orgId} and m.id = c.project_id and m.branch_of is null cross join lateral studio_project_grant(c.project_id, ${by.userId}::uuid) g
    where c.said like ${`${readyId} %`} order by lower(c.title), c.project_id, c.name`
  return rows.map(({ access, inUnit, may, ...row }) => ({ ...row, in: 'project', grant: grantOf({ access, inUnit }, may, by) }))
}

/** The copies in one project or one branch. */
export const copiesOfProject = (tx: OrgTx, projectId: string): Promise<Array<Pick<PlaceRow, 'name' | 'said' | 'isKept'>>> =>
  tx.named('studio.ready.of_project')`select c.name, c.said, c.is_shared as "isKept" from ${inProjects(tx)} where c.project_id = ${projectId} and c.said is not null order by c.name`

/** The files of a skill in this version of a project, and without one in its newest, by their paths in its folder. */
export async function folderOf(tx: OrgTx, projectId: string, name: string, version: number | null = null): Promise<Map<string, string>> {
  const folder = `skills/${name}/`
  const rows = await tx.named('studio.ready.folder')<{ path: string; content: string }>`
    select path, content from studio_files where org_id = ${tx.orgId} and project_id = ${projectId} and starts_with(path, ${folder})
      and case when ${version}::int is null then to_version is null else from_version <= ${version}::int and (to_version is null or to_version > ${version}::int) end order by path`
  return new Map(rows.map(({ path, content }) => [path.slice(folder.length), content]))
}

/** A project that this person made to try exactly this, and that is still there. The package has the name that `tryName` makes. */
export async function findTry(tx: OrgTx, userId: string, name: string, said: string): Promise<string | null> {
  const [row] = await tx.named('studio.ready.find_try')<{ id: string }>`
    select p.id from studio_projects p join studio_files a on a.org_id = p.org_id and a.project_id = p.id and a.path = 'agent-package.yaml' and a.to_version is null
    where p.org_id = ${tx.orgId} and p.created_by = ${userId} and p.deleted_at is null and p.branch_of is null and strpos(a.content, ${`\nname: ${name}\n`}) > 0
      and exists (select 1 from ${inProjects(tx)} where c.project_id = p.id and c.said = ${said})
    order by p.created_at desc, p.id limit 1`
  return row?.id ?? null
}

/** One try of a person after the other, so that a press twice makes one project. */
export async function lockTries(tx: OrgTx, userId: string): Promise<void> {
  await tx.named('studio.ready.lock_tries')`select pg_advisory_xact_lock(hashtextextended(${`studio-ready-tries:${tx.orgId}:${userId}`}, 0))`
}

/** A skill of the library with this name was here once. What stands here now is no copy of it. */
export async function forgetUse(tx: OrgTx, projectId: string, name: string): Promise<void> {
  await tx.named('studio.ready.forget_use')`
    delete from studio_text_uses u using studio_texts t where u.org_id = ${tx.orgId} and u.project_id = ${projectId} and t.org_id = u.org_id and t.id = u.text_id and t.name = ${name}`
}
