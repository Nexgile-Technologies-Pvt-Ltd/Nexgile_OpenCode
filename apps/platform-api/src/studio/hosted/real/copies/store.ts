/**
 * The copies of a hosted Runtime, the times that one was brought back, its versions and its exports in the database (RDY-7; migration 0627_studio_hosted_copies.sql says what each column is).
 *
 * Whoever changes one of these rows as a program holds the Runtime itself (`claimHosted` of ../store.ts): there is one at a time. People change only what a program does not: they ask, say yes or no, and choose. So each change
 * names the state that it saw.
 */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import type { Db, OrgTx, SqlFragment, Tx } from '@nexgile/db'
import type { AppLanguageCode } from '@nexgile/platform-client'
import { textList } from '../../../lists.ts'
import { Moved } from '../store.ts'
import type { BeginCopy } from '../spec.ts'
import { codesWith } from './words.ts'

// ── whole copies ─────────────────────────────────────────────────────────────

export interface CopyRow {
  id: string
  hostedId: string
  why: 'daily' | 'update' | 'restore'
  state: 'making' | 'made' | 'failed' | 'deleted'
  beganAt: Date
  madeAt: Date | null
  /** The line of the log that goes on from it. */
  chain: string | null
  fromFile: string | null
  toFile: string | null
  /** The moment that it has by itself. */
  moment: Date | null
  /** How far the log after it went, once another line began. */
  untilAt: Date | null
  bytes: number | null
  rows: number | null
  version: string | null
  deletedAt: Date | null
}
const copyWith = (tx: Tx) => tx.fragment`
  id, hosted_id as "hostedId", why, state, began_at as "beganAt", made_at as "madeAt", chain, from_file as "fromFile", to_file as "toFile", moment, until_at as "untilAt", bytes::float8 as bytes, rows::float8 as rows, version, deleted_at as "deletedAt" from studio_hosted_copies`

/** The newest first: those that are there, or being made. */
export const listCopies = (tx: OrgTx, hostedId: string): Promise<CopyRow[]> =>
  tx.named('studio.hosted.copies')<CopyRow>`select ${copyWith(tx)} where org_id = ${tx.orgId} and hosted_id = ${hostedId} and state in ('making', 'made') order by began_at desc, id desc`

export async function readCopy(tx: OrgTx, id: string): Promise<CopyRow | null> {
  const [row] = await tx.named('studio.hosted.copy')<CopyRow>`select ${copyWith(tx)} where org_id = ${tx.orgId} and id = ${id}`
  return row ?? null
}

/** One at a time: null when another one is being made. */
export async function insertCopy(tx: OrgTx, hostedId: string, why: CopyRow['why'], at: Date): Promise<string | null> {
  const [row] = await tx.named('studio.hosted.copy_begins')<{ id: string }>`
    insert into studio_hosted_copies (id, org_id, hosted_id, why, began_at) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${hostedId}, ${why}, ${at}) on conflict (org_id, hosted_id) where state = 'making' do nothing returning id::text`
  return row?.id ?? null
}

export interface CopyMade {
  chain: string
  from: string
  to: string
  at: string
  bytes: number
  rows: number | null
}
export async function setCopyMade(tx: OrgTx, id: string, made: CopyMade, version: string, at: Date): Promise<void> {
  await tx.named('studio.hosted.copy_made')`
    update studio_hosted_copies set state = 'made', made_at = ${at}, chain = ${made.chain}, from_file = ${made.from}, to_file = ${made.to}, moment = ${new Date(made.at)}, bytes = ${made.bytes}, rows = ${made.rows}, version = ${version}
    where org_id = ${tx.orgId} and id = ${id} and state = 'making'`
}
export async function setCopyFailed(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.hosted.copy_failed')`update studio_hosted_copies set state = 'failed' where org_id = ${tx.orgId} and id = ${id} and state = 'making'`
}
/** The place said that nothing of it is there any more. */
export async function setCopyDeleted(tx: OrgTx, id: string, at: Date): Promise<void> {
  await tx.named('studio.hosted.copy_deleted')`update studio_hosted_copies set state = 'deleted', deleted_at = ${at} where org_id = ${tx.orgId} and id = ${id} and state <> 'deleted'`
}
export async function setAllCopiesDeleted(tx: OrgTx, hostedId: string, at: Date): Promise<void> {
  await tx.named('studio.hosted.copies_deleted')`update studio_hosted_copies set state = 'deleted', deleted_at = ${at} where org_id = ${tx.orgId} and hosted_id = ${hostedId} and state <> 'deleted'`
  await tx.named('studio.hosted.exports_deleted')`update studio_hosted_exports set state = 'deleted', deleted_at = ${at} where org_id = ${tx.orgId} and hosted_id = ${hostedId} and state <> 'deleted'`
}
/** Another line of the log began: that is how far the one of before goes. */
export async function setChainEnds(tx: OrgTx, hostedId: string, chain: string, until: Date): Promise<void> {
  await tx.named('studio.hosted.chain_ends')`update studio_hosted_copies set until_at = ${until} where org_id = ${tx.orgId} and hosted_id = ${hostedId} and chain = ${chain} and until_at is null`
}

