/**
 * NXT-1: the list of what to do in all connected systems, as a person reads it and decides about it (docs/specs/outside-actions.md).
 *
 * - An agent looks, and the list waits. Nothing is written over there before a person says yes, and only what they saw: a yes names the
 *   version of each entry and the digest of its content, and when one of them is another one now, none of them is done.
 * - Each entry is done with the own account of who says yes. Without one, or for a kind that the organisation does not allow, it stays.
 * - A meeting, a run and a decision have one list, which another look adds to; what somebody left out stays left out. A question has its own.
 * - A list from a file is there for whoever may open the file, and an entry that names a page for whoever may open its copy.
 */
import type { OrgTx } from '@nexgile/db'
import {
  isFinalAgentJobStatus,
  openPointKey,
  OUTSIDE_ACTION_KINDS,
  OUTSIDE_ACTION_KINDS_BACK,
  OUTSIDE_ACTION_LIMITS,
  trackerName,
  workItemKey,
  type OutsideAction,
  type OutsideActionAllowed,
  type OutsideActionHindrance,
  type OutsideActionKind,
  type OutsideActionKinds,
  type OutsideActionRefusal,
  type OutsideApproveBody,
  type OutsideChangeBody,
  type OutsideContent,
  type OutsideLeaveOutBody,
  type OutsideList,
  type OutsideLists,
  type OutsideListSummary,
  type OutsideLookBody,
} from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { tellsIn, visibleLine, visibleText } from '@nexgile/spec-model/outside-text'
import { ApiError } from '../../http/errors.ts'
import { mayOnFeedback } from '../../feedback/authz.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { listConnections, type ConnectionRow } from '../../knowledge/connections/store.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { typesOf } from '../../trackers/send/make.ts'
import type { TrackerRow } from '../../trackers/store.ts'
import { trackersOf } from '../../trackers/store.ts'
import { createAgentJobWith } from '../agent-jobs/service.ts'
import type { SpecsChangeActor } from '../store.ts'
import { withBoth } from '../with-both.ts'
import { isOver, isTrackerKind, takesAccounts } from './accounts.ts'
import { digestOf, NOTHING, type TargetThere } from './content.ts'
import { isBackBegun, isTooLate, queueDo, waitsAgain } from './do.ts'
import type { OutsideActionsEnv } from './env.ts'
import { told } from './events.ts'
import { OUTSIDE_ACTIONS_KIND } from './kind.ts'
import { materialOf } from './material.ts'
import { openTrackers } from './places.ts'
import { accountsOfPerson, actionsOf, countsOf, findActions, findList, insertList, kindRows, leaveOut, listFrom, listsOf, lockAction, lockList, nowOf, pagesOfLists, setKinds, updateList, writeAction, type AccountRow, type ActionRow, type Counts, type ListRow } from './store.ts'

const L = OUTSIDE_ACTION_LIMITS
/** An entry of which nobody noted the end so long after the time for it: the program was stopped, and nobody looks any more. */
const NOBODY_LOOKS_MS = 10 * 60_000

export interface Viewer {
  orgId: string
  userId: string
  actor: SpecsChangeActor
  /** May decide about the list: `specs.workItem.write`. */
  mayWrite: boolean
  /** May say what the organisation allows: `knowledge.connect`. */
  mayAllow: boolean
}

export const conflict = (reason: OutsideActionRefusal, message: string, more: Record<string, unknown> = {}): ApiError => new ApiError('conflict', message, { details: { reason, ...more } })
const person = (id: string | null, name: string | null) => (id === null ? null : { id, name: name ?? '' })
const iso = (at: Date | null) => at?.toISOString() ?? null

// ── what a person may see and do ────────────────────────────────────────────

/** What counts for all entries of a list, read once. */
interface Around {
  viewer: Viewer
  now: number
  kinds: ReadonlySet<OutsideActionKind>
  connections: ReadonlyMap<string, ConnectionRow>
  trackers: ReadonlyMap<string, TrackerRow>
  accounts: ReadonlyMap<string, AccountRow>
  mayAnswer: boolean
  isConnected: boolean
}

