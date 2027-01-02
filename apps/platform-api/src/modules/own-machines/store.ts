/**
 * MCH-9 (#2334): the rows of the machines that an organisation connected itself (0617_own_machines.sql). Only SQL and shapes here; what may be done
 * is ./service.ts's to say.
 */
import type { OrgTx } from '@nexgile/db'
import { readyCards, RESOURCE_CLASS_SIZES, type MachineCertificate, type MachineFacts, type MachineGraphicsCard, type MachineIsolation, type MachineLoad, type MachineNotice, type MachineSelf, type MachineState, type MachineSystem, type MachineUpdate, type PlaceProblem, type ResourceClassName } from '@nexgile/platform-client'
import { CLOCK_MS, PROTOCOLS } from './wire/messages.ts'

/** A machine whose connection was not seen for so long is away, also when nobody closed it: the copy of platform-api that had it is gone. */
export const AWAY_MS = 30_000
/** Memory that the machine keeps for itself. */
export const KEPT_MIB = 1_024
/** Each processor is given to so many: most workspaces wait most of the time. Memory is given once. */
export const SHARES = 2
/** A disk that is fuller than this takes nothing new. */
export const FULL_DISK = 95

export interface MachineRow {
  id: string
  orgId: string
  name: string
  system: MachineSystem
  systemVersion: string
  facts: MachineFacts | Record<string, never>
  labels: string[]
  isolation: MachineIsolation
  image: string | null
  version: string
  protocol: number
  load: MachineLoad | null
  update: MachineUpdate | null
  notice: MachineNotice | null
  clockMs: number | null
  /** Also of every machine whose workspaces run without a container (MCH-11): nothing but the user account of the agent keeps them apart there. */
  trustedOnly: boolean
  pairedBy: string | null
  pairedByName: string | null
  pairedAt: Date
  pausedAt: Date | null
  emptiedAt: Date | null
  /** When everything that runs on it is stopped: an administrator gave whoever works there time to push. Null: nobody planned it. */
  emptiesAt: Date | null
  poolId: string | null
  removedAt: Date | null
  lineId: string | null
  lineRun: string | null
  lineAddress: string | null
  lineSeenAt: Date | null
  lastSeenAt: Date | null
}

/** What lies on a machine, and what runs there. */
export interface MachineUse {
  workspaces: number
  running: number
  memoryMiB: number
  processors: number
  /** Graphics cards in use: each belongs to one workspace while that runs. */
  cards: number
}

type Raw = Omit<MachineRow, 'clockMs'> & { clockMs: string | number | null }
const rowOf = (raw: Raw): MachineRow => ({ ...raw, clockMs: raw.clockMs === null ? null : Number(raw.clockMs) })

const columns = (tx: OrgTx) => tx.fragment`
  m.id, m.org_id as "orgId", m.name, m.system, m.system_version as "systemVersion", m.facts, m.labels, m.isolation, m.image, m.version, m.protocol, m.load, m.update_state as "update", m.notice,
  m.clock_ms as "clockMs", (m.trusted_only or m.isolation = 'none') as "trustedOnly", m.paired_by as "pairedBy", u.display_name as "pairedByName", m.paired_at as "pairedAt", m.paused_at as "pausedAt", m.emptied_at as "emptiedAt",
  case when m.paused_at is not null and m.emptied_at is null then m.empties_at end as "emptiesAt", m.pool_id as "poolId",
  m.removed_at as "removedAt", m.line_id as "lineId", m.line_run as "lineRun", m.line_address as "lineAddress", m.line_seen_at as "lineSeenAt", m.last_seen_at as "lastSeenAt"`

/** Not removed, by name. */
export async function machinesOf(tx: OrgTx): Promise<MachineRow[]> {
  const rows = await tx.named('machines.list')<Raw>`
    select ${columns(tx)} from own_machines m left join users u on u.id = m.paired_by
    where m.org_id = ${tx.orgId} and m.removed_at is null order by lower(m.name), m.id`
  return rows.map(rowOf)
}

