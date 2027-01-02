/**
 * AUT-2: the channels of chat programs that a person can have a task listen to: those in which the bot is, whose settings let them start something
 * there, and that they read in the chat program too. Whether they do is asked of the chat program with no transaction open, and written down
 * (`sees_rooms`), because the page and each check of a trigger ask the database alone. And "Try it", which reads the newest messages of the channel.
 */
import { type Channel, problemOf, type StandingMessage, wordOf } from '@nexgile/agent-runtime/chat'
import type { OrgTx } from '@nexgile/db'
import { TASK_TRIGGER_LIMITS, type TaskTriggerChoices, type TaskTriggerOf, type TaskTriggerTried, type TriggerSystem } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { uuidArray } from '../../specs/work-items/rules.ts'
import { channelOf } from '../chat/env.ts'
import { isHeardIn, listPrograms, noteRights, noteSees, type OwnAccount, type ProgramRow, type RoomRow } from '../chat/store.ts'
import type { TaskStartsEnv } from '../task-starts/env.ts'
import { type Access, readsThere, systemOfChat } from './access.ts'
import { eventOfMessage, factsOfMessage, linkOf, mayCount } from './chats.ts'
import type { ChatTriggerType } from './chats-queue.ts'
import { matchMessage } from './match.ts'
import { answerOf, exampleTried } from './try.ts'
import { holdsWords } from '../../text-search/looked-for.ts'

const L = TASK_TRIGGER_LIMITS
/** Channels of which a chat program is asked for one list, and how many at the same time. */
const ASKED = 60
const AT_ONCE = 6
/** Then the list comes with what is known. */
const ASK_MS = 8_000

type RoomChoice = Pick<RoomRow, 'id' | 'programId' | 'outsideId' | 'name' | 'isPrivate' | 'who' | 'people'>
interface Programs {
  program: ProgramRow
  account: OwnAccount
  channel: Channel | null
}

/** Each chat program in which the person has an account. */
async function ownPrograms(tx: OrgTx, env: TaskStartsEnv, access: Access): Promise<Programs[]> {
  if (!env.chat.enabled(tx.orgId)) return []
  const accounts = await access.chatAccounts()
  const programs = accounts.length > 0 ? await listPrograms(tx) : []
  const out: Programs[] = []
  for (const program of programs) {
    const account = accounts.find((one) => one.programId === program.id)
    if (account && env.chat.kinds.get(program.kind)?.listens) out.push({ program, account, channel: await channelOf(env.chat, tx, program) })
  }
  return out
}

export interface RoomsAsked {
  programs: Programs[]
  rooms: RoomChoice[]
}
/** What there is, as the organisation knows it: the first part of the list. `q`: what somebody typed. */
export async function roomsFor(tx: OrgTx, env: TaskStartsEnv, access: Access, { q, marks }: { q: string | undefined; marks: boolean }): Promise<RoomsAsked> {
  const who = await access.who()
  if (!who) throw new ApiError('forbidden')
  const programs = (await ownPrograms(tx, env, access)).filter(({ program }) => !marks || env.chat.kinds.get(program.kind)!.listens!.hasMarks)
  if (programs.length === 0) return { programs, rooms: [] }
  const rooms = await tx.named('cowork.trigger_chat_rooms')<RoomChoice>`
    select id, program_id as "programId", outside_id as "outsideId", name, is_private as "isPrivate", who, people::text[] as people from cowork_chat_rooms
    where org_id = ${tx.orgId} and program_id = any(${uuidArray(programs.map((p) => p.program.id))}::uuid[]) and is_there and not is_archived and ${holdsWords(tx, tx.fragment`name`, q)}
    order by lower(name) nulls last, id limit 1000`
  return { programs, rooms: rooms.filter((room) => isHeardIn(room, access.userId, who)) }
}

