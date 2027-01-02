/**
 * The roles that an organisation puts together itself, in the database (CTL-3; migration 0663_own_roles.sql, docs/cloud/roles.md): the list, who has a
 * role, and where the rights of a person come from. What may be done with them is in service.ts. Every function runs in the organisation's transaction.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import {
  BUILT_IN_ROLES, actionsOfRight, AUDITOR_ACTIONS, isRight, memberAllows, OWN_ROLE_LIMITS as L, RIGHT_IDS, rightsOfRole, STUDIO_APPROVER_ACTIONS,
  type BuiltInRole, type MemberRights, type OrgRole, type OwnRole, type OwnRoleList, type RightId, type RoleCandidate, type RoleHolder, type RoleHolderKind, type RoleHolders,
} from '@nexgile/platform-client'
import type { Standing } from '../../authz/policy.ts'
import { beginsWith, holdsWords } from '../../text-search/looked-for.ts'
import { olderWorkspaces } from '../rule-sets/older.ts'

/** A text[] of names of the code (`isRight`), and of rights that a newer version stored. */
const texts = (tx: OrgTx, list: readonly string[]) => tx.fragment`(select coalesce(array_agg(t), '{}') from jsonb_array_elements_text(${JSON.stringify(list)}::text::jsonb) as t)`

const PERSON = (tx: OrgTx, u: SqlFragment) => tx.fragment`coalesce(nullif(trim(${u}.display_name), ''), ${u}.primary_email::text, '')`
/** A person who made, changed or gave something: null once their account is gone. */
const person = (id: string | null, name: string | null): { id: string; name: string } | null => (id ? { id, name: (name ?? '').slice(0, 200) } : null)

/** Service tokens that still open something. */
const LIVE_TOKEN = (tx: OrgTx) => tx.fragment`t.org_id = ${tx.orgId} and t.kind = 'service' and t.revoked_at is null`

/** Each member that a role reaches, once, however they have it: `role_id`, `user_id`. */
const reached = (tx: OrgTx) => tx.fragment`(
  select g.role_id, g.user_id from org_role_grants g where g.org_id = ${tx.orgId} and g.user_id is not null
  union
  select g.role_id, m.user_id from org_role_grants g join org_group_members m on m.org_id = g.org_id and m.group_id = g.group_id where g.org_id = ${tx.orgId}
  union
  select g.role_id, b.user_id from org_role_grants g join org_directory_members m on m.org_id = g.org_id and m.group_id = g.directory_group_id
    join org_directory_people d on d.org_id = m.org_id and d.id = m.person_id and d.active join memberships b on b.org_id = d.org_id and b.user_id = d.user_id
  where g.org_id = ${tx.orgId})`

export interface RoleRow {
  id: string
  name: string
  description: string
  madeFrom: string | null
  rights: string[]
  known: string[]
  version: number
}

interface ListRow extends RoleRow {
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  updatedBy: string | null
  updatedByName: string | null
  updatedAt: Date
  people: number
  groups: number
  tokens: number
  reach: number
}

const roleJson = (r: ListRow): OwnRole => ({
  id: r.id,
  name: r.name,
  description: r.description,
  madeFrom: r.madeFrom,
  rights: RIGHT_IDS.filter((id) => r.rights.includes(id)),
  newRights: RIGHT_IDS.filter((id) => !r.known.includes(id) && !r.rights.includes(id)),
  version: r.version,
  holders: { people: r.people, groups: r.groups, tokens: r.tokens, reach: r.reach },
  createdBy: person(r.createdBy, r.createdByName),
  createdAt: r.createdAt.toISOString(),
  updatedBy: person(r.updatedBy, r.updatedByName),
  updatedAt: r.updatedAt.toISOString(),
})

