/**
 * MCH-12 (#2337): the rows of the systems that relays offer: what each one is, for whom it is open, the connections that are open now, and
 * who used which one how much. What is open for a workspace is worked out here and nowhere else (`systemsFor`).
 */
import { createHash } from 'node:crypto'
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { NetworkSystem, OpenFor, RelaySystem, RelaySystemKind } from '@nexgile/platform-client'
import { NETWORK_LIMITS } from '@nexgile/platform-client'
import { isOwnerRow, memberMay } from '../../authz/own-roles.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { like } from '../../specs/demands/store.ts'
import { oneLine } from '../../knowledge/sync-rules.ts'
import { ruleSetsOn } from '../../modules/rule-sets/switch.ts'
import { worksInWorkspaceRow } from '../../modules/runners/access.ts'
import { digestOf, SYSTEM_LIMITS, SYSTEMS_CHANNEL } from './rules.ts'

// ── what a relay offers ──────────────────────────────────────────────────────

/** Whether something is another one now that a workspace has to hear of. */
export async function storeOffer(tx: OrgTx, relayId: string, systems: readonly RelaySystem[], at: Date): Promise<{ changed: boolean; closed: string[] }> {
  // the first of two that are named alike; the relay's own check refuses such a file
  const all = [...new Map([...systems].reverse().map((s) => [s.ref, s])).values()].reverse()
  const given = all.map((s, place) => ({
    id: Bun.randomUUIDv7(), ref: s.ref, place, kind: s.kind, name: oneLine(s.name, 200) || s.ref, address: s.address, hosts: s.hosts, port: s.port,
    reads_only: s.reads, is_limited: s.limited, signs_in: s.signsIn, problem: s.problem, digest: digestOf(s),
  }))
  const rows = await tx.named('systems.offer')<{ changed: boolean; closedId: string | null }>`
    with given as (
      select * from jsonb_to_recordset(${JSON.stringify(given)}::text::jsonb) as g(id uuid, ref text, place int, kind text, name text, address text, hosts text[], port int, reads_only boolean, is_limited boolean, signs_in boolean, problem text, digest text)
    ), before as (select id, ref, digest, gone_at, open_for, opened_as from relay_systems where org_id = ${tx.orgId} and relay_id = ${relayId})
    insert into relay_systems as s (id, org_id, relay_id, ref, place, kind, name, address, hosts, port, reads_only, is_limited, signs_in, problem, digest)
    select g.id, ${tx.orgId}, ${relayId}, g.ref, g.place, g.kind, g.name, g.address, g.hosts, g.port, g.reads_only, g.is_limited, g.signs_in, g.problem, g.digest from given g
    on conflict (org_id, relay_id, ref) do update set place = excluded.place, kind = excluded.kind, name = excluded.name, address = excluded.address, hosts = excluded.hosts, port = excluded.port,
      reads_only = excluded.reads_only, is_limited = excluded.is_limited, signs_in = excluded.signs_in, problem = excluded.problem, digest = excluded.digest, gone_at = null,
      version = s.version + case when s.digest <> excluded.digest or s.gone_at is not null then 1 else 0 end
    where (s.place, s.kind, s.name, s.address, s.hosts, s.port, s.reads_only, s.is_limited, s.signs_in, s.problem, s.digest) is distinct from
      (excluded.place, excluded.kind, excluded.name, excluded.address, excluded.hosts, excluded.port, excluded.reads_only, excluded.is_limited, excluded.signs_in, excluded.problem, excluded.digest) or s.gone_at is not null
    returning true as changed, (select b.id from before b where b.id = s.id and b.gone_at is null and b.open_for <> 'nobody' and b.opened_as = b.digest and b.digest <> s.digest) as "closedId"`
  const refs = textArray(all.map((s) => s.ref))
  // one that nobody chose anything for leaves nothing behind
  const dropped = await tx.named('systems.dropped')`
    delete from relay_systems s where org_id = ${tx.orgId} and relay_id = ${relayId} and open_for = 'nobody' and not (ref = any(${refs}::text[]))
      and not exists (select 1 from data_connections c where c.org_id = s.org_id and c.relay_system_id = s.id) returning 1`
  const gone = await tx.named('systems.gone')<{ id: string }>`
    update relay_systems set gone_at = ${at}, version = version + 1 where org_id = ${tx.orgId} and relay_id = ${relayId} and gone_at is null and not (ref = any(${refs}::text[])) returning id`
  return { changed: rows.length + dropped.length + gone.length > 0, closed: [...rows.flatMap((r) => (r.closedId ? [r.closedId] : [])), ...gone.map((g) => g.id)] }
}

