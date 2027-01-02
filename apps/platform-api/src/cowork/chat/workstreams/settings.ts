/**
 * Which workstream lives in which channel (AUT-8): the card "Workstreams that live in a channel" of the page Settings, Chat programs. Whoever may connect
 * chat programs sees and changes all of them (`knowledge.connect`); to connect one, or to take one over, they must be able to work in its workspace,
 * because from then on it is there for them: when they lose the workspace, it says nothing more.
 */
import type { OrgTx } from '@nexgile/db'
import { CHAT_HOME_LIMITS as L, type ChatHome, type ChatHomeList, type ChatWorkstreams, type ConnectChatHomeBody, type UpdateChatHomeBody } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../../audit/catalogue.ts'
import { ApiError, isApiError } from '../../../http/errors.ts'
import type { ConnectionCaller } from '../../../knowledge/connections/service.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { thoseWithout } from '../../../modules/runners/access.ts'
import { isUnreachableForGood } from '../../../specs/agent-jobs/runner-workspace.ts'
import { mayWork } from '../../threads/service.ts'
import type { ChatEnv } from '../env.ts'
import { enqueueLives } from '../queue.ts'
import { invalid, type Run } from '../settings.ts'
import { namesOf, readRoom } from '../store.ts'
import { nextSummaryAt } from './report.ts'
import { callWorkstream, pushLives } from './runner.ts'
import { heldAs, type HomeRow, homesWhere, insertHome, readHome, removeHomeRow, saveHome } from './store.ts'

const notFound = () => new ApiError('not_found')
const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
/** As long as a page waits for a workspace that has to start. */
const LIST_MS = 45_000

type HomeAction = 'cowork_chat.workstream_connected' | 'cowork_chat.workstream_changed' | 'cowork_chat.workstream_removed'
const record = <A extends HomeAction>(tx: OrgTx, env: ChatEnv, caller: ConnectionCaller, action: A, id: string, details: AuditDetailsOf<A>): Promise<unknown> =>
  env.audit.record({ action, orgId: caller.orgId, actor: { type: 'user', id: caller.userId }, target: { type: 'cowork_chat_home', id }, outcome: 'success', details, ...caller.meta }, tx)

async function homesJson(tx: OrgTx, env: ChatEnv, rows: readonly HomeRow[]): Promise<ChatHome[]> {
  const names = await namesOf(tx, [...new Set(rows.flatMap(({ ownerId }) => ownerId ?? []))])
  const owned = rows.flatMap(({ workspaceId, ownerId }) => (ownerId === null ? [] : [{ workspaceId, userId: ownerId }]))
  const without = new Set((await thoseWithout(tx, owned, 'cowork.threads.start')).map(({ workspaceId, userId }) => `${workspaceId} ${userId}`))
  return rows.map((h) => ({
    id: h.id, programId: h.programId, title: env.kinds.get(h.kind)?.title ?? h.kind, room: { id: h.roomId, name: h.room.name, isPrivate: h.room.isPrivate },
    workspace: { id: h.workspaceId, name: h.workspaceName }, workstream: { projectId: h.projectId, name: h.name, isPaused: h.now?.isPaused === true },
    every: h.every, day: h.day, at: h.at, timeZone: h.timeZone, nextAt: h.nextAt.toISOString(), held: heldAs(h, !without.has(`${h.workspaceId} ${h.ownerId}`)),
    owner: h.ownerId ? { userId: h.ownerId, displayName: names.get(h.ownerId) ?? null } : null, lastAt: h.last?.report?.at ?? null, version: h.version,
  }))
}
export const chatHomes = async (tx: OrgTx, env: ChatEnv): Promise<ChatHomeList> => ({ items: await homesJson(tx, env, await homesWhere(tx, null, { limit: L.all })) })
const homeJson = async (tx: OrgTx, env: ChatEnv, id: string): Promise<ChatHome> => {
  const row = await readHome(tx, id)
  if (!row) throw notFound()
  return (await homesJson(tx, env, [row]))[0]!
}

/** Why a workspace gave no answer, for the person who waits for it. */
function noAnswer(error: unknown): Error {
  if (isApiError(error)) return error
  if (isUnreachableForGood(error)) return conflict('limits', 'The workspace cannot start now: a limit of the organisation is reached.')
  if (error instanceof RunnerCallError) return conflict('workspace_away', 'The workspace does not answer now. Try it again in a minute.')
  return error instanceof Error ? error : new Error('unknown')
}

/** The workstreams of a workspace that can live in a channel. The workspace is started for it when it sleeps. */
export async function workstreamsOf(env: ChatEnv, caller: ConnectionCaller, workspaceId: string, run: Run): Promise<ChatWorkstreams> {
  // somebody else's workspace is not there for whoever may not work in it
  if (!(await run((tx) => mayWork(tx, workspaceId, caller.userId)))) throw notFound()
  try {
    const answer = await callWorkstream(env, caller.orgId, workspaceId, { do: 'list' }, { actingFor: { userId: caller.userId }, wake: true, timeoutMs: LIST_MS })
    if (!answer.ok) throw conflict('switched_off', 'Work from outside the app is switched off in this workspace.')
    return { items: answer.workstreams.slice(0, L.workstreams).map(({ projectId, name, goal }) => ({ projectId, name: name.slice(0, 300).trim() || '?', goal: goal?.slice(0, 300).trim() || null })) }
  } catch (error) {
    throw noAnswer(error)
  }
}

function checkedZone(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone }).resolvedOptions().timeZone
  } catch {
    throw invalid('body.timeZone', 'is not a time zone')
  }
}

