/**
 * Who may see and change a project of Studio, in the database (ORG-1; migration 0445_studio_project_access.sql). The rules are in service.ts
 * and groups.ts. Every function runs in the caller's organisation transaction, where a person finds only projects that are not shut to them.
 */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import type { OrgTx } from '@nexgile/db'
import { memberAllows, type MemberStanding, type OrgRole, STUDIO_ACCESS_LIMITS as L, STUDIO_PROJECT_RIGHTS, type StudioAccessEntry, type StudioAccessWho, type StudioProjectAccessKind, type StudioProjectRight, type StudioShutProject } from '@nexgile/platform-client'
import { memberMay, standingAcross } from '../../authz/own-roles.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { textList } from '../lists.ts'
import { person } from '../projects/store.ts'

/** A row of `memberships` of somebody who looks after the whole Studio of the organisation: they see every project that is for everybody. */
export const runsStudio = (tx: OrgTx, m = tx.fragment`m`) => memberMay(tx, 'studio.people.manage', m)
/** What each right asks of the role in the organisation. */
const ASKS: Record<StudioProjectRight, string> = { look: 'studio.project.view', change: 'studio.package.edit', release: 'studio.release.approve', manage: 'studio.project.share' }

export type WhoKind = StudioAccessWho['kind']
export interface Who {
  kind: WhoKind
  id: string
}

export const column = (tx: OrgTx, kind: WhoKind) => (kind === 'person' ? tx.fragment`user_id` : kind === 'group' ? tx.fragment`group_id` : tx.fragment`directory_group_id`)

// ── who has a right ──────────────────────────────────────────────────────────

/** The entries `e` of a project that count for the member `m`: their own, and those of their groups. */
export const entryOf = (tx: OrgTx) => tx.fragment`(e.user_id = m.user_id
  or e.group_id in (select gm.group_id from org_group_members gm where gm.org_id = m.org_id and gm.user_id = m.user_id)
  or e.directory_group_id in (
    select dm.group_id from org_directory_people dp join org_directory_members dm on dm.org_id = dp.org_id and dm.person_id = dp.id
    where dp.org_id = m.org_id and dp.user_id = m.user_id and dp.active))`

/** Who sees a project and who may do what in it is said once, for all its branches (BLD-8): its entries are those of the main one. */
const mainOne = (tx: OrgTx, projectId: string) => tx.fragment`(select studio_main_project(${projectId}::uuid))`

/**
 * Which rows of `memberships m` have at least this right on the project: everybody where it is for everybody, and in a unit (ORG-3) those who
 * have it there, with Owners and Admins. For lists of people who may approve something. What is asked of the project names no column of `m`: it is then asked
 * once, and not again for each of ten thousand people.
 */
export const reaches = (tx: OrgTx, projectId: string, right: StudioProjectRight) => tx.fragment`(
  not exists (select 1 from studio_projects sp where sp.org_id = ${tx.orgId} and sp.id = ${projectId} and (sp.access = 'people' or sp.unit_id is not null))
  or (exists (select 1 from studio_projects sp where sp.org_id = ${tx.orgId} and sp.id = ${projectId} and sp.access = 'everyone' and sp.unit_id is not null)
    and (${runsStudio(tx)} or m.user_id in (select org_unit_reached_by(${tx.orgId}::uuid,
      (select sp.unit_id from studio_projects sp where sp.org_id = ${tx.orgId} and sp.id = ${projectId} and sp.access = 'everyone'), ${STUDIO_PROJECT_RIGHTS.indexOf(right) + 1}::smallint))))
  or exists (select 1 from studio_project_people e where e.org_id = m.org_id and e.project_id = ${mainOne(tx, projectId)}
    and e.may = any(${textList(tx, STUDIO_PROJECT_RIGHTS.slice(STUDIO_PROJECT_RIGHTS.indexOf(right)))}) and ${entryOf(tx)}))`

/** Something that is about to go: an entry of a project, a group, or a person's place in a group. */
export interface Without {
  entryId?: string
  group?: string
  place?: { groupId: string; userId: string }
}