async function around(tx: OrgTx, env: OutsideActionsEnv, viewer: Viewer, projectId: string): Promise<Around> {
  const connections = await listConnections(tx)
  return {
    viewer,
    now: env.now(),
    kinds: new Set((await kindRows(tx)).map((k) => k.kind)),
    connections: new Map(connections.map((c) => [c.id, c])),
    trackers: new Map((await trackersOf(tx, projectId)).map((t) => [t.id, t])),
    accounts: new Map((await accountsOfPerson(tx, viewer.userId)).map((a) => [a.connectionId, a])),
    mayAnswer: viewer.mayWrite && (await mayOnFeedback(tx, viewer.userId, projectId, 'feedback.triage')),
    isConnected: env.connections.enabled(tx.orgId),
  }
}

/** Why this person cannot have it done now. */
function hindranceOf(a: Pick<ActionRow, 'kind' | 'connectionId' | 'target'>, w: Around): OutsideActionHindrance | null {
  if (!w.kinds.has(a.kind)) return 'kind_not_allowed'
  if (a.kind === 'feedback_answer') return w.mayAnswer ? null : 'no_right_here'
  const connection = a.connectionId ? w.connections.get(a.connectionId) : undefined
  if (!connection || !takesAccounts(connection)) return 'connection_gone'
  if (connection.state === 'paused' || !w.isConnected) return 'connection_paused'
  if (isTrackerKind(connection.kind)) {
    const tracker = a.target.trackerId ? w.trackers.get(a.target.trackerId) : undefined
    if (tracker?.connectionId !== connection.id) return 'connection_gone'
    if (tracker.state === 'connection_paused') return 'connection_paused'
  }
  const account = w.accounts.get(connection.id)
  if (!account) return 'no_account'
  return isOver(account, w.now) ? 'account_ended' : null
}

/**
 * The entry as it stands. Its state moves on with the jobs; where none came for a long time (the program was stopped, or its queue), nobody
 * waits for it for ever: a yes that nobody used in time counts no more, and of what was begun nobody knows.
 */
export function asItStands(a: ActionRow, now: number): ActionRow {
  if (a.state === 'approved' && isTooLate(a.approvedAt, now)) return { ...waitsAgain(a, 'too_late'), version: a.version }
  if (a.state === 'going_back' && !isBackBegun(a)) return isTooLate(a.backAt, now) ? { ...a, state: 'done', reason: 'too_late' } : a
  const isLooked = a.state === 'doing' || a.state === 'going_back' || (a.state === 'unsure' && a.reason === 'looking_there')
  if (!isLooked || !a.lookAt || now - a.lookAt.getTime() < NOBODY_LOOKS_MS) return a
  return { ...a, state: a.state === 'going_back' ? 'done' : 'unsure', reason: 'not_reached', lookAt: null }
}

const isChangeable = (a: ActionRow) => (a.state === 'waiting' || a.state === 'failed') && (a.content.title !== null || a.content.text !== null)
const isUnknown = (a: ActionRow) => a.state === 'failed' || (a.state === 'unsure' && a.reason !== 'looking_there')
const hasWayBack = (a: ActionRow) => (OUTSIDE_ACTION_KINDS_BACK as readonly OutsideActionKind[]).includes(a.kind)

function allowedFor(a: ActionRow, w: Around, hindrance: OutsideActionHindrance | null): OutsideActionAllowed[] {
  if (!w.viewer.mayWrite) return []
  const may: Array<OutsideActionAllowed | false> = [
    isChangeable(a) && 'change',
    a.state === 'waiting' && hindrance === null && 'approve',
    a.state === 'waiting' && 'leave_out',
    a.state === 'left_out' && 'bring_back',
    isUnknown(a) && 'again',
    a.state === 'done' && hasWayBack(a) && a.before !== null && hindrance === null && 'back',
  ]
  return may.filter((x): x is OutsideActionAllowed => x !== false)
}