// ── what is open for a workspace ─────────────────────────────────────────────

export interface SystemFor {
  id: string
  ref: string
  kind: RelaySystemKind
  name: string
  hosts: string[]
  port: number
  /** The relay signs in there by itself, and answers with a certificate of its own authority. */
  signsIn: boolean
  /** What it is now (`digestOf`). */
  digest: string
  isOpen: boolean
  relayId: string
  relayName: string
  relayConnectionId: string
  authority: string | null
  publicKey: string | null
  version: string | null
  lastSeenAt: Date | null
}

/**
 * The workspace has the set of rules that `o` names, itself or through a repository that it works in, as rule-sets/collect.ts says it of a workspace (`here`). A set of a
 * group, a task, an automation or a door is for some of the work in a workspace, and a system is open for all of it or for none: such a place opens nothing.
 */
const hasSetOf = (tx: OrgTx, workspace: SqlFragment): SqlFragment =>
  !ruleSetsOn(tx.orgId)
    ? tx.fragment`false`
    : tx.fragment`exists (select 1 from org_rule_set_places p where p.org_id = o.org_id and p.set_id = o.rule_set_id and p.task is null and (p.workspace_id = ${workspace}
      or exists (select 1 from workspace_repositories wr where wr.org_id = p.org_id and wr.repository_id = p.repository_id and wr.workspace_id = ${workspace} and not wr.reading)))`

/**
 * Whether `s` is open for the workspace: somebody opened it as it is now, for all, for this one, for a repository that it works in, or for a set of rules that it has.
 * Several connections can list one repository, so it is known by its address.
 */
const isOpenFor = (tx: OrgTx, workspace: SqlFragment): SqlFragment => tx.fragment`(s.gone_at is null and s.open_for <> 'nobody' and s.opened_as = s.digest and (s.open_for = 'all' or exists (
  select 1 from relay_system_openings o where o.org_id = s.org_id and o.system_id = s.id and (o.workspace_id = ${workspace} or exists (
    select 1 from repositories ro join repositories re on re.org_id = ro.org_id and re.removed_at is null and re.clone_url = ro.clone_url
      join workspace_repositories wr on wr.org_id = re.org_id and wr.repository_id = re.id
    where ro.org_id = o.org_id and ro.id = o.repository_id and ro.removed_at is null and wr.workspace_id = ${workspace} and not wr.reading) or ${hasSetOf(tx, workspace)}))))`

/** `d` is a database that a chat can ask (WIS-4). Whoever connected it chose the system as it was then, and it is open for this database as long as it is that one. */
const isOpenForDatabase = (tx: OrgTx): SqlFragment => tx.fragment`(s.gone_at is null and s.id = d.relay_system_id and s.digest = d.relay_digest and not d.is_paused)`

const columnsFor = (tx: OrgTx): SqlFragment => tx.fragment`
  s.id, s.ref, s.kind, s.name, s.hosts, s.port, s.signs_in as "signsIn", s.digest,
  r.id as "relayId", c.name as "relayName", c.id as "relayConnectionId", r.systems_authority as authority, r.public_key as "publicKey", r.version, r.last_seen_at as "lastSeenAt"`
const withRelays = (tx: OrgTx): SqlFragment => tx.fragment`
  relay_systems s join relays r on r.org_id = s.org_id and r.id = s.relay_id join knowledge_connections c on c.org_id = r.org_id and c.id = r.connection_id`

/** What all relays of the organisation offer, and what of it is open for this workspace. The relay that was added first comes first. */
export const systemsFor = (tx: OrgTx, workspaceId: string): Promise<SystemFor[]> =>
  tx.named('systems.for_workspace')<SystemFor>`
    select ${columnsFor(tx)}, ${isOpenFor(tx, tx.fragment`${workspaceId}::uuid`)} as "isOpen" from ${withRelays(tx)}
    where s.org_id = ${tx.orgId} and s.gone_at is null order by r.created_at, r.id, s.place`

