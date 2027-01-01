/**
 * What people see of the copies and the versions of the hosted Runtime of their organisation, and what they do with them (RDY-7): they ask for a moment of before, say yes or no to that, put it in place, choose the hours of an
 * update, and take everything along. What then happens is a job (../steps.ts), which looks at once.
 */
import type { OrgTx } from '@nexgile/db'
import {
  type AppLanguageCode, STUDIO_HOSTED_COPIES as C, type StudioHostedAskRestore, type StudioHostedCopies, type StudioHostedCopy, type StudioHostedExport, type StudioHostedHistory, type StudioHostedHistoryOf, type StudioHostedRestore, type StudioHostedTakeaway,
  type StudioHostedUpdate, type StudioHostedWindowTime,
} from '@nexgile/platform-client'
import { ApiError } from '../../../../http/errors.ts'
import type { Notifier } from '../../../../notifications/notify.ts'
import type { StudioActor } from '../../../projects/service.ts'
import { newLabel } from '../../service.ts'
import { cursorOf, readCursor } from '../../watch/service.ts'
import { hurryHosted } from '../heard.ts'
import { addressOfExport, hold, type HostedRights, type HostedServiceEnv, none, open, personOf, record, refuse, wrong } from '../service.ts'
import { addressIn, type HostedRegion } from '../settings.ts'
import { edit, findHosted, type HostedRow, lockOpenHosted, Moved } from '../store.ts'
import { whoHears } from '../who.ts'
import {
  type CopyRow, changeRestore, endRestore, type ExportRow, findCopies, findExports, findRestores, findUpdates, insertExport, insertRestore, lastExport, lastRestore, lastUpdate, listCopies, openUpdate, readCopy, readExport, readRestore,
  type RestoreRow, type UpdateRow,
} from './store.ts'
import { tellPeople } from './tell.ts'
import { beginAt, beginWith, madeOf, nextWindow, rangesOf } from './time.ts'
import { comeNow, moveToWindow } from './updates.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** One that ended is shown on the page for so long; then it stands in the history alone. */
const SHOWN_MS = 7 * DAY

export interface CopiesEnv extends HostedServiceEnv {
  notifier: Notifier
}
/** Who looks: some of it is for them. */
export interface Looks {
  userId: string | null
  may: HostedRights
}

/** An Owner who is signed in: the routes let nobody else through. */
function userOf({ userId }: StudioActor): string {
  if (userId === null) throw new ApiError('unauthenticated')
  return userId
}
const iso = (at: Date | null): string | null => at?.toISOString() ?? null

// ── how it looks ─────────────────────────────────────────────────────────────

export const copyJson = ({ id, why, state, moment, beganAt, bytes, rows, deletedAt }: CopyRow): StudioHostedCopy => ({ id, why, state, at: iso(moment), beganAt: beganAt.toISOString(), bytes, rows, deletedAt: iso(deletedAt) })

export function restoreJson(row: RestoreRow, region: HostedRegion | null, { userId, may }: Looks): StudioHostedRestore {
  const { result } = row
  const rows = result?.rows?.rows ?? null
  return {
    id: row.id, kind: row.kind as StudioHostedRestore['kind'], state: row.state, moment: iso(row.moment ?? row.toAt), askedBy: personOf(row.askedBy, row.askedByName), askedAt: row.askedAt.toISOString(), reason: row.reason,
    answeredBy: personOf(row.confirmedBy, row.confirmedByName), answeredAt: iso(row.confirmedAt), readyAt: iso(row.readyAt), endedBy: personOf(row.endedBy, row.endedByName), endedAt: iso(row.endedAt),
    until: row.state === 'asked' || row.state === 'ready' ? iso(row.untilAt) : null, address: row.state === 'ready' && region ? addressIn(region, row.label!) : null,
    progress: (row.state === 'making' || row.state === 'using') && (row.phase === 'copy' || row.phase === 'log') ? { phase: row.phase, done: row.done, all: row.whole } : null,
    problem: row.endedAt ? (row.problem as StudioHostedRestore['problem']) : null,
    found: result && {
      rows, runs: result.record?.runs ?? null, openRuns: result.record?.openRuns ?? null, files: result.filesBack ?? result.files?.named ?? null, minutes: result.ms === undefined ? null : Math.max(1, Math.round(result.ms / MINUTE)),
      doneSince: result.doneSince ?? null,
    },
    mayAnswer: row.state === 'asked' && may.manage && userId !== null && userId !== row.askedBy,
  }
}