/** The people who can say who sees the project: they, or a group of theirs, manage it, and their role in the organisation lets them. */
export async function managersOf(tx: OrgTx, projectId: string, without: Without = {}, limit = 1): Promise<string[]> {
  const rows = await tx.named('studio.access.managers')<{ id: string }>`
    select m.user_id as id from memberships m
    where m.org_id = ${tx.orgId} and ${memberMay(tx, 'studio.project.share')} and (m.ends_at is null or m.ends_at > now())
      and exists (select 1 from studio_project_people e where e.org_id = m.org_id and e.project_id = ${mainOne(tx, projectId)} and e.may = 'manage'
        and e.id is distinct from ${without.entryId ?? null}::uuid and (e.group_id is null or e.group_id is distinct from ${without.group ?? null}::uuid)
        and (e.user_id = m.user_id
          or e.group_id in (select gm.group_id from org_group_members gm where gm.org_id = m.org_id and gm.user_id = m.user_id
            and not (gm.group_id is not distinct from ${without.place?.groupId ?? null}::uuid and gm.user_id is not distinct from ${without.place?.userId ?? null}::uuid))
          or e.directory_group_id in (select dm.group_id from org_directory_people dp join org_directory_members dm on dm.org_id = dp.org_id and dm.person_id = dp.id
            where dp.org_id = m.org_id and dp.user_id = m.user_id and dp.active)))
    order by exists (select 1 from studio_project_people e where e.org_id = m.org_id and e.project_id = ${mainOne(tx, projectId)} and e.may = 'manage' and e.user_id = m.user_id) desc, m.created_at, m.user_id
    limit ${limit}`
  return rows.map(({ id }) => id)
}

// ── the entries of a project ─────────────────────────────────────────────────

/** The person or group of an entry of a project or of a unit (ORG-3), as `whoColumns` and `whoJoins` read it. */
export interface WhoRow {
  userId: string | null
  userName: string | null
  email: string | null
  /** Who they are in the organisation; null for a group. */
  member: MemberStanding | null
  groupId: string | null
  groupName: string | null
  directoryId: string | null
  directoryName: string | null
  people: number
}

interface EntryRow extends WhoRow {
  id: string
  may: StudioProjectRight
  how: StudioAccessEntry['how']
  reason: string | null
  addedAt: Date
  addedBy: string | null
  addedByName: string | null
}

/** How many people of the organisation are in a group made here (`id`), or in one of the directory. */
export const peopleOfGroup = (tx: OrgTx, id: ReturnType<OrgTx['fragment']>) => tx.fragment`(select count(*)::int from org_group_members gm where gm.org_id = ${tx.orgId} and gm.group_id = ${id})`
export const peopleOfDirectoryGroup = (tx: OrgTx, id: ReturnType<OrgTx['fragment']>) => tx.fragment`(
  select count(*)::int from org_directory_members dm join org_directory_people dp on dp.org_id = dm.org_id and dp.id = dm.person_id and dp.active
    join memberships dmm on dmm.org_id = dp.org_id and dmm.user_id = dp.user_id
  where dm.org_id = ${tx.orgId} and dm.group_id = ${id})`

export const nameOf = (name: string | null, email: string | null): string => name?.trim().slice(0, 200) || email || ''

/** What an entry `e` of `studio_project_people` or `org_unit_people` says of who it is for. */
export const whoColumns = (tx: OrgTx) => tx.fragment`
  e.user_id as "userId", u.display_name as "userName", u.primary_email::text as email, ${standingAcross(tx)} as member,
  e.group_id as "groupId", g.name::text as "groupName", e.directory_group_id as "directoryId", d.display_name::text as "directoryName",
  case when e.group_id is not null then ${peopleOfGroup(tx, tx.fragment`e.group_id`)} when e.directory_group_id is not null then ${peopleOfDirectoryGroup(tx, tx.fragment`e.directory_group_id`)} else 1 end as people`
export const whoJoins = (tx: OrgTx) => tx.fragment`
  left join users u on u.id = e.user_id left join memberships m on m.org_id = e.org_id and m.user_id = e.user_id
  left join org_groups g on g.org_id = e.org_id and g.id = e.group_id
  left join org_directory_groups d on d.org_id = e.org_id and d.id = e.directory_group_id
  left join users b on b.id = e.added_by`