const rolesOf = (tx: OrgTx, id: string | null) => tx.named('own_roles.list')<ListRow>`
  with reached as materialized (select r.role_id, count(*)::int as n from ${reached(tx)} r group by r.role_id),
  given as materialized (
    select g.role_id, count(g.user_id)::int as people, count(coalesce(g.group_id, g.directory_group_id))::int as groups, count(t.id)::int as tokens
    from org_role_grants g left join api_tokens t on t.id = g.token_id and ${LIVE_TOKEN(tx)}
    where g.org_id = ${tx.orgId} group by g.role_id)
  select r.id::text as id, r.name::text as name, r.description, r.made_from as "madeFrom", r.rights, r.known, r.version,
    r.created_by::text as "createdBy", ${PERSON(tx, tx.fragment`c`)} as "createdByName", r.created_at as "createdAt",
    r.updated_by::text as "updatedBy", ${PERSON(tx, tx.fragment`e`)} as "updatedByName", r.updated_at as "updatedAt",
    coalesce(g.people, 0) as people, coalesce(g.groups, 0) as groups, coalesce(g.tokens, 0) as tokens, coalesce(h.n, 0) as reach
  from org_roles r left join users c on c.id = r.created_by left join users e on e.id = r.updated_by left join given g on g.role_id = r.id left join reached h on h.role_id = r.id
  where r.org_id = ${tx.orgId} and (${id}::uuid is null or r.id = ${id}::uuid)
  order by lower(r.name::text), r.id limit ${L.roles}`

export async function getRole(tx: OrgTx, id: string): Promise<OwnRole | null> {
  const [row] = await rolesOf(tx, id)
  return row ? roleJson(row) : null
}

const BUILT_IN_RIGHTS: Record<BuiltInRole, RightId[]> = {
  owner: rightsOfRole('owner'),
  admin: rightsOfRole('admin'),
  editor: rightsOfRole('editor'),
  viewer: rightsOfRole('viewer'),
  auditor: RIGHT_IDS.filter((id) => actionsOfRight(id).every((action) => AUDITOR_ACTIONS.includes(action))),
  studio_approver: RIGHT_IDS.filter((id) => actionsOfRight(id).every((action) => STUDIO_APPROVER_ACTIONS.includes(action))),
}

export async function listRoles(tx: OrgTx, mine: RightId[], at: Date): Promise<OwnRoleList> {
  const own = await rolesOf(tx, null)
  const counted = await tx.named('own_roles.built_in')<{ id: BuiltInRole; n: number }>`
    select role as id, count(*)::int as n from memberships where org_id = ${tx.orgId} group by role
    union all select 'auditor', count(*)::int from memberships where org_id = ${tx.orgId} and auditor
    union all select 'studio_approver', count(*)::int from memberships where org_id = ${tx.orgId} and studio_approver`
  const people = new Map(counted.map(({ id, n }) => [id, n]))
  return { builtIn: BUILT_IN_ROLES.map((id) => ({ id, rights: BUILT_IN_RIGHTS[id], people: people.get(id) ?? 0 })), own: own.map(roleJson), mine, limit: L.roles, older: own.length > 0 ? await olderWorkspaces(tx, at) : { count: 0, first: [] } }
}

/** A role, held until the end of the transaction: `share`: nobody changes or deletes it meanwhile; `change`: nobody gives it either. */
export async function holdRole(tx: OrgTx, id: string, hold: 'share' | 'change'): Promise<RoleRow | null> {
  const columns = tx.fragment`id::text as id, name::text as name, description, made_from as "madeFrom", rights, known, version`
  const [row] =
    hold === 'share'
      ? await tx.named('own_roles.hold')<RoleRow>`select ${columns} from org_roles where org_id = ${tx.orgId} and id = ${id} for share`
      : await tx.named('own_roles.hold_to_change')<RoleRow>`select ${columns} from org_roles where org_id = ${tx.orgId} and id = ${id} for update`
  return row ?? null
}

export const countRoles = async (tx: OrgTx): Promise<number> => (await tx.named('own_roles.count')<{ n: number }>`select count(*)::int as n from org_roles where org_id = ${tx.orgId}`)[0]!.n

