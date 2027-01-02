/** Who may do what in an area, and the keys of programs (RTM-9). People and their sign-ins are of the whole Runtime: `admin.ts`. */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { isCalled } from './called.ts'
import type { DoorGrant } from './door.ts'
import type { GuardGrant } from './guard.ts'
import { sha256 } from './objects.ts'
import { byLetters } from './order.ts'
import type { ProgramGrant } from './program-grant.ts'
import type { KeyMemory } from './program-memory.ts'
import type { WorkerGrant } from './workers.ts'

export const ROLES = ['builder', 'approver', 'operator', 'auditor', 'administrator'] as const
export type Role = (typeof ROLES)[number]
/** What an access key can be. A worker (ADK-4) is no person, and its key can do nothing else. A caller (OPN-4) only asks the agents that name it, `costs` (OBS-3) only reads what agents cost, and `program` (TLK-3) does what one example needs with one workflow or agent. */
export type KeyRole = Role | 'worker' | 'agent' | 'caller' | 'costs' | 'memory' | 'guard' | 'program'
/** `group`: the settings give the role to a group of the sign-in service. `hand`: an administrator gave it. */
export type RoleSource = 'group' | 'hand'

export interface GivenRole {
  /** One of the five, or a role that packages name, such as `finance-lead`. */
  role: string
  source: RoleSource
  givenBy: string | null
  givenAt: Date
  /** What the administrator wrote who gave it. */
  reason: string | null
  /** Of a role of the settings: `group:<group>` of the sign-in service, or `email`. Null also when it was given before this was kept. */
  through: string | null
  /** Its last day, by the time zone of the area, such as `2027-08-13`. Null: until somebody takes it. */
  untilDay: string | null
}

/** A role that somebody has not any more. */
export type EndedRole = Omit<GivenRole, 'givenAt' | 'untilDay'> & { since: Date }

export async function rolesOf(tx: AreaTx, personId: string): Promise<GivenRole[]> {
  return all(await sqlOf(tx)<GivenRole>`
    select r.role, r.source, r.given_by as "givenBy", r.given_at as "givenAt", r.reason, r.through, r.until_day::text as "untilDay" from area_roles r join people p on p.id = r.person_id
    where r.area_id = ${tx.area} and r.person_id = ${personId} and p.deactivated_at is null order by r.role, r.source`)
}

export interface AreaPerson {
  id: string
  name: string
  /** The name, and behind it the address when somebody else has the same name: for a sentence with nothing else beside it. */
  shownName: string
  email: string | null
  /** Since when somebody else has this address, when this person was not here since then. No email goes to them from then on. */
  addressTakenAt: Date | null
  lastSeenAt: Date | null
  roles: Array<{ role: string; source: RoleSource; since: Date; givenBy: string | null; /** Null: this was no person, or nobody knows them here. */ givenByName: string | null; reason: string | null; through: string | null; /** Its last day. Null: until somebody takes it. */ untilDay: string | null }>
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
    shownName: string
    email: string | null
    addressTakenAt: Date | null
    lastSeenAt: Date | null
    roles: string
  }
  const part = partOf(tx)
  const wanted = [
    role === undefined ? part`` : part`and exists (select 1 from area_roles x where x.area_id = ${tx.area} and x.person_id = p.id and x.role = ${role})`,
    search === undefined ? part`` : part`and ${isCalled(tx, search)}`,
    // the person stays in the table when they lose their roles, so the page after theirs stays the same
    after === undefined ? part`` : part`and (${byLetters(tx, part`p.name`)}, p.id) > (select ${byLetters(tx, part`name`)}, id from people where id = ${after})`,
  ] as const
  const rows = await sqlOf(tx)<Raw>`
    with givers as materialized (select o.id, shown_name(o) as name from people o where o.id in (select g.given_by from area_roles g where g.area_id = ${tx.area}))
    select p.id, p.name, shown_name(p) as "shownName", p.email, address_taken_at(p) as "addressTakenAt", p.last_seen_at as "lastSeenAt", jsonb_agg(jsonb_build_object('role', r.role, 'source', r.source, 'since', r.given_at, 'givenBy', r.given_by, 'givenByName', b.name, 'reason', r.reason, 'through', r.through, 'untilDay', r.until_day) order by r.role, r.source)::text as roles
    from area_roles r join people p on p.id = r.person_id left join givers b on b.id = r.given_by
    where r.area_id = ${tx.area} and p.deactivated_at is null ${wanted[0]} ${wanted[1]} ${wanted[2]}
    group by p.id order by ${byLetters(tx, part`p.name`)}, p.id limit ${pageSize(limit, 1000, 1000)}`
  return rows.map((row) => ({ ...row, roles: (JSON.parse(row.roles) as Array<Omit<AreaPerson['roles'][number], 'since'> & { since: string }>).map((role) => ({ ...role, since: new Date(role.since) })) }))
}