function entryJson(stored: ActionRow, w: Around): OutsideAction {
  const a = asItStands(stored, w.now)
  const hindrance = hindranceOf(a, w)
  const { target: t, source: s } = a
  const own = a.connectionId ? w.accounts.get(a.connectionId) : undefined
  return {
    id: a.id,
    kind: a.kind,
    system: a.system,
    connectionId: a.connectionId,
    target: { what: t.what, key: t.key, name: t.name, place: t.place, type: t.type, url: t.url, itemId: t.itemId ?? null },
    choice: a.kind === 'ticket_create' ? { trackerId: t.trackerId!, typeId: t.typeId! } : null,
    content: a.content,
    there: Object.keys(a.base).length > 0 ? { ...NOTHING, ...a.base } : null,
    short: a.short,
    why: a.why,
    source: { from: s.from, name: s.name, quote: a.quote, second: s.second ?? null, heading: s.heading ?? null, fileId: s.fileId ?? null, url: s.url ?? null },
    ifNothing: a.ifNothing,
    askedThere: a.askedThere,
    tells: a.kind === 'feedback_answer' ? [] : tellsIn([a.content.title, a.content.text].filter(Boolean).join('\n')),
    state: a.state,
    reason: a.reason,
    words: a.words,
    version: a.version,
    digest: digestOf(a),
    isOld: w.now - a.createdAt.getTime() > L.oldDays * 86_400_000,
    canGoBack: hasWayBack(a),
    hindrance,
    account: a.accountName ?? own?.accountName ?? null,
    changedBy: person(a.changedBy, a.changedByName),
    approvedBy: person(a.approvedBy, a.approvedByName),
    approvedAt: iso(a.approvedAt),
    doneAt: iso(a.doneAt),
    result: a.result,
    backBy: person(a.backBy, a.backByName),
    backAt: iso(a.backAt),
    createdAt: a.createdAt.toISOString(),
    allowed: allowedFor(a, w, hindrance),
  }
}

const EMPTY: Counts = { entries: 0, waiting: 0, working: 0, done: 0, notDone: 0, leftOut: 0 }
const countOf = (entries: readonly OutsideAction[]): Counts => {
  const n = (...states: Array<OutsideAction['state']>) => entries.filter((e) => states.includes(e.state)).length
  return { entries: entries.length, waiting: n('waiting'), working: n('approved', 'doing', 'going_back'), done: n('done', 'back'), notDone: n('failed', 'unsure'), leftOut: n('left_out') }
}

/** The end of an agent job is told to the list in the job's own transaction; one that went another way does not leave it looking for ever. */
async function isLooking(tx: OrgTx, list: Pick<ListRow, 'state' | 'jobId'>): Promise<boolean> {
  if (list.state !== 'looking' || !list.jobId) return false
  const [job] = await tx.named('specs.outside_actions.job')<{ status: Parameters<typeof isFinalAgentJobStatus>[0] }>`select status from agent_jobs where org_id = ${tx.orgId} and id = ${list.jobId}`
  return job !== undefined && !isFinalAgentJobStatus(job.status)
}

async function summaryJson(tx: OrgTx, l: ListRow, counts: Counts): Promise<OutsideListSummary> {
  const looks = await isLooking(tx, l)
  return {
    id: l.id,
    from: l.from,
    title: l.title,
    ask: l.ask,
    fileId: l.fileId,
    run: l.runId && l.itemKey ? { id: l.runId, itemKey: l.itemKey } : null,
    point: l.pointId && l.pointNumber !== null ? { id: l.pointId, number: l.pointNumber } : null,
    state: l.state === 'looking' && !looks ? 'failed' : l.state,
    problem: l.state === 'looking' && !looks ? 'turn_failed' : l.problem,
    askedBy: person(l.askedBy, l.askedByName),
    createdAt: l.createdAt.toISOString(),
    counts,
  }
}

