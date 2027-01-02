/**
 * One chat of a workspace, shared with people of the organisation (SHW-4, docs/cloud/share-a-chat.md): who may share it, what a reader gets, and how
 * the message of somebody who may write in it comes into the chat.
 *
 * - Whoever may start work in a workspace (`cowork.threads.start`) shares its chats, as far as the organisation's rule and its sets of rules let
 *   them. Whoever it is shared with gets no place in the workspace: they read the copy that is here, and nothing of it wakes the workspace.
 * - A share is over in the moment that the person who gave it may not work there any more, with the day that was named, with the chat, and with the
 *   workspace. When nobody is left the copy is deleted (`endOver`).
 * - A message is kept here, sealed, until the chat has it. The call to the runner acts for its writer and names the one chat
 *   (`actingFor.oneChat`), so neither this service nor the runner can do anything else with it (`packages/protocol/src/one-chat.ts`).
 *
 * No line of a log and no row of the audit log says what a chat says.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import {
  mayThere, SHARED_CHAT_LIMITS, type SharedChat, type SharedChatAnswerRequest, SharedChatAnswerResult, type SharedChatCan, type SharedChatEntries, type SharedChatEntriesQuery,
  type SharedChatGiveRequest, type SharedChatHides, type SharedChatList, type SharedChatLook, type SharedChatOfChat, type SharedChatOpened, type SharedChatPerson, type SharedChatRule, type SharedChatRules, type SharedChatRulesRequest,
  type SharedChatSayRequest, type SharedChatSayResult, type SharedChatWhich, type SharedChatWhom, type SharedChatWorksThere,
} from '@nexgile/platform-client'
import { type SharedChatAskedLook, SharedChatLooked, type SharedChatRunnerAnswer, SharedChatTaken, type SharedChatWords } from '@nexgile/platform-client/internal'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditEventInput } from '../../audit/sink.ts'
import { AuthzRefusal } from '../../authz/authorize.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { onPurpose } from '../../http/waited.ts'
import { isOutdated, isStillStarting, type Mover } from '../../modules/chat-moves/service.ts'
import { ownAnswerIn } from '../../data-connections/rows-of-person.ts'
import { decodeCursor, encodeCursor } from '../../modules/orgs/store.ts'
import { refusedByRules, rulesFor, within } from '../../modules/rule-sets/hold.ts'
import { ruleSetsOn } from '../../modules/rule-sets/switch.ts'
import { placeFor } from '../../modules/runners/access.ts'
import { type RunnerCallError, RunnerCallError as CallError } from '../../modules/runners/call-runner.ts'
import {
  allChats, chatsOver, countChange, countOfWorkspace, countWords, deleteChats, deletePerson, dropFiles, dropPeopleOver, dropWordsOfOthers, findOfChat, findOne, findWhom, givers, idOf, insertChat, isInOrg, keepWords, kindOf,
  listChats, lockWorkspace, noteReading, nowOf, onlyReading, peopleOf, placeOf, putPerson, readCopy, readersOf, readRule, sharedChatJson, type SharedChatRow, type SharedPlace, takeAllOf, tellReaders, waitingWords, wakersOf, wordsDone,
  writeHides, writeRule,
} from './store.ts'
import { tellPerson } from './notice.ts'

export const SHARED_CHATS_FLAG = 'cloud.shared_chats'
const LOOK_MS = 30_000
const SAY_MS = 20_000
/** A workspace that sleeps starts first; what takes longer is kept and sent by the runner itself. */
const STARTING_MS = 60_000
/** A page that waits looks at the rights of its person again at least so often: it is closed within five seconds of the end. */
const LOOK_AGAIN_MS = 4_000

export type SharesDeps = Pick<AppDeps, 'auditSink' | 'db' | 'flags' | 'keys' | 'logger' | 'notifier' | 'now' | 'objects' | 'rights' | 'runnerCalls' | 'sharedChatFollowers'>
export interface Person extends Mover {
  /** They may change the organisation: they see and end what others share. */
  isAdmin: boolean
}
interface OfChat { orgId: string; workspaceId: string; chatId: string }
interface One { orgId: string; sharedChatId: string }
/** What this process does by itself. */
export const SWEEP: Mover = { userId: '', actor: { type: 'system', id: 'shared_chats.sweep' } }

