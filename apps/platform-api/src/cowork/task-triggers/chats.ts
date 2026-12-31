/**
 * AUT-2: a message in a channel of a chat program starts the tasks that wait for it: one with a word, or one that somebody marked with a sign (`:bug:`).
 *
 * - The message is read when the job runs, as it stands then: one that was deleted, or that lost its word or its sign meanwhile, starts nothing.
 * - Whoever wrote it, or marked it, belongs to the company: a guest and somebody of another company start nothing, and another program only where the
 *   trigger says so. What the bot itself wrote starts nothing, and what names it is a task by itself already (DOR-4).
 * - The trigger hears for whoever made it: they have connected their account there and read the channel, which the chat program is asked each time.
 * - A message starts a task once, however many signs and triggers it has. What was there before the trigger, or more than a day old, starts nothing.
 */
import { type Channel, type ChannelProblem, problemOf, type StandingMessage, waitAfter, wordOf } from '@nexgile/agent-runtime/chat'
import { type JobRegistry, RetryJobAt } from '../../jobs/registry.ts'
import { channelOf } from '../chat/env.ts'
import { accountsOf, noteProblem, noteRights, noteSees, type ProgramRow, readProgram, readRoom, type RoomRow } from '../chat/store.ts'
import type { TaskStartsEnv } from '../task-starts/env.ts'
import { Access, systemOfChat } from './access.ts'
import { CHATS_JOB, type ChatTriggerType, type ToldMessage } from './chats-queue.ts'
import { startTasks, type Happened, type Hit } from './event.ts'
import { matchMessage, starts, type MessageFacts } from './match.ts'
import { byMaker, listenersOf, type Listener } from './store.ts'

/** A chat program says a thing again for some hours when it reached nobody. */
const SECOND = 1_000
const TOO_OLD_MS = 24 * 3_600 * SECOND

export const factsOfMessage = (message: Pick<StandingMessage, 'text' | 'by' | 'stranger' | 'isReply'>, mark: string | null): MessageFacts => ({
  text: message.text, program: message.stranger === 'bot' ? message.by : null, isReply: message.isReply, mark,
})

export function eventOfMessage(
  type: ChatTriggerType,
  { room, program }: { room: Pick<RoomRow, 'id' | 'name'>; program: Pick<ProgramRow, 'kind'> },
  message: StandingMessage,
  { link, mark }: { link: string | null; mark: { name: string; by: string } | null },
): Happened {
  const line = message.text.split('\n').map((one) => one.trim()).find(Boolean)
  return {
    key: `chat:${room.id}:${message.key}`,
    type,
    subject: `chat:${room.id}:${message.place}`.slice(0, 300),
    title: line ?? `A message of ${message.by}${room.name ? ` in ${room.name}` : ''}`,
    fields: {
      title: line ?? null, text: message.text, author: message.by, channel: room.name, system: systemOfChat(program.kind), written: message.at, files: message.files.map(({ name }) => name).join(', '), link,
      ...(mark && { mark: mark.name, markedBy: mark.by }),
    },
    chainDepth: 0,
    by: null,
  }
}

/** Whether one of the company wrote it, or a program where one may. */
export const mayCount = ({ isOwn, stranger }: Pick<StandingMessage, 'isOwn' | 'stranger'>): boolean => !isOwn && (stranger === undefined || stranger === 'bot')

/** A link to the message is a help for whoever reads the run: without it the run starts all the same. */
export const linkOf = async (channel: Channel, message: StandingMessage): Promise<string | null> => (await channel.linkTo?.(message.place, message.key).catch(() => null)) ?? null

interface Read {
  message: StandingMessage
  link: string | null
  mark: { name: string; by: string } | null
}
/** The message as it stands now. Null: it starts nothing, whoever listens. */
async function readNow(channel: Channel, room: RoomRow, told: ToldMessage, now: number): Promise<Read | null> {
  const message = await channel.messageNow?.(told.place, told.key)
  if (!message) return null
  if (told.mark === null) {
    if (message.callsBot || !mayCount(message) || now - Date.parse(message.at) > TOO_OLD_MS) return null
    return { message, link: await linkOf(channel, message), mark: null }
  }
  const { name, by } = told.mark
  const isThere = message.marks.some((one) => one.mark.toLowerCase() === name && (one.by.includes(by) || !one.isWhole))
  if (now - told.mark.at > TOO_OLD_MS || !isThere) return null
  const person = await channel.personIn?.(room.outsideId, by)
  if (!person || person.stranger !== undefined) return null
  return { message, link: await linkOf(channel, message), mark: { name, by: person.name } }
}

