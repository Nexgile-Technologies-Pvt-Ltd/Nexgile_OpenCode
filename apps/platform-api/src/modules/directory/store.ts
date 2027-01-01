/** The people and groups a directory sent (`org_directory_*`, migration 0409), read and written in the organisation's own transaction. */
import type { OrgTx } from '@nexgile/db'
import type { DIRECTORY_LISTS, DIRECTORY_STATES, OrgRole } from '@nexgile/platform-client'
import { isId, type Condition, type DirectoryPerson, type StoredGroup, type StoredPerson } from './scim.ts'

export interface PersonRow extends StoredPerson {
  /** Their account here, once it is known. */
  userId: string | null
  activeAt: Date
  keptOut: boolean
  lastRole: OrgRole | null
}

interface RawPerson {
  id: string
  external_id: string | null
  user_name: string
  email: string | null
  display_name: string | null
  given_name: string | null
  family_name: string | null
  active: boolean
  active_at: Date
  user_id: string | null
  kept_out: boolean
  last_role: OrgRole | null
  created_at: Date
  updated_at: Date
}

const personColumns = (tx: OrgTx) =>
  tx.fragment`p.id::text as id, p.external_id, p.user_name::text as user_name, p.email::text as email, p.display_name, p.given_name, p.family_name, p.active, p.active_at, p.user_id::text as user_id, p.kept_out, p.last_role, p.created_at, p.updated_at`

const personOf = (r: RawPerson): PersonRow => ({
  id: r.id,
  externalId: r.external_id,
  userName: r.user_name,
  email: r.email,
  displayName: r.display_name,
  givenName: r.given_name,
  familyName: r.family_name,
  active: r.active,
  activeAt: new Date(r.active_at),
  userId: r.user_id,
  keptOut: r.kept_out,
  lastRole: r.last_role,
  createdAt: new Date(r.created_at),
  updatedAt: new Date(r.updated_at),
})

export const textArray = (values: readonly string[]) => `{${values.map((v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`
const uuids = (values: readonly string[]) => `{${values.join(',')}}`

/** Null for an id that is none of the organisation's, whatever it looks like. */
export async function getPerson(tx: OrgTx, id: string, lock = false): Promise<PersonRow | null> {
  if (!isId(id)) return null
  const rows = lock
    ? await tx.named('directory.person_lock')<RawPerson>`select ${personColumns(tx)} from org_directory_people p where p.org_id = ${tx.orgId} and p.id = ${id} for update`
    : await tx.named('directory.person')<RawPerson>`select ${personColumns(tx)} from org_directory_people p where p.org_id = ${tx.orgId} and p.id = ${id}`
  return rows[0] ? personOf(rows[0]) : null
}

/** Null when somebody of the organisation has this `userName` already. */
export async function insertPerson(tx: OrgTx, p: DirectoryPerson, at: Date): Promise<PersonRow | null> {
  const rows = await tx.named('directory.person_insert')<RawPerson>`
    insert into org_directory_people as p (id, org_id, external_id, user_name, email, display_name, given_name, family_name, active, active_at, created_at, updated_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${p.externalId}, ${p.userName}, ${p.email}, ${p.displayName}, ${p.givenName}, ${p.familyName}, ${p.active}, ${at}, ${at}, ${at})
    on conflict (org_id, user_name) do nothing returning ${personColumns(tx)}`
  return rows[0] ? personOf(rows[0]) : null
}