/** When it was tried last to make one, and how many of the last ones were not made. */
export async function lastCopies(tx: OrgTx, hostedId: string): Promise<{ failedAt: Date | null; failed: number }> {
  const [row] = await tx.named('studio.hosted.copies_failed')<{ failedAt: Date | null; failed: number }>`
    select max(began_at) as "failedAt", count(*)::int as failed from studio_hosted_copies where org_id = ${tx.orgId} and hosted_id = ${hostedId} and state = 'failed'
      and began_at > coalesce((select max(began_at) from studio_hosted_copies where org_id = ${tx.orgId} and hosted_id = ${hostedId} and state in ('made', 'deleted')), '-infinity')`
  return row!
}

// ── one that is brought back ─────────────────────────────────────────────────

export type RestoreKind = 'tried' | 'update' | 'asked' | 'lost'
export type RestoreState = 'asked' | 'making' | 'ready' | 'using' | 'done' | 'failed' | 'thrown' | 'refused' | 'withdrawn' | 'expired'

/** What came of it: numbers, and names of tables of ours. */
export interface RestoreResult {
  rows?: { tables: number; rows: number; different: string[] } | null
  record?: { areas: number; runs: number; events: number; lists: number; openRuns: number; problems: number; notInEngine: number; keysMissing: number } | null
  files?: { named: number; lost: number } | null
  failed?: string | null
  check?: string | null
  tablesMs?: number | null
  startMs?: number | null
  /** Until it was all there. */
  ms?: number
  bytes?: number
  /** Of one that took the place of the Runtime: how many files came back, and what was done outside after its moment. Null: nobody knows that. */
  filesBack?: number | null
  doneSince?: number | null
}

export interface RestoreRow {
  id: string
  hostedId: string
  kind: RestoreKind
  state: RestoreState
  copyId: string
  pointId: string
  toKind: 'point' | 'at' | 'end'
  toAt: Date | null
  image: string
  askedBy: string | null
  askedByName: string | null
  askedAt: Date
  reason: string
  confirmedBy: string | null
  confirmedByName: string | null
  confirmedAt: Date | null
  endedBy: string | null
  endedByName: string | null
  endedAt: Date | null
  begunAt: Date | null
  readyAt: Date | null
  untilAt: Date | null
  label: string | null
  machineId: string | null
  machineRef: string | null
  machineUrl: string | null
  machineSince: Date | null
  door: Uint8Array | null
  phase: string | null
  done: number
  whole: number
  /** The one that its database has. */
  moment: Date | null
  problem: string | null
  tries: number
  result: RestoreResult | null
  oldSpace: string | null
  oldSpaceUntil: Date | null
  spaceGoneAt: Date | null
}
const restoreWith = (tx: Tx) => tx.fragment`
  r.id, r.hosted_id as "hostedId", r.kind, r.state, r.copy_id as "copyId", r.point_id as "pointId", r.to_kind as "toKind", r.to_at as "toAt", r.image, r.asked_by as "askedBy", a.display_name as "askedByName", r.asked_at as "askedAt", r.reason,
  r.confirmed_by as "confirmedBy", c.display_name as "confirmedByName", r.confirmed_at as "confirmedAt", r.ended_by as "endedBy", e.display_name as "endedByName", r.ended_at as "endedAt", r.begun_at as "begunAt", r.ready_at as "readyAt",
  r.until_at as "untilAt", r.label, r.machine_id as "machineId", r.machine_ref as "machineRef", r.machine_url as "machineUrl", r.machine_since as "machineSince", r.door_encrypted as door, r.phase, r.done::float8 as done, r.whole::float8 as whole,
  r.moment, r.problem, r.tries, r.result, r.old_space as "oldSpace", r.old_space_until as "oldSpaceUntil", r.space_gone_at as "spaceGoneAt"
  from studio_hosted_restores r left join users a on a.id = r.asked_by left join users c on c.id = r.confirmed_by left join users e on e.id = r.ended_by`