export async function runChatsJob(env: TaskStartsEnv, orgId: string, told: ToldMessage, tries = 1): Promise<number> {
  const type: ChatTriggerType = told.mark ? 'chat_marked' : 'chat_message'
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const listeners = env.chat.enabled(orgId) ? await listenersOf(tx, [told.roomId], [type]) : []
      const room = listeners.length > 0 ? await readRoom(tx, told.roomId) : null
      const program = room && (await readProgram(tx, room.programId))
      const channel = program && !program.pausedAt ? await channelOf(env.chat, tx, program) : null
      if (!room || !program || !channel) return null
      const makers = byMaker(listeners)
      const accounts = new Map<string, { id: string; outsideId: string }>()
      for (const userId of makers.keys()) {
        const account = (await accountsOf(tx, userId)).find((one) => one.programId === program.id)
        if (account) accounts.set(userId, account)
      }
      return { room, program, channel, makers, accounts }
    },
    { name: 'cowork.task_chats_listening' },
  )
  if (!found || found.accounts.size === 0) return 0
  const { room, program, channel, makers, accounts } = found
  let read: Read | null
  const reads = new Map<string, boolean>()
  try {
    read = await readNow(channel, room, told, env.now())
    if (read) for (const [userId, { outsideId }] of accounts) reads.set(userId, (await channel.readsRoom?.(room.outsideId, outsideId)) === true)
  } catch (error) {
    return notNow(env, orgId, program, problemOf(error), tries)
  }
  if (!read) return 0
  const { message, link, mark } = read
  const facts = factsOfMessage(message, mark?.name ?? null)
  const at = told.mark?.at ?? Date.parse(message.at)
  const hits: Hit[] = []
  for (const [userId, listeners] of makers) hits.push(...(await hitsOf(userId, listeners)))
  return startTasks(env, orgId, hits)

  async function hitsOf(userId: string, listeners: readonly Listener[]): Promise<Hit[]> {
    const account = accounts.get(userId)
    if (!account) return []
    return env.db.withOrg(
      orgId,
      async (tx) => {
        await noteSees(tx, account.id, { [room.id]: reads.get(userId)! })
        const access = new Access(tx, env, userId)
        const mine: Hit[] = []
        for (const listener of listeners) {
          const { trigger } = listener
          if (!('roomId' in trigger) || at < listener.since.getTime() || (await access.problem(trigger)) !== null) continue
          const checks = matchMessage(trigger, facts)
          if (starts(checks)) mine.push({ listener, event: eventOfMessage(trigger.type, { room, program }, message, { link, mark }), why: checks.matched })
        }
        return mine
      },
      { name: 'cowork.task_chats', userId },
    )
  }
}

/** The chat program did not answer. What will not go better later ends, and the page says why; else the job comes again when it asks for that. */
async function notNow(env: TaskStartsEnv, orgId: string, program: ProgramRow, problem: ChannelProblem, tries: number): Promise<number> {
  const now = env.now()
  env.logger.warn('A message that a task may wait for could not be read', { event: 'task_triggers.chat_failed', org_id: orgId, program_id: program.id, code: problem.code, word: wordOf(problem) })
  if (problem.code === 'busy' || problem.code === 'away') {
    // some let a channel be read once a second: many messages at once come back one after the other, not all together
    const apart = problem.code === 'busy' ? SECOND * 2 ** Math.min(tries, 8) * (0.5 + Math.random()) : 0
    throw new RetryJobAt(new Date(now + Math.max(waitAfter(problem, Math.min(tries, 8)), apart)), `The chat program did not answer: ${problem.code}`)
  }
  await env.db.withOrg(
    orgId,
    async (tx) => {
      if (problem.right) await noteRights(tx, program.id, { one: problem.right })
      else if (problem.code === 'login') await noteProblem(tx, program.id, { code: problem.code, word: wordOf(problem) }, new Date(now))
    },
    { name: 'cowork.task_chats_problem' },
  )
  return 0
}

const SAMPLE_ID = '01a2273d-97a2-7000-9e62-918f72541c99'
export function registerChatsJob(registry: JobRegistry, envOf: () => TaskStartsEnv): void {
  registry.register(CHATS_JOB, {
    samplePayload: { roomId: SAMPLE_ID, place: 'C0MADEUP/1798700400.000100', key: 'C0MADEUP/1798700400.000100', mark: { name: 'bug', by: 'U0MADEUP', at: 1_798_700_400_000 } },
    maxAttempts: 10,
    async handler(payload, ctx) {
      const { roomId, place, key, mark } = payload as Partial<ToldMessage>
      if (!ctx.orgId || typeof roomId !== 'string' || typeof place !== 'string' || typeof key !== 'string') throw new Error(`${CHATS_JOB} needs the job's organisation, a channel and a message`)
      await runChatsJob(envOf(), ctx.orgId, { roomId, place, key, mark: mark ?? null }, ctx.attempt)
    },
  })
}
