/** Who may do what in an area, and the keys of programs (RTM-9). People and their sign-ins are of the whole Runtime: `admin.ts`. */
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { DoorGrant } from './door.ts'
import { sha256 } from './objects.ts'
import type { WorkerGrant } from './workers.ts'

export const ROLES = ['builder', 'approver', 'operator', 'auditor', 'administrator'] as const
export type Role = (typeof ROLES)[number]
/** What an access key can be. A worker (ADK-4) is no person, and its key can do nothing else. A caller (OPN-4) only asks the agents that name it, and `costs` (OBS-3) only reads what agents cost. */
export type KeyRole = Role | 'worker' | 'agent' | 'caller' | 'costs'
/** `group`: the settings give the role to a group of the sign-in service. `hand`: an administrator gave it. */
export type RoleSource = 'group' | 'hand'

export interface GivenRole {
  /** One of the five, or a role that packages name, such as `finance-lead`. */
  role: string
  source: RoleSource
  givenBy: string | null
  givenAt: Date
}

export async function rolesOf(tx: AreaTx, personId: string): Promise<GivenRole[]> {
  return all(await sqlOf(tx)<GivenRole>`
    select r.role, r.source, r.given_by as "givenBy", r.given_at as "givenAt" from area_roles r join people p on p.id = r.person_id
    where r.area_id = ${tx.area} and r.person_id = ${personId} and p.deactivated_at is null order by r.role, r.source`)
}

export interface AreaPerson {
  id: string
  name: string
  email: string | null
  lastSeenAt: Date | null
  roles: Array<{ role: string; source: RoleSource }>
}

export interface PeopleQuestion {
  /** Only those who have this role. */
  role?: string
  /** A part of the name or of the address, in any letters. */
  search?: string
  /** The id of the last one of the page before. */
  after?: string
  /** At most 1,000, and so many without it. */
  limit?: number
}

/** Everybody who has a role in the area, by name. */
export async function listAreaPeople(tx: AreaTx, { role, search, after, limit }: PeopleQuestion = {}): Promise<AreaPerson[]> {
  interface Raw {
    id: string
    name: string
    email: string | null
    lastSeenAt: Date | null
    roles: string
  }
  const part = partOf(tx)
  const wanted = [
    role === undefined ? part`` : part`and exists (select 1 from area_roles x where x.area_id = ${tx.area} and x.person_id = p.id and x.role = ${role})`,
    search === undefined ? part`` : part`and (strpos(lower(p.name), lower(${search})) > 0 or strpos(lower(p.email), lower(${search})) > 0)`,
    // the person stays in the table when they lose their roles, so the page after theirs stays the same
    after === undefined ? part`` : part`and (lower(p.name), p.id) > (select lower(name), id from people where id = ${after})`,
  ] as const
  const rows = await sqlOf(tx)<Raw>`
    select p.id, p.name, p.email, p.last_seen_at as "lastSeenAt", jsonb_agg(jsonb_build_object('role', r.role, 'source', r.source) order by r.role, r.source)::text as roles
    from area_roles r join people p on p.id = r.person_id
    where r.area_id = ${tx.area} and p.deactivated_at is null ${wanted[0]} ${wanted[1]} ${wanted[2]}
    group by p.id order by lower(p.name), p.id limit ${pageSize(limit, 1000, 1000)}`
  return rows.map((row) => ({ ...row, roles: JSON.parse(row.roles) as AreaPerson['roles'] }))
}