/** Files that an entry shows words of: whoever may not open one does not see the entry. */
const filesOf = (a: ActionRow) => [a.target.fileId, a.source.fileId].filter((id): id is string => typeof id === 'string')

/** The list for this person; 404 when it rests on a file that they may not open. */
async function openList(tx: OrgTx, viewer: Viewer, projectId: string, listId: string): Promise<ListRow> {
  const list = await findList(tx, projectId, listId)
  if (!list) throw new ApiError('not_found')
  if (list.fileId && !(await readableKnowledgeFiles(tx, viewer.userId, [list.fileId], { inProject: projectId, whenUnchecked: 'refuse' })).has(list.fileId)) throw new ApiError('not_found')
  return list
}
/** Those of the entries that this person may see. */
async function seen(tx: OrgTx, viewer: Viewer, projectId: string, rows: readonly ActionRow[]): Promise<ActionRow[]> {
  const readable = await readableKnowledgeFiles(tx, viewer.userId, rows.flatMap(filesOf), { inProject: projectId })
  return rows.filter((a) => filesOf(a).every((id) => readable.has(id)))
}

async function listJson(tx: OrgTx, env: OutsideActionsEnv, viewer: Viewer, list: ListRow): Promise<OutsideList> {
  const w = await around(tx, env, viewer, list.projectId)
  const entries = (await seen(tx, viewer, list.projectId, await actionsOf(tx, list.id))).map((a) => entryJson(a, w))
  const summary = await summaryJson(tx, list, countOf(entries))
  const trackers = viewer.mayWrite && w.kinds.has('ticket_create') ? await openTrackers(tx, list.projectId, [...w.connections.values()]) : []
  return {
    ...summary,
    entries,
    rest: list.rest,
    projects: trackers.map((t) => ({ trackerId: t.id, key: t.key, name: t.name, system: trackerName(t.kind), types: typesOf(t).map(({ id, name }) => ({ id, name })) })).filter((t) => t.types.length > 0),
    kinds: OUTSIDE_ACTION_KINDS.filter((k) => w.kinds.has(k)),
    canLook: viewer.mayWrite && list.from !== 'question' && summary.state !== 'looking',
  }
}

// ── reading ─────────────────────────────────────────────────────────────────

export const readList = async (tx: OrgTx, env: OutsideActionsEnv, viewer: Viewer, projectId: string, listId: string): Promise<OutsideList> => listJson(tx, env, viewer, await openList(tx, viewer, projectId, listId))

export async function readLists(tx: OrgTx, viewer: Viewer, projectId: string, before: string | null): Promise<OutsideLists> {
  const rows = await listsOf(tx, projectId, before, L.listed + 1)
  const page = rows.slice(0, L.listed)
  const own = page.flatMap((l) => (l.fileId ? [l.fileId] : []))
  const named = await pagesOfLists(tx, page.map((l) => l.id))
  const readable = await readableKnowledgeFiles(tx, viewer.userId, [...own, ...named], { inProject: projectId })
  const lists = page.filter((l) => l.fileId === null || readable.has(l.fileId))
  const counts = await countsOf(tx, lists.map((l) => l.id), named.filter((id) => !readable.has(id)))
  const kinds = new Set((await kindRows(tx)).map((k) => k.kind))
  const out: OutsideListSummary[] = []
  for (const l of lists) out.push(await summaryJson(tx, l, counts.get(l.id) ?? EMPTY))
  return { lists: out, more: rows.length > page.length, kinds: OUTSIDE_ACTION_KINDS.filter((k) => kinds.has(k)), canLook: viewer.mayWrite && kinds.size > 0, canAllow: viewer.mayAllow }
}

// ── an agent looks ──────────────────────────────────────────────────────────

type Made = Pick<ListRow, 'from' | 'title' | 'ask' | 'fileId' | 'runId' | 'pointId' | 'chatId'>

