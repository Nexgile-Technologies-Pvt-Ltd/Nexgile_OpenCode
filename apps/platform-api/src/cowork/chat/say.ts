/**
 * Brings what the bot says to a chat program (DOR-4). One process works on a place at a time and sends in the order in which things were said.
 *
 * A message is written down before it goes out, with the key that the chat program gets too, and each of its parts as soon as it is there. So a process
 * that is stopped in any moment says nothing twice, and nothing gets lost (`sendOnce` in packages/agent-runtime/src/chat/sending.ts).
 *
 * What a room may show, who somebody is and whether a thread still belongs here is asked at the moment of sending, not at that of writing down.
 */
import type { OrgTx } from '@nexgile/db'
import { type Channel, type ChannelProblem, GIVE_UP_MS, type Message, NEVER, problemOf, sendOnce, waitAfter, wordOf } from '@nexgile/agent-runtime/chat'
import type { ReadOutsideThreadResult } from '@nexgile/shared/threads/outside-read'
import { COWORK_THREAD_LIMITS } from '@nexgile/platform-client'
import { memberNow } from '../../authz/own-roles.ts'
import { runnerWorkspaceId } from '../../specs/agent-jobs/runner-workspace.ts'
import { actingFor, COWORK_DOORS_SERVICE } from '../threads/service.ts'
import { readThreadRow, type ThreadRow } from '../threads/store.ts'
import { channelOf, type ChatEnv } from './env.ts'
import type { ChatProgramKind } from './kinds.ts'
import { enqueueData, enqueueSend, type PlaceOf } from './queue.ts'
import {
  type AccountRow, type ConversationRow, endMessage, keepContent, type MessageRow, noteAppSeen, notePart, noteProblem, noteRights, type ProgramRow, putOffMessage, readAccount, readConversation, readProgram, readRoom, roomSeen, saveAccount, sayAfterwards, seeRoom, takeMessage,
  waitBeforeSending, wantMessage,
} from './store.ts'
import { asksOfThread } from './workstreams/runner.ts'
import { heldOf, type HomeRow, isUnsaid, readHome, settleConversation } from './workstreams/store.ts'
import { type AnyContent, type Contents, digestOf, messageOf, type Shows, SHOWS_ALL, showsOf, WORDS } from './words.ts'

/** So long a process has for one message; after it another one goes on. */
const HELD_MS = 3 * 60_000
/** The time in the message of a thread that works. */
const REFRESH_MS = 60_000
const MESSAGES_PER_JOB = 40
const ASK_MS = 10_000
/** Nobody answers there for so many tries: the page says so. */
const AWAY_AFTER = 3
const MOST_TRIES = 200

/** The place of a person's own chat with the bot, before anybody knows how the chat program calls it. */
export const privatePlaceOf = (accountId: string): string => `~${accountId}`

interface ToSend {
  message: MessageRow
  program: ProgramRow
  kind?: ChatProgramKind
  channel: Channel | null
  shows: Shows
  /** Of a place that is a person's own. */
  account: AccountRow | null
  /** The thread that it is about. */
  thread: Pick<ThreadRow, 'id' | 'workspaceId' | 'actsFor'> | null
  /** AUT-8: the workstream that lives in the channel, and which of its threads it is about. */
  home?: { row: HomeRow; runnerThread: string | null }
  /** It begins a conversation in a channel: where it goes, and the conversation. */
  begins?: { place: string; conversation: ConversationRow }
  /** Why nobody needs it any more. */
  isOver: string | null
}

/** What a place may show, and whether whoever reads there may still know of the thread. */
async function readingIn(tx: OrgTx, env: ChatEnv, message: MessageRow): Promise<Pick<ToSend, 'shows' | 'account' | 'thread' | 'isOver' | 'home' | 'begins'>> {
  const conversation = message.conversationId === null ? null : await readConversation(tx, { id: message.conversationId })
  const own = message.place.startsWith('~') ? message.place.slice(1) : null
  const account = own === null ? null : await readAccount(tx, { id: own })
  if (own !== null && !account) return { shows: SHOWS_ALL, account: null, thread: null, isOver: 'no_account' }
  const none = { shows: SHOWS_ALL, account, thread: null, isOver: null }
  if (message.kind === 'say' || message.kind === 'repository' || !conversation) return none
  if (conversation.homeId !== null || conversation.runnerThread !== null || isUnsaid(message.place)) return { ...none, ...(await readingInHome(tx, env, message, conversation)) }
  const thread = conversation.threadId === null ? null : await readThreadRow(tx, conversation.threadId)
  const of = thread && { id: thread.id, workspaceId: thread.workspaceId, actsFor: thread.actsFor }
  if (conversation.roomId !== null) {
    const room = await readRoom(tx, conversation.roomId)
    return { shows: room ? showsOf(room) : { reports: false, code: false, cost: false }, account, thread: of, isOver: null }
  }
  // a chat with one person shows a thread as long as this person is somebody of the organisation
  const reader = conversation.accountId === null ? null : await readAccount(tx, { id: conversation.accountId })
  const isMember = reader !== null && reader.userId !== null && (await memberNow(tx, reader.userId)) !== null
  return { shows: SHOWS_ALL, account, thread: of, isOver: isMember ? null : 'no_reader' }
}