/** The second part: only channels that the person reads there. What the chat program says is written down for the check when the trigger is saved. */
export async function roomChoices(env: TaskStartsEnv, orgId: string, { programs, rooms }: RoomsAsked): Promise<TaskTriggerChoices> {
  const until = performance.now() + ASK_MS
  const of = new Map(programs.map((one) => [one.program.id, one]))
  const said = new Map<string, boolean>()
  const away = new Set<string>()
  // what is known to be theirs stands first in the row for the questions; each channel is asked for once
  const open: RoomChoice[] = []
  const toAsk = rooms.filter((room) => {
    const { program, account } = of.get(room.programId)!
    const isOpen = env.chat.kinds.get(program.kind)?.listens?.hasOpenRooms === true && !room.isPrivate && account.sees[room.id] !== false
    if (isOpen) open.push(room)
    return !isOpen
  }).sort((a, b) => Number(of.get(b.programId)!.account.sees[b.id] === true) - Number(of.get(a.programId)!.account.sees[a.id] === true))
  const line = toAsk.slice(0, ASKED)
  const ask = async (): Promise<void> => {
    for (let room = line.shift(); room !== undefined; room = line.shift()) {
      const { program, account, channel } = of.get(room.programId)!
      if (away.has(program.id) || performance.now() > until) continue
      try {
        said.set(room.id, (await channel?.readsRoom?.(room.outsideId, account.outsideId)) === true)
      } catch (error) {
        away.add(program.id)
        const problem = problemOf(error)
        env.logger.warn('A chat program did not say who reads a channel', { event: 'task_triggers.chat_rooms_failed', org_id: orgId, program_id: program.id, code: problem.code, word: wordOf(problem) })
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, ask))
  await env.db.withOrg(
    orgId,
    async (tx) => {
      for (const { program, account } of programs) {
        const sees = Object.fromEntries(rooms.flatMap((room) => (room.programId === program.id && said.has(room.id) ? [[room.id, said.get(room.id)!]] : [])))
        await noteSees(tx, account.id, sees)
      }
    },
    { name: 'cowork.trigger_chat_rooms_seen' },
  )
  const theirs = rooms.filter((room) => {
    const { program, account } = of.get(room.programId)!
    return open.includes(room) || (said.get(room.id) ?? readsThere({ room, kind: env.chat.kinds.get(program.kind) }, account))
  })
  return {
    choices: theirs.slice(0, L.choices).map((room) => {
      const { program } = of.get(room.programId)!
      return { value: room.id, name: (room.name ?? room.outsideId).slice(0, 300), more: program.name.slice(0, 300), system: systemOfChat(program.kind) as TriggerSystem | null }
    }),
    more: theirs.length > L.choices || toAsk.some((room) => !said.has(room.id) && !away.has(room.programId)),
  }
}

export interface RoomTried {
  room: RoomRow
  program: ProgramRow
  account: OwnAccount
  channel: Channel | null
}
/** The channel of a trigger whose rights were asked already. */
export async function roomToTry(tx: OrgTx, env: TaskStartsEnv, access: Access, trigger: TaskTriggerOf<ChatTriggerType>): Promise<RoomTried> {
  const at = await access.chatRoom(trigger.roomId)
  const account = at && (await access.chatAccounts()).find((one) => one.programId === at.program.id)
  if (!at || !account) throw new ApiError('not_found')
  return { room: at.room, program: at.program, account, channel: at.program.pausedAt ? null : await channelOf(env.chat, tx, at.program) }
}

/** What the last message would have done: for a sign the last one that has any, and else the last one that somebody may have started something with. */
export async function tryRoom(env: TaskStartsEnv, orgId: string, trigger: TaskTriggerOf<ChatTriggerType>, { room, program, account, channel }: RoomTried): Promise<TaskTriggerTried> {
  if (!channel?.newestIn || !channel.readsRoom) return exampleTried(trigger)
  try {
    // their words are shown to nobody who does not read them there now
    const sees = await channel.readsRoom(room.outsideId, account.outsideId)
    await env.db.withOrg(orgId, (tx) => noteSees(tx, account.id, { [room.id]: sees }), { name: 'cowork.trigger_chat_rooms_seen' })
    if (!sees) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.trigger.roomId', message: 'is not a channel that you read there' }] })
    const newest = await channel.newestIn(room.outsideId)
    const mark = trigger.type === 'chat_marked' ? signOf(trigger.marks) : null
    const found = newest.find((one) => (mark ? !one.isOwn && mark(one) !== null : mayCount(one) && !one.callsBot))
    if (!found) return exampleTried(trigger)
    const sign = mark?.(found) ?? null
    const by = sign?.by === undefined ? null : ((await channel.personIn?.(room.outsideId, sign.by)) ?? null)
    const event = eventOfMessage(trigger.type, { room, program }, found, { link: await linkOf(channel, found), mark: sign && { name: sign.name, by: by?.name ?? '' } })
    return answerOf('event', new Date(found.at), event.title, matchMessage(trigger, factsOfMessage(found, sign?.name ?? null)), event)
  } catch (error) {
    if (error instanceof ApiError) throw error
    const problem = problemOf(error)
    if (problem.right) await env.db.withOrg(orgId, (tx) => noteRights(tx, program.id, { one: problem.right! }), { name: 'cowork.task_chats_problem' })
    env.logger.warn('The newest messages of a channel could not be read', { event: 'task_triggers.chat_failed', org_id: orgId, program_id: program.id, code: problem.code, word: wordOf(problem) })
    throw new ApiError('unavailable', `${env.chat.kinds.get(program.kind)?.title ?? 'The chat program'} did not answer.`)
  }
}

/** A sign that the trigger waits for, where the message has one, and else any that it has. */
const signOf = (wanted: readonly string[]) => (message: StandingMessage): { name: string; by: string | undefined } | null => {
  const found = message.marks.find((one) => wanted.includes(one.mark.toLowerCase())) ?? message.marks[0]
  return found ? { name: found.mark.toLowerCase(), by: found.by[0] } : null
}