/** Why no workstream can live in this channel; it is nothing that a person can put right by trying again. */
function checkRoom(env: ChatEnv, kind: string, room: { outsideId: string; isPrivate: boolean; isThere: boolean; isArchived: boolean; isShared: boolean }): void {
  if (!room.isThere || room.isArchived) throw conflict('not_there', 'The bot is not in this channel. Invite it there first.')
  if (room.isShared) throw conflict('shared', 'Another company reads this channel too, so no workstream can live there.')
  const place = env.kinds.get(kind)?.placeOf?.(room) ?? null
  if (place === null || (env.kinds.get(kind)?.placeUnder?.(place, 'x') ?? null) === null) throw conflict('no_threads', 'The bot cannot begin a conversation here. Choose another channel.')
}

export async function connectHome(env: ChatEnv, caller: ConnectionCaller, body: ConnectChatHomeBody, run: Run): Promise<ChatHome> {
  const timeZone = checkedZone(body.timeZone)
  const id = Bun.randomUUIDv7()
  const { workspaceId, projectId } = body
  // its name, and whether it is there: only its workspace knows
  const { items } = await workstreamsOf(env, caller, workspaceId, run)
  const found = items.find((one) => one.projectId === projectId)
  if (!found) throw invalid('body.projectId', 'is no workstream of this workspace')
  await run(async (tx) => {
    const at = new Date(env.now())
    await tx.named('cowork_chat.homes_lock')`select pg_advisory_xact_lock(hashtextextended(${`cowork_chat.homes:${tx.orgId}`}, 0))`
    if (!(await mayWork(tx, workspaceId, caller.userId))) throw notFound()
    const room = await readRoom(tx, body.roomId, { lock: true })
    if (!room) throw invalid('body.roomId', 'is no channel of this organisation')
    const [program] = await tx.named('cowork_chat.kind_of_program')<{ kind: string }>`select kind from cowork_chat_programs where org_id = ${tx.orgId} and id = ${room.programId}`
    checkRoom(env, program!.kind, room)
    const all = await homesWhere(tx, null, { limit: L.all })
    if (all.length >= L.all) throw conflict('too_many', `At most ${L.all} workstreams of an organisation live in a channel.`)
    if (all.filter((h) => h.workspaceId === workspaceId && h.projectId === projectId).length >= L.ofOne) throw conflict('too_many', `One workstream lives in at most ${L.ofOne} channels.`)
    const when = { every: body.every, day: body.day, at: body.at, timeZone }
    if (!(await insertHome(tx, { id, programId: room.programId, roomId: room.id, workspaceId, projectId, name: found.name, ...when, nextAt: nextSummaryAt(when, at), wasPrivate: room.isPrivate }, caller.userId, at))) {
      throw conflict('lives_there', 'This workstream lives in this channel already.')
    }
    await record(tx, env, caller, 'cowork_chat.workstream_connected', id, { programId: room.programId, kind: program!.kind, roomId: room.id, workspaceId, every: body.every })
  })
  try {
    await pushLives(env, caller.orgId, { workspaceId, projectId }, { actingFor: { userId: caller.userId }, wake: true })
  } catch (error) {
    env.logger.info('A workspace did not hear at once that its workstream lives in a channel', { event: 'cowork_chat.lives_later', org_id: caller.orgId, workspace_id: workspaceId, reason: error instanceof Error ? error.name : 'unknown' })
    await run((tx) => enqueueLives(tx, { workspaceId, projectId }, new Date(env.now()), true))
  }
  return run((tx) => homeJson(tx, env, id))
}

export async function updateHome(tx: OrgTx, env: ChatEnv, caller: ConnectionCaller, id: string, body: UpdateChatHomeBody): Promise<ChatHome> {
  const h = await readHome(tx, id, { lock: true })
  if (!h) throw notFound()
  if (h.version !== body.version) throw new ApiError('conflict', undefined, { details: { reason: 'version_conflict', version: h.version } })
  const at = new Date(env.now())
  const when = { every: body.every ?? h.every, day: body.day ?? h.day, at: body.at ?? h.at, timeZone: body.timeZone === undefined ? h.timeZone : checkedZone(body.timeZone) }
  const isWhen = when.every !== h.every || when.day !== h.day || when.at !== h.at || when.timeZone !== h.timeZone
  if (body.takeOver) {
    if (!(await mayWork(tx, h.workspaceId, caller.userId))) throw new ApiError('forbidden')
    checkRoom(env, h.kind, h.room)
  }
  await saveHome(tx, id, {
    ...when, nextAt: isWhen ? nextSummaryAt(when, at) : h.nextAt, ownerId: body.takeOver ? caller.userId : h.ownerId, wasPrivate: body.takeOver ? h.room.isPrivate : h.wasPrivate,
    // what happened while nobody looked after it is in the next summary, and is not told one by one
    startedAt: body.takeOver ? at : h.startedAt,
  }, caller.userId, at)
  await record(tx, env, caller, 'cowork_chat.workstream_changed', id, { programId: h.programId, kind: h.kind, roomId: h.roomId, workspaceId: h.workspaceId, every: when.every, takenOver: body.takeOver === true })
  return homeJson(tx, env, id)
}

/** What stands in the channel stays there; what is written below it reaches nobody any more. */
export async function removeHome(tx: OrgTx, env: ChatEnv, caller: ConnectionCaller, id: string): Promise<void> {
  const h = await readHome(tx, id, { lock: true })
  if (!h) throw notFound()
  await removeHomeRow(tx, id)
  await record(tx, env, caller, 'cowork_chat.workstream_removed', id, { programId: h.programId, kind: h.kind, roomId: h.roomId, workspaceId: h.workspaceId })
  await enqueueLives(tx, h, new Date(env.now()))
}