export async function machineOf(tx: OrgTx, machineId: string, opts: { removed?: boolean } = {}): Promise<MachineRow | null> {
  const rows = await tx.named('machines.one')<Raw>`
    select ${columns(tx)} from own_machines m left join users u on u.id = m.paired_by
    where m.org_id = ${tx.orgId} and m.id = ${machineId} and (${opts.removed === true} or m.removed_at is null)`
  return rows[0] ? rowOf(rows[0]) : null
}

/** What each machine carries, without the workspace `exceptId`. A workspace that was deleted a moment ago still has its disk there. */
export async function useOf(tx: OrgTx, machineIds: readonly string[], exceptId: string | null = null): Promise<Map<string, MachineUse>> {
  const rows = await tx.named('machines.use')<{ machineId: string; resourceClass: ResourceClassName; workspaces: number; running: number }>`
    select own_machine_id as "machineId", resource_class as "resourceClass", count(*)::int as workspaces,
      count(*) filter (where runner_capacity_holds(desired_state, state) = 1 or runner_capacity_draining(desired_state, state) = 1)::int as running
    from workspaces where org_id = ${tx.orgId} and own_machine_id = any(${[...machineIds]}::uuid[]) and state <> 'deleted' and desired_state <> 'deleted' and (${exceptId}::uuid is null or id <> ${exceptId}::uuid) group by 1, 2`
  const out = new Map<string, MachineUse>(machineIds.map((id) => [id, { workspaces: 0, running: 0, memoryMiB: 0, processors: 0, cards: 0 }]))
  for (const row of rows) {
    const use = out.get(row.machineId)!
    const size = RESOURCE_CLASS_SIZES[row.resourceClass]
    use.workspaces += row.workspaces
    use.running += row.running
    use.memoryMiB += row.running * size.memoryMiB
    use.processors += row.running * size.cpus
    if (row.resourceClass === 'gpu') use.cards += row.running
  }
  return out
}

export const isConnected = (m: Pick<MachineRow, 'lineId' | 'lineSeenAt'>, now: number): boolean => m.lineId !== null && now - (m.lineSeenAt?.getTime() ?? 0) < AWAY_MS
/** Since when nobody hears of it; null while it is connected. */
export const awaySince = (m: MachineRow, now: number): Date | null => (isConnected(m, now) ? null : (m.lastSeenAt ?? m.pairedAt))
export const isOutdated = (m: Pick<MachineRow, 'protocol'>): boolean => m.protocol < PROTOCOLS.min

/** A pause is what a person chose, so it is said first; that a paused machine is away stands beside it. */
export function stateOf(m: MachineRow, now: number): MachineState {
  if (m.pausedAt) return 'paused'
  if (!isConnected(m, now)) return 'away'
  return isOutdated(m) ? 'outdated' : 'works'
}

/** The graphics cards that workspaces get here. */
export const cardsOf = (m: Pick<MachineRow, 'facts'>): MachineGraphicsCard[] => readyCards((m.facts as Partial<MachineFacts>).graphicsCards ?? [])
const hasNoCard = (m: Pick<MachineRow, 'facts'>, size: ResourceClassName): boolean => size === 'gpu' && cardsOf(m).length === 0

/** Whether it has the memory for one of this size, if nothing else ran on it. */
export function hasMemoryFor(m: Pick<MachineRow, 'facts'>, size: ResourceClassName): boolean {
  const { memoryMiB } = m.facts as Partial<MachineFacts>
  return !memoryMiB || RESOURCE_CLASS_SIZES[size].memoryMiB <= memoryMiB
}

/** Whether it could take one of this size if nothing were on it. */
export function isLargeEnough(m: Pick<MachineRow, 'facts'>, size: ResourceClassName): boolean {
  const facts = m.facts as Partial<MachineFacts>
  if (!facts.memoryMiB || !facts.diskGiB) return true
  const needs = RESOURCE_CLASS_SIZES[size]
  return needs.memoryMiB <= facts.memoryMiB && needs.diskGiB <= (facts.diskGiB * FULL_DISK) / 100
}