export const readRestore = async (tx: OrgTx, id: string): Promise<RestoreRow | null> => (await tx.named('studio.hosted.restore')<RestoreRow>`select ${restoreWith(tx)} where r.org_id = ${tx.orgId} and r.id = ${id}`)[0] ?? null
/** Those of which something has to be done: they are under way, or their volume or the one of before is still there. */
export const listOpenRestores = (tx: OrgTx, hostedId: string): Promise<RestoreRow[]> =>
  tx.named('studio.hosted.restores_open')<RestoreRow>`
    select ${restoreWith(tx)} where r.org_id = ${tx.orgId} and r.hosted_id = ${hostedId} and (r.ended_at is null or r.machine_id is not null or (r.begun_at is not null and r.space_gone_at is null) or r.old_space is not null)
    order by r.asked_at, r.id`
/** The last one of these kinds. `isOver`: which has ended. */
export async function lastRestore(tx: OrgTx, hostedId: string, kinds: readonly RestoreKind[], isOver = false): Promise<RestoreRow | null> {
  const [row] = await tx.named('studio.hosted.restore_last')<RestoreRow>`
    select ${restoreWith(tx)} where r.org_id = ${tx.orgId} and r.hosted_id = ${hostedId} and r.kind = any(${textList(tx, kinds)}) and (not ${isOver} or r.ended_at is not null)
    order by r.asked_at desc, r.id desc limit 1`
  return row ?? null
}

/** Each volume that a Runtime ever had, and those of the copies beside it. */
export const spacesOf = async (tx: OrgTx, hostedId: string): Promise<string[]> => [
  hostedId,
  ...(await tx.named('studio.hosted.spaces')<{ id: string }>`select id::text from studio_hosted_restores where org_id = ${tx.orgId} and hosted_id = ${hostedId} and (begun_at is not null or confirmed_at is not null)`).map(({ id }) => id),
]

export interface NewRestore {
  id: string
  hostedId: string
  kind: RestoreKind
  state: 'asked' | 'making' | 'using'
  begin: BeginCopy
  image: string
  askedBy?: string | null
  reason?: string
  label?: string | null
  untilAt?: Date | null
  /** What it goes back to, where that is known before it is made. */
  moment?: Date | null
  oldSpace?: { id: string; until: Date } | null
}
/** False: one of this kind is there already. */
export async function insertRestore(tx: OrgTx, one: NewRestore, at: Date): Promise<boolean> {
  const { begin, oldSpace } = one
  const rows = await tx.named('studio.hosted.restore_begins')`
    insert into studio_hosted_restores (id, org_id, hosted_id, kind, state, copy_id, point_id, to_kind, to_at, image, asked_by, asked_at, reason, begun_at, until_at, moment, label, old_space, old_space_until)
    values (${one.id}, ${tx.orgId}, ${one.hostedId}, ${one.kind}, ${one.state}, ${begin.base}, ${begin.point}, ${begin.to.kind}, ${begin.to.kind === 'at' ? new Date(begin.to.at) : null}, ${one.image}, ${one.askedBy ?? null}, ${at},
      ${one.reason ?? ''}, ${one.state === 'asked' ? null : at}, ${one.untilAt ?? null}, ${one.moment ?? null}, ${one.label ?? null}, ${oldSpace?.id ?? null}, ${oldSpace?.until ?? null})
    on conflict (org_id, hosted_id, kind) where ended_at is null do nothing returning 1`
  return rows.length > 0
}

export const beginOf = ({ id, copyId, pointId, toKind, toAt }: Pick<RestoreRow, 'id' | 'copyId' | 'pointId' | 'toKind' | 'toAt'>): BeginCopy => ({ id, base: copyId, point: pointId, to: toKind === 'at' ? { kind: 'at', at: toAt!.toISOString() } : { kind: toKind } })