/** Of a workstream that lives in the channel. What nobody needs to hear any more is left out, such as a question that was answered while the chat program was away. */
async function readingInHome(tx: OrgTx, env: ChatEnv, message: MessageRow, conversation: ConversationRow): Promise<Pick<ToSend, 'shows' | 'isOver' | 'home' | 'begins'>> {
  const nothing: Shows = { reports: false, code: false, cost: false }
  const h = conversation.homeId === null || !env.workstreams(tx.orgId) ? null : await readHome(tx, conversation.homeId)
  if (!h) return { shows: nothing, isOver: 'no_home' }
  const held = await heldOf(tx, h)
  const isNew = message.sent.length === 0 && !message.mayBeSent
  if (held && (isNew || held === 'public' || held === 'shared')) return { shows: nothing, isOver: 'held' }
  if (isNew && isOutdated(message)) return { shows: nothing, isOver: 'outdated' }
  const room = await readRoom(tx, h.roomId)
  const begins = isUnsaid(message.place) ? { place: env.kinds.get(h.kind)?.placeOf?.({ outsideId: h.room.outsideId, isPrivate: h.room.isPrivate }) ?? '', conversation } : undefined
  return { shows: room ? showsOf(room) : nothing, isOver: begins?.place === '' ? 'no_place' : null, home: { row: h, runnerThread: conversation.runnerThread }, ...(begins ? { begins } : {}) }
}
function isOutdated({ kind, content }: MessageRow): boolean {
  const any = { kind, content } as unknown as AnyContent
  switch (any.kind) {
    case 'ask': return any.content.answered !== undefined
    case 'card': return any.content.card.done !== undefined
    case 'talk': return any.content.state === 'read' || any.content.state === 'passed'
    case 'report': return any.content.isOld === true
    default: return false
  }
}

/** What only the workspace knows: the whole report, the changed files, and what it asks to approve. It is never started for this. */
async function askWorkspace(
  env: ChatEnv, orgId: string, thread: NonNullable<ToSend['thread']>, what: 'now' | 'changes' | 'messages', page?: { after?: string; limit: number },
): Promise<Extract<ReadOutsideThreadResult, { ok: true }> | null> {
  const target = { orgId, workspaceId: thread.workspaceId }
  const how = { service: COWORK_DOORS_SERVICE, actingFor: actingFor(thread), wake: false, timeoutMs: ASK_MS }
  try {
    const { id } = await runnerWorkspaceId(env.runnerCalls, target, how)
    const ask = (from: typeof page) => env.runnerCalls.callRunner<ReadOutsideThreadResult>(target, 'threads:readOutsideThread', [id, { id: thread.id, what, ...from }], how)
    let result = await ask(page)
    // the message after which it was asked is not there any more. Nothing is said twice when it is read from the beginning
    if (page?.after !== undefined && result?.ok === false && result.code === 'unknown_message') result = await ask({ limit: page.limit })
    return result?.ok && result.what === what ? result : null
  } catch (error) {
    env.logger.info('A workspace did not say what a chat is to show', { event: 'cowork_chat.workspace_silent', thread_id: thread.id, what, reason: error instanceof Error ? error.name : 'unknown' })
    return null
  }
}

