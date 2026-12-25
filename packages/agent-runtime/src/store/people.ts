/** Who may do what in an area, and the keys of programs (RTM-9). People and their sign-ins are of the whole Runtime: `admin.ts`. */
import { all, one, sqlOf, type AreaTx } from './internal.ts'

export const ROLES = ['builder', 'approver', 'operator', 'auditor', 'administrator'] as const
export type Role = (typeof ROLES)[number]
/** `group`: the settings give the role to a group of the sign-in service. `hand`: an administrator gave it. */
export type RoleSource = 'group' | 'hand'

export interface GivenRole {
  role: Role
  source: RoleSource
  givenBy: string | null
  givenAt: Date
}

export async function rolesOf(tx: AreaTx, personId: string): Promise<GivenRole[]> {
  return all(await sqlOf(tx)<GivenRole>`
    select r.role, r.source, r.given_by as "givenBy", r.given_at as "givenAt" from area_roles r join people p on p.id = r.person_id
    where r.area_id = ${tx.area} and r.person_id = ${personId} and p.deactivated_at is null order by r.role, r.source`)
}

/** Everybody who has a role in the area, by name. */
export async function listAreaPeople(tx: AreaTx, role?: Role): Promise<Array<{ id: string; name: string; email: string | null; lastSeenAt: Date | null; roles: Array<{ role: Role; source: RoleSource }> }>> {
  interface Raw {
    id: string
    name: string
    email: string | null
    lastSeenAt: Date | null
    roles: string
  }
  const rows = await sqlOf(tx)<Raw>`
    select p.id, p.name, p.email, p.last_seen_at as "lastSeenAt", jsonb_agg(jsonb_build_object('role', r.role, 'source', r.source) order by r.role, r.source)::text as roles
    from area_roles r join people p on p.id = r.person_id
    where r.area_id = ${tx.area} and p.deactivated_at is null
      and (${role ?? null}::text is null or exists (select 1 from area_roles x where x.area_id = ${tx.area} and x.person_id = p.id and x.role = ${role ?? null}))
    group by p.id order by lower(p.name), p.id`
  return rows.map((row) => ({ ...row, roles: JSON.parse(row.roles) as Array<{ role: Role; source: RoleSource }> }))
}

/** Gives a role by hand. False: the person has it by hand already. */
export async function giveRole(tx: AreaTx, input: { personId: string; role: Role; by: string; at: Date }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${tx.area}, ${input.personId}, ${input.role}, 'hand', ${input.by}, ${input.at})
    on conflict (area_id, person_id, role, source) do nothing returning role`
  return rows.length > 0
}

/**
 * Takes back a role that was given by hand. `last`: it is the area's last administrator, and nothing changed. Two administrators who
 * take the role from each other at the same moment wait for each other, so one of them stays.
 */
export async function takeRole(tx: AreaTx, input: { personId: string; role: Role }): Promise<'taken' | 'not_there' | 'last'> {
  const sql = sqlOf(tx)
  if (input.role === 'administrator') {
    await sql`select id from areas where id = ${tx.area} for no key update`
    const left = await sql`
      select 1 from area_roles r join people p on p.id = r.person_id
      where r.area_id = ${tx.area} and r.role = 'administrator' and p.deactivated_at is null and not (r.person_id = ${input.personId} and r.source = 'hand') limit 1`
    const has = await sql`select 1 from area_roles where area_id = ${tx.area} and person_id = ${input.personId} and role = 'administrator' and source = 'hand'`
    if (has.length > 0 && left.length === 0) return 'last'
  }
  const rows = await sql`delete from area_roles where area_id = ${tx.area} and person_id = ${input.personId} and role = ${input.role} and source = 'hand' returning role`
  return rows.length > 0 ? 'taken' : 'not_there'
}

export interface AccessKeyRow {
  id: string
  name: string
  /** The first characters of the key, to know it again. */
  start: string
  role: Role
  createdBy: string
  createdAt: Date
  endsAt: Date
  lastUsedAt: Date | null
  revokedAt: Date | null
  revokedBy: string | null
}

/** Keeps a new key by its hash. The key itself is never written. */
export async function addAccessKey(tx: AreaTx, key: { id: string; name: string; hash: string; start: string; role: Role; by: string; at: Date; endsAt: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into access_keys (area_id, id, name, key_hash, key_start, role, created_by, created_at, ends_at)
    values (${tx.area}, ${key.id}, ${key.name}, ${key.hash}, ${key.start}, ${key.role}, ${key.by}, ${key.at}, ${key.endsAt})`
}

export async function listAccessKeys(tx: AreaTx): Promise<AccessKeyRow[]> {
  return all(await sqlOf(tx)<AccessKeyRow>`
    select id, name, key_start as start, role, created_by as "createdBy", created_at as "createdAt", ends_at as "endsAt", last_used_at as "lastUsedAt", revoked_at as "revokedAt", revoked_by as "revokedBy"
    from access_keys where area_id = ${tx.area} order by created_at desc, id desc`)
}

/** Ends a key at once. Null: there is no such key, or it was revoked before. */
export async function revokeAccessKey(tx: AreaTx, keyId: string, end: { by: string; at: Date }): Promise<AccessKeyRow | null> {
  return one(
    await sqlOf(tx)<AccessKeyRow>`
      update access_keys set revoked_at = ${end.at}, revoked_by = ${end.by} where area_id = ${tx.area} and id = ${keyId} and revoked_at is null
      returning id, name, key_start as start, role, created_by as "createdBy", created_at as "createdAt", ends_at as "endsAt", last_used_at as "lastUsedAt", revoked_at as "revokedAt", revoked_by as "revokedBy"`,
  )
}