/** The one that the database is behind, as it is now. Null: its relay does not offer it any more. */
export async function systemOfDatabase(tx: OrgTx, dataConnectionId: string): Promise<SystemFor | null> {
  const [row] = await tx.named('systems.for_database')<SystemFor>`
    select ${columnsFor(tx)}, ${isOpenForDatabase(tx)} as "isOpen" from ${withRelays(tx)} join data_connections d on d.org_id = s.org_id and d.relay_system_id = s.id
    where s.org_id = ${tx.orgId} and d.id = ${dataConnectionId} and s.gone_at is null`
  return row ? { ...row } : null
}
/** One that a relay offers now, for whoever connects a database. */
export async function systemOffered(tx: OrgTx, systemId: string): Promise<SystemFor | null> {
  const [row] = await tx.named('systems.offered_one')<SystemFor>`select ${columnsFor(tx)}, true as "isOpen" from ${withRelays(tx)} where s.org_id = ${tx.orgId} and s.id = ${systemId} and s.gone_at is null`
  return row ? { ...row } : null
}

/** Up to two people who can open a system; null: it is somebody's own space. */
export async function whoOpens(tx: OrgTx): Promise<string[] | null> {
  const [org] = await tx.named('systems.space')<{ personal: boolean }>`select personal from organizations where id = ${tx.orgId}`
  if (org?.personal) return null
  const rows = await tx.named('systems.who_opens')<{ name: string }>`
    select u.display_name as name from memberships m join users u on u.id = m.user_id
    where m.org_id = ${tx.orgId} and ${memberMay(tx, 'org.update')} and u.deleted_at is null and u.display_name is not null order by ${isOwnerRow(tx)} desc, m.created_at, m.user_id limit 2`
  return rows.map((r) => oneLine(r.name, 100)).filter(Boolean)
}

// ── connections ──────────────────────────────────────────────────────────────

/** The runner that opened a line: what its credential says. */
export interface Runner {
  orgId: string
  workspaceId: string
  runnerInstanceId: string
}
/** This service itself, which asks a database for the chats (WIS-4). */
export interface AskedDatabase {
  orgId: string
  dataConnectionId: string
}
/** Who has the program's end of a connection. */
export type Program = Runner | AskedDatabase
export const isDatabase = (program: Program): program is AskedDatabase => 'dataConnectionId' in program
/** Whose connections are counted together. */
export const ofProgram = (program: Program): string => (isDatabase(program) ? program.dataConnectionId : program.workspaceId)
const idsOf = (program: Program) => (isDatabase(program) ? { workspaceId: null, runnerInstanceId: null, dataConnectionId: program.dataConnectionId } : { workspaceId: program.workspaceId, runnerInstanceId: program.runnerInstanceId, dataConnectionId: null })

export interface NewTunnel {
  id: string
  relayId: string
  systemId: string
  program: Program
  person: string | null
  at: Date
}
export async function insertTunnel(tx: OrgTx, t: NewTunnel): Promise<void> {
  const { workspaceId, runnerInstanceId, dataConnectionId } = idsOf(t.program)
  await tx.named('systems.tunnel')`
    insert into relay_tunnels (id, org_id, relay_id, system_id, workspace_id, runner_instance_id, data_connection_id, person, opened_at, seen_at)
    values (${t.id}, ${tx.orgId}, ${t.relayId}, ${t.systemId}, ${workspaceId}, ${runnerInstanceId}, ${dataConnectionId}, ${t.person}, ${t.at}, ${t.at})`
}

/** The connections of the workspace or of the database now, counted while no other one of it is being opened. */
export async function countTunnels(tx: OrgTx, program: Program, now: number): Promise<number> {
  const id = ofProgram(program)
  await tx.named('systems.count_lock')`select pg_advisory_xact_lock(hashtextextended(${`relay_tunnels ${id}`}, 0))`
  const mine = isDatabase(program) ? tx.fragment`data_connection_id = ${id}` : tx.fragment`workspace_id = ${id}`
  const [row] = await tx.named('systems.count')<{ n: number }>`select count(*)::int as n from relay_tunnels where org_id = ${tx.orgId} and ${mine} and seen_at > ${new Date(now - SYSTEM_LIMITS.staleMs)}`
  return row?.n ?? 0
}

/**
 * Those of these connections that may go on: the row is there, the system is still open for the workspace, the runner is the workspace's own
 * one, and the person that it works for still has access. Their rows say that somebody looks after them.
 */