/** Fills in what only the workspace knows. Null: there is nothing to add. */
async function filled(env: ChatEnv, orgId: string, { message, thread, home }: ToSend): Promise<AnyContent['content'] | null> {
  if (home?.runnerThread && message.kind === 'ask') {
    const content = message.content as unknown as Contents['ask']
    if (content.question.needs !== 'approval' || content.asks !== null || content.answered) return null
    const asks = await asksOfThread(env, orgId, home.row, home.runnerThread)
    return asks && { ...content, asks }
  }
  if (!thread) return null
  if (message.kind === 'ask') {
    const content = message.content as unknown as Contents['ask']
    if (content.question.needs !== 'approval' || content.asks !== null || content.answered) return null
    const now = await askWorkspace(env, orgId, thread, 'now')
    return now?.what === 'now' ? { ...content, asks: now.asks } : null
  }
  if (message.kind !== 'end') return null
  const content = message.content as unknown as Contents['end']
  if (content.isRead || content.thread.state !== 'finished') return null
  const isCut = (content.thread.report?.length ?? 0) >= COWORK_THREAD_LIMITS.report - 10
  const [now, changes] = await Promise.all([isCut ? askWorkspace(env, orgId, thread, 'now') : null, askWorkspace(env, orgId, thread, 'changes')])
  return {
    ...content,
    isRead: true,
    report: now?.what === 'now' ? (now.report?.text ?? null) : null,
    files: changes?.what === 'changes' && !changes.gone ? { count: changes.files.length, more: changes.more } : null,
  }
}

const PAGE = 50
const PAGES = 10
/**
 * Words that somebody wrote to the thread in the app belong into the conversation too: whoever reads there would wonder at the next answer. They are looked for
 * when the message of the thread is brought up to date, and before its end is said, which may be the answer to them. True: there were some.
 */
async function lookIntoApp(env: ChatEnv, orgId: string, { message: m, thread }: ToSend): Promise<boolean> {
  if ((m.kind !== 'state' && m.kind !== 'end') || !thread || m.conversationId === null) return false
  const { link, state } = (m.content as unknown as Contents['state' | 'end']).thread
  if (state === 'queued' || state === 'starting') return false
  const c = await inOrg(env, orgId, 'app_seen', (tx) => readConversation(tx, { id: m.conversationId! }))
  if (c?.threadId !== thread.id) return false
  let seen = c.appSeen
  let any = false
  for (let page = 0; page < PAGES; page++) {
    const said = await askWorkspace(env, orgId, thread, 'messages', { limit: PAGE, ...(seen === null ? {} : { after: seen }) })
    const last = said?.what === 'messages' ? said.messages.at(-1) : undefined
    if (said?.what !== 'messages' || !last) return any
    seen = last.id
    await inOrg(env, orgId, 'app_words', async (tx) => {
      const at = new Date(env.now())
      // the words of the task itself came from the chat, and what came through a door has its name
      for (const { id, name, text } of said.messages.filter(({ from, door, id }) => from === 'person' && door === undefined && id !== 'task')) {
        const content: Contents['app'] = { by: name ?? null, text, link }
        any = (await wantMessage(tx, { programId: m.programId, place: m.place, conversationId: c.id, slot: `app:${digestOf({ text: `${thread.id} ${id}` })}`, kind: 'app', content: { ...content } }, at)) !== null || any
      }
      await noteAppSeen(tx, c.id, thread.id, seen!)
      if (any) await sayAfterwards(tx, { programId: m.programId, place: m.place, slot: `end:${c.round}` }, at)
    })
    if (!said.more) return any
  }
  return any
}