const conflict = (reason: string, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const changedMeanwhile = () => conflict('changed_meanwhile', 'Somebody else changed this meanwhile. Look at it as it is now, then change it.')
const notThere = (worksThere?: SharedChatWorksThere) => new ApiError('not_found', 'This chat is not shared with you, or not any more.', { details: worksThere })

type Action = 'shared_chat.given' | 'shared_chat.changed' | 'shared_chat.taken' | 'shared_chat.ended' | 'shared_chat.hidden' | 'shared_chat.opened' | 'shared_chat.said' | 'shared_chat.answered'
const entry = <A extends Action>(tx: OrgTx, by: Mover, action: A, sharedChatId: string, details: AuditDetailsOf<A>): AuditEventInput<A> => ({
  action, orgId: tx.orgId, actor: by.actor, target: { type: 'shared_chat', id: sharedChatId }, outcome: 'success', details,
  ...(by.requestId !== undefined && { requestId: by.requestId }), ip: by.ip ?? null, userAgent: by.userAgent ?? null,
})
const record = <A extends Action>(deps: Pick<SharesDeps, 'auditSink'>, tx: OrgTx, by: Mover, action: A, sharedChatId: string, details: AuditDetailsOf<A>) =>
  deps.auditSink.record(entry(tx, by, action, sharedChatId, details), tx)

/** Ends shared chats and deletes their copies. Answers how many were not over yet. */
async function endChats(deps: Pick<SharesDeps, 'auditSink' | 'objects'>, tx: OrgTx, by: Mover, ids: readonly string[], reason: AuditDetailsOf<'shared_chat.ended'>['reason']): Promise<number> {
  const ended = await deleteChats(tx, deps.objects, ids)
  await deps.auditSink.recordAll(ended.map((chat) => entry(tx, by, 'shared_chat.ended', chat.id, { workspace_id: chat.workspaceId, chat_id: chat.chatId, reason })), tx)
  return ended.length
}

/** Everything of the organisation whose people, time or workspace are gone, or that a set of rules does not allow any more. Safe to run twice. */
export async function endOver(deps: Pick<SharesDeps, 'auditSink' | 'objects' | 'now'>, tx: OrgTx): Promise<{ ended: number; people: number }> {
  const at = new Date(deps.now())
  if (ruleSetsOn(tx.orgId)) for (const { id, workspaceId, givenBy } of await givers(tx)) if (await isRuledOut(tx, workspaceId, givenBy)) await takeAllOf(tx, id, givenBy)
  const ended = await endChats(deps, tx, SWEEP, await chatsOver(tx, at), 'nobody_left')
  return { ended, people: await dropPeopleOver(tx, at) }
}

// ── whoever shares ──────────────────────────────────────────────────────────

/** Refuses whoever may not work in the workspace; one that they cannot open is not there. */
async function mayShare(tx: OrgTx, workspaceId: string, by: Mover): Promise<void> {
  const place = await placeFor(tx, workspaceId, by.userId)
  const target = { workspace_id: workspaceId }
  if (place === null) throw new AuthzRefusal('workspace.connect', 'not_workspace_member', 'not_found', { target })
  if (!mayThere(place, 'cowork.threads.start')) throw new AuthzRefusal('workspace.connect', 'workspace_viewer', 'forbidden', { target, message: 'Only somebody who may work in this workspace can share its chats.' })
}

const ORDER: readonly SharedChatRule[] = ['nobody', 'read', 'write']
const isWithin = (can: SharedChatCan, most: SharedChatRule) => ORDER.indexOf(can) <= ORDER.indexOf(most)

/** CTL-6: a set of rules does not let this person share with people outside of the workspace. */
async function isRuledOut(tx: OrgTx, workspaceId: string, userId: string): Promise<boolean> {
  const held = await rulesFor(tx, { workspaceId, people: [userId] })
  return held !== null && within('people', held) !== 'people'
}

/** How far this person may share a chat of this workspace. */
async function mostFor(tx: OrgTx, workspaceId: string, userId: string): Promise<SharedChatRule> {
  const { most } = await readRule(tx)
  return most !== 'nobody' && (await isRuledOut(tx, workspaceId, userId)) ? 'nobody' : most
}

async function json(tx: OrgTx, chat: SharedChatRow, at: Date): Promise<SharedChat> {
  return sharedChatJson(chat, (await peopleOf(tx, [chat.id], at)).get(chat.id) ?? [], await readersOf(tx, chat.id, at))
}

export async function ofChat(deps: SharesDeps, tx: OrgTx, by: Mover, { workspaceId, chatId }: OfChat): Promise<SharedChatOfChat> {
  await mayShare(tx, workspaceId, by)
  const at = new Date(deps.now())
  const chat = await findOfChat(tx, workspaceId, chatId)
  const share = chat && (await json(tx, chat, at))
  return { share: share && share.people.length > 0 ? share : null, most: await mostFor(tx, workspaceId, by.userId) }
}

/** With whom it can be shared. Whoever may not share it finds nobody. */
export async function whom(tx: OrgTx, by: Mover, { workspaceId }: OfChat, words: string): Promise<SharedChatWhom> {
  await mayShare(tx, workspaceId, by)
  if ((await mostFor(tx, workspaceId, by.userId)) === 'nobody') return { found: [], hasMore: false }
  return findWhom(tx, words, by.userId)
}

const stillStarting = () => new ApiError('unavailable', 'The workspace is still starting. Try again in a moment.', { details: { reason: 'workspace_starting' } })
function refusalOfRunner(err: RunnerCallError): ApiError {
  if (isOutdated(err)) return conflict('workspace_outdated', 'This workspace runs an older version, which cannot share a chat. Stop it and start it again.')
  if (isStillStarting(err)) return stillStarting()
  if (err.reason === 'workspace_unavailable') return conflict('workspace_unavailable', 'This workspace can not be started now.', { why: err.detail })
  return new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: `runner_${err.reason}` } })
}