/**
 * Whose addresses are of the company itself: of everybody with a role in the area the domain, as `@acme.test`, and those of `addresses` that are of one of them,
 * each once and in small letters.
 */
export async function whoIsOurs(tx: AreaTx, addresses: readonly string[]): Promise<string[]> {
  const rows = await sqlOf(tx)<{ is: string }>`
    select distinct case when wanted.address is null then '@' || split_part(lower(p.email), '@', 2) else wanted.address end as is
    from area_roles r join people p on p.id = r.person_id left join jsonb_array_elements_text(${JSON.stringify(addresses)}::text::jsonb) wanted (address) on wanted.address = lower(p.email)
    where r.area_id = ${tx.area} and p.deactivated_at is null and p.email is not null`
  return all(rows).map((row) => row.is)
}

/**
 * Gives a role by hand, until a day or until somebody takes it. Who has it already keeps it with the other end (`other_end`), or nothing changes (`same`). `last`:
 * this is the last administrator who stays, and a day would leave the area without one.
 */
export async function giveRole(
  tx: AreaTx,
  input: { personId: string; role: string; by: string; at: Date; reason?: string | null; /** The last day, by the time zone of the area. */ untilDay?: string | null },
): Promise<'new' | 'other_end' | 'same' | 'last'> {
  const sql = sqlOf(tx)
  const untilDay = input.untilDay ?? null
  if (untilDay !== null && input.role === 'administrator') {
    await sql`select id from areas where id = ${tx.area} for no key update`
    const stays = await sql`select 1 from area_roles where area_id = ${tx.area} and person_id = ${input.personId} and role = 'administrator' and source = 'hand' and until_day is null`
    if (stays.length > 0 && !(await hasOtherAdministrator(tx, input.personId))) return 'last'
  }
  const rows = await sql<{ isNew: boolean }>`
    insert into area_roles (area_id, person_id, role, source, given_by, given_at, reason, until_day)
    values (${tx.area}, ${input.personId}, ${input.role}, 'hand', ${input.by}, ${input.at}, ${input.reason ?? null}, ${untilDay}::text::date)
    on conflict (area_id, person_id, role, source) do update set until_day = excluded.until_day where area_roles.until_day is distinct from excluded.until_day
    returning xmax = 0 as "isNew"`
  const changed = one(rows)
  return changed === null ? 'same' : changed.isNew ? 'new' : 'other_end'
}

/** Somebody is an administrator of the area beside what was given to this person by hand, and stays one. */
async function hasOtherAdministrator(tx: AreaTx, personId: string, { alsoForSomeDays = false } = {}): Promise<boolean> {
  return (await sqlOf(tx)`
    select 1 from area_roles r join people p on p.id = r.person_id
    where r.area_id = ${tx.area} and r.role = 'administrator' and p.deactivated_at is null and not (r.person_id = ${personId} and r.source = 'hand')
      and (r.until_day is null or ${alsoForSomeDays}) limit 1`).length > 0
}

/**
 * Takes back a role that was given by hand. `last`: it is the area's last administrator, or the last one who stays, and nothing changed. Two administrators who
 * take the role from each other at the same moment wait for each other, so one of them stays.
 */