export const keepTunnels = (tx: OrgTx, ids: readonly string[], at: Date): Promise<{ id: string }[]> =>
  tx.named('systems.keep')<{ id: string }>`
    update relay_tunnels t set seen_at = ${at} from relay_systems s, workspaces w, runner_instances i
    where t.org_id = ${tx.orgId} and t.id = any(${textArray(ids)}::uuid[]) and s.org_id = t.org_id and s.id = t.system_id and w.org_id = t.org_id and w.id = t.workspace_id and w.state not in ('deleting', 'deleted')
      and i.org_id = t.org_id and i.id = t.runner_instance_id and i.stopped_at is null and ${isOpenFor(tx, tx.fragment`t.workspace_id`)} and (t.person is null or ${hasAccess(tx, tx.fragment`t.person`, tx.fragment`t.workspace_id`)})
    returning t.id`

/** The same for those to databases that chats ask: the system is still the one that somebody chose for it. */
export const keepDatabaseTunnels = (tx: OrgTx, ids: readonly string[], at: Date): Promise<{ id: string }[]> =>
  tx.named('systems.keep_databases')<{ id: string }>`
    update relay_tunnels t set seen_at = ${at} from relay_systems s, data_connections d
    where t.org_id = ${tx.orgId} and t.id = any(${textArray(ids)}::uuid[]) and s.org_id = t.org_id and s.id = t.system_id and d.org_id = t.org_id and d.id = t.data_connection_id and ${isOpenForDatabase(tx)}
    returning t.id`

/** The person may work in the workspace: an agent's workspace has no list of people, and there it is any member. */
const hasAccess = (tx: OrgTx, person: SqlFragment, workspace: SqlFragment): SqlFragment => tx.fragment`exists (
  select 1 from memberships m join workspaces pw on pw.org_id = m.org_id and pw.id = ${workspace} left join workspace_access a on a.workspace_id = pw.id and a.user_id = m.user_id
  where m.org_id = ${tx.orgId} and m.user_id = ${person} and (pw.kind <> 'interactive' or ${worksInWorkspaceRow(tx)}))`

export interface PersonAt {
  name: string | null
  email: string | null
}
/** Null: nobody who may work in the workspace. */
export async function personAt(tx: OrgTx, workspaceId: string, person: string): Promise<PersonAt | null> {
  const [row] = await tx.named('systems.person')<PersonAt>`
    select display_name as name, primary_email::text as email from users where id = ${person}::uuid and deleted_at is null and ${hasAccess(tx, tx.fragment`${person}::uuid`, tx.fragment`${workspaceId}::uuid`)}`
  return row ?? null
}

export const dropTunnel = (tx: OrgTx, id: string) => tx.named('systems.tunnel_over')`delete from relay_tunnels where org_id = ${tx.orgId} and id = ${id}`

/** A connection whose other end is at another process: whether that one is there, and how often the relay came here before. Null: it is over. */
export async function tunnelElsewhere(tx: OrgTx, id: string, relayId: string, now: number): Promise<{ tries: number } | null> {
  const [row] = await tx.named('systems.elsewhere')<{ tries: number }>`
    update relay_tunnels set line_tries = line_tries + 1 where org_id = ${tx.orgId} and id = ${id} and relay_id = ${relayId} and not is_crossing and seen_at > ${new Date(now - SYSTEM_LIMITS.staleMs)} returning line_tries as tries`
  return row ?? null
}

// ── who used what ────────────────────────────────────────────────────────────

export interface UsedBy {
  systemId: string
  systemName: string
  relayName: string
  program: Program
  /** Of the workspace, or of the connection to the database. */
  programName: string
  person: string | null
}
export interface Used {
  connections: number
  requests: number
  refused: number
  bytesUp: number
  bytesDown: number
}
export const NOTHING_USED: Used = { connections: 0, requests: 0, refused: 0, bytesUp: 0, bytesDown: 0 }