/** Null when somebody else of the organisation has the new `userName`. */
export async function updatePerson(tx: OrgTx, id: string, p: DirectoryPerson, at: Date): Promise<PersonRow | null> {
  const rows = await tx.named('directory.person_update')<RawPerson>`
    update org_directory_people p set external_id = ${p.externalId}, user_name = ${p.userName}, email = ${p.email}, display_name = ${p.displayName},
      given_name = ${p.givenName}, family_name = ${p.familyName}, active = ${p.active}, updated_at = ${at},
      active_at = case when p.active is distinct from ${p.active} then ${at} else p.active_at end,
      kept_out = p.kept_out and p.active = ${p.active}
    where p.org_id = ${tx.orgId} and p.id = ${id}
      and not exists (select 1 from org_directory_people o where o.org_id = p.org_id and o.user_name = ${p.userName}::citext and o.id <> p.id)
    returning ${personColumns(tx)}`
  return rows[0] ? personOf(rows[0]) : null
}

export async function deletePerson(tx: OrgTx, id: string): Promise<void> {
  await tx.named('directory.person_delete')`delete from org_directory_people where org_id = ${tx.orgId} and id = ${id}`
}

/** Their account, unless another entry of the directory has it already. */
export async function linkPerson(tx: OrgTx, id: string, userId: string): Promise<boolean> {
  const rows = await tx.named('directory.person_link')<{ id: string }>`
    update org_directory_people p set user_id = ${userId} where p.org_id = ${tx.orgId} and p.id = ${id}
      and not exists (select 1 from org_directory_people o where o.org_id = p.org_id and o.user_id = ${userId}) returning id::text as id`
  return rows.length > 0
}

/** The role somebody had when their membership ended, whoever ended it: they come back with it. */
export async function keepRole(tx: OrgTx, userId: string, role: OrgRole): Promise<void> {
  await tx.named('directory.person_role')`update org_directory_people set last_role = ${role} where org_id = ${tx.orgId} and user_id = ${userId}`
}

/** Somebody here ended this membership, whatever the directory says: the next sign-in does not bring it back. */
export async function keepOut(tx: OrgTx, userId: string): Promise<void> {
  await tx.named('directory.person_keep_out')`update org_directory_people set kept_out = true where org_id = ${tx.orgId} and user_id = ${userId} and active`
}

/** The person of the directory whom an account belongs to: by the account, by the provider's own id of them, or by their address. */
export async function personOfAccount(tx: OrgTx, who: { userId: string | null; email: string | null; subject?: string | null }): Promise<PersonRow | null> {
  const rows = await tx.named('directory.person_of')<RawPerson>`
    select ${personColumns(tx)} from org_directory_people p
    where p.org_id = ${tx.orgId} and (p.user_id is null or p.user_id = ${who.userId}::uuid)
      and (p.user_id = ${who.userId}::uuid or p.external_id = ${who.subject ?? null}::text or p.email = ${who.email}::citext or p.user_name = ${who.email}::citext)
    order by (p.user_id is not null) desc, (p.external_id is not distinct from ${who.subject ?? null}::text) desc, p.active desc, p.id limit 1`
  return rows[0] ? personOf(rows[0]) : null
}

/** True when the directory has switched off whoever has this account or address: they do not join by themselves. */
export async function isSwitchedOff(tx: OrgTx, who: { userId: string; email: string | null }): Promise<boolean> {
  const person = await personOfAccount(tx, who)
  return person !== null && !person.active
}

export async function countPeople(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('directory.people_count')<{ n: number }>`select count(*)::int as n from org_directory_people where org_id = ${tx.orgId}`
  return row?.n ?? 0
}

const value = (conditions: readonly Condition[], name: Condition['name']) => conditions.find((c) => c.name === name)?.value ?? null
/** Of two conditions on one attribute only the same value can hold, and an id that is none finds nobody. */
const impossible = (conditions: readonly Condition[]) =>
  conditions.some((c, i) => conditions.findIndex((d) => d.name === c.name) !== i) || conditions.some((c) => (c.name === 'id' || c.name === 'member') && !isId(c.value)) || conditions.some((c) => c.name === 'active' && !/^(?:true|false)$/i.test(c.value))

