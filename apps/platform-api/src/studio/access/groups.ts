/**
 * Groups of people in an organisation (ORG-1, docs/agents/project-members.md): those that Owners and Admins make here, and those that the
 * company's directory sends (`org_directory_groups`), which only the directory changes. A project names a group in place of each person, and
 * whoever comes into it later has the right too.
 *
 * A group through which the last person manages a project cannot be deleted, nor that person taken out of it: 409 `last_manager`, with the
 * projects, which an Owner or Admin finds anyway. When the directory takes a group away, nobody can be asked: its right goes with it.
 */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import { forNobody, sqlState, type OrgTx, type SqlFragment } from '@nexgile/db'
import { STUDIO_ACCESS_LIMITS as L, type OrgRole, type StudioGroup, type StudioGroupChange, type StudioGroupDetail, type StudioGroupFound, type StudioGroupList, type StudioGroupPerson } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { refuseOverwriting } from '../meanwhile.ts'
import { groupHasRoles, rightsChanged, rightsOfGroup } from '../../modules/own-roles/changed.ts'
import { mustHave } from '../../modules/own-roles/service.ts'
import { peopleOfHolder } from '../../modules/own-roles/store.ts'
import { budgetsGoWith } from '../../modules/usage/group-budgets.ts'
import { person } from '../projects/store.ts'
import { lastManager, record, type AccessActor, type AccessEnv, why } from './service.ts'
import { holdProjects, isThere, managersOf, nearest, peopleOfDirectoryGroup, peopleOfGroup, peopleWho, type Without } from './store.ts'

/** How many projects a refusal names. */
const NAMED = 5
const missing = (): ApiError => new ApiError('not_found', 'There is no such group.')
const nameTaken = (): ApiError => new ApiError('conflict', 'There is a group with this name already.', { details: { reason: 'name_taken' } })

interface GroupRow {
  id: string
  fromDirectory: boolean
  name: string
  description: string
  people: number
  projects: number
  budgets: number
  roles: number
  ruleSets: number
  chats: number
  units: number
  createdAt: Date
}
const groupJson = ({ createdAt, ...group }: GroupRow): StudioGroup => ({
  id: group.id, fromDirectory: group.fromDirectory, name: group.name, description: group.description, people: group.people, projects: group.projects, units: group.units,
  budgets: group.budgets, roles: group.roles, ruleSets: group.ruleSets, chats: group.chats, createdAt: createdAt.toISOString(),
})

/** What else names a group and goes with it. `isOf` says which rows `x` are of the group. */
const usedBy = (tx: OrgTx, isOf: SqlFragment) => tx.fragment`
    (select count(*)::int from org_unit_people x where x.org_id = ${tx.orgId} and ${isOf}) as units,
    (select count(*)::int from spend_group_budgets x where x.org_id = ${tx.orgId} and ${isOf}) as budgets,
    (select count(*)::int from org_role_grants x where x.org_id = ${tx.orgId} and ${isOf}) as roles,
    (select count(*)::int from org_rule_set_places x where x.org_id = ${tx.orgId} and ${isOf}) as "ruleSets",
    (select count(*)::int from shared_chat_people x where x.org_id = ${tx.orgId} and (x.until is null or x.until > now()) and ${isOf}) as chats`

/** Both kinds of groups, and those of `some` only: what is counted for a group is counted for each of them. Projects that are shut to whoever asks count too, so this runs for nobody. */
const allGroups = (tx: OrgTx, some: SqlFragment) => tx.fragment`(
  select g.id, false as "fromDirectory", g.name::text as name, g.description, g.created_at as "createdAt", ${peopleOfGroup(tx, tx.fragment`g.id`)} as people,
    (select count(*)::int from studio_project_people e join studio_projects p on p.org_id = e.org_id and p.id = e.project_id and p.deleted_at is null where e.org_id = g.org_id and e.group_id = g.id) as projects,
    ${usedBy(tx, tx.fragment`x.group_id = g.id`)}
  from org_groups g where g.org_id = ${tx.orgId} and g.id in ${some}
  union all
  select d.id, true, d.display_name::text, '', d.created_at, ${peopleOfDirectoryGroup(tx, tx.fragment`d.id`)},
    (select count(*)::int from studio_project_people e join studio_projects p on p.org_id = e.org_id and p.id = e.project_id and p.deleted_at is null where e.org_id = d.org_id and e.directory_group_id = d.id),
    ${usedBy(tx, tx.fragment`x.directory_group_id = d.id`)}
  from org_directory_groups d where d.org_id = ${tx.orgId} and d.id in ${some})`