/** Whether it has the memory and the processors for one more that runs. A machine that runs nothing always takes one: it is as large as it is. */
export function hasRoomToRun(m: Pick<MachineRow, 'facts'>, use: MachineUse, size: ResourceClassName): boolean {
  const facts = m.facts as Partial<MachineFacts>
  if (!facts.memoryMiB || !facts.processors) return false
  const needs = RESOURCE_CLASS_SIZES[size]
  if (needs.memoryMiB > facts.memoryMiB) return false
  if (size === 'gpu' && use.cards >= cardsOf(m).length) return false
  if (use.running === 0) return true
  return use.memoryMiB + needs.memoryMiB <= facts.memoryMiB - KEPT_MIB && use.processors + needs.cpus <= facts.processors * SHARES
}

/** Why this machine takes no new workspace of this size from this person; null: it takes it. */
export function problemWith(m: MachineRow, use: MachineUse, of: { system: MachineSystem; size: ResourceClassName; isTrusted: boolean; now: number }): Exclude<PlaceProblem, 'none'> | null {
  if (m.system !== of.system) return 'other_system'
  if (m.trustedOnly && !of.isTrusted) return 'not_trusted'
  if (hasNoCard(m, of.size)) return 'no_card'
  if (!isLargeEnough(m, of.size)) return 'too_small'
  if (!isConnected(m, of.now)) return 'away'
  if (m.pausedAt) return 'paused'
  if (isOutdated(m)) return 'outdated'
  if (Math.abs(m.clockMs ?? 0) > CLOCK_MS) return 'clock'
  if (!m.image || !m.load) return 'not_ready'
  if (!hasRoomToRun(m, use, of.size)) return 'full'
  if (m.load.disk >= FULL_DISK || m.load.diskFreeGiB < RESOURCE_CLASS_SIZES[of.size].diskGiB) return 'full'
  return null
}

/** Why a workspace that lies on a machine cannot start there now. A pause is for new ones only, but on a machine that was emptied nothing starts until it ends. */
export type RunProblem = 'removed' | 'other_system' | 'away' | 'emptied' | 'outdated' | 'clock' | 'not_ready' | 'not_trusted' | 'no_card' | 'full'

export function problemToRun(m: MachineRow, use: MachineUse, of: { system: MachineSystem; size: ResourceClassName; isTrusted: boolean; now: number }): RunProblem | null {
  if (m.removedAt) return 'removed'
  // paired again after another system was installed on it
  if (m.system !== of.system) return 'other_system'
  if (m.trustedOnly && !of.isTrusted) return 'not_trusted'
  if (!isConnected(m, of.now)) return 'away'
  if (m.emptiedAt) return 'emptied'
  if (isOutdated(m)) return 'outdated'
  if (Math.abs(m.clockMs ?? 0) > CLOCK_MS) return 'clock'
  if (!m.image) return 'not_ready'
  if (hasNoCard(m, of.size)) return 'no_card'
  return hasRoomToRun(m, use, of.size) ? null : 'full'
}

// ---- keys ----

export interface KeyRow {
  id: string
  machineId: string | null
  madeBy: string | null
  madeByName: string | null
  createdAt: Date
  expiresAt: Date
}

/** The keys that still work, the newest first. */
export async function openKeys(tx: OrgTx, now: Date): Promise<KeyRow[]> {
  return tx.named('machines.keys')<KeyRow>`
    select k.id, k.machine_id as "machineId", k.made_by as "madeBy", u.display_name as "madeByName", k.created_at as "createdAt", k.expires_at as "expiresAt"
    from own_machine_keys k left join users u on u.id = k.made_by
    where k.org_id = ${tx.orgId} and k.used_at is null and k.ended_at is null and k.expires_at > ${now} order by k.created_at desc, k.id desc`
}

/** Which machine used which key. */
export async function pairingsSince(tx: OrgTx, since: Date): Promise<Array<{ keyId: string; machineId: string }>> {
  return tx.named('machines.pairings')<{ keyId: string; machineId: string }>`
    select k.id as "keyId", k.used_by as "machineId" from own_machine_keys k join own_machines m on m.org_id = k.org_id and m.id = k.used_by
    where k.org_id = ${tx.orgId} and k.used_at > ${since} and m.removed_at is null order by k.used_at desc limit 100`
}

