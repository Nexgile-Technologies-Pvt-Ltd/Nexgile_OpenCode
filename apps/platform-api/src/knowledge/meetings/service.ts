/**
 * KNW-6 (#1945): what a person says about their meetings (docs/specs/meetings-arrive.md): which ones come to a project, that everybody in
 * them knows it, and what becomes of one that waits for their word. All of it is their own: every row is read with their id, and the
 * database shows nobody else's (`own_rows`).
 *
 * What brings a meeting needs the right to add files to the project; for themselves alone, an area **Only you** there. Whoever has neither
 * sees no place to connect. Stopping always works, also while the switch is off, a project is archived or a connection is paused.
 */
import type { OrgTx } from '@nexgile/db'
import {
  ARRIVING_MEETING_LIMITS,
  ARRIVING_PLACE_PROBLEMS,
  type ArrivingMeeting,
  type ArrivingMeetingAnswer,
  type ArrivingMeetings,
  type ArrivingPlaceProblem,
  isMeetingKind,
  type MeetingChoice,
  type MeetingChoiceBody,
  type MeetingChoiceChangeBody,
  type MeetingConnectionKind,
  type ArrivingMeetingPlace,
  type MeetingsDisconnected,
  type MeetingSeriesList,
  type MeetingsDisconnectQuery,
} from '@nexgile/platform-client'
import type { Who } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import { allowedSpecsActions, findLiveProject, mayChooseFromConnections, privateAreaIn, refuseReadOnly, worksInSpecs } from '../../specs/authz.ts'
import { knowledgeActionsAt } from '../authz.ts'
import { ConnectionProblem } from '../connections/kinds.ts'
import type { ConnectionCaller, ConnectionDeps } from '../connections/service.ts'
import { type ConnectionRow, findConnection, listConnections, stateOf } from '../connections/store.ts'
import { deleteFile } from '../files.ts'
import { endOwnSignIn, SignInNeeded, startSignIn } from '../systems/people.ts'
import { signInsOf } from '../systems/store.ts'
import { withMeetingsOf } from './places.ts'
import {
  type ArrivalRow,
  broughtBy,
  changeArrival,
  changeChoice,
  type ChoiceRow,
  choicesOf,
  countsOfPlaces,
  deleteAllOf,
  deleteChoice,
  dropPending,
  filesOfPerson,
  insertChoice,
  lockArrival,
  lookSoon,
  shownArrivals,
} from './store.ts'

export const ARRIVING_MEETINGS_FLAG = 'specs.arriving_meetings'
const L = ARRIVING_MEETING_LIMITS
/** A person waits for the list. */
const SERIES_MS = 25_000

export interface Asked {
  caller: ConnectionCaller
  projectId: string
}

/** Whether meetings arrive; with a kind, whether they do from there: each place is opened by itself (SWI-2). */
const isOn = (deps: ConnectionDeps, orgId: string, kind?: MeetingConnectionKind) => deps.enabled(orgId) && deps.meetings?.(orgId, kind) === true
function requireOn(deps: ConnectionDeps, orgId: string, kind: MeetingConnectionKind): void {
  if (!isOn(deps, orgId, kind)) throw new ApiError('feature_disabled', 'Meetings do not arrive by themselves for now.', { details: { flag: ARRIVING_MEETINGS_FLAG } })
}
const own = (caller: ConnectionCaller, name: string) => ({ userId: caller.userId, files: { userId: caller.userId }, name: `knowledge.meetings.${name}` })
const iso = (at: Date | null) => at && at.toISOString()

// ── who may do what ──────────────────────────────────────────────────────────

interface May {
  /** Add files that the project sees. */
  add: boolean
  /** Keep files there for themselves. */
  keep: boolean
}
/** 404 for a project that is not there, that the person does not see, or of which they see a part. */
async function mayIn(tx: OrgTx, { userId }: ConnectionCaller, projectId: string): Promise<May> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  const { role, areas, guest } = await allowedSpecsActions(tx, { userId }, project)
  if (!role) throw new ApiError('not_found')
  if (areas || guest) return { add: false, keep: false }
  return { add: (await knowledgeActionsAt(tx, userId, projectId))?.has('knowledge.manage') ?? false, keep: (await privateAreaIn(tx, userId, project)) === 'write' }
}