export async function findPeople(tx: OrgTx, conditions: readonly Condition[], page: { startIndex: number; count: number }): Promise<{ total: number; people: PersonRow[] }> {
  if (impossible(conditions)) return { total: 0, people: [] }
  const active = value(conditions, 'active')
  const where = tx.fragment`p.org_id = ${tx.orgId}
    and (${value(conditions, 'id')}::uuid is null or p.id = ${value(conditions, 'id')}::uuid)
    and (${value(conditions, 'externalId')}::text is null or p.external_id = ${value(conditions, 'externalId')}::text)
    and (${value(conditions, 'userName')}::citext is null or p.user_name = ${value(conditions, 'userName')}::citext)
    and (${value(conditions, 'email')}::citext is null or p.email = ${value(conditions, 'email')}::citext)
    and (${value(conditions, 'displayName')}::text is null or lower(p.display_name) = lower(${value(conditions, 'displayName')}::text))
    and (${active === null ? null : active.toLowerCase() === 'true'}::boolean is null or p.active = ${active === null ? null : active.toLowerCase() === 'true'}::boolean)`
  const [counted] = await tx.named('directory.people_total')<{ n: number }>`select count(*)::int as n from org_directory_people p where ${where}`
  const total = counted?.n ?? 0
  if (total === 0 || page.count === 0) return { total, people: [] }
  const rows = await tx.named('directory.people_page')<RawPerson>`
    select ${personColumns(tx)} from org_directory_people p where ${where} order by p.created_at, p.id limit ${page.count} offset ${page.startIndex - 1}`
  return { total, people: rows.map(personOf) }
}

// ---- groups ----

interface RawGroup {
  id: string
  external_id: string | null
  display_name: string
  created_at: Date
  updated_at: Date
}
const groupColumns = (tx: OrgTx) => tx.fragment`g.id::text as id, g.external_id, g.display_name::text as display_name, g.created_at, g.updated_at`
const groupOf = (r: RawGroup): StoredGroup => ({ id: r.id, externalId: r.external_id, displayName: r.display_name, createdAt: new Date(r.created_at), updatedAt: new Date(r.updated_at) })

export async function getGroup(tx: OrgTx, id: string, lock = false): Promise<StoredGroup | null> {
  if (!isId(id)) return null
  const rows = lock
    ? await tx.named('directory.group_lock')<RawGroup>`select ${groupColumns(tx)} from org_directory_groups g where g.org_id = ${tx.orgId} and g.id = ${id} for update`
    : await tx.named('directory.group')<RawGroup>`select ${groupColumns(tx)} from org_directory_groups g where g.org_id = ${tx.orgId} and g.id = ${id}`
  return rows[0] ? groupOf(rows[0]) : null
}

/** Null when a group of the organisation has this name already. */
export async function insertGroup(tx: OrgTx, g: { externalId: string | null; displayName: string }, at: Date): Promise<StoredGroup | null> {
  const rows = await tx.named('directory.group_insert')<RawGroup>`
    insert into org_directory_groups as g (id, org_id, external_id, display_name, created_at, updated_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${g.externalId}, ${g.displayName}, ${at}, ${at})
    on conflict (org_id, display_name) do nothing returning ${groupColumns(tx)}`
  return rows[0] ? groupOf(rows[0]) : null
}

export async function updateGroup(tx: OrgTx, id: string, g: { externalId: string | null; displayName: string }, at: Date): Promise<StoredGroup | null> {
  const rows = await tx.named('directory.group_update')<RawGroup>`
    update org_directory_groups g set external_id = ${g.externalId}, display_name = ${g.displayName}, updated_at = ${at}
    where g.org_id = ${tx.orgId} and g.id = ${id}
      and not exists (select 1 from org_directory_groups o where o.org_id = g.org_id and o.display_name = ${g.displayName}::citext and o.id <> g.id)
    returning ${groupColumns(tx)}`
  return rows[0] ? groupOf(rows[0]) : null
}