export async function insertRole(tx: OrgTx, role: Omit<RoleRow, 'version'>, by: string | null, at: Date): Promise<void> {
  await tx.named('own_roles.insert')`
    insert into org_roles (org_id, id, name, description, made_from, rights, known, created_by, created_at, updated_by, updated_at)
    values (${tx.orgId}, ${role.id}, ${role.name}, ${role.description}, ${role.madeFrom}, ${texts(tx, role.rights)}, ${texts(tx, role.known)}, ${by}, ${at}, ${by}, ${at})`
}

export async function saveRole(tx: OrgTx, role: Pick<RoleRow, 'id' | 'name' | 'description' | 'rights' | 'known'>, by: string | null, at: Date): Promise<void> {
  await tx.named('own_roles.update')`
    update org_roles set name = ${role.name}, description = ${role.description}, rights = ${texts(tx, role.rights)}, known = ${texts(tx, role.known)}, version = version + 1, updated_by = ${by}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${role.id}`
}

/** Everybody whom these roles reach. */
export async function peopleOfRoles(tx: OrgTx, roleIds: readonly string[]): Promise<string[]> {
  if (roleIds.length === 0) return []
  const rows = await tx.named('own_roles.reached')<{ id: string }>`select distinct r.user_id::text as id from ${reached(tx)} r where r.role_id = any(${texts(tx, roleIds)}::uuid[])`
  return rows.map((r) => r.id)
}

/** Whom a holder stands for: a person themselves, or the people of a group. */
export async function peopleOfHolder(tx: OrgTx, who: { kind: RoleHolderKind; id: string }): Promise<string[]> {
  if (who.kind === 'person') return [who.id]
  if (who.kind === 'token') return []
  const rows =
    who.kind === 'group'
      ? await tx.named('own_roles.group_people')<{ id: string }>`select user_id::text as id from org_group_members where org_id = ${tx.orgId} and group_id = ${who.id}`
      : await tx.named('own_roles.directory_people')<{ id: string }>`
          select d.user_id::text as id from org_directory_members m join org_directory_people d on d.org_id = m.org_id and d.id = m.person_id
          where m.org_id = ${tx.orgId} and m.group_id = ${who.id} and d.active and d.user_id is not null`
  return rows.map((r) => r.id)
}

// ── who has a role ───────────────────────────────────────────────────────────

const columnOf = (tx: OrgTx, kind: RoleHolderKind): SqlFragment =>
  kind === 'person' ? tx.fragment`user_id` : kind === 'group' ? tx.fragment`group_id` : kind === 'directory' ? tx.fragment`directory_group_id` : tx.fragment`token_id`

interface HolderRow {
  grantId: string | null
  kind: RoleHolderKind
  id: string
  name: string
  email: string | null
  people: number | null
  role: OrgRole | null
  by: string | null
  byName: string | null
  at: Date | null
  total: number
}

const peopleInGroup = (tx: OrgTx) => tx.fragment`(select count(*)::int from org_group_members gm where gm.org_id = o.org_id and gm.group_id = o.id)`
const peopleInDirectoryGroup = (tx: OrgTx) => tx.fragment`(
  select count(*)::int from org_directory_members dm join org_directory_people dp on dp.org_id = dm.org_id and dp.id = dm.person_id and dp.active join memberships dmm on dmm.org_id = dp.org_id and dmm.user_id = dp.user_id
  where dm.org_id = o.org_id and dm.group_id = o.id)`