/** Gives a role by hand. False: the person has it by hand already. */
export async function giveRole(tx: AreaTx, input: { personId: string; role: string; by: string; at: Date }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${tx.area}, ${input.personId}, ${input.role}, 'hand', ${input.by}, ${input.at})
    on conflict (area_id, person_id, role, source) do nothing returning role`
  return rows.length > 0
}

/**
 * Takes back a role that was given by hand. `last`: it is the area's last administrator, and nothing changed. Two administrators who
 * take the role from each other at the same moment wait for each other, so one of them stays.
 */
export async function takeRole(tx: AreaTx, input: { personId: string; role: string }): Promise<'taken' | 'not_there' | 'last'> {
  const sql = sqlOf(tx)
  // for every role: `takeEveryRole` holds the area too before it takes them, and each writes into the record of the area at the end
  await sql`select id from areas where id = ${tx.area} for no key update`
  if (input.role === 'administrator') {
    const left = await sql`
      select 1 from area_roles r join people p on p.id = r.person_id
      where r.area_id = ${tx.area} and r.role = 'administrator' and p.deactivated_at is null and not (r.person_id = ${input.personId} and r.source = 'hand') limit 1`
    const has = await sql`select 1 from area_roles where area_id = ${tx.area} and person_id = ${input.personId} and role = 'administrator' and source = 'hand'`
    if (has.length > 0 && left.length === 0) return 'last'
  }
  const rows = await sql`delete from area_roles where area_id = ${tx.area} and person_id = ${input.personId} and role = ${input.role} and source = 'hand' returning role`
  return rows.length > 0 ? 'taken' : 'not_there'
}

/**
 * Somebody has left: takes every role of the area away, also those of the settings, which come back when the person signs in again and is
 * still in the group. `last`: nobody else is an administrator of the area, and nothing changed.
 */
export async function takeEveryRole(tx: AreaTx, personId: string): Promise<string[] | 'last'> {
  const sql = sqlOf(tx)
  // two administrators who say it about each other wait for each other, as in `takeRole`
  await sql`select id from areas where id = ${tx.area} for no key update`
  const others = await sql`
    select 1 from area_roles r join people p on p.id = r.person_id
    where r.area_id = ${tx.area} and r.role = 'administrator' and p.deactivated_at is null and r.person_id <> ${personId} limit 1`
  if (others.length === 0) return 'last'
  const rows = await sql<{ role: string }>`delete from area_roles where area_id = ${tx.area} and person_id = ${personId} returning role`
  return [...new Set(rows.map(({ role }) => role))].sort()
}

export interface AccessKeyRow {
  id: string
  name: string
  /** The first characters of the key, to know it again. */
  start: string
  role: KeyRole
  /** Only for the role `worker`. */
  worker: WorkerGrant | null
  /** Only for the role `agent`: the agent of another kit that comes with this key. */
  agent: DoorGrant | null
  /** Only for the role `caller`, and null for a key of ours: the name that the sign-in service of the company has for this program. It comes with a token of that service. */
  clientId: string | null
  createdBy: string
  /** Null when this person is not known here. */
  createdByName: string | null
  createdAt: Date
  endsAt: Date
  lastUsedAt: Date | null
  revokedAt: Date | null
  revokedBy: string | null
}

type RawKey = Omit<AccessKeyRow, 'worker' | 'agent'> & { worker: string | null; agent: string | null }
const toKey = (row: RawKey): AccessKeyRow => ({ ...row, worker: row.worker === null ? null : (JSON.parse(row.worker) as WorkerGrant), agent: row.agent === null ? null : (JSON.parse(row.agent) as DoorGrant) })

const keyColumns = (tx: AreaTx) => partOf(tx)`k.id, k.name, k.key_start as start, k.role, k.worker::text as worker, k.agent::text as agent, k.client_id as "clientId", k.created_by as "createdBy", p.name as "createdByName",
  k.created_at as "createdAt", k.ends_at as "endsAt", k.last_used_at as "lastUsedAt", k.revoked_at as "revokedAt", k.revoked_by as "revokedBy"`

/** Keeps a new key by its hash. The key itself is never written. */
export async function addAccessKey(tx: AreaTx, key: { id: string; name: string; hash: string; start: string; role: KeyRole; worker?: WorkerGrant | null; agent?: DoorGrant | null; clientId?: string | null; by: string; at: Date; endsAt: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into access_keys (area_id, id, name, key_hash, key_start, role, worker, agent, client_id, created_by, created_at, ends_at)
    values (${tx.area}, ${key.id}, ${key.name}, ${key.hash}, ${key.start}, ${key.role}, ${key.worker ? JSON.stringify(key.worker) : null}::text::jsonb, ${key.agent ? JSON.stringify(key.agent) : null}::text::jsonb, ${key.clientId ?? null}, ${key.by}, ${key.at}, ${key.endsAt})`
}

export interface KeysQuestion {
  /** A part of the name, in any letters, or the beginning of the key as the list shows it. */
  search?: string
  /** Only those that still work at this moment. */
  workingAt?: Date
  /** The last key of the page before. */
  before?: { createdAt: Date; id: string }
  /** At most 1,000, and so many without it. */
  limit?: number
}