/** By name, after `whoJoins`. */
export const byWho = (tx: OrgTx) => tx.fragment`lower(coalesce(u.display_name, u.primary_email::text, g.name::text, d.display_name::text)), e.id`
export const whoJson = (e: WhoRow): StudioAccessWho =>
  e.userId
    ? { kind: 'person', id: e.userId, name: nameOf(e.userName, e.email), email: e.email ?? '', role: e.member?.role ?? 'viewer' }
    : e.groupId
      ? { kind: 'group', id: e.groupId, name: e.groupName ?? '', people: e.people }
      : { kind: 'directory', id: e.directoryId!, name: e.directoryName ?? '', people: e.people }

/** Whether the role of the person, with what an administrator gave them, allows what a right on a project is for. Always for a group: it depends on who is in it. */
export const roleLets = (e: Pick<WhoRow, 'userId' | 'member'>, right: StudioProjectRight): boolean => !e.userId || (e.member !== null && memberAllows(e.member, ASKS[right]))

function entryJson(e: EntryRow): StudioAccessEntry {
  return {
    id: e.id, who: whoJson(e), may: e.may, roleForbids: STUDIO_PROJECT_RIGHTS.slice(0, STUDIO_PROJECT_RIGHTS.indexOf(e.may) + 1).filter((right) => !roleLets(e, right)),
    how: e.how, reason: e.reason, by: person(e.addedBy, e.addedByName), at: e.addedAt.toISOString(),
  }
}

export async function listEntries(tx: OrgTx, projectId: string): Promise<StudioAccessEntry[]> {
  const rows = await tx.named('studio.access.entries')<EntryRow>`
    select e.id, e.may, e.how, e.reason, e.added_at as "addedAt", e.added_by as "addedBy", b.display_name as "addedByName", ${whoColumns(tx)}
    from studio_project_people e ${whoJoins(tx)}
    where e.org_id = ${tx.orgId} and e.project_id = ${projectId} order by e.may = 'manage' desc, ${byWho(tx)}`
  return rows.map(entryJson)
}

export async function countEntries(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('studio.access.count')<{ n: number }>`select count(*)::int as n from studio_project_people where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row!.n
}

export interface OwnEntry {
  id: string
  may: StudioProjectRight
  kind: WhoKind
  whoId: string
}
const ENTRY = (tx: OrgTx) => tx.fragment`id, may, case when user_id is not null then 'person' when group_id is not null then 'group' else 'directory' end as kind, coalesce(user_id, group_id, directory_group_id) as "whoId"`

export async function findEntry(tx: OrgTx, projectId: string, entryId: string): Promise<OwnEntry | null> {
  const [row] = await tx.named('studio.access.entry')<OwnEntry>`select ${ENTRY(tx)} from studio_project_people where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${entryId}`
  return row ?? null
}

export async function entryFor(tx: OrgTx, projectId: string, who: Who): Promise<OwnEntry | null> {
  const [row] = await tx.named('studio.access.entry_for')<OwnEntry>`
    select ${ENTRY(tx)} from studio_project_people where org_id = ${tx.orgId} and project_id = ${projectId} and ${column(tx, who.kind)} = ${who.id}`
  return row ?? null
}

export interface NewEntry {
  projectId: string
  who: Who
  may: StudioProjectRight
  how: StudioAccessEntry['how']
  reason?: string
  by: string | null
  at: Date
}

export async function insertEntry(tx: OrgTx, e: NewEntry): Promise<void> {
  await tx.named('studio.access.insert')`
    insert into studio_project_people (id, org_id, project_id, ${column(tx, e.who.kind)}, may, how, reason, added_by, added_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${e.projectId}, ${e.who.id}, ${e.may}, ${e.how}, ${e.reason ?? null}, ${e.by}, ${e.at})`
}

/** Another right for an entry. With `took` an Owner or Admin gave it to themselves, and the entry says so from now on. */
export async function changeEntry(tx: OrgTx, entryId: string, may: StudioProjectRight, took?: { reason: string; by: string; at: Date }): Promise<void> {
  if (took) {
    await tx.named('studio.access.take')`
      update studio_project_people set may = ${may}, how = 'took', reason = ${took.reason}, added_by = ${took.by}, added_at = ${took.at} where org_id = ${tx.orgId} and id = ${entryId}`
    return
  }
  await tx.named('studio.access.change')`update studio_project_people set may = ${may} where org_id = ${tx.orgId} and id = ${entryId}`
}

export async function deleteEntry(tx: OrgTx, entryId: string): Promise<void> {
  await tx.named('studio.access.delete')`delete from studio_project_people where org_id = ${tx.orgId} and id = ${entryId}`
}

export async function setAccess(tx: OrgTx, projectId: string, access: StudioProjectAccessKind): Promise<void> {
  await tx.named('studio.access.set')`update studio_projects set access = ${access} where org_id = ${tx.orgId} and id = ${projectId}`
}

/** Whether there is such a person or group in the organisation. */
export async function isThere(tx: OrgTx, { kind, id }: Who): Promise<boolean> {
  const rows =
    kind === 'person'
      ? await tx.named('studio.access.member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${id} and (ends_at is null or ends_at > now())`
      : kind === 'group'
        ? await tx.named('studio.access.group')`select 1 from org_groups where org_id = ${tx.orgId} and id = ${id}`
        : await tx.named('studio.access.directory_group')`select 1 from org_directory_groups where org_id = ${tx.orgId} and id = ${id}`
  return rows.length > 0
}