/** Those who have an own role by a grant of their own: people first, then groups, then service tokens, each by name. */
const ownHolders = (tx: OrgTx, roleId: string) => tx.fragment`(
  select g.id as grant_id, 'person' as kind, 1 as place, u.id, ${PERSON(tx, tx.fragment`u`)} as name, u.primary_email::text as email, null::int as people, m.role, g.given_by, g.given_at
  from org_role_grants g join memberships m on m.org_id = g.org_id and m.user_id = g.user_id join users u on u.id = m.user_id where g.org_id = ${tx.orgId} and g.role_id = ${roleId}
  union all
  select g.id, 'group', 2, o.id, o.name::text, null, ${peopleInGroup(tx)}, null, g.given_by, g.given_at
  from org_role_grants g join org_groups o on o.org_id = g.org_id and o.id = g.group_id where g.org_id = ${tx.orgId} and g.role_id = ${roleId}
  union all
  select g.id, 'directory', 2, o.id, o.display_name::text, null, ${peopleInDirectoryGroup(tx)}, null, g.given_by, g.given_at
  from org_role_grants g join org_directory_groups o on o.org_id = g.org_id and o.id = g.directory_group_id where g.org_id = ${tx.orgId} and g.role_id = ${roleId}
  union all
  select g.id, 'token', 3, t.id, t.name, null, null, t.service_role, g.given_by, g.given_at
  from org_role_grants g join api_tokens t on t.id = g.token_id and ${LIVE_TOKEN(tx)} where g.org_id = ${tx.orgId} and g.role_id = ${roleId})`

const builtInHolders = (tx: OrgTx, role: BuiltInRole) => tx.fragment`(
  select null::uuid as grant_id, 'person' as kind, 1 as place, u.id, ${PERSON(tx, tx.fragment`u`)} as name, u.primary_email::text as email, null::int as people, m.role, null::uuid as given_by, null::timestamptz as given_at
  from memberships m join users u on u.id = m.user_id
  where m.org_id = ${tx.orgId} and ${role === 'auditor' ? tx.fragment`m.auditor` : role === 'studio_approver' ? tx.fragment`m.studio_approver` : tx.fragment`m.role = ${role}`})`

const isBuiltIn = (id: string): id is BuiltInRole => (BUILT_IN_ROLES as readonly string[]).includes(id)

export async function listHolders(tx: OrgTx, roleId: string, { q, offset }: { q: string; offset: number }): Promise<RoleHolders> {
  const from = isBuiltIn(roleId) ? builtInHolders(tx, roleId) : ownHolders(tx, roleId)
  const matches = holdsWords(tx, tx.fragment`concat_ws(' ', h.name, h.email)`, q)
  const rows = await tx.named('own_roles.holders')<Omit<HolderRow, 'total'>>`
    select h.grant_id::text as "grantId", h.kind, h.id::text as id, h.name, h.email, h.people, h.role, h.given_by::text as by, ${PERSON(tx, tx.fragment`b`)} as "byName", h.given_at as at
    from ${from} h left join users b on b.id = h.given_by where ${matches} order by h.place, lower(h.name), h.id limit ${L.page} offset ${offset}`
  const [counted] = await tx.named('own_roles.holders_count')<{ n: number }>`select count(*)::int as n from ${from} h where ${matches}`
  const total = counted!.n
  const items = rows.map(({ by, byName, at, ...h }): RoleHolder => ({ ...h, name: h.name.slice(0, 400), by: person(by, byName), at: at?.toISOString() ?? null }))
  return { items, total, nextOffset: offset + items.length < total && items.length > 0 ? offset + items.length : null }
}

/** People, groups and service tokens whose name or address has the words, those that begin with them first. `tokens`: whether whoever asks looks after these. */
export async function findCandidates(tx: OrgTx, roleId: string, q: string, tokens: boolean): Promise<{ found: RoleCandidate[]; more: boolean }> {
  const has = (kind: RoleHolderKind, id: SqlFragment) => tx.fragment`exists (select 1 from org_role_grants g where g.org_id = ${tx.orgId} and g.role_id = ${roleId} and g.${columnOf(tx, kind)} = ${id})`
  const rows = await tx.named('own_roles.find')<RoleCandidate>`
    select f.kind, f.id::text as id, left(f.name, 400) as name, f.email, f.people, f.role, f.has from (
      select 'person' as kind, u.id, ${PERSON(tx, tx.fragment`u`)} as name, u.primary_email::text as email, null::int as people, m.role, ${has('person', tx.fragment`u.id`)} as has
      from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and (m.ends_at is null or m.ends_at > now()) and u.deleted_at is null
      union all
      select 'group', o.id, o.name::text, null, ${peopleInGroup(tx)}, null, ${has('group', tx.fragment`o.id`)} from org_groups o where o.org_id = ${tx.orgId}
      union all
      select 'directory', o.id, o.display_name::text, null, ${peopleInDirectoryGroup(tx)}, null, ${has('directory', tx.fragment`o.id`)} from org_directory_groups o where o.org_id = ${tx.orgId}
      union all
      select 'token', t.id, t.name, null, null, t.service_role, ${has('token', tx.fragment`t.id`)} from api_tokens t where ${tokens} and ${LIVE_TOKEN(tx)} and t.expires_at > now()
    ) f where ${holdsWords(tx, tx.fragment`concat_ws(' ', f.name, f.email)`, q)}
    order by f.has, (${beginsWith(tx, tx.fragment`f.name`, q)} or ${beginsWith(tx, tx.fragment`f.email`, q)}) desc nulls last, lower(f.name), f.id limit ${L.found + 1}`
  return { found: rows.slice(0, L.found), more: rows.length > L.found }
}