/** What the list is made from; 404 for what is not there for this person. */
async function madeFrom(tx: OrgTx, viewer: Viewer, projectId: string, body: OutsideLookBody, chatId: string | null): Promise<Made> {
  const none = { ask: null, fileId: null, runId: null, pointId: null, chatId }
  switch (body.from) {
    case 'meeting': {
      const file = (await readableKnowledgeFiles(tx, viewer.userId, [body.fileId], { inProject: projectId, whenUnchecked: 'refuse' })).get(body.fileId)
      if (!file) throw new ApiError('not_found')
      return { ...none, from: 'meeting', title: file.name, fileId: body.fileId }
    }
    case 'run': {
      const [run] = await tx.named('specs.outside_actions.run_there')<{ key: string; number: number; title: string; isOver: boolean }>`
        select p.key, w.number, w.title, r.finished_at is not null as "isOver" from work_item_runs r join work_items w on w.org_id = r.org_id and w.id = r.work_item_id join spec_projects p on p.org_id = r.org_id and p.id = r.project_id
        where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.id = ${body.runId}`
      if (!run) throw new ApiError('not_found')
      if (!run.isOver) throw conflict('nothing_to_look_at', 'This run is not finished yet.')
      return { ...none, from: 'run', title: `${workItemKey(run.key, run.number)} ${run.title}`, runId: body.runId }
    }
    case 'decision': {
      const [point] = await tx.named('specs.outside_actions.point_there')<{ number: number; title: string; isDecided: boolean }>`select number, title, decided_at is not null as "isDecided" from open_points where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${body.pointId}`
      if (!point) throw new ApiError('not_found')
      if (!point.isDecided) throw conflict('nothing_to_look_at', 'Nothing was decided there yet.')
      return { ...none, from: 'decision', title: `${openPointKey(point.number)} ${point.title}`, pointId: body.pointId }
    }
    case 'question':
      return { ...none, from: 'question', title: body.ask, ask: visibleText(body.ask) }
  }
}

/** An agent looks what follows. When it cannot start, nothing is kept. Answers the list's id. */
export async function lookWhatFollows(tx: OrgTx, env: OutsideActionsEnv, viewer: Viewer, projectId: string, body: OutsideLookBody, chatId: string | null = null): Promise<string> {
  const made = await madeFrom(tx, viewer, projectId, body, chatId)
  if ((await kindRows(tx)).length === 0) throw conflict('not_allowed', 'Your organisation does not allow that anything is written into other systems from here.')
  if (made.ask !== null && redactSecretsInText(made.ask) !== made.ask) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.ask', message: 'looks as if it held a key or a password' }] })
  const title = visibleLine(made.title).slice(0, 200) || 'Without a name'
  if (!(await materialOf(tx, { ...made, title, projectId }))) throw conflict('nothing_to_look_at', 'There are no words to look at.')
  // two presses at once make one list
  await tx.named('specs.outside_actions.lock_from')`select pg_advisory_xact_lock(hashtextextended(${`outside_actions:${projectId}:${made.fileId ?? made.runId ?? made.pointId ?? 'question'}`}, 0))`
  const there = made.from === 'question' ? null : await listFrom(tx, projectId, { ...(made.fileId ? { fileId: made.fileId } : {}), ...(made.runId ? { runId: made.runId } : {}), ...(made.pointId ? { pointId: made.pointId } : {}) })
  const now = nowOf(env.now())
  const id = there?.id ?? Bun.randomUUIDv7()
  if (there) {
    await lockList(tx, id)
    const held = (await findList(tx, projectId, id))!
    if (await isLooking(tx, held)) throw conflict('looking', 'An agent looks already.', { listId: id })
    if (((await countsOf(tx, [id])).get(id)?.entries ?? 0) >= L.entries) throw conflict('list_full', `A list holds at most ${L.entries} entries.`)
  } else await insertList(tx, { id, projectId, ...made, title, askedBy: viewer.userId }, now)
  const job = await createAgentJobWith(env.jobs(), tx, { projectId, kind: OUTSIDE_ACTIONS_KIND, outsideListId: id, requestedBy: viewer.userId, source: 'person', ...(viewer.actor.meta ? { meta: viewer.actor.meta } : {}) })
  await updateList(tx, id, { state: 'looking', problem: null, jobId: job.id, askedBy: viewer.userId }, now)
  await told(tx, env.events, viewer.actor, { id, projectId }, 'looked')
  return id
}