export async function deleteGroup(tx: OrgTx, id: string): Promise<void> {
  await tx.named('directory.group_delete')`delete from org_directory_groups where org_id = ${tx.orgId} and id = ${id}`
}

export async function countGroups(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('directory.groups_count')<{ n: number }>`select count(*)::int as n from org_directory_groups where org_id = ${tx.orgId}`
  return row?.n ?? 0
}

export async function findGroups(tx: OrgTx, conditions: readonly Condition[], page: { startIndex: number; count: number }): Promise<{ total: number; groups: StoredGroup[] }> {
  if (impossible(conditions)) return { total: 0, groups: [] }
  const where = tx.fragment`g.org_id = ${tx.orgId}
    and (${value(conditions, 'id')}::uuid is null or g.id = ${value(conditions, 'id')}::uuid)
    and (${value(conditions, 'externalId')}::text is null or g.external_id = ${value(conditions, 'externalId')}::text)
    and (${value(conditions, 'displayName')}::citext is null or g.display_name = ${value(conditions, 'displayName')}::citext)
    and (${value(conditions, 'member')}::uuid is null or exists (select 1 from org_directory_members m where m.org_id = g.org_id and m.group_id = g.id and m.person_id = ${value(conditions, 'member')}::uuid))`
  const [counted] = await tx.named('directory.groups_total')<{ n: number }>`select count(*)::int as n from org_directory_groups g where ${where}`
  const total = counted?.n ?? 0
  if (total === 0 || page.count === 0) return { total, groups: [] }
  const rows = await tx.named('directory.groups_page')<RawGroup>`
    select ${groupColumns(tx)} from org_directory_groups g where ${where} order by g.created_at, g.id limit ${page.count} offset ${page.startIndex - 1}`
  return { total, groups: rows.map(groupOf) }
}

/** Who is in these groups, by group. */
export async function membersOfGroups(tx: OrgTx, groupIds: readonly string[]): Promise<Map<string, Array<{ id: string; name: string }>>> {
  const out = new Map<string, Array<{ id: string; name: string }>>(groupIds.map((id) => [id, []]))
  if (groupIds.length === 0) return out
  const rows = await tx.named('directory.group_members')<{ group_id: string; id: string; name: string }>`
    select m.group_id::text as group_id, p.id::text as id, coalesce(p.display_name, p.user_name::text) as name
    from org_directory_members m join org_directory_people p on p.org_id = m.org_id and p.id = m.person_id
    where m.org_id = ${tx.orgId} and m.group_id = any(${uuids(groupIds)}::uuid[]) order by p.created_at, p.id`
  for (const r of rows) out.get(r.group_id)?.push({ id: r.id, name: r.name })
  return out
}

/** Puts people into a group; ids the directory never sent as people are left out. Returns who is new in it. */
export async function addMembers(tx: OrgTx, groupId: string, personIds: readonly string[]): Promise<string[]> {
  if (personIds.length === 0) return []
  const rows = await tx.named('directory.members_add')<{ id: string }>`
    insert into org_directory_members (org_id, group_id, person_id)
    select p.org_id, ${groupId}::uuid, p.id from org_directory_people p where p.org_id = ${tx.orgId} and p.id = any(${uuids(personIds)}::uuid[])
    on conflict do nothing returning person_id::text as id`
  return rows.map((r) => r.id)
}

/** Takes people out of a group: those named, or with `except` everybody else. Returns who was in it. */
export async function removeMembers(tx: OrgTx, groupId: string, who: { ids: readonly string[] } | { except: readonly string[] }): Promise<string[]> {
  const rows =
    'ids' in who
      ? await tx.named('directory.members_remove')<{ id: string }>`delete from org_directory_members where org_id = ${tx.orgId} and group_id = ${groupId} and person_id = any(${uuids(who.ids)}::uuid[]) returning person_id::text as id`
      : await tx.named('directory.members_keep')<{ id: string }>`delete from org_directory_members where org_id = ${tx.orgId} and group_id = ${groupId} and person_id <> all(${uuids(who.except)}::uuid[]) returning person_id::text as id`
  return rows.map((r) => r.id)
}