/** Throws a `Moved` when it is in another state now. */
export async function changeRestore(tx: OrgTx, one: Pick<RestoreRow, 'id' | 'state'>, name: string, set: ReturnType<Tx['fragment']>): Promise<RestoreRow> {
  const rows = await tx.named(`studio.hosted.restore_${name}`)`update studio_hosted_restores set ${set} where org_id = ${tx.orgId} and id = ${one.id} and state = ${one.state} returning 1`
  const row = rows.length > 0 ? await readRestore(tx, one.id) : null
  if (!row) throw new Moved()
  return row
}
export const endRestore = (tx: OrgTx, one: Pick<RestoreRow, 'id' | 'state'>, to: Exclude<RestoreState, 'asked' | 'making' | 'ready' | 'using'>, at: Date, more: { by?: string | null; problem?: string | null; result?: RestoreResult } = {}): Promise<RestoreRow> =>
  changeRestore(tx, one, `to_${to}`, tx.fragment`
    state = ${to}, ended_at = ${at}, ended_by = ${more.by ?? null}, problem = coalesce(${more.problem ?? null}, problem), result = coalesce(${more.result ? JSON.stringify(more.result) : null}::text::jsonb, result), done = 0, whole = 0`)

/** Machines beside a Runtime that are there in the whole region: only so many are made at once. */
export async function countBeside(db: Db, region: string): Promise<number> {
  const [row] = await db.system(
    'studio.hosted',
    (tx) => tx.named('studio.hosted.beside')<{ n: number }>`select count(*)::int as n from studio_hosted_restores r join studio_hosted h on h.org_id = r.org_id and h.id = r.hosted_id where r.machine_id is not null and h.region = ${region}`,
    { name: 'studio.hosted.beside' },
  )
  return row!.n
}

// ── its versions ─────────────────────────────────────────────────────────────

export type UpdateState = 'announced' | 'copying' | 'checking' | 'changing' | 'done' | 'failed' | 'back' | 'withdrawn'
/** What went over to the new version. Null: the one of before did not say what there was. */
export interface UpdateResult {
  runs: number
  conversations: number
  lost: number
}
export interface UpdateRow {
  id: string
  state: UpdateState
  fromImage: string
  toImage: string
  fromVersion: string | null
  toVersion: string
  isSecurity: boolean
  announcedAt: Date
  beginsAt: Date
  askedBy: string | null
  askedByName: string | null
  askedAt: Date | null
  copyId: string | null
  checkId: string | null
  begunAt: Date | null
  changedAt: Date | null
  endedAt: Date | null
  heldMs: number | null
  needsMs: number | null
  problem: string | null
  result: UpdateResult | null
  tries: number
}
const updateWith = (tx: Tx) => tx.fragment`
  v.id, v.state, v.from_image as "fromImage", v.to_image as "toImage", v.from_version as "fromVersion", v.to_version as "toVersion", v.is_security as "isSecurity", v.announced_at as "announcedAt", v.begins_at as "beginsAt", v.asked_by as "askedBy",
  a.display_name as "askedByName", v.asked_at as "askedAt", v.copy_id as "copyId", v.check_id as "checkId", v.begun_at as "begunAt", v.changed_at as "changedAt", v.ended_at as "endedAt", v.held_ms as "heldMs", v.needs_ms as "needsMs", v.problem, v.result,
  v.tries from studio_hosted_updates v left join users a on a.id = v.asked_by`

export async function openUpdate(tx: OrgTx, hostedId: string): Promise<UpdateRow | null> {
  const [row] = await tx.named('studio.hosted.update_open')<UpdateRow>`select ${updateWith(tx)} where v.org_id = ${tx.orgId} and v.hosted_id = ${hostedId} and v.ended_at is null`
  return row ?? null
}
/** The last one that took place, or that did not come to its end. */
export async function lastUpdate(tx: OrgTx, hostedId: string): Promise<UpdateRow | null> {
  const [row] = await tx.named('studio.hosted.update_last')<UpdateRow>`
    select ${updateWith(tx)} where v.org_id = ${tx.orgId} and v.hosted_id = ${hostedId} and v.state in ('done', 'failed', 'back') order by v.ended_at desc, v.id desc limit 1`
  return row ?? null
}
/** This image was tried here already and did not work: it is not tried again by itself. */
export async function wasRefused(tx: OrgTx, hostedId: string, image: string): Promise<boolean> {
  const rows = await tx.named('studio.hosted.update_refused')`select 1 from studio_hosted_updates where org_id = ${tx.orgId} and hosted_id = ${hostedId} and to_image = ${image} and state in ('failed', 'back') limit 1`
  return rows.length > 0
}