/** What would leave the workspace, as its runner says it now. */
export async function look(deps: SharesDeps, at: OfChat, by: Mover, hides: SharedChatHides): Promise<SharedChatLook> {
  await deps.db.withOrg(at.orgId, (tx) => mayShare(tx, at.workspaceId, by), { userId: by.userId, name: 'shared_chats.look_check' })
  const asked: SharedChatAskedLook = { chatId: at.chatId, hides }
  let said: unknown
  try {
    said = await deps.runnerCalls.callRunner(at, 'sharedChats:look', [asked], { service: 'shared-chats', actingFor: { userId: by.userId }, wake: true, timeoutMs: LOOK_MS, startingMs: STARTING_MS / 2 })
  } catch (err) {
    throw err instanceof CallError ? refusalOfRunner(err) : err
  }
  const answer = SharedChatLooked.safeParse(said)
  if (!answer.success) throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: 'runner_answer_invalid' } })
  if (answer.data.result === 'seen') return answer.data.look
  throw answer.data.result === 'gone' ? new ApiError('not_found', 'This chat was not found in the workspace.') : stillStarting()
}

/** Tells the workspace that it has something to send, or not any more. One that does not run asks when it starts. */
export async function tellRunner(deps: Pick<SharesDeps, 'logger' | 'runnerCalls'>, at: { orgId: string; workspaceId: string }, userId: string, wake = false): Promise<void> {
  try {
    await deps.runnerCalls.callRunner(at, 'sharedChats:follow', [], { service: 'shared-chats', actingFor: { userId }, wake, timeoutMs: 10_000 })
  } catch (err) {
    if (!(err instanceof CallError)) throw err
    // its heartbeat brings it to ask as well
    if (err.reason !== 'workspace_unavailable') deps.logger.info('A runner was not told of a shared chat', { event: 'shared_chat_follow_failed', reason: err.reason, detail: err.detail, workspace_id: at.workspaceId })
  }
}

const sameMoment = (a: string | null, b: string | null) => (a === null || b === null ? a === b : Date.parse(a) === Date.parse(b))

