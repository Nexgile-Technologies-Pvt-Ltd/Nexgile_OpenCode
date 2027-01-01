/**
 * Sends what the bot says (CHN-1). A message is written down with what it is for, and goes out from there: in the order of its place, again when
 * the chat program did not take it, and never a second time when it did.
 *
 * Between the moment in which a chat program takes a message and the one in which that is written down, a program can be stopped, or the line be
 * gone. Then nobody knows whether the message is there. A chat program that can say it is asked (`Channel.find`). Only with one that cannot, a person may then
 * read a message twice: that is better than never. While the database is away, the program that has sent a message knows its number, and keeps it until it is back.
 */
import { ChannelProblem, type Channel, GIVE_UP_MS, type Message, NEVER, problemOf, sendOnce, waitAfter, wordOf } from '../chat/index.ts'
import type { ClassDesk } from '../classes/index.ts'
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { openSecret, SecretUnreadable } from '../secrets/index.ts'
import { addTrouble, type AreaTx, delayChannelMessage, endChannelMessage, getChannelPerson, getPersonInArea, isAway, noteChannelState, takeChannelMessage, type ChannelMessageRow, type Store } from '../store/index.ts'
import { hasRole } from './links.ts'
import { say } from './words.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
/** Longer than any call to a chat program may take, and than an agent takes to accept a message. After it, another program may try. */
export const LEASE_MS = MINUTE
/** Operators hear of a chat program that does not take a message when it failed so often: one that starts again is there a moment later. */
const TELL_AT = 3

/** Gives the bytes of a file of an answer. Null: it is not there any more, or this person may not have it. */
export type FileOf = (areaId: string, personId: string, ref: string) => Promise<{ bytes: Uint8Array } | null>

export interface OutboxDeps {
  store: Store
  /** What may leave the Runtime for a chat program, by the class of its case. Left out: nothing has a class here. */
  classes?: Pick<ClassDesk, 'mayStandIn'>
  clock: Clock
  keys: RuntimeKeys
  log: { warn(event: string, details: Record<string, string | number | null>): void }
  /** So long nobody else takes what a program is at. Shorter in a test that stops programs. */
  leaseMs?: number
}

/** Sends the next message of an area that is due. False: there is none. `signal`: the program ends. */
export async function sendNextMessage(deps: OutboxDeps, areaId: string, channelOf: (kind: string) => Channel | null, fileOf: FileOf, signal?: AbortSignal): Promise<boolean> {
  const { store, clock, keys } = deps
  const now = clock.now()
  const row = await store.inArea(areaId, (tx) => takeChannelMessage(tx, now, new Date(now.getTime() + (deps.leaseMs ?? LEASE_MS))), 'channels.message')
  if (!row) return false
  const end = (how: { outsideId: string } | { result: string }) => store.inArea(areaId, (tx) => endChannelMessage(tx, row, how, clock.now()), 'channels.sent')
  const channel = channelOf(row.kind)
  if (!channel) {
    await end({ result: 'no_channel' })
    return true
  }
  const personId = row.needsRole ? await whoReads(store, areaId, row) : null
  if (row.needsRole && personId === null) {
    await end({ result: 'no_role' })
    return true
  }
  try {
    const written = JSON.parse(openSecret(keys, ['channel_message', areaId, row.id], row.sealed)) as Message
    const message = await asItMayGo(deps, areaId, row, written)
    if (message === null) {
      await end({ result: 'class' })
      return true
    }
    const outsideId = await sendOnce(channel, row, message, async (ref) => {
      const found = personId === null ? null : await fileOf(areaId, personId, ref)
      if (!found) throw new ChannelProblem('refused', 'file_is_gone')
      return found.bytes
    })
    if (outsideId === null) {
      await end({ result: 'never_was_there' })
      return true
    }
    await onceItIsBack(clock, signal, () => store.inArea(areaId, async (tx) => {
      await endChannelMessage(tx, row, { outsideId }, clock.now())
      await noteChannelState(tx, row.kind, { state: 'works' }, clock.now())
    }, 'channels.sent'))
  } catch (error) {
    await failed(deps, areaId, row, channel.title, error)
  }
  return true
}