/** Where others can still see something of a project that is shut. */
export async function seenElsewhere(tx: OrgTx, projectId: string): Promise<{ repository: string | null; store: boolean }> {
  const [row] = await tx.named('studio.access.elsewhere')<{ repository: string | null; store: boolean }>`
    select (select r.full_name from studio_git_links l join repositories r on r.org_id = l.org_id and r.id = l.repository_id where l.org_id = ${tx.orgId} and l.project_id = ${projectId}) as repository,
      exists (select 1 from studio_store_entries s where s.org_id = ${tx.orgId} and s.project_id = ${projectId}) as store`
  return row!
}

// ── search ───────────────────────────────────────────────────────────────────

interface FoundRow<R> {
  kind: WhoKind
  id: string
  name: string | null
  email: string | null
  role: OrgRole | null
  people: number
  may: R | null
}

/** The people of the organisation whose name or address has the words. */
export const peopleWho = (tx: OrgTx, q: string) => tx.fragment`
  from memberships m join users u on u.id = m.user_id
  where m.org_id = ${tx.orgId} and (m.ends_at is null or m.ends_at > now()) and u.deleted_at is null and (u.display_name ~ ${lookedForIn(q)} or u.primary_email::text ~ ${lookedForIn(q)})`
/** What begins with the words first, then by name. */
export const nearest = (tx: OrgTx, name: ReturnType<OrgTx['fragment']>, email: ReturnType<OrgTx['fragment']>, q: string) => tx.fragment`(${name} ~ ${`^${lookedForIn(q)}`} or ${email} ~ ${`^${lookedForIn(q)}`}) desc, lower(${name})`

type Part = ReturnType<OrgTx['fragment']>
/** What a person or group may in a project by an entry of its own, for `findWho`. */
export const mayInProject = (tx: OrgTx, projectId: string) => (kind: WhoKind, id: Part): Part =>
  tx.fragment`(select e.may from studio_project_people e where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.${column(tx, kind)} = ${id})`