/** Those of `ids` that are there and can have a role. */
export async function thoseThere(tx: OrgTx, kind: RoleHolderKind, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const list = tx.fragment`${texts(tx, ids)}::uuid[]`
  const rows =
    kind === 'person'
      ? await tx.named('own_roles.people_there')<{ id: string }>`select user_id::text as id from memberships where org_id = ${tx.orgId} and user_id = any(${list}) and (ends_at is null or ends_at > now()) order by user_id for key share`
      : kind === 'group'
        ? await tx.named('own_roles.groups_there')<{ id: string }>`select id::text as id from org_groups where org_id = ${tx.orgId} and id = any(${list}) order by id for key share`
        : kind === 'directory'
          ? await tx.named('own_roles.directory_there')<{ id: string }>`select id::text as id from org_directory_groups where org_id = ${tx.orgId} and id = any(${list}) order by id for key share`
          : await tx.named('own_roles.tokens_there')<{ id: string }>`select t.id::text as id from api_tokens t where ${LIVE_TOKEN(tx)} and t.id = any(${list}) order by t.id for key share`
  return new Set(rows.map((r) => r.id))
}

/** Gives a role to one holder. False: they had it. */
export async function insertGrant(tx: OrgTx, roleId: string, who: { kind: RoleHolderKind; id: string }, by: string | null, at: Date): Promise<boolean> {
  const rows = await tx.named('own_roles.give')`
    insert into org_role_grants (org_id, id, role_id, ${columnOf(tx, who.kind)}, given_by, given_at) values (${tx.orgId}, ${Bun.randomUUIDv7()}, ${roleId}, ${who.id}, ${by}, ${at})
    on conflict do nothing returning id`
  return rows.length > 0
}

/** Everybody who has `from` gets `to`, as far as they do not have it. */
export async function moveGrants(tx: OrgTx, from: string, to: string, by: string | null, at: Date): Promise<void> {
  await tx.named('own_roles.move')`
    insert into org_role_grants (org_id, id, role_id, user_id, group_id, directory_group_id, token_id, given_by, given_at)
    select g.org_id, gen_random_uuid(), ${to}, g.user_id, g.group_id, g.directory_group_id, g.token_id, ${by}, ${at} from org_role_grants g where g.org_id = ${tx.orgId} and g.role_id = ${from}
    on conflict do nothing`
}

export async function deleteRoleRow(tx: OrgTx, id: string): Promise<void> {
  await tx.named('own_roles.delete')`delete from org_roles where org_id = ${tx.orgId} and id = ${id}`
}