const inOrg = <T>(env: ChatEnv, orgId: string, name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(orgId, work, { name: `cowork_chat.${name}` })

/** The first message of a conversation is in the channel: from now on the conversation stands below it. Answers its place. */
async function begun(tx: OrgTx, s: ToSend & { channel: Channel }, { place, conversation }: NonNullable<ToSend['begins']>, sentId: string, at: Date): Promise<string> {
  const under = s.kind?.placeUnder?.(place, sentId) ?? place
  await settleConversation(tx, conversation, under, at)
  s.message.place = under
  await enqueueSend(tx, { programId: s.program.id, place: under })
  return under
}

/** Sends the parts of a message that are not there yet, or say something else by now. */
async function sendParts(env: ChatEnv, orgId: string, s: ToSend & { channel: Channel }, place: string, whole: Message): Promise<void> {
  const { channel, message: m } = s
  const parts = channel.parts(whole)
  // a message that got shorter: what stood below it has nothing to say any more
  while (parts.length < m.sent.length) parts.push({ text: '…', agent: whole.agent, isOnlyThere: true })
  let sent = m.sent
  let mayBeSent = m.mayBeSent
  for (const [i, part] of parts.entries()) {
    const there = sent[i]
    const digest = digestOf(part)
    if (there?.digest === digest) continue
    if (!there && !mayBeSent) await inOrg(env, orgId, 'may_be_sent', (tx) => notePart(tx, m.id, { mayBeSent: true }))
    const id = await sendOnce(
      channel,
      { id: i === 0 ? m.id : `${m.id}-${i}`, place, createdAt: m.createdAt, outsideId: there?.id ?? null, version: there ? 2 : 1, mayBeSent: !there && mayBeSent },
      part,
      () => Promise.reject(new Error('a thread sends no files into a chat')),
    )
    mayBeSent = false
    sent = [...sent.slice(0, i), { id: id ?? there?.id ?? '', digest }, ...sent.slice(i + 1)]
    const at = new Date(env.now())
    place = await inOrg(env, orgId, 'part_sent', async (tx) => {
      await notePart(tx, m.id, { sent, at })
      return s.begins && i === 0 ? begun(tx, s, s.begins, sent[0]!.id, at) : place
    })
  }
}

/** The bot is not in this channel any more: whoever began the conversation hears it from the bot alone. */
async function goneFrom(tx: OrgTx, s: ToSend, at: Date): Promise<void> {
  const conversation = s.message.conversationId === null ? null : await readConversation(tx, { id: s.message.conversationId })
  if (!conversation?.roomId) return
  const room = await readRoom(tx, conversation.roomId)
  if (room) await seeRoom(tx, s.program.id, { id: room.outsideId, isThere: false }, at)
  if (!conversation.accountId) return
  const place = privatePlaceOf(conversation.accountId)
  const link = (s.message.content as Partial<Contents['state'] & Contents['ask']>).thread?.link ?? (s.message.content as Partial<Contents['ask']>).link
  const content: Contents['say'] = { text: WORDS.went_away, ...(link ? { buttons: [{ label: 'Open in Cowork', link }] } : {}) }
  await wantMessage(tx, { programId: s.program.id, place, accountId: conversation.accountId, slot: `gone:${conversation.id}:${conversation.round}`, kind: 'say', content: { ...content } }, at)
  await enqueueSend(tx, { programId: s.program.id, place })
}

async function failed(env: ChatEnv, orgId: string, s: ToSend, problem: ChannelProblem): Promise<void> {
  const now = new Date(env.now())
  const { message: m, program } = s
  const word = wordOf(problem)
  env.said.inc({ kind: program.kind, result: problem.code })
  env.logger.warn('A chat program did not take a message', { event: 'cowork_chat.not_sent', org_id: orgId, program_id: program.id, message_id: m.id, message_kind: m.kind, code: problem.code, word, tries: m.tries })
  await inOrg(env, orgId, 'not_sent', async (tx) => {
    const isLate = m.sentAt === null ? now.getTime() - m.createdAt.getTime() > GIVE_UP_MS : m.tries >= MOST_TRIES
    if (NEVER.has(problem.code) || isLate) {
      await endMessage(tx, m.id, { version: m.version, again: null, forget: true, problem: problem.code, word, at: now })
      if (problem.right) await noteRights(tx, program.id, { one: problem.right })
      if (problem.code === 'gone') await goneFrom(tx, s, now)
      return
    }
    const until = new Date(now.getTime() + waitAfter(problem, m.tries))
    await putOffMessage(tx, m.id, until, { code: problem.code, word, at: now })
    // it asks the bot to wait, whatever the bot wants to say
    if (problem.code === 'busy' || problem.code === 'login') await waitBeforeSending(tx, program.id, until)
    if (problem.right) await noteRights(tx, program.id, { one: problem.right })
    if (problem.code === 'login' || (problem.code === 'away' && m.tries >= AWAY_AFTER)) await noteProblem(tx, program.id, { code: problem.code, word }, now)
    await enqueueSend(tx, { programId: program.id, place: m.place }, until)
  })
}

/** Whether the bot hears only what names it there. Nobody waits for a message because this is not known. */
export const onlyNamedIn = (channel: Channel, place: string): Promise<boolean> => (channel.limits?.(place) ?? Promise.resolve(null)).then((found) => found === 'named', () => false)

/** What a workstream says first is for the channel as somebody agreed to it: nobody tells the bot that a private one was opened to everybody, so it asks. */
async function isOpenNow(env: ChatEnv, orgId: string, { home, message, program, channel }: ToSend): Promise<boolean> {
  if (!home || message.sent.length > 0 || message.mayBeSent || !channel?.lookAtRoom) return false
  const now = await channel.lookAtRoom(home.row.room.outsideId)
  return now !== null && inOrg(env, orgId, 'room_now', async (tx) => {
    await seeRoom(tx, program.id, roomSeen(now, true), new Date(env.now()))
    const row = await readHome(tx, home.row.id)
    return row === null || (await heldOf(tx, row)) !== null
  })
}

async function sendOne(env: ChatEnv, orgId: string, s: ToSend): Promise<boolean> {
  const { message: m, program } = s
  const done = async (o: { again: Date | null; forget: boolean; problem?: string }) =>
    inOrg(env, orgId, 'sent', async (tx) => {
      await endMessage(tx, m.id, { version: m.version, ...o, at: new Date(env.now()) })
      if (program.problem === 'login' || program.problem === 'away') await noteProblem(tx, program.id, null, new Date(env.now()))
      if (o.again) await enqueueSend(tx, { programId: program.id, place: m.place }, o.again)
      // USE-4: "I look it up …" is there, and becomes the answer
      if (m.kind === 'data' && !o.forget && (m.content as unknown as Contents['data']).end === null) await enqueueData(tx, m.id)
    })
  const leftOut = () => inOrg(env, orgId, 'nobody_reads', (tx) => endMessage(tx, m.id, { version: m.version, again: null, forget: true, ...(s.channel ? {} : { problem: 'login' }), at: new Date(env.now()) }))
  if (s.isOver !== null || m.content === null || !s.channel) {
    await leftOut()
    return true
  }
  try {
    if (await isOpenNow(env, orgId, s)) {
      await leftOut()
      return true
    }
    // then it waits for them, and comes after them
    if (m.kind === 'end' && m.sent.length === 0 && !m.mayBeSent && (await lookIntoApp(env, orgId, s))) return true
    const more = await filled(env, orgId, s)
    if (more) {
      m.content = more as unknown as MessageRow['content']
      await inOrg(env, orgId, 'filled', (tx) => keepContent(tx, m.id, m.version, m.content!))
    }
    let place = s.begins?.place ?? m.place
    if (s.account) {
      const { privatePlace, outsideId, id } = s.account
      place = privatePlace ?? (await s.channel.openPrivate(outsideId))
      if (privatePlace === null) await inOrg(env, orgId, 'private_place', (tx) => saveAccount(tx, id, { privatePlace: place }, new Date(env.now())))
    }
    const any = { kind: m.kind, content: m.content } as unknown as AnyContent
    const onlyNamed = (m.kind === 'state' || m.kind === 'report') && (await onlyNamedIn(s.channel, place))
    await sendParts(env, orgId, { ...s, channel: s.channel }, place, messageOf(any, { id: m.id, shows: s.shows, now: new Date(env.now()), onlyNamed }))
    if (m.kind === 'state') await lookIntoApp(env, orgId, s)
    const works = any.kind === 'state' && !any.content.isOver && ['queued', 'starting', 'working'].includes(any.content.thread.state)
    env.said.inc({ kind: program.kind, result: 'sent' })
    await done({ again: works ? new Date(env.now() + REFRESH_MS) : null, forget: any.kind === 'say' || any.kind === 'app' || any.kind === 'said' || any.kind === 'report' || (any.kind === 'data_note' && (any.content.kept ?? any.content.told) !== undefined) })
    return true
  } catch (error) {
    const problem = problemOf(error)
    if (problem.code === 'away' && !(error instanceof Error && error.name === 'ChannelProblem')) env.logger.warn('A message did not go out', { event: 'cowork_chat.send_failed', message_id: m.id, reason: problem.word })
    await failed(env, orgId, s, problem)
    return false
  }
}

/** Sends what is due in a place, until nothing is. `worker`: the job; when it runs again after an error, it goes on with what it had. */
export async function sendPlace(env: ChatEnv, orgId: string, { programId, place }: PlaceOf, worker: string, signal?: AbortSignal): Promise<void> {
  for (let n = 0; n < MESSAGES_PER_JOB && !signal?.aborted; n++) {
    const step = await inOrg(env, orgId, 'next_message', async (tx): Promise<ToSend | null> => {
      const program = env.enabled(orgId) ? await readProgram(tx, programId) : null
      if (!program) return null
      const now = new Date(env.now())
      if (program.sendsAfter && program.sendsAfter > now) {
        await enqueueSend(tx, { programId, place }, program.sendsAfter)
        return null
      }
      const taken = await takeMessage(tx, programId, place, worker, now, new Date(now.getTime() + HELD_MS))
      if (taken === 'held' || taken === 'nothing') return null
      if ('due' in taken) {
        await enqueueSend(tx, { programId, place }, taken.due)
        return null
      }
      return { message: taken, program, kind: env.kinds.get(program.kind), channel: await channelOf(env, tx, program), ...(await readingIn(tx, env, taken)) }
    })
    if (!step || !(await sendOne(env, orgId, step))) return
  }
  // as many as this are a flood: the others get their turn
  await inOrg(env, orgId, 'go_on', (tx) => enqueueSend(tx, { programId, place }))
}