/** People and groups whose name or address holds the words, those that begin with them first. `mayOf`: what each may already. */
export async function findWho<R extends string = StudioProjectRight>(tx: OrgTx, mayOf: (kind: WhoKind, id: Part) => Part, q: string): Promise<Array<{ who: StudioAccessWho; may: R | null }>> {
  const words = lookedForIn(q)
  const rows = await tx.named('studio.access.find')<FoundRow<R>>`
    select * from (
      select 'group' as kind, g.id, g.name::text as name, null as email, null as role, ${peopleOfGroup(tx, tx.fragment`g.id`)} as people, ${mayOf('group', tx.fragment`g.id`)} as may
      from org_groups g where g.org_id = ${tx.orgId} and g.name::text ~ ${words}
      union all
      select 'directory', d.id, d.display_name::text, null, null, ${peopleOfDirectoryGroup(tx, tx.fragment`d.id`)}, ${mayOf('directory', tx.fragment`d.id`)}
      from org_directory_groups d where d.org_id = ${tx.orgId} and d.display_name::text ~ ${words}
      union all
      select 'person', u.id, coalesce(nullif(trim(u.display_name), ''), u.primary_email::text), u.primary_email::text, m.role, 1, ${mayOf('person', tx.fragment`u.id`)}
      ${peopleWho(tx, q)}
    ) f order by ${nearest(tx, tx.fragment`f.name`, tx.fragment`f.email`, q)}, f.id limit ${L.found + 1}`
  return rows.map(({ kind, id, name, email, role, people, may }) => ({
    who: kind === 'person' ? { kind, id, name: nameOf(name, email), email: email ?? '', role: role ?? 'viewer' } : { kind, id, name: name ?? '', people },
    may,
  }))
}

// ── the organisation ─────────────────────────────────────────────────────────

export async function newProjectsAre(tx: OrgTx): Promise<StudioProjectAccessKind> {
  const [row] = await tx.named('studio.access.settings')<{ newProjects: StudioProjectAccessKind }>`select new_projects as "newProjects" from studio_access_settings where org_id = ${tx.orgId}`
  return row?.newProjects ?? 'everyone'
}

export async function setNewProjects(tx: OrgTx, access: StudioProjectAccessKind, by: string, at: Date): Promise<void> {
  await tx.named('studio.access.set_settings')`
    insert into studio_access_settings (org_id, new_projects, updated_by, updated_at) values (${tx.orgId}, ${access}, ${by}, ${at})
    on conflict (org_id) do update set new_projects = excluded.new_projects, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
}

interface ShutRow {
  id: string
  title: string
  managers: string[] | null
  createdAt: Date
  updatedAt: Date
  deletedAt: Date | null
  total: number
}

/** The projects that are shut to `userId`, by title. Runs for nobody (`forNobody`), because `userId` does not see them. */
export async function listShut(tx: OrgTx, userId: string, { q, offset }: { q: string; offset: number }, since: Date): Promise<{ projects: StudioShutProject[]; total: number }> {
  const of = tx.fragment`p.org_id = ${tx.orgId} and p.branch_of is null and p.access = 'people' and (p.deleted_at is null or p.deleted_at >= ${since}) and p.title ~ ${lookedForIn(q)}
    and p.id not in (select r.project_id from studio_project_rights(${tx.orgId}, ${userId}) r)`
  const rows = await tx.named('studio.access.shut')<ShutRow>`
    select p.id, p.title, p.created_at as "createdAt", p.updated_at as "updatedAt", p.deleted_at as "deletedAt", count(*) over ()::int as total,
      (select to_jsonb(array_agg(n.name)) from (
        select coalesce(nullif(trim(u.display_name), ''), u.primary_email::text, g.name::text, d.display_name::text) as name from studio_project_people e
          left join users u on u.id = e.user_id left join org_groups g on g.org_id = e.org_id and g.id = e.group_id left join org_directory_groups d on d.org_id = e.org_id and d.id = e.directory_group_id
        where e.org_id = p.org_id and e.project_id = p.id and e.may = 'manage' order by e.added_at, e.id limit 5) n) as managers
    from studio_projects p where ${of} order by lower(p.title), p.id limit ${L.page} offset ${offset}`
  const total = rows[0]?.total ?? (offset === 0 ? 0 : (await tx.named('studio.access.shut_count')<{ n: number }>`select count(*)::int as n from studio_projects p where ${of}`)[0]!.n)
  return {
    projects: rows.map((p) => ({ id: p.id, title: p.title, managers: p.managers ?? [], createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString(), deletedAt: p.deletedAt?.toISOString() ?? null })),
    total,
  }
}

/** Holds these projects until the end of the transaction, in one order for everybody. */
export async function holdProjects(tx: OrgTx, ids: readonly string[]): Promise<void> {
  await tx.named('studio.access.hold')`select 1 from studio_projects where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) order by id for no key update`
}