/** The same for each process, so that what they count goes into the same row. */
function useId(orgId: string, by: UsedBy, hour: Date): string {
  const hex = createHash('sha256').update(JSON.stringify([orgId, by.systemId, ofProgram(by.program), by.person, hour.getTime()])).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export async function addUse(tx: OrgTx, by: UsedBy, used: Partial<Used>, at: Date): Promise<void> {
  const hour = new Date(Math.floor(at.getTime() / 3_600_000) * 3_600_000)
  const u = { ...NOTHING_USED, ...used }
  const short = (name: string) => name.slice(0, 200)
  const { workspaceId, dataConnectionId } = idsOf(by.program)
  await tx.named('systems.used')`
    insert into relay_system_uses as u (id, org_id, system_id, system_name, relay_name, workspace_id, data_connection_id, workspace_name, person, hour, connections, requests, refused, bytes_up, bytes_down, first_at, last_at)
    values (${useId(tx.orgId, by, hour)}, ${tx.orgId}, ${by.systemId}, ${short(by.systemName)}, ${short(by.relayName)}, ${workspaceId}, ${dataConnectionId}, ${short(by.programName)}, ${by.person}, ${hour}, ${u.connections}, ${u.requests}, ${u.refused}, ${u.bytesUp}, ${u.bytesDown}, ${at}, ${at})
    on conflict (org_id, id) do update set connections = u.connections + excluded.connections, requests = u.requests + excluded.requests, refused = u.refused + excluded.refused,
      bytes_up = u.bytes_up + excluded.bytes_up, bytes_down = u.bytes_down + excluded.bytes_down, last_at = greatest(u.last_at, excluded.last_at)`
}

export interface UseRow extends Used {
  id: string
  hour: Date
  firstAt: Date
  lastAt: Date
  /** One of the two. */
  workspaceId: string | null
  dataConnectionId: string | null
  /** Of that one. */
  programName: string
  person: string | null
  personName: string | null
}
/** The newest first. */
export const usesOf = (tx: OrgTx, systemId: string, limit: number, before: { hour: Date; id: string } | null): Promise<UseRow[]> =>
  tx.named('systems.uses')<UseRow>`
    select u.id, u.hour, u.first_at as "firstAt", u.last_at as "lastAt", u.workspace_id as "workspaceId", u.data_connection_id as "dataConnectionId", u.workspace_name as "programName", u.person, p.display_name as "personName",
      u.connections::float8 as connections, u.requests::float8 as requests, u.refused::float8 as refused, u.bytes_up::float8 as "bytesUp", u.bytes_down::float8 as "bytesDown"
    from relay_system_uses u left join users p on p.id = u.person
    where u.org_id = ${tx.orgId} and u.system_id = ${systemId} ${before ? tx.fragment`and (u.hour, u.id) < (${before.hour}, ${before.id}::uuid)` : tx.fragment``}
    order by u.hour desc, u.id desc limit ${limit}`

// ── for the page ─────────────────────────────────────────────────────────────

export interface SystemRow {
  id: string
  relayId: string
  relayAt: Date
  relayConnectionId: string
  place: number
  kind: RelaySystemKind
  name: string
  address: string
  hosts: string[]
  port: number
  readsOnly: boolean
  isLimited: boolean
  signsIn: boolean
  problem: string | null
  isGone: boolean
  openFor: OpenFor
  isChanged: boolean
  openedBy: string | null
  openedByName: string | null
  openedAt: Date | null
  version: number
  workspaces: { id: string; name: string }[]
  repositories: { id: string; name: string }[]
  ruleSets: { id: string; name: string }[]
  /** Those that chats ask through it. */
  databases: { id: string; name: string }[]
  connections: number
  requests: number
  bytes: number
}

/** None while sets of rules are turned off: then they open nothing, and who saves the system closes it for them. */
const openedForSets = (tx: OrgTx): SqlFragment =>
  !ruleSetsOn(tx.orgId)
    ? tx.fragment`'[]'::jsonb`
    : tx.fragment`coalesce((select jsonb_agg(jsonb_build_object('id', rs.id, 'name', rs.name::text) order by lower(rs.name::text), rs.id) from relay_system_openings o
      join org_rule_sets rs on rs.org_id = o.org_id and rs.id = o.rule_set_id where o.org_id = s.org_id and o.system_id = s.id), '[]')`

const systemColumns = (tx: OrgTx, since: Date): SqlFragment => tx.fragment`s.id, s.relay_id as "relayId", r.created_at as "relayAt", r.connection_id as "relayConnectionId", s.place, s.kind, s.name, s.address, s.hosts, s.port, s.reads_only as "readsOnly",
  s.is_limited as "isLimited", s.signs_in as "signsIn", s.problem, s.gone_at is not null as "isGone", s.open_for as "openFor", (s.open_for <> 'nobody' and s.opened_as <> s.digest) as "isChanged",
  s.opened_by as "openedBy", ou.display_name as "openedByName", s.opened_at as "openedAt", s.version,
  coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name) order by w.name, w.id) from relay_system_openings o join workspaces w on w.org_id = o.org_id and w.id = o.workspace_id
    where o.org_id = s.org_id and o.system_id = s.id and w.state <> 'deleted'), '[]') as workspaces,
  coalesce((select jsonb_agg(jsonb_build_object('id', re.id, 'name', re.full_name) order by re.full_name, re.id) from relay_system_openings o join repositories re on re.org_id = o.org_id and re.id = o.repository_id
    where o.org_id = s.org_id and o.system_id = s.id and re.removed_at is null), '[]') as repositories,
  ${openedForSets(tx)} as "ruleSets",
  coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by lower(d.name), d.id) from data_connections d
    where d.org_id = s.org_id and d.relay_system_id = s.id), '[]') as databases,
  used.connections, used.requests, used.bytes
  from relay_systems s join relays r on r.org_id = s.org_id and r.id = s.relay_id left join users ou on ou.id = s.opened_by
  left join lateral (select coalesce(sum(u.connections), 0)::float8 as connections, coalesce(sum(u.requests), 0)::float8 as requests, coalesce(sum(u.bytes_up + u.bytes_down), 0)::float8 as bytes
    from relay_system_uses u where u.org_id = s.org_id and u.system_id = s.id and u.hour > ${since}) used on true`

export const usedSince = (now: number): Date => new Date(now - NETWORK_LIMITS.usedDays * 86_400_000)

const matches = (tx: OrgTx, q: string | null): SqlFragment =>
  q ? tx.fragment`and (s.name ilike ${like(q)} or s.address ilike ${like(q)} or s.ref ilike ${like(q)} or exists (select 1 from unnest(s.hosts) h where h ilike ${like(q)}))` : tx.fragment``

/** In the order of the relays, and of each one's file. */
export const listSystems = (tx: OrgTx, of: { q: string | null; limit: number; after: { relayAt: Date; relayId: string; place: number; id: string } | null; now: number }): Promise<SystemRow[]> =>
  tx.named('systems.list')<SystemRow>`
    select ${systemColumns(tx, usedSince(of.now))} where s.org_id = ${tx.orgId} ${matches(tx, of.q)}
      ${of.after ? tx.fragment`and (date_trunc('milliseconds', r.created_at), r.id, s.place, s.id) > (${of.after.relayAt}, ${of.after.relayId}::uuid, ${of.after.place}, ${of.after.id}::uuid)` : tx.fragment``}
    order by date_trunc('milliseconds', r.created_at), r.id, s.place, s.id limit ${of.limit}`

export async function countSystems(tx: OrgTx, q: string | null): Promise<number> {
  const [row] = await tx.named('systems.total')<{ n: number }>`select count(*)::int as n from relay_systems s where s.org_id = ${tx.orgId} ${matches(tx, q)}`
  return row?.n ?? 0
}

export async function findSystem(tx: OrgTx, id: string, now: number): Promise<SystemRow | null> {
  const [row] = await tx.named('systems.one')<SystemRow>`select ${systemColumns(tx, usedSince(now))} where s.org_id = ${tx.orgId} and s.id = ${id}`
  return row ?? null
}

export const lockSystem = async (tx: OrgTx, id: string): Promise<{ version: number; openFor: OpenFor; relayConnectionId: string } | null> => {
  const [row] = await tx.named('systems.lock')<{ version: number; openFor: OpenFor; relayConnectionId: string }>`
    select s.version, s.open_for as "openFor", r.connection_id as "relayConnectionId" from relay_systems s join relays r on r.org_id = s.org_id and r.id = s.relay_id where s.org_id = ${tx.orgId} and s.id = ${id} for update of s`
  return row ?? null
}

export interface RelayOfPage {
  id: string
  name: string
  publicKey: string | null
  version: string | null
  lastSeenAt: Date | null
  systems: number
}
export const relaysOfPage = (tx: OrgTx): Promise<RelayOfPage[]> =>
  tx.named('systems.relays')<RelayOfPage>`
    select c.id, c.name, r.public_key as "publicKey", r.version, r.last_seen_at as "lastSeenAt", (select count(*)::int from relay_systems s where s.org_id = r.org_id and s.relay_id = r.id and s.gone_at is null) as systems
    from relays r join knowledge_connections c on c.org_id = r.org_id and c.id = r.connection_id where r.org_id = ${tx.orgId} order by r.created_at, r.id limit 1000`

/** Of these, the ones that the organisation has. */
export const knownWorkspaces = (tx: OrgTx, ids: readonly string[]): Promise<{ id: string; name: string }[]> =>
  tx.named('systems.workspaces')<{ id: string; name: string }>`select id, name from workspaces where org_id = ${tx.orgId} and id = any(${textArray(ids)}::uuid[]) and state not in ('deleting', 'deleted')`
export const knownRepositories = (tx: OrgTx, ids: readonly string[]): Promise<{ id: string; name: string }[]> =>
  tx.named('systems.repositories')<{ id: string; name: string }>`select id, full_name as name from repositories where org_id = ${tx.orgId} and id = any(${textArray(ids)}::uuid[]) and removed_at is null`

/** The set is given to something else now, or goes: where a system is open for it, runners and connections look again. In the transaction of that change, before the set is gone. */
export async function setChangesPlaces(tx: OrgTx, ruleSetId: string): Promise<void> {
  await tx.named('systems.rule_set_changed')`select pg_notify(${SYSTEMS_CHANNEL}, ${tx.orgId}) where exists (select 1 from relay_system_openings where org_id = ${tx.orgId} and rule_set_id = ${ruleSetId})`
}

export const knownRuleSets = (tx: OrgTx, ids: readonly string[]): Promise<{ id: string }[]> =>
  tx.named('systems.rule_sets')<{ id: string }>`select id from org_rule_sets where org_id = ${tx.orgId} and id = any(${textArray(ids)}::uuid[]) for key share`

export async function setOpenings(tx: OrgTx, id: string, to: { openFor: OpenFor; workspaceIds: readonly string[]; repositoryIds: readonly string[]; ruleSetIds: readonly string[]; by: string; at: Date }): Promise<void> {
  await tx.named('systems.set_access')`
    update relay_systems set open_for = ${to.openFor}, opened_as = ${to.openFor === 'nobody' ? null : tx.fragment`digest`}, opened_by = ${to.by}, opened_at = ${to.at}, version = version + 1 where org_id = ${tx.orgId} and id = ${id}`
  await tx.named('systems.clear_openings')`delete from relay_system_openings where org_id = ${tx.orgId} and system_id = ${id}`
  const rows = [...to.workspaceIds.map((one) => ({ workspace_id: one })), ...to.repositoryIds.map((one) => ({ repository_id: one })), ...to.ruleSetIds.map((one) => ({ rule_set_id: one }))].map((row) => ({ id: Bun.randomUUIDv7(), ...row }))
  if (rows.length > 0) {
    await tx.named('systems.add_openings')`
      insert into relay_system_openings (org_id, system_id, id, workspace_id, repository_id, rule_set_id)
      select ${tx.orgId}, ${id}, g.id, g.workspace_id, g.repository_id, g.rule_set_id from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as g(id uuid, workspace_id uuid, repository_id uuid, rule_set_id uuid)`
  }
}

/** The system as the page shows it. `isTaken`: a name that no relay can have (rules.ts). */
export function systemJson(s: SystemRow, isTaken: (host: string) => boolean): NetworkSystem {
  const by = s.openedBy ? { id: s.openedBy, name: oneLine(s.openedByName ?? '', 200) } : null
  return {
    id: s.id,
    relayId: s.relayConnectionId,
    kind: s.kind,
    name: s.name,
    address: s.address,
    hosts: s.hosts,
    port: Number(s.port),
    readsOnly: s.readsOnly,
    limited: s.isLimited,
    signsIn: s.signsIn,
    problem: s.isGone ? 'gone' : s.hosts.some(isTaken) ? 'name_taken' : s.problem,
    access: { openFor: s.openFor, workspaces: s.workspaces, repositories: s.repositories, ruleSets: s.ruleSets, changed: s.isChanged, by, at: s.openedAt?.toISOString() ?? null },
    databases: s.databases,
    used: { connections: Number(s.connections), requests: Number(s.requests), bytes: Number(s.bytes) },
    version: Number(s.version),
  }
}