/** The newest first, those that ended too. */
export async function listAccessKeys(tx: AreaTx, { search, workingAt, before, limit }: KeysQuestion = {}): Promise<AccessKeyRow[]> {
  const part = partOf(tx)
  const wanted = [
    search === undefined ? part`` : part`and (strpos(lower(k.name), lower(${search})) > 0 or k.key_start ^@ ${search})`,
    workingAt === undefined ? part`` : part`and k.revoked_at is null and k.ends_at > ${workingAt}`,
    before === undefined ? part`` : part`and (k.created_at, k.id) < (${before.createdAt}, ${before.id})`,
  ] as const
  return all(await sqlOf(tx)<RawKey>`
    select ${keyColumns(tx)}
    from access_keys k left join people p on p.id = k.created_by where k.area_id = ${tx.area} ${wanted[0]} ${wanted[1]} ${wanted[2]}
    order by k.created_at desc, k.id desc limit ${pageSize(limit, 1000, 1000)}`).map(toKey)
}

/** Those that end in this time and that something came with after `usedSince`, the first end first. */
export async function listEndingKeys(tx: AreaTx, { from, until, usedSince }: { from: Date; until: Date; usedSince: Date }): Promise<AccessKeyRow[]> {
  return all(await sqlOf(tx)<RawKey>`
    select ${keyColumns(tx)}
    from access_keys k left join people p on p.id = k.created_by
    where k.area_id = ${tx.area} and k.revoked_at is null and k.ends_at > ${from} and k.ends_at <= ${until} and k.last_used_at > ${usedSince}
    order by k.ends_at, k.id`).map(toKey)
}

/** One key, also when it has ended. */
export async function getAccessKey(tx: AreaTx, keyId: string): Promise<AccessKeyRow | null> {
  const row = one(await sqlOf(tx)<RawKey>`select ${keyColumns(tx)} from access_keys k left join people p on p.id = k.created_by where k.area_id = ${tx.area} and k.id = ${keyId}`)
  return row && toKey(row)
}

/** What stands in the place of the hash for a program that comes with a token of the sign-in service. No key has it, and nobody can add the same program twice. */
export const hashOfClient = (area: string, issuer: string, clientId: string): string => `client:${sha256(JSON.stringify([area, issuer, clientId]))}`

/** Whether a key or a program is here already. Of two who add the same one at once, the second waits here for the first. */
export async function isKeyThere(tx: AreaTx, hash: string): Promise<boolean> {
  const sql = sqlOf(tx)
  await sql`select pg_advisory_xact_lock(hashtextextended(${`access key ${hash}`}, 0))`
  return (await sql`select 1 from access_keys where area_id = ${tx.area} and key_hash = ${hash}`).length > 0
}

/** Makes room for the same program of the sign-in service, when its row has ended. */
export async function freeEndedClients(tx: AreaTx, hash: string, now: Date): Promise<void> {
  await sqlOf(tx)`update access_keys set key_hash = 'ended:' || id where area_id = ${tx.area} and key_hash = ${hash} and client_id is not null and (revoked_at is not null or ends_at <= ${now})`
}

/** Ends a key at once. Null: there is no such key, or it was revoked before. */
export async function revokeAccessKey(tx: AreaTx, keyId: string, end: { by: string; at: Date }): Promise<AccessKeyRow | null> {
  const row = one(
    await sqlOf(tx)<RawKey>`
      update access_keys set revoked_at = ${end.at}, revoked_by = ${end.by} where area_id = ${tx.area} and id = ${keyId} and revoked_at is null
      returning id, name, key_start as start, role, worker::text as worker, agent::text as agent, client_id as "clientId", created_by as "createdBy", (select p.name from people p where p.id = created_by) as "createdByName", created_at as "createdAt", ends_at as "endsAt", last_used_at as "lastUsedAt", revoked_at as "revokedAt", revoked_by as "revokedBy"`,
  )
  return row && toKey(row)
}

/** The roles that people have in the area, with how many have each. */
export async function countRoles(tx: AreaTx): Promise<Array<{ role: string; people: number }>> {
  return all(await sqlOf(tx)<{ role: string; people: number }>`
    select r.role, count(distinct r.person_id)::int as people from area_roles r join people p on p.id = r.person_id where r.area_id = ${tx.area} and p.deactivated_at is null group by r.role order by r.role`)
}