export const updateJson = (row: UpdateRow): StudioHostedUpdate => ({
  id: row.id, state: row.state === 'copying' ? 'checking' : row.state, from: row.fromVersion, to: row.toVersion, isSecurity: row.isSecurity, announcedAt: row.announcedAt.toISOString(), beginsAt: row.beginsAt.toISOString(),
  askedBy: personOf(row.askedBy, row.askedByName), endedAt: iso(row.endedAt), heldMs: row.heldMs, awayMs: row.needsMs, work: row.result && { runs: row.result.runs, conversations: row.result.conversations, lost: row.result.lost },
  problem: row.problem as StudioHostedUpdate['problem'],
})

export const exportJson = (row: ExportRow): StudioHostedTakeaway => ({
  id: row.id, state: row.state, askedBy: personOf(row.askedBy, row.askedByName), askedAt: row.askedAt.toISOString(), madeAt: iso(row.madeAt), bytes: row.bytes, files: row.files, sha256: row.sha256, deletesAt: iso(row.deleteAt), deletedAt: iso(row.deletedAt),
})

/** One a day, the newest of each day, without the moments: to each of them it goes back exactly. */
function daysOf(copies: readonly CopyRow[]): StudioHostedCopies['days'] {
  const days = new Map<string, { id: string; at: string }>()
  for (const { id, moment } of madeOf(copies)) {
    const at = moment.toISOString()
    if (!days.has(at.slice(0, 10))) days.set(at.slice(0, 10), { id, at })
  }
  return [...days.values()].slice(0, 200)
}

export async function lookAtCopies({ config, reach, now }: Pick<HostedServiceEnv, 'config' | 'reach' | 'now'>, tx: OrgTx, looks: Looks): Promise<StudioHostedCopies> {
  const row = await findHosted(tx)
  if (!row) throw none()
  const at = now()
  const region = reach.get(row.region) ?? null
  const copies = await listCopies(tx, row.id)
  const [whole] = madeOf(copies)
  const tried = await lastRestore(tx, row.id, ['tried'], true)
  const restore = await lastRestore(tx, row.id, ['asked', 'lost'])
  const [update, before, exported] = [await openUpdate(tx, row.id), await lastUpdate(tx, row.id), await lastExport(tx, row.id)]
  const isThere = row.state !== 'ending' && row.state !== 'ended'
  return {
    hostedId: row.id, edits: row.edits, hasPlace: region?.copies != null, copiedUntil: isThere ? iso(row.copiedUntil) : null, problem: isThere ? (row.copiesProblem as StudioHostedCopies['problem']) : null, whole: whole ? copyJson(whole) : null,
    moments: rangesOf(copies, row, at).slice(0, 200).map(({ from, to }) => ({ from: from.toISOString(), to: to.toISOString() })), days: daysOf(copies),
    tried: tried && restoreJson(tried, region?.region ?? null, looks),
    restore: restore && (!restore.endedAt || at - restore.endedAt.getTime() < SHOWN_MS) ? restoreJson(restore, region?.region ?? null, looks) : null,
    others: (await whoHears(tx, null)).filter((id) => id !== looks.userId).length,
    version: row.version, newest: isThere && config.version !== '' && config.image !== row.image ? config.version : null,
    window: { day: row.windowDay, hour: row.windowHour, timeZone: row.windowZone, nextAt: nextWindow(row, at).toISOString() }, update: update && updateJson(update), lastUpdate: before && updateJson(before),
    export: exported && exported.state !== 'deleted' ? exportJson(exported) : null,
  }
}

export async function historyOf({ reach }: Pick<HostedServiceEnv, 'reach'>, tx: OrgTx, looks: Looks, { of, after, ...looked }: { of: StudioHostedHistoryOf; find: string; language: AppLanguageCode; timeZone: string; after?: string | undefined }): Promise<StudioHostedHistory> {
  const row = await findHosted(tx)
  if (!row) throw none()
  const all: StudioHostedHistory = { copies: [], restores: [], updates: [], exports: [], next: null, total: 0 }
  const page = { ...looked, after: readCursor(after), most: C.list }
  const paged = <T extends { id: string }>({ rows, total }: { rows: T[]; total: number }, at: (one: T) => Date): T[] => {
    const shown = rows.slice(0, C.list)
    Object.assign(all, { total, next: rows.length > C.list ? cursorOf(at(shown.at(-1)!), shown.at(-1)!.id) : null })
    return shown
  }
  if (of === 'copies') all.copies = paged(await findCopies(tx, row.id, page), (one) => one.beganAt).map(copyJson)
  else if (of === 'restores') all.restores = paged(await findRestores(tx, row.id, page), (one) => one.askedAt).map((one) => restoreJson(one, reach.get(row.region)?.region ?? null, looks))
  else if (of === 'updates') all.updates = paged(await findUpdates(tx, row.id, page), (one) => one.announcedAt).map(updateJson)
  else all.exports = paged(await findExports(tx, row.id, page), (one) => one.askedAt).map(exportJson)
  return all
}