/** The names of the groups of a person, as a table of roles may name them: the name and the directory's own id. */
export async function groupNamesOf(tx: OrgTx, personId: string): Promise<string[]> {
  const rows = await tx.named('directory.groups_of')<{ name: string; external_id: string | null }>`
    select g.display_name::text as name, g.external_id from org_directory_members m join org_directory_groups g on g.org_id = m.org_id and g.id = m.group_id
    where m.org_id = ${tx.orgId} and m.person_id = ${personId}`
  return rows.flatMap((r) => (r.external_id ? [r.name, r.external_id] : [r.name]))
}

/** The accounts of these people of the directory, as far as they are known. */
export async function accountsOf(tx: OrgTx, personIds: readonly string[]): Promise<string[]> {
  const rows = await tx.named('directory.accounts')<{ id: string }>`select user_id::text as id from org_directory_people where org_id = ${tx.orgId} and id = any(${uuids(personIds)}::uuid[]) and user_id is not null`
  return rows.map((r) => r.id)
}

/** Every name a group of the directory goes by. */
export async function allGroupNames(tx: OrgTx): Promise<Set<string>> {
  const rows = await tx.named('directory.group_names')<{ name: string; external_id: string | null }>`select display_name::text as name, external_id from org_directory_groups where org_id = ${tx.orgId}`
  return new Set(rows.flatMap((r) => (r.external_id ? [r.name, r.external_id] : [r.name])))
}

export interface MemberWithGroups {
  userId: string
  role: OrgRole
  roleGroup: string | null
  groups: string[]
}

/** The members among these people of the directory (null: among all of them), with the groups they are in. */
export async function membersWithGroups(tx: OrgTx, personIds: readonly string[] | null): Promise<MemberWithGroups[]> {
  const ids = personIds === null ? null : uuids(personIds)
  return tx.named('directory.members_with_groups')<MemberWithGroups>`
    select m.user_id::text as "userId", m.role, m.role_group as "roleGroup",
      coalesce((select array_agg(n) from org_directory_members dm join org_directory_groups g on g.org_id = dm.org_id and g.id = dm.group_id
        cross join lateral (values (g.display_name::text), (g.external_id)) as names (n) where dm.org_id = p.org_id and dm.person_id = p.id and n is not null), '{}') as groups
    from org_directory_people p join memberships m on m.org_id = p.org_id and m.user_id = p.user_id
    where p.org_id = ${tx.orgId} and (${ids}::uuid[] is null or p.id = any(${ids}::uuid[])) order by m.user_id for update of m`
}

// ---- what the owners see ----

export type DirectoryState = (typeof DIRECTORY_STATES)[number]
export type DirectoryList = (typeof DIRECTORY_LISTS)[number]

export interface StandingRow {
  id: string
  userName: string
  email: string | null
  displayName: string | null
  state: DirectoryList
  role: OrgRole | null
  since: Date
}

/**
 * Each person with where they stand; a member the directory knows by address only counts too. The members are read once, and not looked for once for
 * each person: after a company of thousands has just handed in its directory, nobody in it has an account yet.
 */
const standing = (tx: OrgTx) => tx.fragment`
  with members as materialized (select m.user_id, m.role, u.primary_email from memberships m left join users u on u.id = m.user_id where m.org_id = ${tx.orgId}),
    addresses as (select distinct on (primary_email) primary_email, role from members where primary_email is not null)
  select p.id, p.user_name, p.email, p.display_name, p.active_at, x.role,
    case when x.role is not null then 'member' when not p.active then 'off' when p.kept_out then 'removed' else 'waiting' end as state
  from org_directory_people p
  left join members m on m.user_id = p.user_id
  left join addresses e on p.user_id is null and e.primary_email = p.email
  left join addresses n on p.user_id is null and n.primary_email = p.user_name
  cross join lateral (select coalesce(m.role, e.role, n.role) as role) x
  where p.org_id = ${tx.orgId}`