// ── a person decides ────────────────────────────────────────────────────────

/** The entries of a list, each with its lock, in an order that everybody keeps to. 404 when one is not there for this person. */
async function hold(tx: OrgTx, viewer: Viewer, projectId: string, listId: string, ids: readonly string[]): Promise<ActionRow[]> {
  await openList(tx, viewer, projectId, listId)
  const there = await seen(tx, viewer, projectId, await findActions(tx, listId, ids))
  if (there.length !== new Set(ids).size) throw new ApiError('not_found')
  const held: ActionRow[] = []
  for (const { id } of [...there].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const a = await lockAction(tx, id)
    if (!a) throw new ApiError('not_found')
    held.push(a)
  }
  return held
}

/** A yes to exactly these versions. When one of them is another one now, or cannot be done, none is. */
export async function approve(tx: OrgTx, env: OutsideActionsEnv, viewer: Viewer, projectId: string, listId: string, { entries }: OutsideApproveBody): Promise<void> {
  const wanted = new Map(entries.map((e) => [e.id, e]))
  const held = await hold(tx, viewer, projectId, listId, [...wanted.keys()])
  const w = await around(tx, env, viewer, projectId)
  const rows = held.map((a) => asItStands(a, w.now))
  const other = rows.filter((a) => wanted.get(a.id)!.version !== a.version || wanted.get(a.id)!.digest !== digestOf(a))
  if (other.length > 0) throw conflict('changed_meanwhile', 'Something was changed since you saw it. Nothing was done: look at it again.', { entries: other.map((a) => a.id) })
  const busy = rows.filter((a) => a.state !== 'waiting')
  if (busy.length > 0) throw conflict('entry_state', 'Somebody decided about one of them already.', { entries: busy.map((a) => a.id) })
  const hindered = rows.map((a) => ({ id: a.id, hindrance: hindranceOf(a, w) })).filter((h) => h.hindrance !== null)
  if (hindered.length > 0) throw conflict('hindered', 'One of them cannot be done now.', { entries: hindered.map((h) => h.id), hindrance: hindered[0]!.hindrance })
  const now = nowOf(env.now())
  for (const a of rows) {
    const account = a.connectionId ? (w.accounts.get(a.connectionId)?.accountName ?? null) : null
    await writeAction(tx, { ...a, state: 'approved', reason: null, words: null, approvedBy: viewer.userId, approvedAt: now, approvedVersion: a.version, approvedDigest: digestOf(a), accountName: account }, now)
    await queueDo(tx, a.id)
    const { actor } = viewer
    await env.auditSink.record(
      { action: 'specs.outside_actions.approved', orgId: tx.orgId, actor: { type: 'user', id: viewer.userId }, target: { type: 'outside_action', id: a.id }, outcome: 'success', details: { project_id: projectId, kind: a.kind, connection_id: a.connectionId, digest: digestOf(a) }, requestId: actor.meta?.requestId ?? null, ip: actor.meta?.ip ?? null, userAgent: actor.meta?.userAgent ?? null },
      tx,
    )
  }
  await told(tx, env.events, viewer.actor, { id: listId, projectId }, 'approved', { count: rows.length })
}

const needless = (path: string) => new ApiError('validation_failed', undefined, { details: [{ path, message: 'is nothing that this entry has' }] })