/** The own roles that count for each of these members, by name, and what they add up to, for a list of people. */
export async function rolesOfPeople(tx: OrgTx, userIds: readonly string[]): Promise<Map<string, RolesOfPerson>> {
  const of = new Map<string, RolesOfPerson>()
  if (userIds.length === 0) return of
  // First the roles of each person, then their names: in one step the database asked each of 200 roles for each of 100 people, for 2 seconds
  const rows = await tx.named('own_roles.of_people')<{ userId: string; name: string; rights: string[] }>`
    with held as materialized (select p.id as person, h.id as role from unnest(${texts(tx, userIds)}::uuid[]) as p (id) cross join lateral own_roles_of(${tx.orgId}, p.id) as h (id))
    select held.person::text as "userId", r.name::text as name, r.rights from held join org_roles r on r.org_id = ${tx.orgId} and r.id = held.role order by lower(r.name::text), r.id`
  for (const { userId, name, rights } of rows) {
    const before = of.get(userId)
    of.set(userId, { names: [...(before?.names ?? []), name], rights: [...new Set([...(before?.rights ?? []), ...rights])] })
  }
  return of
}
export interface RolesOfPerson {
  names: string[]
  rights: string[]
}

interface MineRow {
  roleId: string
  name: string
  rights: string[]
  groupId: string | null
  groupName: string | null
  fromDirectory: boolean
}

/** What a member may do, and where each right comes from. */
export async function memberRights(tx: OrgTx, userId: string, standing: Standing): Promise<MemberRights> {
  const rows = await tx.named('own_roles.of_member')<MineRow>`
    select r.id::text as "roleId", r.name::text as name, r.rights, h.group_id::text as "groupId", h.group_name as "groupName", h.from_directory as "fromDirectory" from (
      select g.role_id, null::uuid as group_id, null::text as group_name, false as from_directory from org_role_grants g where g.org_id = ${tx.orgId} and g.user_id = ${userId}
      union all
      select g.role_id, o.id, o.name::text, false from org_group_members m join org_role_grants g on g.org_id = m.org_id and g.group_id = m.group_id join org_groups o on o.org_id = m.org_id and o.id = m.group_id
      where m.org_id = ${tx.orgId} and m.user_id = ${userId}
      union all
      select g.role_id, o.id, o.display_name::text, true from org_directory_people d join org_directory_members m on m.org_id = d.org_id and m.person_id = d.id
        join org_role_grants g on g.org_id = m.org_id and g.directory_group_id = m.group_id join org_directory_groups o on o.org_id = m.org_id and o.id = m.group_id
      where d.org_id = ${tx.orgId} and d.user_id = ${userId} and d.active
    ) h join org_roles r on r.org_id = ${tx.orgId} and r.id = h.role_id order by lower(r.name::text), r.id, h.group_id is not null, lower(h.group_name), h.group_id`
  const roles = new Map<string, MemberRights['roles'][number]>()
  for (const row of rows) {
    const role = roles.get(row.roleId) ?? { id: row.roleId, name: row.name, direct: false, groups: [] }
    if (row.groupName === null) role.direct = true
    else if (role.groups.length < 100) role.groups.push(row.groupName.slice(0, 400))
    roles.set(row.roleId, role)
  }
  type Source = MemberRights['rights'][number]['from'][number]
  const plain = (via: Source['via']): Source => ({ via, role: null, group: null })
  const rights = RIGHT_IDS.flatMap((right) => {
    const all = (allows: (action: string) => boolean) => actionsOfRight(right).every(allows)
    const from: Source[] = []
    if (all((action) => memberAllows({ role: standing.role }, action))) from.push(plain('role'))
    if (standing.auditor && all((action) => AUDITOR_ACTIONS.includes(action))) from.push(plain('auditor'))
    if (standing.studioApprover && all((action) => STUDIO_APPROVER_ACTIONS.includes(action))) from.push(plain('studio_approver'))
    for (const row of rows) {
      if (from.length >= 1000 || !row.rights.includes(right)) continue
      const role = { id: row.roleId, name: row.name }
      from.push(row.groupId === null ? { via: 'own_role', role, group: null } : { via: 'group', role, group: { id: row.groupId, name: (row.groupName ?? '').slice(0, 400), fromDirectory: row.fromDirectory } })
    }
    return from.length > 0 ? [{ right, from }] : []
  })
  return { userId, role: standing.role, roles: [...roles.values()], rights }
}

/** The rights that this version knows, of a stored list. */
export const knownRights = (rights: readonly string[]): RightId[] => rights.filter(isRight)