function requireMay(may: May, isPrivate: boolean): void {
  if (!(isPrivate ? may.keep : may.add)) throw new ApiError('forbidden', isPrivate ? 'You have no area of your own in this project.' : 'You may not add files to this project.')
}

/** The place, for somebody who may have meetings from it. */
async function placeOf(tx: OrgTx, connectionId: string): Promise<ConnectionRow & { kind: MeetingConnectionKind }> {
  const row = await findConnection(tx, connectionId)
  if (!row || !isMeetingKind(row.kind)) throw new ApiError('not_found')
  return { ...row, kind: row.kind }
}

const signInMissing = (state: 'needed' | 'ended') =>
  new ApiError('conflict', state === 'needed' ? 'Sign in there first.' : 'Your sign-in there has ended. Sign in again.', { details: { reason: `sign_in_${state}` } })

// ── what is there ────────────────────────────────────────────────────────────

const choiceJson = (c: ChoiceRow, meetings: number): MeetingChoice => ({
  id: c.id,
  connectionId: c.connectionId,
  kind: c.kind,
  name: c.name,
  isPrivate: c.isPrivate,
  everyoneKnowsAt: iso(c.agreedAt),
  outsideKnowAt: iso(c.outsideAgreedAt),
  meetings,
  createdAt: c.createdAt.toISOString(),
})

const meetingJson = (a: ArrivalRow): ArrivingMeeting => ({
  id: a.id,
  connectionId: a.connectionId,
  name: a.name,
  series: a.series,
  startedAt: a.startedAt.toISOString(),
  endedAt: a.endedAt.toISOString(),
  state: a.state,
  reason: a.reason,
  isPrivate: a.isPrivate,
  outside: a.outsideCount === null ? null : { count: a.outsideCount, names: a.outsideNames },
  fileId: a.fileId,
})

const PROBLEMS: ReadonlySet<string> = new Set(ARRIVING_PLACE_PROBLEMS)
/** The word that the page has for what a look or a check stored. */
function problemOf(code: string | null): ArrivingPlaceProblem | null {
  if (code === null || code === 'sign_in') return null
  if (code === 'credential_refused') return 'app_refused'
  return PROBLEMS.has(code) ? (code as ArrivingPlaceProblem) : 'unreachable'
}

export async function arrivingMeetings(tx: OrgTx, deps: ConnectionDeps, { caller, projectId }: Asked, who: Who): Promise<ArrivingMeetings> {
  const may = await mayIn(tx, caller, projectId)
  const { userId, orgId } = caller
  const base = { enabled: isOn(deps, orgId), mayAdd: may.add, mayKeep: may.keep, mayConnect: mayChooseFromConnections(who) }
  const canBring = may.add || may.keep
  const now = deps.now()
  const connections = (await listConnections(tx)).filter((c) => isMeetingKind(c.kind))
  const signIns = connections.length > 0 ? await signInsOf(tx, userId, now) : new Map<string, never>()
  const counts = await countsOfPlaces(tx, userId)
  const brought = await broughtBy(tx, userId, projectId)
  const { waiting, recent } = await shownArrivals(tx, userId, projectId)
  const mineAt = (id: string) => signIns.get(id)?.mine ?? 'needed'
  return {
    ...base,
    // whoever could bring some once and no longer can sees where they are signed in, to end it; so does everybody at a place that was turned off
    places: connections.filter((c) => (canBring && isOn(deps, orgId, c.kind as MeetingConnectionKind)) || mineAt(c.id) !== 'needed').map((c): ArrivingMeetingPlace => {
      const mine = counts.get(c.id)
      const problem = mineAt(c.id) === 'done' ? problemOf(stateOf(c, now) === 'failing' ? c.lastErrorCode : (mine?.problem ?? null)) : null
      return { id: c.id, name: c.name, kind: c.kind as MeetingConnectionKind, state: stateOf(c, now), signIn: mineAt(c.id), ...(problem && { problem }), lookedAt: iso(mine?.lookedAt ?? null), choices: mine?.choices ?? 0, files: mine?.files ?? 0, ...(!isOn(deps, orgId, c.kind as MeetingConnectionKind) && { isOff: true as const }) }
    }),
    choices: (await choicesOf(tx, userId, { projectId })).map((c) => choiceJson(c, brought.get(c.id) ?? 0)),
    waiting: waiting.map(meetingJson),
    recent: recent.map(meetingJson),
  }
}