/** Other words for an entry that waits, or that failed. Nothing that looks like a key goes into it. */
export async function changeEntry(tx: OrgTx, env: OutsideActionsEnv, viewer: Viewer, projectId: string, listId: string, entryId: string, body: OutsideChangeBody): Promise<void> {
  const [stored] = await hold(tx, viewer, projectId, listId, [entryId])
  const a = asItStands(stored!, env.now())
  if (body.version !== a.version) throw conflict('changed_meanwhile', 'Somebody changed it since you saw it.', { entries: [a.id] })
  if (!isChangeable(a)) throw conflict('entry_state', 'It cannot be changed any more.', { entries: [a.id] })
  const content: OutsideContent = { ...a.content }
  for (const [path, clean, max] of [['title', visibleLine, L.titleChars], ['text', visibleText, L.textChars]] as const) {
    const given = body[path]
    if (given === undefined) continue
    if (content[path] === null) throw needless(path)
    const words = clean(given)
    if (words === '') throw new ApiError('validation_failed', undefined, { details: [{ path, message: 'must not be empty' }] })
    if (redactSecretsInText(words) !== words) throw new ApiError('validation_failed', undefined, { details: [{ path, message: 'looks as if it held a key or a password' }] })
    if ((await enforceText(tx, words, max)) !== words) throw new ApiError('personal_data_refused')
    content[path] = words
  }
  let target: TargetThere = a.target
  let { connectionId, system } = a
  if (body.trackerId !== undefined || body.typeId !== undefined) {
    if (a.kind !== 'ticket_create') throw needless(body.trackerId === undefined ? 'typeId' : 'trackerId')
    const tracker = (await openTrackers(tx, projectId, await listConnections(tx))).find((t) => t.id === (body.trackerId ?? a.target.trackerId))
    if (!tracker) throw new ApiError('validation_failed', undefined, { details: [{ path: 'trackerId', message: 'must be a connected project' }] })
    const types = typesOf(tracker)
    // the same kind of ticket in the other project, else its first
    const type = body.typeId === undefined ? (types.find((t) => t.name === a.target.type) ?? types[0]) : types.find((t) => t.id === body.typeId)
    if (!type) throw new ApiError('validation_failed', undefined, { details: [{ path: 'typeId', message: 'must be a type of the project there' }] })
    target = { what: 'project', key: tracker.key, name: tracker.name, place: null, type: type.name, url: null, trackerId: tracker.id, project: tracker.externalId, typeId: type.id }
    connectionId = tracker.connectionId
    system = trackerName(tracker.kind)
  }
  const isSame = JSON.stringify([content, target]) === JSON.stringify([a.content, a.target])
  if (isSame && a.state === 'waiting') return
  const now = nowOf(env.now())
  await writeAction(tx, { ...waitsAgain(a, null), content, target, connectionId, system, changedBy: viewer.userId, changedAt: now }, now)
  await told(tx, env.events, viewer.actor, { id: listId, projectId }, 'changed', { kind: a.kind })
}

export async function leaveEntriesOut(tx: OrgTx, env: OutsideActionsEnv, viewer: Viewer, projectId: string, listId: string, { entryIds, out }: OutsideLeaveOutBody): Promise<void> {
  await openList(tx, viewer, projectId, listId)
  const there = await seen(tx, viewer, projectId, await findActions(tx, listId, entryIds))
  const now = nowOf(env.now())
  // a yes that nobody used in time is one that waits
  for (const { id, state } of there) {
    if (state !== 'approved') continue
    const a = (await lockAction(tx, id))!
    const shown = asItStands(a, env.now())
    if (shown !== a && shown.state === 'waiting') await writeAction(tx, shown, now)
  }
  const count = await leaveOut(tx, listId, there.map((a) => a.id), out, now)
  if (count > 0) await told(tx, env.events, viewer.actor, { id: listId, projectId }, 'left_out', { count })
}