export async function insertKey(tx: OrgTx, k: { id: string; machineId: string | null; hash: Uint8Array; madeBy: string; at: Date; expiresAt: Date }): Promise<void> {
  await tx.named('machines.key_insert')`
    insert into own_machine_keys (id, org_id, machine_id, key_hash, made_by, created_at, expires_at)
    values (${k.id}, ${tx.orgId}, ${k.machineId}, ${k.hash}, ${k.madeBy}, ${k.at}, ${k.expiresAt})`
}

export async function endKey(tx: OrgTx, keyId: string, at: Date): Promise<boolean> {
  const rows = await tx.named('machines.key_end')`
    update own_machine_keys set ended_at = ${at} where org_id = ${tx.orgId} and id = ${keyId} and used_at is null and ended_at is null and expires_at > ${at} returning 1`
  return rows.length > 0
}

/** Keys that pair this machine again do not work any more, but for the one that was just used. */
export async function endKeysOf(tx: OrgTx, machineId: string, at: Date): Promise<void> {
  await tx.named('machines.keys_end')`update own_machine_keys set ended_at = ${at} where org_id = ${tx.orgId} and machine_id = ${machineId} and used_at is null and ended_at is null`
}

// ---- pairing and certificates ----

/** A name that no other machine of the organisation has: `name`, or `name 2`. The caller holds the organisation's lock. */
export async function freeName(tx: OrgTx, wanted: string): Promise<string> {
  const rows = await tx.named('machines.names')<{ name: string }>`select lower(name) as name from own_machines where org_id = ${tx.orgId} and removed_at is null`
  const taken = new Set(rows.map((r) => r.name))
  if (!taken.has(wanted.toLowerCase())) return wanted
  for (let n = 2; ; n++) {
    const end = ` ${n}`
    const name = `${wanted.slice(0, 100 - end.length).trimEnd()}${end}`
    if (!taken.has(name.toLowerCase())) return name
  }
}

export async function insertMachine(tx: OrgTx, m: { id: string; name: string; self: MachineSelf; pairedBy: string | null; at: Date }): Promise<void> {
  const { self } = m
  await tx.named('machines.insert')`
    insert into own_machines (id, org_id, name, system, system_version, facts, labels, isolation, version, protocol, paired_by, paired_at, created_at, updated_at)
    values (${m.id}, ${tx.orgId}, ${m.name}, ${self.system}, ${self.systemVersion}, ${JSON.stringify(self.facts)}::text::jsonb, array(select jsonb_array_elements_text(${JSON.stringify(self.labels)}::text::jsonb)),
      ${self.isolation}, ${self.version}, ${self.protocol}, ${m.pairedBy}, ${m.at}, ${m.at}, ${m.at})`
}

/** What the program says of itself and the machine. */
export async function updateSelf(tx: OrgTx, machineId: string, self: MachineSelf, at: Date): Promise<void> {
  await tx.named('machines.self')`
    update own_machines set system = ${self.system}, system_version = ${self.systemVersion}, facts = ${JSON.stringify(self.facts)}::text::jsonb,
      labels = array(select jsonb_array_elements_text(${JSON.stringify(self.labels)}::text::jsonb)), isolation = ${self.isolation}, version = ${self.version}, protocol = ${self.protocol}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${machineId}`
}

export async function insertCertificate(tx: OrgTx, c: { id: string; machineId: string; publicKey: string; at: Date; expiresAt: Date }): Promise<MachineCertificate> {
  await tx.named('machines.certificate_insert')`
    insert into own_machine_certificates (id, org_id, machine_id, public_key, issued_at, expires_at) values (${c.id}, ${tx.orgId}, ${c.machineId}, ${c.publicKey}, ${c.at}, ${c.expiresAt})`
  return { id: c.id, expiresAt: c.expiresAt.toISOString() }
}

/** Ends the certificates of the machine, but for `except`. */
export async function endCertificates(tx: OrgTx, machineId: string, reason: 'renewed' | 'paired_again' | 'removed' | 'expired', at: Date, except: string | null = null): Promise<void> {
  await tx.named('machines.certificates_end')`
    update own_machine_certificates set ended_at = ${at}, ended_reason = ${reason}
    where org_id = ${tx.orgId} and machine_id = ${machineId} and ended_at is null and (${except}::uuid is null or id <> ${except}::uuid)`
}