export async function listGroups(tx: OrgTx, { q, offset }: { q: string; offset: number }): Promise<StudioGroupList> {
  // the directory of a large company sends thousands: first which of them stand on this page, and only then what each has
  const groups = await forNobody(tx, () => tx.named('studio.groups.list')<GroupRow>`
    with page as materialized (
      select a.id from (
        select id, false as "fromDirectory", name::text as name, description from org_groups where org_id = ${tx.orgId}
        union all select id, true, display_name::text, '' from org_directory_groups where org_id = ${tx.orgId}) a
      where a.name ~ ${lookedForIn(q)} or a.description ~ ${lookedForIn(q)} order by a."fromDirectory", lower(a.name), a.id limit ${L.page} offset ${offset})
    select * from ${allGroups(tx, tx.fragment`(select page.id from page)`)} a order by a."fromDirectory", lower(a.name), a.id`)
  const [counted] = await tx.named('studio.groups.count')<{ total: number }>`
    select (select count(*) from org_groups where org_id = ${tx.orgId} and (name::text ~ ${lookedForIn(q)} or description ~ ${lookedForIn(q)}))::int
      + (select count(*) from org_directory_groups where org_id = ${tx.orgId} and display_name::text ~ ${lookedForIn(q)})::int as total`
  return { groups: groups.map(groupJson), total: counted!.total, limit: L.groups }
}

async function groupOf(tx: OrgTx, id: string): Promise<StudioGroup> {
  const [row] = await forNobody(tx, () => tx.named('studio.groups.get')<GroupRow>`select * from ${allGroups(tx, tx.fragment`(${id}::uuid)`)} a`)
  if (!row) throw missing()
  return groupJson(row)
}

interface PersonRow {
  id: string
  name: string
  email: string
  role: OrgRole
  addedBy: string | null
  addedByName: string | null
  addedAt: Date | null
}

export async function getGroup(tx: OrgTx, id: string, { q, offset }: { q: string; offset: number }): Promise<StudioGroupDetail> {
  const group = await groupOf(tx, id)
  // The people of a directory one step after the other, each by its key: joined in one, a directory that has just arrived (the database has no statistics
  // of it yet) was asked a million times for 1,000 people, and a search took up to 15 seconds
  const of = group.fromDirectory
    ? tx.fragment`memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and m.user_id = any (array(
        select dp.user_id from org_directory_people dp where dp.org_id = ${tx.orgId} and dp.active and dp.id = any (array(
          select g.person_id from org_directory_members g where g.org_id = ${tx.orgId} and g.group_id = ${id}))))`
    : tx.fragment`org_group_members g join memberships m on m.org_id = g.org_id and m.user_id = g.user_id join users u on u.id = m.user_id left join users b on b.id = g.added_by
        where g.org_id = ${tx.orgId} and g.group_id = ${id}`
  const found = tx.fragment`(u.display_name ~ ${lookedForIn(q)} or u.primary_email::text ~ ${lookedForIn(q)})`
  const people = await tx.named('studio.groups.people')<PersonRow>`
    select u.id, coalesce(nullif(trim(u.display_name), ''), u.primary_email::text) as name, u.primary_email::text as email, m.role,
      ${group.fromDirectory ? tx.fragment`null::uuid as "addedBy", null::text as "addedByName", null::timestamptz as "addedAt"` : tx.fragment`g.added_by as "addedBy", b.display_name as "addedByName", g.added_at as "addedAt"`}
    from ${of} and ${found} order by lower(coalesce(nullif(trim(u.display_name), ''), u.primary_email::text)), u.id limit ${L.page} offset ${offset}`
  const [counted] = await tx.named('studio.groups.people_count')<{ n: number }>`select count(*)::int as n from ${of} and ${found}`
  return {
    group,
    people: people.map((p): StudioGroupPerson => ({ id: p.id, name: p.name.slice(0, 200), email: p.email, role: p.role, by: person(p.addedBy, p.addedByName), at: p.addedAt?.toISOString() ?? null })),
    total: counted!.n,
  }
}