export async function give(deps: SharesDeps, at: OfChat, by: Mover, request: SharedChatGiveRequest): Promise<SharedChat> {
  const { to, can, until, was } = request
  const now = new Date(deps.now())
  const end = until === null ? null : new Date(until)
  if (end && end <= now) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.until', message: 'lies in the past' }] })
  if (end && end.getTime() > now.getTime() + SHARED_CHAT_LIMITS.days * 86_400_000) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.until', message: `is more than ${SHARED_CHAT_LIMITS.days} days away` }] })
  if ('userId' in to && to.userId === by.userId) throw new ApiError('validation_failed', 'You see this chat already.', { details: [{ path: 'body.to', message: 'is you' }] })

  // The first time the runner says that the chat is there and what it is called, before anything is written
  const isFirst = await deps.db.withOrg(at.orgId, async (tx) => {
    await mayShare(tx, at.workspaceId, by)
    return (await findOfChat(tx, at.workspaceId, at.chatId)) === null
  }, { userId: by.userId, name: 'shared_chats.give_check' })
  const seen = isFirst ? await look(deps, at, by, request.hides ?? { files: false, until: null, steps: [], shown: [] }) : null

  const shared = await deps.db.withOrg(at.orgId, async (tx) => {
    await mayShare(tx, at.workspaceId, by)
    const most = await mostFor(tx, at.workspaceId, by.userId)
    if (!isWithin(can, most)) {
      const held = await rulesFor(tx, { workspaceId: at.workspaceId, people: [by.userId] })
      if (held && within('people', held) !== 'people') throw refusedByRules('sharing', 'The rules do not let you share this chat with somebody outside of the workspace', held, {}, { workspace_id: at.workspaceId })
      const message = most === 'nobody' ? 'Your organisation does not let its people share a chat.' : 'In your organisation a chat is shared for reading only.'
      throw new AuthzRefusal('shared_chat.give', 'shared_chat_rule', 'forbidden', { target: { workspace_id: at.workspaceId }, message, details: { reason: 'shared_chat_rule', most } })
    }
    await lockWorkspace(tx, at.workspaceId)
    let chat = await findOfChat(tx, at.workspaceId, at.chatId, true)
    const isNew = chat === null
    if (chat === null) {
      if (seen === null) throw changedMeanwhile()
      if ((await countOfWorkspace(tx, at.workspaceId)) >= SHARED_CHAT_LIMITS.perWorkspace) throw new ApiError('limit_reached', `At most ${SHARED_CHAT_LIMITS.perWorkspace} chats of one workspace are shared at the same time.`, { details: { limitKey: 'shared_chats.per_workspace', limit: SHARED_CHAT_LIMITS.perWorkspace } })
      const id = Bun.randomUUIDv7()
      await insertChat(tx, { id, workspaceId: at.workspaceId, chatId: at.chatId, title: seen.title, hides: request.hides, by: by.userId, at: now })
      chat = (await findOne(tx, id, true))!
    }
    const people = (await peopleOf(tx, [chat.id], now)).get(chat.id) ?? []
    const before = people.find((one) => idOf(one.to) === idOf(to))
    // The same request again changes nothing
    if (before && before.can === can && sameMoment(before.until, end?.toISOString() ?? null)) return json(tx, chat, now)
    if ((was === null) !== (before === undefined) || (was && before && (was.can !== before.can || !sameMoment(was.until, before.until)))) throw changedMeanwhile()
    if (!(await isInOrg(tx, to))) throw 'userId' in to ? new ApiError('not_org_member') : new ApiError('not_found', 'There is no such group.')
    if (!before && people.length >= SHARED_CHAT_LIMITS.people) throw new ApiError('limit_reached', `A chat is shared with at most ${SHARED_CHAT_LIMITS.people} people and groups.`, { details: { limitKey: 'shared_chats.people', limit: SHARED_CHAT_LIMITS.people } })
    // ACR-5: an answer that is there would go to somebody who may see none of its rows
    const table = before ? null : await ownAnswerIn(tx, { workspaceId: at.workspaceId, chatId: at.chatId })
    if (table !== null) throw new ApiError('conflict', `In this chat are answers about rows of "${table}" that only the person who asked may see, so it is not shared. Start a new chat for what others can read.`, { details: { reason: 'own_rows', table } })
    await putPerson(tx, chat.id, to, { can, until: end, by: by.userId, at: now })
    if (!isNew) await countChange(tx, chat.id)
    const details = { workspace_id: at.workspaceId, chat_id: at.chatId, to: kindOf(to), to_id: idOf(to), can, until: end?.toISOString() ?? null }
    await record(deps, tx, by, before ? 'shared_chat.changed' : 'shared_chat.given', chat.id, details)
    if (before) await dropWordsOfOthers(tx, chat.id, now)
    else if ('userId' in to) await tellPerson(tx, deps.notifier, by.userId, { sharedChatId: chat.id, title: chat.title, userId: to.userId, can, at: now })
    await tellReaders(tx, chat.id)
    return json(tx, (await findOne(tx, chat.id))!, now)
  }, { userId: by.userId, name: 'shared_chats.give' })
  await tellRunner(deps, at, by.userId)
  return shared
}

/** What is left out from now on. What goes is gone at once, what comes is sent by the workspace. */
export async function hide(deps: SharesDeps, at: OfChat, by: Mover, hides: SharedChatHides, revision: number): Promise<SharedChat> {
  const now = new Date(deps.now())
  const { share, isMore } = await deps.db.withOrg(at.orgId, async (tx) => {
    await mayShare(tx, at.workspaceId, by)
    const chat = await findOfChat(tx, at.workspaceId, at.chatId, true)
    if (!chat) throw new ApiError('not_found', 'This chat is not shared.')
    const [was, next] = [JSON.stringify(orderly(chat.hides)), JSON.stringify(orderly(hides))]
    if (was === next) return { share: await json(tx, chat, now), isMore: false }
    if (chat.revision !== revision) throw changedMeanwhile()
    await writeHides(tx, deps.keys, chat, hides)
    await dropFiles(tx, deps.objects, chat.id, now)
    await record(deps, tx, by, 'shared_chat.hidden', chat.id, { workspace_id: at.workspaceId, chat_id: at.chatId, steps: hides.steps.length, shown: hides.shown.length, files: hides.files, from_later: hides.until !== null })
    await tellReaders(tx, chat.id)
    return {
      share: await json(tx, (await findOne(tx, chat.id))!, now),
      isMore: (chat.hides.files && !hides.files) || (chat.hides.until !== null && chat.hides.until !== hides.until) || chat.hides.steps.some((id) => !hides.steps.includes(id)) || hides.shown.some((id) => !chat.hides.shown.includes(id)),
    }
  }, { userId: by.userId, name: 'shared_chats.hide' })
  await tellRunner(deps, at, by.userId, isMore)
  return share
}
const orderly = ({ files, until, steps, shown }: SharedChatHides) => [files, until, [...new Set(steps)].sort(), [...new Set(shown)].sort()]