export type NewUpdate = Pick<UpdateRow, 'id' | 'fromImage' | 'toImage' | 'fromVersion' | 'toVersion' | 'isSecurity' | 'announcedAt' | 'beginsAt'>
export async function insertUpdate(tx: OrgTx, hostedId: string, one: NewUpdate): Promise<UpdateRow | null> {
  await tx.named('studio.hosted.update_announce')`
    insert into studio_hosted_updates (id, org_id, hosted_id, from_image, to_image, from_version, to_version, is_security, announced_at, begins_at)
    values (${one.id}, ${tx.orgId}, ${hostedId}, ${one.fromImage}, ${one.toImage}, ${one.fromVersion}, ${one.toVersion}, ${one.isSecurity}, ${one.announcedAt}, ${one.beginsAt}) on conflict (org_id, hosted_id) where ended_at is null do nothing`
  return openUpdate(tx, hostedId)
}
export async function changeUpdate(tx: OrgTx, one: Pick<UpdateRow, 'id' | 'state'>, name: string, set: ReturnType<Tx['fragment']>): Promise<UpdateRow> {
  const rows = await tx.named(`studio.hosted.update_${name}`)`update studio_hosted_updates set ${set} where org_id = ${tx.orgId} and id = ${one.id} and state = ${one.state} returning 1`
  const [row] = rows.length > 0 ? await tx.named('studio.hosted.update')<UpdateRow>`select ${updateWith(tx)} where v.org_id = ${tx.orgId} and v.id = ${one.id}` : []
  if (!row) throw new Moved()
  return row
}

// ── its exports while it works ───────────────────────────────────────────────

export interface ExportRow {
  id: string
  hostedId: string
  state: 'making' | 'made' | 'failed' | 'deleted'
  askedBy: string | null
  askedByName: string | null
  askedAt: Date
  madeAt: Date | null
  bytes: number | null
  files: number | null
  sha256: string | null
  tries: number
  deleteAt: Date | null
  deletedAt: Date | null
}
const exportWith = (tx: Tx) => tx.fragment`
  x.id, x.hosted_id as "hostedId", x.state, x.asked_by as "askedBy", a.display_name as "askedByName", x.asked_at as "askedAt", x.made_at as "madeAt", x.bytes::float8 as bytes, x.files, x.sha256, x.tries, x.delete_at as "deleteAt", x.deleted_at as "deletedAt"
  from studio_hosted_exports x left join users a on a.id = x.asked_by`

export async function readExport(tx: OrgTx, id: string): Promise<ExportRow | null> {
  const [row] = await tx.named('studio.hosted.export_row')<ExportRow>`select ${exportWith(tx)} where x.org_id = ${tx.orgId} and x.id = ${id}`
  return row ?? null
}
/** The one that is being made, or the last one that was made and is still there. */
export async function lastExport(tx: OrgTx, hostedId: string): Promise<ExportRow | null> {
  const [row] = await tx.named('studio.hosted.export_last')<ExportRow>`select ${exportWith(tx)} where x.org_id = ${tx.orgId} and x.hosted_id = ${hostedId} order by x.asked_at desc, x.id desc limit 1`
  return row ?? null
}
/** Those that are being made, and those whose time is over. */
export const exportsToDo = (tx: OrgTx, hostedId: string, at: Date): Promise<ExportRow[]> =>
  tx.named('studio.hosted.exports_due')<ExportRow>`
    select ${exportWith(tx)} where x.org_id = ${tx.orgId} and x.hosted_id = ${hostedId} and (x.state = 'making' or (x.state in ('made', 'failed') and x.delete_at <= ${at})) order by x.asked_at, x.id`