/** Members with an address at a confirmed domain whom the directory never sent, as `standing` has people. */
const unknown = (tx: OrgTx) => tx.fragment`
  select u.id, u.primary_email as user_name, u.primary_email as email, u.display_name, m.created_at as active_at, m.role, 'unknown' as state
  from memberships m join users u on u.id = m.user_id
  where m.org_id = ${tx.orgId}
    and exists (select 1 from org_domains d where d.org_id = m.org_id and d.state = 'verified' and d.domain = split_part(u.primary_email::text, '@', 2)::citext)
    and not exists (select 1 from org_directory_people p where p.org_id = ${tx.orgId} and p.user_id = m.user_id)
    and not exists (select 1 from org_directory_people p where p.org_id = ${tx.orgId} and p.email = u.primary_email)
    and not exists (select 1 from org_directory_people p where p.org_id = ${tx.orgId} and p.user_name = u.primary_email)`

export async function standings(tx: OrgTx): Promise<Record<DirectoryState, number>> {
  const out: Record<DirectoryState, number> = { member: 0, waiting: 0, off: 0, removed: 0 }
  for (const row of await tx.named('directory.standings')<{ state: DirectoryState; n: number }>`select state, count(*)::int as n from (${standing(tx)}) s group by state`) out[row.state] = row.n
  return out
}

/** By name, `limit + 1` rows from after `after` on. */
export async function listStandings(tx: OrgTx, q: { state: DirectoryList | null; search: string | null; after: string | null; limit: number }): Promise<StandingRow[]> {
  const like = q.search === null ? null : `%${q.search.replace(/[\\%_]/g, '\\$&')}%`
  const rows = await tx.named('directory.standings_page')<{ id: string; user_name: string; email: string | null; display_name: string | null; state: DirectoryList; role: OrgRole | null; active_at: Date }>`
    select id::text as id, user_name::text as user_name, email::text as email, display_name, state, role, active_at from (${q.state === 'unknown' ? unknown(tx) : standing(tx)}) s
    where (${q.state}::text is null or state = ${q.state}::text) and (${q.after}::citext is null or user_name > ${q.after}::citext)
      and (${like}::text is null or user_name::text ilike ${like}::text or email::text ilike ${like}::text or display_name ilike ${like}::text)
    order by user_name limit ${q.limit + 1}`
  return rows.map((r) => ({ id: r.id, userName: r.user_name, email: r.email, displayName: r.display_name, state: r.state, role: r.role, since: new Date(r.active_at) }))
}

export async function unknownMembers(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('directory.unknown_members')<{ n: number }>`select count(*)::int as n from (${unknown(tx)}) s`
  return row?.n ?? 0
}

export async function groupsWithCounts(tx: OrgTx, limit: number): Promise<Array<{ id: string; name: string; externalId: string | null; people: number }>> {
  return tx.named('directory.groups_shown')<{ id: string; name: string; externalId: string | null; people: number }>`
    select g.id::text as id, g.display_name::text as name, g.external_id as "externalId",
      (select count(*)::int from org_directory_members m where m.org_id = g.org_id and m.group_id = g.id) as people
    from org_directory_groups g where g.org_id = ${tx.orgId} order by g.display_name limit ${limit}`
}

/** Everything the directory sent; the memberships stay as they are. */
export async function forgetAll(tx: OrgTx): Promise<{ people: number; groups: number }> {
  const groups = await tx.named('directory.forget_groups')`delete from org_directory_groups where org_id = ${tx.orgId} returning id`
  const people = await tx.named('directory.forget_people')`delete from org_directory_people where org_id = ${tx.orgId} returning id`
  return { people: people.length, groups: groups.length }
}