/** Whoever may share the chat ends what is shared of it, and so does an administrator. For everybody else it is not there. */
async function mayEnd(tx: OrgTx, chat: SharedChatRow, by: Person): Promise<boolean> {
  return by.isAdmin || mayThere(await placeFor(tx, chat.workspaceId, by.userId), 'cowork.threads.start')
}

export async function take(deps: SharesDeps, { orgId, sharedChatId }: One, by: Person, personId: string): Promise<{ isOver: boolean }> {
  const now = new Date(deps.now())
  const done = await deps.db.withOrg(orgId, async (tx) => {
    const chat = await findOne(tx, sharedChatId, true)
    if (!chat || !(await mayEnd(tx, chat, by))) throw notThere()
    const to = await deletePerson(tx, chat.id, personId)
    if (!to) return { chat, isOver: false }
    await record(deps, tx, by, 'shared_chat.taken', chat.id, { workspace_id: chat.workspaceId, chat_id: chat.chatId, to: kindOf(to), to_id: idOf(to) })
    const isLast = ((await peopleOf(tx, [chat.id], now)).get(chat.id) ?? []).length === 0
    if (isLast) await endChats(deps, tx, by, [chat.id], 'nobody_left')
    else {
      await dropWordsOfOthers(tx, chat.id, now)
      await countChange(tx, chat.id)
      await tellReaders(tx, chat.id)
    }
    return { chat, isOver: isLast }
  }, { userId: by.userId, name: 'shared_chats.take' })
  if (done.isOver) await tellRunner(deps, { orgId, workspaceId: done.chat.workspaceId }, by.userId)
  return { isOver: done.isOver }
}

export async function end(deps: SharesDeps, { orgId, sharedChatId }: One, by: Person): Promise<{ isOver: boolean }> {
  const chat = await deps.db.withOrg(orgId, async (tx) => {
    const found = await findOne(tx, sharedChatId, true)
    if (!found || !(await mayEnd(tx, found, by))) throw notThere()
    await endChats(deps, tx, by, [found.id], 'person')
    return found
  }, { userId: by.userId, name: 'shared_chats.end' })
  await tellRunner(deps, { orgId, workspaceId: chat.workspaceId }, by.userId)
  return { isOver: true }
}

// ── whoever reads ───────────────────────────────────────────────────────────

/** What the reader may do there; `not_found` for one that was never shared with them, and for one that is over. Only who works in its workspace is told more: which chat it is. */
async function opened({ rights }: Pick<SharesDeps, 'rights'>, tx: OrgTx, by: Person, chat: SharedChatRow | null, now: Date): Promise<{ chat: SharedChatRow; place: SharedPlace; json: SharedChatOpened }> {
  const place = chat && (await placeOf(tx, chat.id, by.userId, now))
  const isGiven = place !== null && chat !== null && !(await isRuledOut(tx, chat.workspaceId, place.givenBy))
  const inWorkspace = chat && (await placeFor(tx, chat.workspaceId, by.userId))
  if (!chat || (!isGiven && !inWorkspace)) throw notThere()
  // CTL-5: an agent's work tells of the code that it read
  const closed = await rights.whyNotIn(tx, chat.workspaceId, by.userId)
  if (closed) throw isGiven ? closed : notThere()
  // Whoever shared it and tries their own link, for example: they have the chat itself
  if (!place || !isGiven) throw notThere({ chat: { workspaceId: chat.workspaceId, chatId: chat.chatId } })
  return {
    chat, place,
    json: {
      id: chat.id, title: chat.title, can: place.can, until: place.until?.toISOString() ?? null, sharedBy: { id: place.givenBy, name: place.givenByName }, sharedAt: place.givenAt.toISOString(),
      chat: inWorkspace && { workspaceId: chat.workspaceId, chatId: chat.chatId }, mayEnd: by.isAdmin || mayThere(inWorkspace, 'cowork.threads.start'),
    },
  }
}