/** The files of the ones before, when a new one is there. */
export const exportsBefore = (tx: OrgTx, hostedId: string, id: string): Promise<ExportRow[]> =>
  tx.named('studio.hosted.exports_before')<ExportRow>`select ${exportWith(tx)} where x.org_id = ${tx.orgId} and x.hosted_id = ${hostedId} and x.state in ('made', 'failed') and x.id <> ${id} order by x.asked_at, x.id`
/** False: one is being made already. */
export async function insertExport(tx: OrgTx, hostedId: string, askedBy: string, at: Date): Promise<string | null> {
  const [row] = await tx.named('studio.hosted.export_begins')<{ id: string }>`
    insert into studio_hosted_exports (id, org_id, hosted_id, asked_by, asked_at) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${hostedId}, ${askedBy}, ${at}) on conflict (org_id, hosted_id) where state = 'making' do nothing returning id::text`
  return row?.id ?? null
}
export async function changeExport(tx: OrgTx, one: Pick<ExportRow, 'id' | 'state'>, name: string, set: ReturnType<Tx['fragment']>): Promise<void> {
  await tx.named(`studio.hosted.export_${name}`)`update studio_hosted_exports set ${set} where org_id = ${tx.orgId} and id = ${one.id} and state = ${one.state}`
}

/** Nothing that a person wrote and nothing that opens something is left of them, once the Runtime has ended. When and how it was stays. */
export async function forgetOfCopies(tx: OrgTx, hostedId: string, at: Date): Promise<void> {
  await tx.named('studio.hosted.restores_end')`
    update studio_hosted_restores set reason = '', door_encrypted = null, machine_id = null, machine_ref = null, machine_url = null, machine_since = null, label = null, old_space = null, old_space_until = null,
      space_gone_at = coalesce(space_gone_at, case when begun_at is not null then ${at}::timestamptz end), state = case when ended_at is null then 'withdrawn' else state end, ended_at = coalesce(ended_at, ${at})
    where org_id = ${tx.orgId} and hosted_id = ${hostedId}`
  await tx.named('studio.hosted.updates_end')`update studio_hosted_updates set state = 'withdrawn', ended_at = ${at} where org_id = ${tx.orgId} and hosted_id = ${hostedId} and ended_at is null`
}

// ── the history ──────────────────────────────────────────────────────────────

export interface Page {
  /** A part of what stands in a line, or of a day such as 2026-12-12 by the clock of `timeZone`. */
  find: string
  language: AppLanguageCode
  timeZone: string
  after: { at: string | null; id: string | null }
  most: number
}
export interface Found<T> {
  /** One more than asked for says that there are more. */
  rows: T[]
  total: number
}
/** The times that stand in a line have this text, by the clock of whoever looks. */
const isAt = (tx: OrgTx, { find, timeZone }: Page, times: readonly SqlFragment[]): SqlFragment =>
  tx.fragment`concat_ws(chr(10), ${times.map((at) => tx.fragment`to_char(${at} at time zone ${timeZone}, 'YYYY-MM-DD HH24:MI')`).reduce((all, one) => tx.fragment`${all}, ${one}`)}) ~ ${lookedForIn(find)}`
/** One of the people of a line has this name. */
const isBy = (tx: OrgTx, what: string, people: SqlFragment): SqlFragment => tx.fragment`exists (select 1 from users u where u.id in (${people}) and u.display_name ~ ${what})`