/** The people of the organisation who fit the words. A group of the directory finds nobody: only the directory changes it. */
export async function findForGroup(tx: OrgTx, id: string, q: string): Promise<StudioGroupFound> {
  if ((await groupOf(tx, id)).fromDirectory) return { found: [], more: false }
  const rows = await tx.named('studio.groups.find')<{ id: string; name: string; email: string; role: OrgRole; isIn: boolean }>`
    select u.id, coalesce(nullif(trim(u.display_name), ''), u.primary_email::text) as name, u.primary_email::text as email, m.role,
      exists (select 1 from org_group_members g where g.org_id = m.org_id and g.group_id = ${id} and g.user_id = u.id) as "isIn"
    ${peopleWho(tx, q)} order by ${nearest(tx, tx.fragment`coalesce(nullif(trim(u.display_name), ''), u.primary_email::text)`, tx.fragment`u.primary_email::text`, q)}, u.id limit ${L.found + 1}`
  return { found: rows.slice(0, L.found).map(({ isIn, ...one }) => ({ who: { kind: 'person', ...one, name: one.name.slice(0, 200) }, isIn })), more: rows.length > L.found }
}

/** Two people who make a group of the same name at the same moment: the second one hears that there is one. */
async function named<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw sqlState(error) === '23505' ? nameTaken() : error
  }
}

export async function createGroup(env: AccessEnv, tx: OrgTx, actor: AccessActor, { name, description }: { name: string; description: string }): Promise<StudioGroupDetail> {
  await tx.named('studio.groups.lock')`select pg_advisory_xact_lock(hashtextextended(${`org-groups:${tx.orgId}`}, 0))`
  const [row] = await tx.named('studio.groups.own_count')<{ n: number }>`select count(*)::int as n from org_groups where org_id = ${tx.orgId}`
  if (row!.n >= L.groups) throw new ApiError('limit_reached', `An organisation can make at most ${L.groups} groups. Delete one that nobody needs.`, { details: { limit: 'org_groups', max: L.groups } })
  const id = Bun.randomUUIDv7()
  const at = new Date(env.now())
  await named(() => tx.named('studio.groups.insert')`
    insert into org_groups (id, org_id, name, description, created_by, created_at, updated_at) values (${id}, ${tx.orgId}, ${name}, ${description}, ${actor.userId}, ${at}, ${at})`)
  await record(env, tx, actor, 'studio.group.created', { type: 'org_group', id }, {})
  return getGroup(tx, id, { q: '', offset: 0 })
}

/** A group made here, held until the end of the transaction. One from the directory is changed there. */
async function holdGroup(tx: OrgTx, id: string): Promise<{ name: string; description: string }> {
  const [row] = await tx.named('studio.groups.hold')<{ name: string; description: string }>`select name::text as name, description from org_groups where org_id = ${tx.orgId} and id = ${id} for no key update`
  if (row) return row
  if (await isThere(tx, { kind: 'directory', id })) throw new ApiError('conflict', "This group comes from the company's directory. Change it there.", { details: { reason: 'from_directory' } })
  throw missing()
}

export async function updateGroup(env: AccessEnv, tx: OrgTx, actor: AccessActor, id: string, to: StudioGroupChange): Promise<StudioGroup> {
  const was = await holdGroup(tx, id)
  refuseOverwriting(was, to, to.was)
  const next = { name: to.name ?? was.name, description: to.description ?? was.description }
  const changed = (['name', 'description'] as const).filter((field) => next[field] !== was[field])
  if (changed.length > 0) {
    await named(() => tx.named('studio.groups.update')`update org_groups set name = ${next.name}, description = ${next.description}, updated_at = ${new Date(env.now())} where org_id = ${tx.orgId} and id = ${id}`)
    await record(env, tx, actor, 'studio.group.changed', { type: 'org_group', id }, { changed })
  }
  return groupOf(tx, id)
}