/** The class of a case can have gone up since the message was written. Then it only says where to read it. Null: a file, of which nothing is said. */
async function asItMayGo({ store, classes }: OutboxDeps, areaId: string, { kind, channelPersonId }: ChannelMessageRow, message: Message): Promise<Message | null> {
  const { ofCase, ...rest } = message
  if (ofCase === undefined || !classes) return rest
  const { may, language } = await store.inArea(areaId, async (tx) => {
    const reader = channelPersonId === null ? null : await getChannelPerson(tx, channelPersonId)
    const roles = reader?.personId ? ((await getPersonInArea(tx, reader.personId))?.roles ?? []) : []
    return { may: await classes.mayStandIn(tx, ofCase.id, kind, ofCase.toAll ? null : roles), language: reader?.language ?? 'en' }
  }, 'channels.class')
  if (may) return rest
  const links = message.buttons?.filter((button) => 'link' in button) ?? []
  return message.file ? null : { text: say(language, 'only_in_console'), ...(links.length > 0 && { buttons: links }), ...(message.isOnlyThere && { isOnlyThere: true }) }
}

/** Does it again and again while the database is away. Nobody else can take the message in that time, and nobody else knows its number. */
async function onceItIsBack(clock: Clock, signal: AbortSignal | undefined, work: () => Promise<void>): Promise<void> {
  for (;;) {
    try {
      return await work()
    } catch (error) {
      if (!isAway(error) || signal?.aborted) throw error
      await pause(clock, SECOND / 4, signal).catch(() => {})
    }
  }
}

/** The person for whom it is. Null: between the question and the answer, they have lost their role, or their link. */
async function whoReads(store: Store, areaId: string, { channelPersonId }: ChannelMessageRow): Promise<string | null> {
  return store.inArea(areaId, async (tx) => {
    const personId = channelPersonId === null ? null : (await getChannelPerson(tx, channelPersonId))?.personId ?? null
    return personId !== null && hasRole(await getPersonInArea(tx, personId)) ? personId : null
  }, 'channels.may_read')
}

/** The page says that the chat program is away, or does not take the login of the bot, and operators hear of a login. */
export async function noteProblem(tx: AreaTx, { kind, title }: { kind: string; title: string }, problem: ChannelProblem, at: Date): Promise<void> {
  if (problem.code !== 'login' && problem.code !== 'away') return
  const isNews = await noteChannelState(tx, kind, { state: problem.code }, at)
  if (isNews && problem.code === 'login') await addTrouble(tx, { code: 'channel.login', about: { channel: kind }, message: `The chat program of the channel "${title}" does not take the login of the bot any more (${wordOf(problem)}). Nobody gets an answer there until it has a new one. What waits goes out then.`, at })
}

async function failed({ store, clock, log }: OutboxDeps, areaId: string, row: ChannelMessageRow, title: string, error: unknown): Promise<void> {
  const at = clock.now()
  const problem = error instanceof SecretUnreadable && error.code === 'not_usable' ? new ChannelProblem('refused', 'not_readable') : problemOf(error)
  const isOver = at.getTime() - row.createdAt.getTime() > GIVE_UP_MS
  const never = NEVER.has(problem.code)
  const ends = never || isOver
  const word = wordOf(problem)
  log.warn('channels.not_sent', { area: areaId, channel: row.kind, message: row.id, tries: row.tries, code: problem.code, word, ends: ends ? 1 : 0 })
  const wait = waitAfter(problem, row.tries)
  await store.inArea(areaId, async (tx) => {
    if (ends) await endChannelMessage(tx, row, { result: never ? problem.code : 'given_up' }, at)
    else await delayChannelMessage(tx, row.id, new Date(at.getTime() + wait), { mayBeThere: problem.code === 'away', counts: problem.code !== 'busy' })
    await noteProblem(tx, { kind: row.kind, title }, problem, at)
    const isTime = problem.code === 'away' && row.tries === TELL_AT
    if (problem.code === 'refused' || isOver || isTime) await addTrouble(tx, { code: 'channel.not_sent', about: { channel: row.kind, code: word }, message: `${isTime ? 'A message does not go out, and is tried again for a day' : 'A message was given up'}: the chat program of the channel "${title}" says "${word}", or that is why nobody could ask it.`, at })
  }, 'channels.not_sent')
}