export async function findCopies(tx: OrgTx, hostedId: string, page: Page): Promise<Found<CopyRow>> {
  const { find, after, most } = page
  const [what, codes] = [lookedForIn(find), codesWith(find, page.language)]
  const found = tx.fragment`org_id = ${tx.orgId} and hosted_id = ${hostedId} and (${find === ''} or why = any(${textList(tx, codes.why)}) or state = any(${textList(tx, codes.copies)}) or version ~ ${what}
    or ${isAt(tx, page, [tx.fragment`coalesce(moment, began_at)`, tx.fragment`deleted_at`])})`
  const rows = await tx.named('studio.hosted.copies_found')<CopyRow>`
    select ${copyWith(tx)} where ${found} and (${after.id}::uuid is null or (began_at, id) < (${after.at}::timestamptz, ${after.id}::uuid)) order by began_at desc, id desc limit ${most + 1}`
  const [all] = await tx.named('studio.hosted.copies_count')<{ n: number }>`select count(*)::int as n from studio_hosted_copies where ${found}`
  return { rows, total: all!.n }
}
/** Without those with which a new version was checked: they belong to the version. */
export async function findRestores(tx: OrgTx, hostedId: string, page: Page): Promise<Found<RestoreRow>> {
  const { find, after, most } = page
  const [what, codes] = [lookedForIn(find), codesWith(find, page.language)]
  const found = tx.fragment`r.org_id = ${tx.orgId} and r.hosted_id = ${hostedId} and r.kind <> 'update' and (${find === ''} or r.reason ~ ${what}
    or case when r.kind = 'tried' and r.ended_at is not null then case when r.state = 'done' then 'done' else 'failed' end = any(${textList(tx, codes.tried)}) else r.state = any(${textList(tx, codes.restores)}) end
    or ${isAt(tx, page, [tx.fragment`r.asked_at`, tx.fragment`case when r.kind <> 'tried' then coalesce(r.moment, r.to_at) end`, tx.fragment`case when r.kind = 'asked' then r.confirmed_at end`, tx.fragment`case when r.kind = 'asked' then r.ended_at end`])}
    or ${isBy(tx, what, tx.fragment`r.asked_by, r.confirmed_by, r.ended_by`)})`
  const rows = await tx.named('studio.hosted.restores_found')<RestoreRow>`
    select ${restoreWith(tx)} where ${found} and (${after.id}::uuid is null or (r.asked_at, r.id) < (${after.at}::timestamptz, ${after.id}::uuid)) order by r.asked_at desc, r.id desc limit ${most + 1}`
  const [all] = await tx.named('studio.hosted.restores_count')<{ n: number }>`select count(*)::int as n from studio_hosted_restores r where ${found}`
  return { rows, total: all!.n }
}
export async function findUpdates(tx: OrgTx, hostedId: string, page: Page): Promise<Found<UpdateRow>> {
  const { find, after, most } = page
  const [what, codes] = [lookedForIn(find), codesWith(find, page.language)]
  const found = tx.fragment`v.org_id = ${tx.orgId} and v.hosted_id = ${hostedId} and (${find === ''} or v.from_version ~ ${what} or v.to_version ~ ${what} or case when v.state = 'copying' then 'checking' else v.state end = any(${textList(tx, codes.updates)})
    or ${isAt(tx, page, [tx.fragment`v.announced_at`, tx.fragment`v.begins_at`, tx.fragment`v.ended_at`])} or ${isBy(tx, what, tx.fragment`v.asked_by`)})`
  const rows = await tx.named('studio.hosted.updates_found')<UpdateRow>`
    select ${updateWith(tx)} where ${found} and (${after.id}::uuid is null or (v.announced_at, v.id) < (${after.at}::timestamptz, ${after.id}::uuid)) order by v.announced_at desc, v.id desc limit ${most + 1}`
  const [all] = await tx.named('studio.hosted.updates_count')<{ n: number }>`select count(*)::int as n from studio_hosted_updates v where ${found}`
  return { rows, total: all!.n }
}
export async function findExports(tx: OrgTx, hostedId: string, page: Page): Promise<Found<ExportRow>> {
  const { find, after, most } = page
  const [what, codes] = [lookedForIn(find), codesWith(find, page.language)]
  const found = tx.fragment`x.org_id = ${tx.orgId} and x.hosted_id = ${hostedId} and (${find === ''} or x.state = any(${textList(tx, codes.copies)})
    or ${isAt(tx, page, [tx.fragment`x.asked_at`, tx.fragment`coalesce(x.deleted_at, case when x.state = 'made' then x.delete_at end)`])} or ${isBy(tx, what, tx.fragment`x.asked_by`)})`
  const rows = await tx.named('studio.hosted.exports_found')<ExportRow>`
    select ${exportWith(tx)} where ${found} and (${after.id}::uuid is null or (x.asked_at, x.id) < (${after.at}::timestamptz, ${after.id}::uuid)) order by x.asked_at desc, x.id desc limit ${most + 1}`
  const [all] = await tx.named('studio.hosted.exports_count')<{ n: number }>`select count(*)::int as n from studio_hosted_exports x where ${found}`
  return { rows, total: all!.n }
}