// ── what people do ───────────────────────────────────────────────────────────

const hurry = (env: Pick<HostedServiceEnv, 'queue' | 'now'>, tx: OrgTx, id: string): Promise<void> => hurryHosted(env.queue, env.now)(tx, id)
const changed = () => refuse('changed', 'Somebody else changed it meanwhile. Look at it again.')
const orChanged = (err: unknown): never => {
  throw err instanceof Moved ? changed() : err
}

/** The one that works now: only that can be copied, and only its place can be taken. */
async function holdReady(tx: OrgTx): Promise<HostedRow> {
  const row = await hold(tx, null)
  if (row.state !== 'ready') throw refuse('not_ready', 'The Runtime does not work at this moment. Try again as soon as it does.')
  return row
}

/** An Owner wants a moment of before back. Nothing is made before a second person says yes. */
export async function askForRestore(env: CopiesEnv, tx: OrgTx, actor: StudioActor, { hostedId, to, reason }: StudioHostedAskRestore): Promise<void> {
  const row = await holdReady(tx)
  if (row.id !== hostedId) throw changed()
  if (!env.reach.get(row.region)?.copies) throw refuse('no_copies', 'There are no copies of this Runtime.')
  if ((await whoHears(tx, null)).every((id) => id === actor.userId)) throw refuse('nobody_else', 'A second Owner or Admin has to say yes, and there is none. Make somebody an Admin first.')
  const now = env.now()
  const at = new Date(now)
  const id = Bun.randomUUIDv7()
  let begin = null
  let moment: Date
  if ('at' in to) {
    moment = new Date(to.at)
    begin = beginAt(id, moment, await listCopies(tx, row.id), row, now)
    if (!begin) throw wrong('to.at', 'is no moment that was copied. Choose one within the times on the page')
  } else {
    const copy = await readCopy(tx, to.copyId)
    if (copy?.hostedId !== row.id || copy.state !== 'made') throw wrong('to.copyId', 'is no copy of this Runtime that is there')
    moment = copy.moment!
    begin = beginWith(id, copy)
  }
  const made = await insertRestore(tx, { id, hostedId: row.id, kind: 'asked', state: 'asked', begin, image: row.image, askedBy: actor.userId, reason, moment, untilAt: new Date(now + C.answerHours * HOUR) }, at)
  if (!made) throw refuse('is_asked', 'A restore is under way already. End that one first.')
  await record(env, tx, actor, 'studio.hosted.restore_asked', row.id, { restoreId: id, moment: moment.toISOString(), reason: reason.slice(0, 200) })
  const asked = (await readRestore(tx, id))!
  await tellPeople(tx, env, null, { type: 'studio.hosted.restore', payload: { hostedId: row.id, what: 'asked', name: asked.askedByName?.slice(0, 200) ?? null, moment: moment.toISOString() } }, `${id}:asked`)
}

/** The one of this id, of the Runtime of now. */
async function restoreOf(tx: OrgTx, id: string): Promise<{ row: HostedRow; one: RestoreRow }> {
  const row = await hold(tx, null)
  const one = await readRestore(tx, id)
  if (one?.hostedId !== row.id || one.kind !== 'asked') throw new ApiError('not_found', 'There is no such restore.')
  return { row, one }
}

/** Another Owner or Admin says yes, and the copy is made; or no. */
export async function answerRestore(env: CopiesEnv, tx: OrgTx, actor: StudioActor, id: string, yes: boolean): Promise<void> {
  const { row, one } = await restoreOf(tx, id)
  const now = env.now()
  const at = new Date(now)
  if (one.askedBy === actor.userId) throw refuse('same_person', 'You asked for it. Somebody else has to answer.')
  if (one.state !== 'asked' || one.untilAt!.getTime() <= now) throw refuse('answered', 'It is answered already, or its time is over.')
  if (!yes) await endRestore(tx, one, 'refused', at, { by: actor.userId }).catch(orChanged)
  else {
    // its time can have run out since it was asked for
    const copies = await listCopies(tx, row.id)
    const isThere = one.toKind === 'at' ? beginAt(one.id, one.toAt!, copies, row, now) !== null : copies.some((copy) => copy.id === one.copyId && copy.state === 'made')
    if (!isThere) throw refuse('over', 'This moment is not among the copies any more. Ask for another one.')
    await changeRestore(tx, one, 'yes', tx.fragment`state = 'making', confirmed_by = ${actor.userId}, confirmed_at = ${at}, begun_at = ${at}, until_at = null, label = ${newLabel()}`).catch(orChanged)
  }
  await record(env, tx, actor, 'studio.hosted.restore_answered', row.id, { restoreId: id, yes })
  await hurry(env, tx, row.id)
}

