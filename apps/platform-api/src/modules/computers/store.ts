/** The rows of computers that let the cloud use a folder (CLI-7, migration 0765_computers.sql). */
import type { OrgTx, Tx } from '@nexgile/db'
import { type COMPUTER_ENDS, COMPUTER_REACH, COMPUTER_LINE_SILENT_MS, type ComputerReach, type ComputerSystem } from '@nexgile/platform-client'

export type EndReason = (typeof COMPUTER_ENDS)[number]

export interface ComputerRow {
  orgId: string
  id: string
  userId: string
  name: string
  system: ComputerSystem
  mayWrite: boolean
  mayRun: boolean
  grantId: string | null
  tokenId: string | null
  sharedAt: Date
  until: Date
  usedAt: Date | null
  lineId: string | null
  lineAddress: string | null
  lineAt: Date | null
  endedAt: Date | null
}

const columns = (tx: Pick<Tx, 'fragment'>) => tx.fragment`
  org_id as "orgId", id, user_id as "userId", name, system, may_write as "mayWrite", may_run as "mayRun", grant_id as "grantId", token_id as "tokenId", shared_at as "sharedAt", until,
  used_at as "usedAt", line_id as "lineId", line_address as "lineAddress", line_at as "lineAt", ended_at as "endedAt"`

/** The app of the computer said something a moment ago, to any copy of the platform. */
export const isThere = (row: Pick<ComputerRow, 'lineId' | 'lineAt'>, nowMs: number): boolean => row.lineId !== null && row.lineAt !== null && nowMs - row.lineAt.getTime() < COMPUTER_LINE_SILENT_MS

/** The computers of a person that let the cloud use a folder now, the newest first. */
export function computersOf(tx: OrgTx, userId: string, at: Date): Promise<ComputerRow[]> {
  return tx.named('computers.of')<ComputerRow>`
    select ${columns(tx)} from computers where org_id = ${tx.orgId} and user_id = ${userId} and ended_at is null and until > ${at} order by shared_at desc, id`
}

export async function findComputer(tx: OrgTx, id: string): Promise<ComputerRow | null> {
  const [row] = await tx.named('computers.find')<ComputerRow>`select ${columns(tx)} from computers where org_id = ${tx.orgId} and id = ${id}`
  return row ?? null
}

/** Whose share this secret opens. The organisation is not known yet. */
export async function computerWithSecret(tx: Tx, id: string, secretHash: Uint8Array): Promise<ComputerRow | null> {
  const [row] = await tx.named('computers.with_secret')<ComputerRow>`select ${columns(tx)} from computers where id = ${id} and secret_hash = ${secretHash}`
  return row ?? null
}

/** One person does one thing after the other: two presses at the same moment make one entry. */
export async function lockPerson(tx: OrgTx, userId: string): Promise<void> {
  await tx.named('computers.lock')`select pg_advisory_xact_lock(hashtextextended(${`computers:${tx.orgId}:${userId}`}, 0))`
}

export interface Shared {
  id: string
  userId: string
  deviceId: string
  name: string
  system: ComputerSystem
  mayWrite: boolean
  mayRun: boolean
  secretHash: Uint8Array
  grantId: string | null
  tokenId: string | null
  at: Date
  until: Date
}

/** The same computer again is the same row, with a new secret: the line of before is of no use any more. */
export async function writeShare(tx: OrgTx, s: Shared): Promise<ComputerRow> {
  const [row] = await tx.named('computers.share')<ComputerRow>`
    insert into computers (org_id, id, user_id, device_id, name, system, may_write, may_run, secret_hash, grant_id, token_id, created_at, shared_at, until)
    values (${tx.orgId}, ${s.id}, ${s.userId}, ${s.deviceId}, ${s.name}, ${s.system}, ${s.mayWrite}, ${s.mayRun}, ${s.secretHash}, ${s.grantId}, ${s.tokenId}, ${s.at}, ${s.at}, ${s.until})
    on conflict (org_id, user_id, device_id) where ended_at is null do update set
      name = excluded.name, system = excluded.system, may_write = excluded.may_write, may_run = excluded.may_run, secret_hash = excluded.secret_hash, grant_id = excluded.grant_id,
      token_id = excluded.token_id, shared_at = excluded.shared_at, until = excluded.until, line_id = null, line_address = null, line_at = null
    returning ${columns(tx)}`
  return row!
}