export async function takeRole(tx: AreaTx, input: { personId: string; role: string }): Promise<EndedRole | 'not_there' | 'last'> {
  const sql = sqlOf(tx)
  // for every role: `takeEveryRole` holds the area too before it takes them, and each writes into the record of the area at the end
  await sql`select id from areas where id = ${tx.area} for no key update`
  if (input.role === 'administrator') {
    const has = one(await sql<{ ends: boolean }>`
      select until_day is not null as ends from area_roles where area_id = ${tx.area} and person_id = ${input.personId} and role = 'administrator' and source = 'hand'`)
    if (has && !(await hasOtherAdministrator(tx, input.personId, { alsoForSomeDays: has.ends }))) return 'last'
  }
  const rows = await sql<EndedRole>`
    delete from area_roles where area_id = ${tx.area} and person_id = ${input.personId} and role = ${input.role} and source = 'hand'
    returning role, source, given_by as "givenBy", given_at as since, reason, through`
  return one(rows) ?? 'not_there'
}

/** After a restore: takes a role wherever it comes from, as somebody has taken it since the copy was made. `last`: nobody else is an administrator of the area who stays. */
export async function takeRoleOf(tx: AreaTx, input: { personId: string; role: string; source: string }): Promise<EndedRole | 'not_there' | 'last'> {
  const sql = sqlOf(tx)
  await sql`select id from areas where id = ${tx.area} for no key update`
  if (input.role === 'administrator') {
    const others = await sql`
      select 1 from area_roles r join people p on p.id = r.person_id
      where r.area_id = ${tx.area} and r.role = 'administrator' and p.deactivated_at is null and not (r.person_id = ${input.personId} and r.source = ${input.source}) and r.until_day is null limit 1`
    if (others.length === 0) return 'last'
  }
  const rows = await sql<EndedRole>`
    delete from area_roles where area_id = ${tx.area} and person_id = ${input.personId} and role = ${input.role} and source = ${input.source}
    returning role, source, given_by as "givenBy", given_at as since, reason, through`
  return one(rows) ?? 'not_there'
}

/**
 * Somebody has left: takes every role of the area away, also those of the settings, which come back when the person signs in again and is
 * still in the group. `last`: nobody else is an administrator of the area, or only for some days, and nothing changed.
 */
export async function takeEveryRole(tx: AreaTx, personId: string): Promise<EndedRole[] | 'last'> {
  const sql = sqlOf(tx)
  // two administrators who say it about each other wait for each other, as in `takeRole`
  await sql`select id from areas where id = ${tx.area} for no key update`
  const others = await sql`
    select 1 from area_roles r join people p on p.id = r.person_id
    where r.area_id = ${tx.area} and r.role = 'administrator' and p.deactivated_at is null and r.person_id <> ${personId} and r.until_day is null limit 1`
  if (others.length === 0) return 'last'
  await sql`delete from absences where area_id = ${tx.area} and person_id = ${personId}`
  const rows = await sql<EndedRole>`delete from area_roles where area_id = ${tx.area} and person_id = ${personId} returning role, source, given_by as "givenBy", given_at as since, reason, through`
  return all(rows).sort((a, b) => (a.role + a.source < b.role + b.source ? -1 : 1))
}

/** Somebody of whom an administrator has said that they have left, and who has got no role in the area since. */
export interface Leaver {
  personId: string
  name: string
  shownName: string
  email: string | null
  leftAt: Date
  saidBy: string | null
  saidByName: string | null
  /** When they were here for the last time, if that was later: then their account at the sign-in service is still open. */
  seenSince: Date | null
  /** The place of what was said in the record of the area, for the page after this one. */
  number: number
}