/** The copy that people looked at takes the place of the Runtime. */
export async function useRestore(env: CopiesEnv, tx: OrgTx, actor: StudioActor, id: string): Promise<void> {
  const { row, one } = await restoreOf(tx, id)
  if (one.state !== 'ready' || one.untilAt!.getTime() <= env.now()) throw refuse('not_there', 'The copy is not there any more, or not yet.')
  if (row.state !== 'ready') throw refuse('not_ready', 'The Runtime does not work at this moment. Try again as soon as it does.')
  await changeRestore(tx, one, 'use', tx.fragment`state = 'using', until_at = null, ended_by = ${actor.userId}`).catch(orChanged)
  await record(env, tx, actor, 'studio.hosted.restore_used', row.id, { restoreId: id, moment: one.moment!.toISOString() })
  await hurry(env, tx, row.id)
}

/** Nobody wants it any more. */
export async function dropRestore(env: CopiesEnv, tx: OrgTx, actor: StudioActor, id: string): Promise<void> {
  const { row, one } = await restoreOf(tx, id)
  const { state } = one
  if (state !== 'asked' && state !== 'making' && state !== 'ready') throw refuse('over', 'It is over, or takes the place of the Runtime already.')
  await endRestore(tx, one, state === 'asked' ? 'withdrawn' : 'thrown', new Date(env.now()), { by: actor.userId }).catch(orChanged)
  await record(env, tx, actor, 'studio.hosted.restore_dropped', row.id, { restoreId: id, was: state })
  await hurry(env, tx, row.id)
}

export async function setWindow(env: CopiesEnv, tx: OrgTx, actor: StudioActor, was: number, { day, hour, timeZone }: StudioHostedWindowTime): Promise<void> {
  const row = await hold(tx, was)
  if (row.windowDay === day && row.windowHour === hour && row.windowZone === timeZone) return
  const now = env.now()
  await edit(tx, row.id, 'set_window', new Date(now), tx.fragment`window_day = ${day}, window_hour = ${hour}, window_zone = ${timeZone}`, false)
  await record(env, tx, actor, 'studio.hosted.window_set', row.id, { day, hour, timeZone })
  await moveToWindow(tx, env, { ...row, windowDay: day, windowHour: hour, windowZone: timeZone }, now).catch(orChanged)
}

/** An Owner wants the announced version now, and not in the window. */
export async function updateNow(env: CopiesEnv, tx: OrgTx, actor: StudioActor, id: string): Promise<void> {
  const row = await holdReady(tx)
  const one = await openUpdate(tx, row.id)
  if (one?.id !== id || one.state !== 'announced') throw refuse('not_announced', 'It has begun already, or is not announced any more.')
  await comeNow(tx, row, one, userOf(actor), env.now()).catch(orChanged)
  await record(env, tx, actor, 'studio.hosted.update_asked', row.id, { updateId: id, version: one.toVersion })
  await hurry(env, tx, row.id)
}

/** Everything in one file, while the Runtime goes on. */
export async function makeExport(env: CopiesEnv, tx: OrgTx, actor: StudioActor, hostedId: string): Promise<void> {
  const row = await holdReady(tx)
  if (row.id !== hostedId) throw changed()
  const id = await insertExport(tx, row.id, userOf(actor), new Date(env.now()))
  if (!id) throw refuse('is_made', 'An export is being made already.')
  await record(env, tx, actor, 'studio.hosted.takeaway_asked', row.id, { exportId: id })
  await hurry(env, tx, row.id)
}

/** Where the file is for the next minutes. */
export async function takeExport(env: CopiesEnv, tx: OrgTx, actor: StudioActor, id: string): Promise<StudioHostedExport> {
  const row = await lockOpenHosted(tx)
  if (!row || !env.reach.has(row.region)) throw none()
  const one = await readExport(tx, id)
  if (one?.hostedId !== row.id) throw new ApiError('not_found', 'There is no such export.')
  if (one.state !== 'made') throw refuse('not_made', one.state === 'making' ? 'The export is still being made.' : 'The file is not there any more.')
  const secrets = await open(env, tx, row)
  await record(env, tx, actor, 'studio.hosted.export_taken', row.id, { bytes: one.bytes! })
  return addressOfExport(env, tx, row, id, secrets)
}