// ---- the connection ----

/** Takes the connection of the machine for this copy, when `before` still is the one that is written there. */
export async function takeLine(tx: OrgTx, m: { machineId: string; before: string | null; lineId: string; run: string; address: string; clockMs: number; at: Date }): Promise<boolean> {
  const rows = await tx.named('machines.line_take')`
    update own_machines set line_id = ${m.lineId}, line_run = ${m.run}, line_address = ${m.address}, line_since = ${m.at}, line_seen_at = ${m.at}, last_seen_at = ${m.at}, clock_ms = ${m.clockMs}
    where org_id = ${tx.orgId} and id = ${m.machineId} and removed_at is null and line_id is not distinct from ${m.before}::uuid returning 1`
  return rows.length > 0
}

/** Still here. False: the machine has another connection, or was removed. */
export async function touchLine(tx: OrgTx, machineId: string, lineId: string, at: Date): Promise<boolean> {
  const rows = await tx.named('machines.line_seen')`
    update own_machines set line_seen_at = ${at}, last_seen_at = ${at} where org_id = ${tx.orgId} and id = ${machineId} and line_id = ${lineId} returning 1`
  return rows.length > 0
}

export async function dropLine(tx: OrgTx, machineId: string, lineId: string, at: Date): Promise<boolean> {
  const rows = await tx.named('machines.line_drop')`
    update own_machines set line_id = null, line_run = null, line_address = null, line_since = null, line_seen_at = null, last_seen_at = ${at}
    where org_id = ${tx.orgId} and id = ${machineId} and line_id = ${lineId} returning 1`
  return rows.length > 0
}

export async function setNotice(tx: OrgTx, machineId: string, notice: MachineNotice | null): Promise<void> {
  await tx.named('machines.notice')`update own_machines set notice = ${notice ? JSON.stringify(notice) : null}::text::jsonb where org_id = ${tx.orgId} and id = ${machineId}`
}

// ---- people ----

export async function peopleOf(tx: OrgTx, machineId: string): Promise<Array<{ userId: string; displayName: string | null }>> {
  return tx.named('machines.people')<{ userId: string; displayName: string | null }>`
    select p.user_id as "userId", u.display_name as "displayName" from own_machine_people p join users u on u.id = p.user_id
    where p.org_id = ${tx.orgId} and p.machine_id = ${machineId} order by lower(u.display_name), p.user_id limit 500`
}

/** The machines for trusted people on which this person may have workspaces, besides an owner or admin, who may on all. */
export async function trustedWith(tx: OrgTx, userId: string): Promise<Set<string>> {
  const rows = await tx.named('machines.trusted')<{ machineId: string }>`select machine_id as "machineId" from own_machine_people where org_id = ${tx.orgId} and user_id = ${userId}`
  return new Set(rows.map((r) => r.machineId))
}

// ---- what is left on a machine that was away ----

export type LeftoverKind = 'runner' | 'volume' | 'snapshot' | 'resources'
export interface Leftover {
  id: string
  kind: LeftoverKind
  ref: string
}

export async function leave(tx: OrgTx, machineId: string, kind: LeftoverKind, ref: string): Promise<void> {
  await tx.named('machines.leftover_insert')`
    insert into own_machine_leftovers (id, org_id, machine_id, kind, ref) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${machineId}, ${kind}, ${ref}) on conflict (org_id, machine_id, kind, ref) do nothing`
}

/** Runners first: a disk in use cannot be removed. */
export async function leftoversOf(tx: OrgTx, machineId: string): Promise<Leftover[]> {
  return tx.named('machines.leftovers')<Leftover>`
    select id, kind, ref from own_machine_leftovers where org_id = ${tx.orgId} and machine_id = ${machineId}
    order by array_position(array['runner', 'resources', 'snapshot', 'volume'], kind), created_at, id limit 500`
}

export async function doneWith(tx: OrgTx, id: string): Promise<void> {
  await tx.named('machines.leftover_done')`delete from own_machine_leftovers where org_id = ${tx.orgId} and id = ${id}`
}