/** Who has left, the last one first. */
export async function listLeavers(tx: AreaTx, { personId, search, before, limit }: { personId?: string; /** A part of the name or of the address, in any letters. */ search?: string; before?: number; limit?: number } = {}): Promise<Leaver[]> {
  const part = partOf(tx)
  return all(await sqlOf(tx)<Leaver>`
    with last as (
      select distinct on (e.details ->> 'person') e.details ->> 'person' as person, e.number, e.at, e.actor_id, e.details ->> 'hasLeft' = 'true' as has_left from area_events e
      where e.area_id = ${tx.area} and e.type in ('role.given', 'role.taken') ${personId === undefined ? part`` : part`and e.details ->> 'person' = ${personId}`} order by e.details ->> 'person', e.number desc
    )
    select l.person as "personId", p.name, shown_name(p) as "shownName", p.email, l.at as "leftAt", l.actor_id as "saidBy", shown_name(b) as "saidByName", l.number,
      case when p.last_seen_at > l.at then p.last_seen_at end as "seenSince"
    from last l join people p on p.id = l.person left join people b on b.id = l.actor_id
    where l.has_left and not exists (select from area_events e where e.area_id = ${tx.area} and e.type = 'person.back' and e.details ->> 'person' = l.person and e.number > l.number)
      ${search === undefined ? part`` : part`and ${isCalled(tx, search)}`}
      ${before === undefined ? part`` : part`and l.number < ${before}`}
    order by l.number desc limit ${pageSize(limit, 501)}`)
}

/** Whether this person has left, for whoever says now that they are back: of two who say it at the same moment, one does. */
export async function holdLeaver(tx: AreaTx, personId: string): Promise<boolean> {
  await sqlOf(tx)`select id from areas where id = ${tx.area} for no key update`
  return (await listLeavers(tx, { personId })).length > 0
}

/**
 * Why somebody has a role no more. `taken`: an administrator took it. `left`: one said that the person has left. `settings`: the settings or the group do not
 * give it any more. `away`: the person was not here for so long that nobody knows their groups. `closed`: the sign-in service has closed the account.
 * `over`: it was given until a day, and that day is over.
 */
export const ROLE_ENDS = ['taken', 'left', 'settings', 'away', 'closed', 'over'] as const
export type RoleEnd = (typeof ROLE_ENDS)[number]

/** From when until when somebody had a role. */
export interface RoleTime {
  /** Its place in the list, for the page after this one. */
  key: string
  personId: string
  /** Null: this person is not known here any more. */
  personName: string | null
  personEmail: string | null
  role: string
  source: RoleSource
  through: string | null
  /** Null: it was given before the record had it. */
  since: Date | null
  givenBy: string | null
  givenByName: string | null
  reason: string | null
  /** Null: they have it now. */
  until: Date | null
  /** Of a role that was given until a day, its last one. */
  untilDay: string | null
  takenBy: string | null
  takenByName: string | null
  takenReason: string | null
  end: RoleEnd | null
}

export interface RoleTimesQuestion {
  personId?: string
  role?: string
  /** A part of the name or of the address, in any letters. */
  search?: string
  /** Only those that somebody had at any moment of this time. */
  during?: { from: Date; to: Date }
  /** `key` of the last one of the page before, and when it changed last. */
  after?: { at: Date; key: string }
  limit?: number
}

/** When a role changed last: it was given, or it ended. */
export const changedAt = ({ since, until }: Pick<RoleTime, 'since' | 'until'>): Date | null => until ?? since

/**
 * Who had which role from when until when, what changed last first. Those of today are in `area_roles`, and those that ended in the record of the area, which
 * nobody can change. A `role.taken` of before says nothing about its beginning: that is the last `role.given` before it.
 */