/** For a message that waited: what its writer may do there now, by the same questions as at the door. Null: they may not write there any more. */
export async function writesNow(deps: Pick<SharesDeps, 'now' | 'rights'>, tx: OrgTx, { sharedChatId, workspaceId, userId }: { sharedChatId: string; workspaceId: string; userId: string }): Promise<SharedPlace | null> {
  const place = await placeOf(tx, sharedChatId, userId, new Date(deps.now()))
  if (place?.can !== 'write' || (await isRuledOut(tx, workspaceId, place.givenBy)) || (await deps.rights.whyNotIn(tx, workspaceId, userId))) return null
  return place
}

/** The person may read this chat now. */
export const mayRead = async (deps: Pick<SharesDeps, 'now' | 'rights'>, tx: OrgTx, by: Person, id: string): Promise<void> => void (await opened(deps, tx, by, await findOne(tx, id), new Date(deps.now())))

export const open = async (deps: SharesDeps, tx: OrgTx, by: Person, id: string): Promise<SharedChatOpened> => (await opened(deps, tx, by, await findOne(tx, id), new Date(deps.now()))).json

const markOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('base64url').slice(0, 22)

/** One look at the copy; null: with `after` and `mark`, nothing changed. */
async function entriesNow(deps: SharesDeps, { orgId, sharedChatId }: One, by: Person, query: SharedChatEntriesQuery, isAtOnce: boolean): Promise<SharedChatEntries | null> {
  return deps.db.withOrg(orgId, async (tx) => {
    const now = new Date(deps.now())
    const { chat, place, json: share } = await opened(deps, tx, by, await findOne(tx, sharedChatId), now)
    if (await noteReading(tx, chat.id, by.userId, now)) await record(deps, tx, by, 'shared_chat.opened', chat.id, { workspace_id: chat.workspaceId, chat_id: chat.chatId })
    const part = query.before !== undefined ? { before: query.before } : query.after !== undefined ? { after: query.after } : 'last' as const
    const copy = await readCopy(tx, deps.keys, chat.id, part)
    if (!copy) throw notThere()
    const waiting = place.can === 'write' ? await waitingWords(tx, deps.keys, { chatId: chat.id, userId: by.userId }) : []
    const { n, total, isAwake, isWhole, entries } = copy
    const rest = {
      // read together with `n`: the title of before with the messages of now would be told once more, as a change
      share: { ...share, title: copy.title }, isAwake,
      waiting: waiting.map(({ id, text, at }) => ({ id, text, at: at.toISOString() })),
      wakers: waiting.length > 0 && !isAwake ? await wakersOf(tx, chat.workspaceId) : [],
    }
    const mark = markOf(rest)
    if (copy.isSame && !isAtOnce && (query.mark === undefined || query.mark === mark)) return null
    return { ...rest, mark, n, total, now: await nowOf(tx, deps.keys, chat.id), isWhole, entries }
  }, { userId: by.userId, name: 'shared_chats.entries' })
}

/** With `waitFor` the answer comes with the next change, at the end of the share (404), or after `waitSeconds` with nothing. */
export async function entries(deps: SharesDeps, at: One, by: Person, query: SharedChatEntriesQuery, ctx: Pick<RequestContext, 'signal' | 'waited'>): Promise<SharedChatEntries> {
  if (query.waitFor === undefined || query.after === undefined) return (await entriesNow(deps, at, by, query, true))!
  const until = performance.now() + SHARED_CHAT_LIMITS.waitSeconds * 1_000
  const follower = await deps.sharedChatFollowers.join(by.userId, at.sharedChatId.toLowerCase())
  try {
    for (;;) {
      const isLast = performance.now() >= until || ctx.signal.aborted
      const found = await entriesNow(deps, at, by, query, isLast)
      if (found) return found
      await onPurpose(ctx, () => follower.next(Math.min(LOOK_AGAIN_MS, until - performance.now()), ctx.signal))
    }
  } finally {
    follower.leave()
  }
}

// ── whoever writes ──────────────────────────────────────────────────────────

const nameOf = async (tx: OrgTx, userId: string): Promise<string> => {
  const [row] = await tx.named('shared_chats.name')<{ name: string | null }>`select nullif(trim(display_name), '') as name from users where id = ${userId}`
  return row?.name?.slice(0, 200) ?? ''
}