/** Asks there for the person's series, as they are now. */
async function seriesThere(deps: ConnectionDeps, caller: ConnectionCaller, connectionId: string, kind: MeetingConnectionKind) {
  try {
    return await withMeetingsOf(deps, { orgId: caller.orgId, connectionId, userId: caller.userId, kind }, AbortSignal.timeout(SERIES_MS), (meetings) => meetings.series(new Date(deps.now())))
  } catch (err) {
    if (err instanceof SignInNeeded) throw signInMissing(err.state)
    if (!(err instanceof ConnectionProblem)) throw err
    deps.logger.info('The meetings of a person could not be listed', { event: 'knowledge.meetings_list_failed', org_id: caller.orgId, connection_id: connectionId, reason: err.code })
    throw new ApiError('conflict', err.message, { details: { reason: 'connection_failed', problem: err.code } })
  }
}

/** What is asked of a place that a person chooses from: the switch, their rights and that the place is not paused. */
async function requirePlace(tx: OrgTx, deps: ConnectionDeps, { caller, projectId }: Asked, connectionId: string, isPrivate: boolean | null): Promise<MeetingConnectionKind> {
  const may = await mayIn(tx, caller, projectId)
  if (!may.add && !may.keep) throw new ApiError('forbidden', 'You may not add files to this project.')
  if (isPrivate !== null) requireMay(may, isPrivate)
  const place = await placeOf(tx, connectionId)
  requireOn(deps, caller.orgId, place.kind)
  if (place.state === 'paused') throw new ApiError('conflict', 'This connection is paused.', { details: { reason: 'connection_paused' } })
  const signIn = (await signInsOf(tx, caller.userId, deps.now())).get(connectionId)?.mine ?? 'needed'
  if (signIn !== 'done') throw signInMissing(signIn)
  return place.kind
}

export async function seriesOf(deps: ConnectionDeps, asked: Asked, connectionId: string): Promise<MeetingSeriesList> {
  const { caller } = asked
  const kind = await deps.db.withOrg(caller.orgId, (tx) => requirePlace(tx, deps, asked, connectionId, null), own(caller, 'series'))
  const found = await seriesThere(deps, caller, connectionId, kind)
  return { series: found.slice(0, L.seriesShown).map((s) => ({ key: s.key, name: s.name, lastAt: iso(s.lastAt), nextAt: iso(s.nextAt) })), more: found.length > L.seriesShown }
}

// ── choosing ─────────────────────────────────────────────────────────────────

async function noteChoice(tx: OrgTx, deps: ConnectionDeps, caller: ConnectionCaller, what: 'chosen' | 'changed' | 'stopped', choice: ChoiceRow, kind: MeetingConnectionKind): Promise<void> {
  await deps.auditSink.record(
    {
      action: 'specs.knowledge.meetings_chosen',
      orgId: caller.orgId,
      actor: { type: 'user', id: caller.userId },
      target: { type: 'knowledge_connection', id: choice.connectionId },
      outcome: 'success',
      details: { project_id: choice.projectId, kind, what, by: choice.kind, private: choice.isPrivate, everyone_knows: choice.agreedAt !== null, outside_know: choice.outsideAgreedAt !== null },
      requestId: caller.meta?.requestId ?? null,
      ip: caller.meta?.ip ?? null,
      userAgent: caller.meta?.userAgent ?? null,
    },
    tx,
  )
}