/** What was not done, or of which nobody knows, waits for a yes again: a person looked. */
export async function askAgain(tx: OrgTx, env: OutsideActionsEnv, viewer: Viewer, projectId: string, listId: string, entryId: string): Promise<void> {
  const [stored] = await hold(tx, viewer, projectId, listId, [entryId])
  const a = asItStands(stored!, env.now())
  if (a.state === 'waiting') return
  if (!isUnknown(a)) throw conflict('entry_state', 'It is not over yet, or it was done.', { entries: [a.id] })
  await writeAction(tx, waitsAgain(a, null), nowOf(env.now()))
  await told(tx, env.events, viewer.actor, { id: listId, projectId }, 'changed', { kind: a.kind })
}

/** What stood there before is put back, with the own account of who asks for it. */
export async function takeBack(tx: OrgTx, env: OutsideActionsEnv, viewer: Viewer, projectId: string, listId: string, entryId: string): Promise<void> {
  const [stored] = await hold(tx, viewer, projectId, listId, [entryId])
  const a = asItStands(stored!, env.now())
  if (a.state === 'back' || a.state === 'going_back') return
  if (a.state !== 'done' || !hasWayBack(a) || !a.before) throw conflict('entry_state', 'It cannot be taken back.', { entries: [a.id] })
  const w = await around(tx, env, viewer, projectId)
  const hindrance = hindranceOf(a, w)
  if (hindrance) throw conflict('hindered', 'It cannot be taken back now.', { entries: [a.id], hindrance })
  // after the writing, also on a clock that stands still
  const now = nowOf(Math.max(env.now(), a.attemptAt!.getTime() + 1))
  await writeAction(tx, { ...a, state: 'going_back', reason: null, words: null, backBy: viewer.userId, backAt: now, looks: 0, lookAt: null }, now)
  await queueDo(tx, a.id)
}

export async function oneEntry(tx: OrgTx, env: OutsideActionsEnv, viewer: Viewer, projectId: string, listId: string, entryId: string): Promise<OutsideAction> {
  const [a] = await findActions(tx, listId, [entryId])
  if (!a) throw new ApiError('not_found')
  return entryJson(a, await around(tx, env, viewer, projectId))
}

// ── what an organisation allows ─────────────────────────────────────────────

export async function kindsJson(tx: OrgTx, canChange: boolean): Promise<OutsideActionKinds> {
  const rows = new Map((await kindRows(tx)).map((k) => [k.kind, k]))
  return { kinds: OUTSIDE_ACTION_KINDS.map((kind) => ({ kind, isAllowed: rows.has(kind), allowedBy: person(rows.get(kind)?.allowedBy ?? null, rows.get(kind)?.allowedByName ?? null), allowedAt: iso(rows.get(kind)?.allowedAt ?? null) })), canChange }
}
export async function allowKinds(tx: OrgTx, env: OutsideActionsEnv, actor: SpecsChangeActor & { userId: string }, kinds: readonly OutsideActionKind[], was?: readonly OutsideActionKind[]): Promise<void> {
  await tx.named('specs.outside_actions.lock_kinds')`select pg_advisory_xact_lock(hashtextextended(${`outside_action_kinds:${tx.orgId}`}, 0))`
  const before = new Set((await kindRows(tx)).map((k) => k.kind))
  // one that the person did not touch stays as somebody else has switched it meanwhile
  const wanted = withBoth([...before], kinds, was)
  const after = OUTSIDE_ACTION_KINDS.filter((k) => wanted.includes(k))
  if (after.length === before.size && after.every((k) => before.has(k))) return
  await setKinds(tx, after, actor.userId, nowOf(env.now()))
  await env.auditSink.record(
    { action: 'specs.outside_actions.kinds_set', orgId: tx.orgId, actor: { type: 'user', id: actor.userId }, target: { type: 'organization', id: tx.orgId }, outcome: 'success', details: { allowed: after, before: OUTSIDE_ACTION_KINDS.filter((k) => before.has(k)) }, requestId: actor.meta?.requestId ?? null, ip: actor.meta?.ip ?? null, userAgent: actor.meta?.userAgent ?? null },
    tx,
  )
}