async function writer(deps: SharesDeps, tx: OrgTx, by: Person, id: string): Promise<{ chat: SharedChatRow; place: SharedPlace }> {
  const { chat, place } = await opened(deps, tx, by, await findOne(tx, id, true), new Date(deps.now()))
  if (place.can !== 'write') {
    throw new AuthzRefusal('shared_chat.say', place.isKeptByRole ? 'role' : 'read_only', 'forbidden', {
      target: { workspace_id: chat.workspaceId },
      message: place.isKeptByRole ? 'Your roles in the organisation do not have the right "Start threads", so you only read along in this chat.' : 'This chat was shared with you for reading only.',
      details: { reason: 'read_only' },
    })
  }
  return { chat, place }
}

export async function say(deps: SharesDeps, at: One, by: Person, { id, text }: SharedChatSayRequest): Promise<SharedChatSayResult> {
  const words = await deps.db.withOrg(at.orgId, async (tx): Promise<SharedChatWords & { workspaceId: string }> => {
    const { chat, place } = await writer(deps, tx, by, at.sharedChatId)
    const kept = await keepWords(tx, deps.keys, { id, chatId: chat.id, userId: by.userId, text, at: new Date(deps.now()) })
    if (kept === 'another') throw conflict('id_taken', 'This message has the number of another one.')
    if (kept === 'kept' && (await countWords(tx, chat.id)) > SHARED_CHAT_LIMITS.waiting) throw new ApiError('limit_reached', `At most ${SHARED_CHAT_LIMITS.waiting} messages wait for one chat.`, { details: { limitKey: 'shared_chats.waiting', limit: SHARED_CHAT_LIMITS.waiting } })
    if (kept === 'kept') await record(deps, tx, by, 'shared_chat.said', chat.id, { workspace_id: chat.workspaceId, chat_id: chat.chatId, message_id: id, length: text.length })
    return { id, sharedChatId: chat.id, workspaceId: chat.workspaceId, chatId: chat.chatId, text, from: { id: by.userId, name: await nameOf(tx, by.userId) }, mayChange: place.mayChange }
  }, { userId: by.userId, name: 'shared_chats.say' })
  const { workspaceId, ...said } = words
  try {
    const answer = SharedChatTaken.parse(await deps.runnerCalls.callRunner({ orgId: at.orgId, workspaceId }, 'sharedChats:say', [said], {
      service: 'shared-chats', actingFor: { userId: by.userId, oneChat: words.chatId }, wake: true, timeoutMs: SAY_MS, startingMs: STARTING_MS,
    }))
    await wordsTaken(deps, { orgId: at.orgId, workspaceId }, id)
    if (answer.result === 'gone') throw notThere()
    return { result: 'sent' }
  } catch (err) {
    if (!(err instanceof CallError)) throw err
    // The message stays: the runner asks for what waits when it starts, and each time it asks for its shared chats
    deps.logger.info('A message for a shared chat waits', { event: 'shared_chat_words_wait', reason: err.reason, detail: err.detail, org_id: at.orgId, workspace_id: workspaceId })
    return { result: 'waits' }
  }
}

/** The message is in the chat: it waits no more, and the page of its writer hears of it. */
export const wordsTaken = (deps: Pick<SharesDeps, 'db'>, at: { orgId: string; workspaceId: string }, wordsId: string): Promise<boolean> =>
  deps.db.withOrg(at.orgId, async (tx) => {
    const chatId = await wordsDone(tx, at.workspaceId, wordsId)
    if (chatId) await tellReaders(tx, chatId)
    return chatId !== null
  }, { name: 'shared_chats.words_taken' })

/** The first answer counts. A workspace that does not run asks nothing. */
export async function answer(deps: SharesDeps, at: One, by: Person, request: SharedChatAnswerRequest): Promise<SharedChatAnswerResult> {
  const checked = await deps.db.withOrg(at.orgId, async (tx) => {
    const { chat, place } = await writer(deps, tx, by, at.sharedChatId)
    const ask = (await nowOf(tx, deps.keys, chat.id))?.ask
    return { chat, place, name: await nameOf(tx, by.userId), isAsked: ask?.kind === 'question' && ask.id === request.askId }
  }, { userId: by.userId, name: 'shared_chats.answer_check' })
  const { chat, place, name, isAsked } = checked
  if (!isAsked) return { result: 'over' }
  const said: SharedChatRunnerAnswer = { ...request, chatId: chat.chatId, from: { id: by.userId, name }, mayChange: place.mayChange }
  let answered: unknown
  try {
    answered = await deps.runnerCalls.callRunner({ orgId: at.orgId, workspaceId: chat.workspaceId }, 'sharedChats:answer', [said], { service: 'shared-chats', actingFor: { userId: by.userId, oneChat: chat.chatId }, wake: false, timeoutMs: SAY_MS })
  } catch (err) {
    if (!(err instanceof CallError)) throw err
    if (err.reason === 'workspace_unavailable') return { result: 'over' }
    throw refusalOfRunner(err)
  }
  const result = SharedChatAnswerResult.safeParse(answered)
  if (!result.success) throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: 'runner_answer_invalid' } })
  if (result.data.result === 'taken') {
    await deps.db.withOrg(at.orgId, (tx) => record(deps, tx, by, 'shared_chat.answered', chat.id, { workspace_id: chat.workspaceId, chat_id: chat.chatId, with: 'text' in request.answer ? 'words' : 'choice' }), { name: 'shared_chats.answered' })
  }
  return result.data
}