export async function chooseMeetings(deps: ConnectionDeps, asked: Asked, body: MeetingChoiceBody): Promise<MeetingChoice> {
  const { caller, projectId } = asked
  const { connectionId, isPrivate } = body
  const about = own(caller, 'choose')
  const kind = await deps.db.withOrg(caller.orgId, (tx) => requirePlace(tx, deps, asked, connectionId, isPrivate), about)
  let name = body.kind === 'words' ? body.words : null
  if (body.kind === 'series') {
    // its name is the place's to say, and a series that is not theirs is none
    const found = (await seriesThere(deps, caller, connectionId, kind)).find((s) => s.key === body.series)
    if (!found) throw new ApiError('validation_failed', 'This is not one of your series there.', { details: [{ path: 'series', message: 'This is not one of your series there.', reason: 'no_such_series' }] })
    name = found.name
  }
  return deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      // the choices of a person in a project come one after the other
      await tx.named('knowledge.meetings.choices_lock')`select pg_advisory_xact_lock(hashtextextended(${`meeting-choices:${projectId}:${caller.userId}`}, 0))`
      await requirePlace(tx, deps, asked, connectionId, isPrivate)
      const now = new Date(deps.now())
      const there = await choicesOf(tx, caller.userId, { projectId })
      const agreed = body.kind === 'ask' ? { agreedAt: null, outsideAgreedAt: null } : { agreedAt: now, outsideAgreedAt: body.outsideKnow ? now : null }
      const wanted = { projectId, connectionId, kind: body.kind, seriesKey: body.kind === 'series' ? body.series : null, name, isPrivate, ...agreed, createdAt: now }
      const { id, made } = await insertChoice(tx, caller.userId, wanted)
      if (!made) return choiceJson(there.find((c) => c.id === id)!, (await broughtBy(tx, caller.userId, projectId)).get(id) ?? 0)
      if (there.length >= L.choices) throw new ApiError('limit_reached', 'You have chosen as many as there can be in one project.', { details: { limit: 'meetingChoices', max: L.choices } })
      const choice = { id, ...wanted }
      await noteChoice(tx, deps, caller, 'chosen', choice, kind)
      await lookSoon(tx, connectionId, caller.userId, now)
      return choiceJson(choice, 0)
    },
    about,
  )
}

/** The person's own choice in this project. Their rights there are not asked: whoever lost them can still stop it. */
async function choiceOf(tx: OrgTx, { caller, projectId }: Asked, choiceId: string): Promise<ChoiceRow> {
  const choice = (await choicesOf(tx, caller.userId, { projectId })).find((c) => c.id === choiceId)
  if (!choice) throw new ApiError('not_found')
  return choice
}

export async function changeMeetingChoice(tx: OrgTx, deps: ConnectionDeps, asked: Asked, choiceId: string, body: MeetingChoiceChangeBody): Promise<MeetingChoice> {
  const { caller, projectId } = asked
  const may = await mayIn(tx, caller, projectId)
  const choice = await choiceOf(tx, asked, choiceId)
  if (choice.kind === 'ask' && body.outsideKnow !== undefined) throw new ApiError('validation_failed', 'This is said with each meeting.', { details: [{ path: 'outsideKnow', message: 'This is said with each meeting.' }] })
  const { kind } = await placeOf(tx, choice.connectionId)
  const next = {
    ...choice,
    isPrivate: body.isPrivate ?? choice.isPrivate,
    outsideAgreedAt: body.outsideKnow === undefined ? choice.outsideAgreedAt : body.outsideKnow ? (choice.outsideAgreedAt ?? new Date(deps.now())) : null,
  }
  if (next.isPrivate !== choice.isPrivate) requireMay(may, next.isPrivate)
  // in a project that can only be read, what was agreed can be taken back, and nothing is agreed any more (RPL-9)
  if (next.outsideAgreedAt !== null && choice.outsideAgreedAt === null) await refuseReadOnly(tx, projectId)
  if (next.isPrivate !== choice.isPrivate || next.outsideAgreedAt !== choice.outsideAgreedAt) {
    requireOn(deps, caller.orgId, kind)
    await changeChoice(tx, choice.id, next)
    await noteChoice(tx, deps, caller, 'changed', next, kind)
  }
  return choiceJson(next, (await broughtBy(tx, caller.userId, projectId)).get(choice.id) ?? 0)
}

export async function stopMeetingChoice(tx: OrgTx, deps: ConnectionDeps, asked: Asked, choiceId: string): Promise<void> {
  const choice = await choiceOf(tx, asked, choiceId)
  const { kind } = await placeOf(tx, choice.connectionId)
  if (!(await deleteChoice(tx, choice.id))) throw new ApiError('not_found')
  await dropPending(tx, asked.caller.userId, choice)
  await noteChoice(tx, deps, asked.caller, 'stopped', choice, kind)
}