export async function listRoleTimes(tx: AreaTx, { personId, role, search, during, after, limit }: RoleTimesQuestion = {}): Promise<RoleTime[]> {
  const part = partOf(tx)
  const wanted = [
    personId === undefined ? part`` : part`and t.person = ${personId}`,
    role === undefined ? part`` : part`and t.role = ${role}`,
    search === undefined ? part`` : part`and ${isCalled(tx, search)}`,
    during === undefined ? part`` : part`and (t.since is null or t.since < ${during.to}) and (coalesce(t.until, p.deactivated_at) is null or coalesce(t.until, p.deactivated_at) > ${during.from})`,
    after === undefined ? part`` : part`and (coalesce(t.until, p.deactivated_at, t.since), t.key) < (${after.at}::timestamptz, ${after.key}::text)`,
  ] as const
  return all(await sqlOf(tx)<RoleTime>`
    with old as materialized (
      select e.number, e.details ->> 'person' as person, e.details ->> 'role' as role from area_events e
      where e.area_id = ${tx.area} and e.type = 'role.taken' and not e.details ? 'since' ${personId === undefined ? part`` : part`and e.details ->> 'person' = ${personId}`}
    ), given as (
      -- looked for once for all of them, because no index finds in the record what was said of one person
      select distinct on (o.number) o.number, g.at, g.actor_id, g.details from old o join area_events g
        on g.area_id = ${tx.area} and g.type = 'role.given' and g.details ->> 'person' = o.person and g.details ->> 'role' = o.role and g.number < o.number
      order by o.number, g.number desc
    ), t as (
      select 'now:' || r.person_id || ':' || r.role || ':' || r.source as key, r.person_id as person, r.role, r.source, r.through, r.given_at as since, r.given_by, r.reason, null::timestamptz as until, null::text as taken_by, null::text as taken_reason, null::text as "end", r.until_day::text as until_day
      from area_roles r where r.area_id = ${tx.area}
      union all
      -- as long as the longest number, so that of several changes at one moment the last one comes first, also the tenth after the ninth
      select 'was:' || lpad(e.number::text, 19, '0'), e.details ->> 'person', e.details ->> 'role', coalesce(e.details ->> 'source', 'hand'), e.details ->> 'through', coalesce((e.details ->> 'since')::timestamptz, g.at), coalesce(e.details ->> 'givenBy', g.actor_id),
        coalesce(e.details ->> 'givenReason', g.details ->> 'reason'), e.at, e.actor_id, e.details ->> 'reason', case when e.details ->> 'hasLeft' = 'true' then 'left' when e.details ->> 'away' = 'true' then 'away' when e.details ->> 'isOver' = 'true' then 'over' when e.actor_kind = 'system' then 'settings' else 'taken' end, e.details ->> 'untilDay'
      from area_events e left join given g on g.number = e.number
      where e.area_id = ${tx.area} and e.type = 'role.taken' and e.type in ('role.given', 'role.taken')
    )
    select t.key, t.person as "personId", p.name as "personName", p.email as "personEmail", t.role, t.source, t.through, t.since, t.given_by as "givenBy", shown_name(b) as "givenByName", t.reason,
      coalesce(t.until, p.deactivated_at) as until, t.taken_by as "takenBy", shown_name(x) as "takenByName", t.taken_reason as "takenReason", case when t.until is null and p.deactivated_at is not null then 'closed' else t."end" end as "end", t.until_day as "untilDay"
    from t left join people p on p.id = t.person left join people b on b.id = t.given_by left join people x on x.id = t.taken_by
    where true ${wanted[0]} ${wanted[1]} ${wanted[2]} ${wanted[3]} ${wanted[4]}
    order by coalesce(t.until, p.deactivated_at, t.since) desc, t.key desc limit ${pageSize(limit, 1000)}`)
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
  /** Only for the role `memory`: about which kinds of owners its program reads and writes what agents remember. */
  memory: KeyMemory | null
  /** Only for the role `guard`: a program with a model of its own that asks before and after. */
  guard: GuardGrant | null
  /** Only for the role `program`: what one example needs, of one workflow or one agent. */
  program: ProgramGrant | null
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

type RawKey = Omit<AccessKeyRow, 'worker' | 'agent' | 'memory' | 'guard' | 'program'> & { worker: string | null; agent: string | null; memory: string | null; guard: string | null; program: string | null }
const toKey = (row: RawKey): AccessKeyRow => ({ ...row, worker: row.worker === null ? null : (JSON.parse(row.worker) as WorkerGrant), agent: row.agent === null ? null : (JSON.parse(row.agent) as DoorGrant), memory: row.memory === null ? null : (JSON.parse(row.memory) as KeyMemory), guard: row.guard === null ? null : (JSON.parse(row.guard) as GuardGrant), program: row.program === null ? null : (JSON.parse(row.program) as ProgramGrant) })

const keyColumns = (tx: AreaTx) => partOf(tx)`k.id, k.name, k.key_start as start, k.role, k.worker::text as worker, k.agent::text as agent, k.memory::text as memory, k.guard::text as guard, k.program::text as program, k.client_id as "clientId", k.created_by as "createdBy", shown_name(p) as "createdByName",
  k.created_at as "createdAt", k.ends_at as "endsAt", k.last_used_at as "lastUsedAt", k.revoked_at as "revokedAt", k.revoked_by as "revokedBy"`

/** Keeps a new key by its hash. The key itself is never written. */
export async function addAccessKey(tx: AreaTx, key: { id: string; name: string; hash: string; start: string; role: KeyRole; worker?: WorkerGrant | null; agent?: DoorGrant | null; memory?: KeyMemory | null; guard?: GuardGrant | null; program?: ProgramGrant | null; clientId?: string | null; by: string; at: Date; endsAt: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into access_keys (area_id, id, name, key_hash, key_start, role, worker, agent, memory, guard, program, client_id, created_by, created_at, ends_at)
    values (${tx.area}, ${key.id}, ${key.name}, ${key.hash}, ${key.start}, ${key.role}, ${key.worker ? JSON.stringify(key.worker) : null}::text::jsonb, ${key.agent ? JSON.stringify(key.agent) : null}::text::jsonb, ${key.memory ? JSON.stringify(key.memory) : null}::text::jsonb, ${key.guard ? JSON.stringify(key.guard) : null}::text::jsonb, ${key.program ? JSON.stringify(key.program) : null}::text::jsonb, ${key.clientId ?? null}, ${key.by}, ${key.at}, ${key.endsAt})`
}

export interface KeysQuestion {
  /** A part of the name, in any letters, or the beginning of the key as the list shows it. */
  search?: string
  /** Only those that still work at this moment. */
  workingAt?: Date
  role?: AccessKeyRow['role']
  /** The last key of the page before. */
  before?: { createdAt: Date; id: string }
  /** At most 1,000, and so many without it. */
  limit?: number
}

/** The newest first, those that ended too. */
export async function listAccessKeys(tx: AreaTx, { search, workingAt, role, before, limit }: KeysQuestion = {}): Promise<AccessKeyRow[]> {
  const part = partOf(tx)
  const wanted = [
    search === undefined ? part`` : part`and (k.name ~ ${lookedForIn(search)} or k.key_start ^@ ${search})`,
    workingAt === undefined ? part`` : part`and k.revoked_at is null and k.ends_at > ${workingAt}`,
    before === undefined ? part`` : part`and (k.created_at, k.id) < (${before.createdAt}, ${before.id})`,
    role === undefined ? part`` : part`and k.role = ${role}`,
  ] as const
  return all(await sqlOf(tx)<RawKey>`
    select ${keyColumns(tx)}
    from access_keys k left join people p on p.id = k.created_by where k.area_id = ${tx.area} ${wanted[0]} ${wanted[1]} ${wanted[2]} ${wanted[3]}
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
      returning id, name, key_start as start, role, worker::text as worker, agent::text as agent, memory::text as memory, guard::text as guard, program::text as program, client_id as "clientId", created_by as "createdBy", (select p.name from people p where p.id = created_by) as "createdByName", created_at as "createdAt", ends_at as "endsAt", last_used_at as "lastUsedAt", revoked_at as "revokedAt", revoked_by as "revokedBy"`,
  )
  return row && toKey(row)
}

/** The roles that people have in the area, with how many have each. */
export async function countRoles(tx: AreaTx): Promise<Array<{ role: string; people: number }>> {
  return all(await sqlOf(tx)<{ role: string; people: number }>`
    select r.role, count(distinct r.person_id)::int as people from area_roles r join people p on p.id = r.person_id where r.area_id = ${tx.area} and p.deactivated_at is null group by r.role order by r.role`)
}

/** The roles that somebody else has in the area. Where a second person has to agree, nobody can when their role is not among them. */
export async function rolesOfOthers(tx: AreaTx, personId: string): Promise<string[]> {
  const rows = await sqlOf(tx)<{ role: string }>`
    select distinct r.role from area_roles r join people p on p.id = r.person_id where r.area_id = ${tx.area} and p.deactivated_at is null and r.person_id <> ${personId} order by r.role`
  return rows.map(({ role }) => role)
}