// ── lists and the rule ──────────────────────────────────────────────────────

export async function list(deps: SharesDeps, tx: OrgTx, by: Person, query: { which: SharedChatWhich; words?: string | undefined; cursor?: string | undefined }): Promise<SharedChatList> {
  if (query.which === 'all' && !by.isAdmin) throw new AuthzRefusal('org.update', 'role', 'forbidden', { message: 'Only the administrators of the organisation see everything that is shared.' })
  const at = new Date(deps.now())
  const { rows, total } = await listChats(tx, query.which, by.userId, { at, readsAllOf: await deps.rights.readsAllOf(tx, by.userId), words: query.words, after: decodeCursor(query.cursor), limit: SHARED_CHAT_LIMITS.listed + 1 })
  const shown = rows.slice(0, SHARED_CHAT_LIMITS.listed)
  const people = query.which === 'with_me' ? new Map<string, SharedChatPerson[]>() : await peopleOf(tx, shown.map(({ id }) => id), at)
  const chats: SharedChatList['chats'] = []
  for (const row of shown) {
    const place = query.which === 'with_me' ? await placeOf(tx, row.id, by.userId, at) : null
    // the rule of the organisation ended it
    if (query.which === 'with_me' && !place) continue
    const inWorkspace = await placeFor(tx, row.workspaceId, by.userId)
    const theirs = people.get(row.id) ?? null
    const [first] = theirs ?? []
    chats.push({
      id: row.id, title: row.title, can: place?.can ?? null, until: place?.until?.toISOString() ?? null,
      sharedBy: place ? { id: place.givenBy, name: place.givenByName } : first ? { id: first.givenBy, name: first.givenByName } : null,
      sharedAt: (place?.givenAt ?? row.createdAt).toISOString(), changedAt: row.changedAt.toISOString(), isWorking: row.isWorking, isAsking: row.isAsking,
      people: query.which === 'by_me' ? (theirs?.filter(({ givenBy }) => givenBy === by.userId) ?? null) : theirs,
      workspace: inWorkspace || query.which === 'all' ? { id: row.workspaceId, name: row.workspaceName, chatId: row.chatId } : null,
      mayEnd: by.isAdmin || mayThere(inWorkspace, 'cowork.threads.start'),
    })
  }
  const last = shown.at(-1)
  return { chats, nextCursor: rows.length > shown.length && last ? encodeCursor(last.us, last.id) : null, total }
}

export async function rules(tx: OrgTx): Promise<SharedChatRules> {
  const row = await readRule(tx)
  return { most: row.most, revision: row.revision, updatedAt: row.updatedAt?.toISOString() ?? null, updatedByName: row.updatedByName }
}

/** What goes further than the new rule ends with it, or can only be read from now on. */
export async function saveRules(deps: Pick<SharesDeps, 'auditSink' | 'objects' | 'now'>, tx: OrgTx, by: Mover, { most, revision }: SharedChatRulesRequest): Promise<SharedChatRules> {
  const now = new Date(deps.now())
  const before = await readRule(tx)
  if (before.most === most) return rules(tx)
  if (before.revision !== revision || !(await writeRule(tx, most, revision, by.userId, now))) throw changedMeanwhile()
  const ended = most === 'nobody' ? await endChats(deps, tx, by, (await allChats(tx)).map((c) => c.id), 'rules') : 0
  if (most === 'read') {
    const changed = await onlyReading(tx)
    await countChange(tx, changed)
    await tellReaders(tx, changed)
  }
  await deps.auditSink.record({
    action: 'shared_chat.rules_changed', orgId: tx.orgId, actor: by.actor, target: { type: 'organization', id: tx.orgId }, outcome: 'success', details: { from: before.most, to: most, ended },
    ...(by.requestId !== undefined && { requestId: by.requestId }), ip: by.ip ?? null, userAgent: by.userAgent ?? null,
  }, tx)
  return rules(tx)
}