// ── one meeting ──────────────────────────────────────────────────────────────

export async function answerMeeting(tx: OrgTx, deps: ConnectionDeps, asked: Asked, meetingId: string, body: ArrivingMeetingAnswer): Promise<ArrivingMeeting> {
  const { caller, projectId } = asked
  const may = await mayIn(tx, caller, projectId)
  const row = await lockArrival(tx, caller.userId, meetingId)
  if (!row || row.projectId !== projectId) throw new ApiError('not_found')
  const seen = async () => meetingJson((await lockArrival(tx, caller.userId, meetingId))!)
  const now = new Date(deps.now())
  if (row.state === 'taken' || row.state === 'left') return meetingJson(row)
  if (body.answer === 'leave') {
    await changeArrival(tx, row, { state: 'left', at: now })
    return seen()
  }
  if (row.state === 'waiting') return meetingJson(row)
  requireOn(deps, caller.orgId, (await placeOf(tx, row.connectionId)).kind)
  const isPrivate = body.isPrivate ?? row.isPrivate
  requireMay(may, isPrivate)
  if (row.outsideCount !== 0 && !row.outsideAgreedAt && !body.outsideKnow) {
    throw new ApiError('conflict', 'Somebody from outside was in this meeting. They have to know that it is kept here.', { details: { reason: 'outside_must_know' } })
  }
  await changeArrival(tx, row, { state: 'waiting', isPrivate, agreedAt: now, ...(body.outsideKnow ? { outsideAgreedAt: now } : {}), nextTryAt: now, at: now })
  await lookSoon(tx, row.connectionId, caller.userId, now)
  return seen()
}

// ── the account there ────────────────────────────────────────────────────────

export async function signInForMeetings(tx: OrgTx, deps: ConnectionDeps, caller: ConnectionCaller, who: Who, connectionId: string): Promise<string> {
  await placeOf(tx, connectionId)
  // whoever may only look has no place where a meeting could go
  if (!worksInSpecs(who)) throw new ApiError('forbidden')
  return startSignIn(tx, deps, caller, connectionId)
}

/**
 * The person's sign-in goes, with their choices. Their files go first, when they said so: whoever is cut off in the middle presses again and
 * finds the rest. A file that somebody else in the project brought too, one that a document rests on, and one that they may not delete, stays.
 */
export async function disconnectMeetings(deps: ConnectionDeps, caller: ConnectionCaller, connectionId: string, { files }: MeetingsDisconnectQuery, deleted: (tx: OrgTx, file: { fileId: string; projectId: string | null; versions: number }) => Promise<void>): Promise<MeetingsDisconnected> {
  const { orgId, userId } = caller
  const theirs = await deps.db.withOrg(
    orgId,
    async (tx) => {
      await placeOf(tx, connectionId)
      return filesOfPerson(tx, userId, connectionId)
    },
    own(caller, 'files_there'),
  )
  let gone = 0
  if (files === 'delete') {
    for (const { fileId, shared } of theirs) {
      if (shared) continue
      const went = await deps.db.withOrg(orgId, (tx) => deleteOwn(tx, userId, fileId, deleted), own(caller, 'delete_file'))
      if (went) gone += 1
    }
  }
  await deps.db.withOrg(orgId, (tx) => deleteAllOf(tx, userId, connectionId), own(caller, 'forget'))
  await endOwnSignIn(deps, caller, connectionId)
  return { deleted: gone, kept: theirs.length - gone }
}

async function deleteOwn(tx: OrgTx, userId: string, fileId: string, deleted: Parameters<typeof disconnectMeetings>[4]): Promise<boolean> {
  const [file] = await tx.named('knowledge.meetings.file_place')<{ projectId: string | null }>`select project_id as "projectId" from knowledge_files where org_id = ${tx.orgId} and id = ${fileId} and status <> 'deleted'`
  if (!file || !(await knowledgeActionsAt(tx, userId, file.projectId))?.has('knowledge.manage')) return false
  try {
    await deleted(tx, { fileId, ...(await deleteFile(tx, fileId)) })
    return true
  } catch (err) {
    if (err instanceof ApiError && err.code === 'file_is_proof') return false
    throw err
  }
}