/** null: there was none, or it was over already. */
export async function endComputer(tx: OrgTx, id: string, reason: EndReason, at: Date): Promise<ComputerRow | null> {
  const [row] = await tx.named('computers.end')<ComputerRow>`
    update computers set ended_at = ${at}, end_reason = ${reason}, line_id = null, line_address = null, line_at = null where org_id = ${tx.orgId} and id = ${id} and ended_at is null returning ${columns(tx)}`
  return row ?? null
}

/** From now on the line of this share is this one. */
export async function takeLine(tx: OrgTx, id: string, line: { id: string; address: string }, at: Date): Promise<boolean> {
  const rows = await tx.named('computers.line')<{ id: string }>`
    update computers set line_id = ${line.id}, line_address = ${line.address}, line_at = ${at} where org_id = ${tx.orgId} and id = ${id} and ended_at is null returning id`
  return rows.length > 0
}

export async function dropLine(tx: OrgTx, id: string, lineId: string): Promise<void> {
  await tx.named('computers.line_gone')`update computers set line_id = null, line_address = null, line_at = null where org_id = ${tx.orgId} and id = ${id} and line_id = ${lineId}`
}

/** The lines that a copy holds are still there. */
export async function lineIsThere(tx: OrgTx, id: string, lineId: string, at: Date): Promise<void> {
  await tx.named('computers.line_there')`update computers set line_at = ${at} where org_id = ${tx.orgId} and id = ${id} and line_id = ${lineId}`
}

export async function used(tx: OrgTx, id: string, at: Date): Promise<void> {
  await tx.named('computers.used')`update computers set used_at = ${at} where org_id = ${tx.orgId} and id = ${id} and (used_at is null or used_at < ${at})`
}

export async function isTokenAlive(tx: OrgTx, tokenId: string, at: Date): Promise<boolean> {
  const [row] = await tx.named('computers.token')<{ alive: boolean }>`select revoked_at is null and expires_at > ${at} as alive from api_tokens where org_id = ${tx.orgId} and id = ${tokenId}`
  return row?.alive === true
}

// ---- the rules of the organisation ----

export interface KeptRules { reach: ComputerReach; revision: number }

export async function readRules(tx: OrgTx): Promise<KeptRules> {
  const [row] = await tx.named('computers.rules')<KeptRules>`select reach, revision from computer_rules where org_id = ${tx.orgId}`
  return row ?? { reach: COMPUTER_REACH, revision: 0 }
}

export async function lockRules(tx: OrgTx): Promise<void> {
  await tx.named('computers.rules_lock')`select pg_advisory_xact_lock(hashtextextended(${`computer-rules:${tx.orgId}`}, 0))`
}

export async function writeRules(tx: OrgTx, reach: ComputerReach, by: string, at: Date): Promise<void> {
  await tx.named('computers.rules_save')`
    insert into computer_rules (org_id, reach, updated_at, updated_by) values (${tx.orgId}, ${reach}, ${at}, ${by})
    on conflict (org_id) do update set reach = excluded.reach, revision = computer_rules.revision + 1, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
}

export async function countSharing(tx: OrgTx, at: Date): Promise<number> {
  const [row] = await tx.named('computers.sharing')<{ n: number }>`select count(*)::int as n from computers where org_id = ${tx.orgId} and ended_at is null and until > ${at}`
  return row?.n ?? 0
}

// ---- the sweep ----

export function overdue(tx: Tx, at: Date): Promise<Array<{ orgId: string; id: string }>> {
  return tx.named('computers.overdue')<{ orgId: string; id: string }>`select org_id as "orgId", id from computers where ended_at is null and until <= ${at} order by until limit 500`
}

export async function deleteOld(tx: Tx, at: Date): Promise<number> {
  const rows = await tx.named('computers.delete_old')<{ id: string }>`
    delete from computers where id in (select id from computers where ended_at < ${new Date(at.getTime() - 30 * 24 * 3_600_000)} order by ended_at limit 1000) returning id`
  return rows.length
}