/** Refuses what would leave a project without anybody who manages it. */
async function projectsStayManaged(tx: OrgTx, groupId: string, without: Without): Promise<void> {
  await forNobody(tx, async () => {
    const managed = await tx.named('studio.groups.manages')<{ id: string; title: string }>`
      select p.id, p.title from studio_project_people e join studio_projects p on p.org_id = e.org_id and p.id = e.project_id
      where e.org_id = ${tx.orgId} and e.group_id = ${groupId} and e.may = 'manage' order by lower(p.title), p.id`
    await holdProjects(tx, managed.map(({ id }) => id))
    const left: Array<{ id: string; title: string }> = []
    for (const project of managed) if ((await managersOf(tx, project.id, without)).length === 0 && (await managersOf(tx, project.id)).length > 0) left.push(project)
    if (left.length > 0) throw lastManager({ projects: left.slice(0, NAMED), total: left.length })
  })
}

export async function deleteGroup(env: AccessEnv, tx: OrgTx, actor: AccessActor, id: string, reason?: string): Promise<void> {
  await holdGroup(tx, id)
  await projectsStayManaged(tx, id, { group: id })
  const { people, projects, ...had } = await groupOf(tx, id)
  const lost = Object.fromEntries((['units', 'roles', 'ruleSets', 'chats'] as const).flatMap((what) => (had[what] > 0 ? [[what, had[what]]] : [])))
  const roles = (await groupHasRoles(tx, [id])) ? await peopleOfHolder(tx, { kind: 'group', id }) : []
  for (const budget of await budgetsGoWith(tx, [id])) await record(env, tx, actor, 'budgets.group_deleted', { type: 'organization', id: tx.orgId }, budget)
  await tx.named('studio.groups.delete')`delete from org_groups where org_id = ${tx.orgId} and id = ${id}`
  await record(env, tx, actor, 'studio.group.deleted', { type: 'org_group', id }, { people, projects, ...lost, ...why(reason) })
  await rightsChanged(tx, roles, new Date(env.now()))
}

export async function addPerson(env: AccessEnv, tx: OrgTx, actor: AccessActor, id: string, userId: string, reason?: string): Promise<StudioGroup> {
  await holdGroup(tx, id)
  // whoever comes in has what the own roles of the group open, so it takes somebody who has that themselves
  mustHave(actor, 'studio.people.manage', await rightsOfGroup(tx, id))
  if (!(await isThere(tx, { kind: 'person', id: userId }))) throw new ApiError('not_found', 'There is no such person in the organisation.', { details: { reason: 'who_not_found' } })
  const { people } = await groupOf(tx, id)
  const [there] = await tx.named('studio.groups.is_in')`select 1 from org_group_members where org_id = ${tx.orgId} and group_id = ${id} and user_id = ${userId}`
  if (!there && people >= L.groupPeople) throw new ApiError('limit_reached', `A group can have at most ${L.groupPeople} people.`, { details: { limit: 'org_group_people', max: L.groupPeople } })
  const added = await tx.named('studio.groups.add')`
    insert into org_group_members (org_id, group_id, user_id, added_by, added_at) values (${tx.orgId}, ${id}, ${userId}, ${actor.userId}, ${new Date(env.now())}) on conflict do nothing returning 1`
  if (added.length > 0) {
    await record(env, tx, actor, 'studio.group.person_added', { type: 'org_group', id }, { userId, ...why(reason) })
    if (await groupHasRoles(tx, [id])) await rightsChanged(tx, [userId], null)
  }
  return groupOf(tx, id)
}

export async function removePerson(env: AccessEnv, tx: OrgTx, actor: AccessActor, id: string, userId: string, reason?: string): Promise<void> {
  await holdGroup(tx, id)
  await projectsStayManaged(tx, id, { place: { groupId: id, userId } })
  const removed = await tx.named('studio.groups.remove')`delete from org_group_members where org_id = ${tx.orgId} and group_id = ${id} and user_id = ${userId} returning 1`
  if (removed.length === 0) throw new ApiError('not_found', 'This person is not in the group any more.', { details: { reason: 'entry_gone' } })
  await record(env, tx, actor, 'studio.group.person_removed', { type: 'org_group', id }, { userId, ...why(reason) })
  if (await groupHasRoles(tx, [id])) await rightsChanged(tx, [userId], new Date(env.now()))
}
