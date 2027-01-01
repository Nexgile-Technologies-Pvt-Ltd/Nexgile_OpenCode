/**
 * What comes of an event of a chat program (DOR-4). The events of a place are worked on one after the other, the oldest first; each ends in the same
 * transaction in which a thread hears of it. So a message that came twice, or whose process was stopped in any moment, reaches its thread once.
 *
 * Who somebody is and what they may do is asked for each event anew. The rights are those of the app: a thread is started and written to as the person
 * whose account is linked (`cowork/threads/service.ts`), in no other way.
 */
import { createHash } from 'node:crypto'
import { imageInfo } from '@nexgile/file-readers/image-info'
import type { OrgTx } from '@nexgile/db'
import { type Button, type Channel, type ChannelEvent, ChannelProblem, codeIn, problemOf, type ReceivedFile, type SaidBefore, waitAfter, wordOf } from '@nexgile/agent-runtime/chat'
import { COWORK_THREAD_LIMITS as L } from '@nexgile/platform-client'
import { memberNow } from '../../authz/own-roles.ts'
import { memberAllows, type Standing } from '../../authz/policy.ts'
import { isApiError } from '../../http/errors.ts'
import { isOwnBudget } from '../../modules/usage/budget-gate.ts'
import type { RefusedAtDoor } from '../threads/refused.ts'
import { checkedFiles, type DoorCaller, mayWork, needsNewWorkspace, type OutsideFileInput, refusedAtDoor, sendMessage, startThread, stopThread } from '../threads/service.ts'
import { hasEnded, readThreadRow, type ThreadRow } from '../threads/store.ts'
import { nameOfOrg, offerLink, takeCode } from './accounts.ts'
import { pressed, releasePress } from './asks.ts'
import { channelOf, type ChatEnv } from './env.ts'
import { showHome } from './home.ts'
import { enqueueHear, enqueueSend, type PlaceOf } from './queue.ts'
import { askedForNumber, withoutTaskSign } from './data/desk.ts'
import { named, repositoriesFor, type WorkRepository } from './repositories.ts'
import {
  type AccountRow, changeMessage, type ConversationRow, dropEvents, endEvent, EventLost, type EventRow, isHeardIn, keepEvent, KEPT_MS, laterWords, messagesOf, noteRights, openConversation, type ProgramRow, putOffEvent, readConversation, readProgram, reopenEvents,
  resultOfEvent, type RoomRow, readRoom, saveConversation, saveRoom, roomSeen, roomsLeft, seeAccount, seeRoom, takeEvent, unlinkAccount, wantMessage,
} from './store.ts'
import { onlyNamedIn } from './say.ts'
import { privateName, threadLink } from './threads.ts'
import { giveUpTalk, toWorkstream } from './workstreams/desk.ts'
import { ANSWERS_NOTE, type Command, commandIn, type Contents, CONTEXT_TITLE, FILES_LEFT, LATE_NOTE, plainLine, quoted, REPOSITORIES_SHOWN, showsOf, shownOf, WORDS } from './words.ts'

/** So long a process has for one event; after it another one goes on. */
const HELD_MS = 3 * 60_000
const EVENTS_PER_JOB = 100
const HOUR = 60 * 60_000
/** What reaches us later than this is not done any more: the person has long done something else. */
export const TOO_OLD_MS = HOUR
/** What waited for a link or a repository goes on for so long. */
export const WAITS_MS = 24 * HOUR
/** An event that fails this often is given up, and the person hears it. */
const MOST_TRIES = 8

export interface Desk {
  env: ChatEnv
  orgId: string
  worker: string
  program: ProgramRow
  channel: Channel
  row: EventRow
  event: ChannelEvent
}
/** The person of an event, whose account is linked. */
export interface Linked {
  account: AccountRow & { userId: string }
  who: Standing
  room: RoomRow | null
  conversation: ConversationRow | null
}

export const nowOf = (d: Pick<Desk, 'env'>): Date => new Date(d.env.now())
export const inOrg = <T>(d: Pick<Desk, 'env' | 'orgId'>, name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => d.env.db.withOrg(d.orgId, work, { name: `cowork_chat.${name}` })
export const endIn = (tx: OrgTx, d: Desk, result: string, o?: { keeps?: boolean }): Promise<void> => endEvent(tx, d.row.id, d.worker, result, nowOf(d), o)
const digest = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 24)

/** The bot says something of its own, once for each `slot`. Without one: once for this event. */
export async function say(tx: OrgTx, d: Desk, text: string, o: { slot?: string; buttons?: Button[]; place?: string; accountId?: string } = {}): Promise<void> {
  const place = o.place ?? d.event.place.id
  const content: Contents['say'] = { text, ...(o.buttons ? { buttons: o.buttons } : {}) }
  await wantMessage(tx, { programId: d.program.id, place, accountId: o.accountId ?? null, slot: o.slot ?? `to:${digest(d.event.key)}`, kind: 'say', content: { ...content } }, nowOf(d))
  await enqueueSend(tx, { programId: d.program.id, place })
}
/** The same at most once an hour for this person here: whoever writes ten times is not told ten times. */
export const sayHourly = (tx: OrgTx, d: Desk, why: string, text: string): Promise<void> => say(tx, d, text, { slot: `hourly:${why}:${digest(d.event.person?.id ?? '')}:${Math.floor(d.env.now() / HOUR)}` })

export const callerOf = (d: Desk, userId: string, room: RoomRow | null, url: string | null = null): DoorCaller => ({
  orgId: d.orgId,
  userId,
  door: d.env.kinds.get(d.program.kind)!.door,
  // the name of a private channel is for its members
  fromName: room ? (room.isPrivate || !room.name ? privateName(d.channel.title) : `#${room.name.replace(/^#/, '')}`) : d.channel.title,
  ...(url ? { fromUrl: url } : {}),
})

/** Who was refused stands in the organisation's record too, as whoever was not. What `startThread` and its like refuse they write themselves. */
export const noteRefused = (tx: OrgTx, d: Desk, userId: string, asked: RefusedAtDoor['asked'], reason: RefusedAtDoor['reason'], about: Pick<RefusedAtDoor, 'threadId' | 'workspaceId'> = {}): Promise<void> =>
  refusedAtDoor(tx, { door: d.env.kinds.get(d.program.kind)!.door, actor: { type: 'user', id: userId }, asked, reason, ...about })

// ── what happens to the bot and its channels ──────────────────────────────────────────────────────────

const roomOf = (event: ChannelEvent): NonNullable<ChannelEvent['place']['room']> | null => event.place.room ?? (event.place.isPrivate ? null : { id: event.place.id })

async function aboutRoom(d: Desk): Promise<void> {
  const { event } = d
  await inOrg(d, 'room', async (tx) => {
    const room = roomOf(event)
    if (event.whole) {
      for (const one of event.whole.rooms) await seeRoom(tx, d.program.id, roomSeen(one, true), nowOf(d))
      await roomsLeft(tx, d.program.id, event.whole.prefix, event.whole.rooms.map(({ id }) => id))
    } else if (room) await seeRoom(tx, d.program.id, roomSeen(room, event.kind === 'removed' ? false : event.kind === 'added' ? true : undefined), nowOf(d))
    if (room && event.kind === 'added') await say(tx, d, WORDS.hello, { slot: `hello:${digest(event.key)}` })
    await endIn(tx, d, 'room')
  })
}

/** Somebody changed or deleted a message. Before a thread has it, the new words count; after it, they are told that nobody passes the change on. */
async function changed(d: Desk): Promise<void> {
  const { event } = d
  const { about: key } = event
  const heard = key === undefined ? null : await inOrg(d, 'heard', async (tx) => {
    const at = await readConversation(tx, { programId: d.program.id, place: event.place.id })
    return (await resultOfEvent(tx, d.program.id, key)) ?? (at?.told.includes(key) ? { result: 'passed', waits: false } : null)
  })
  // what became of a message is known for as long as its row is there
  const isKnownThen = event.saidAt === undefined || nowOf(d).getTime() - Date.parse(event.saidAt) < KEPT_MS
  if (event.kind === 'changed' && event.isCall && key !== undefined && heard === null && isKnownThen) {
    // nobody has heard of it before: with the name of the bot, it is a task from now on
    const { about: _, isCall: __, ...rest } = event
    return message({ ...d, event: { ...rest, key, kind: 'message' } })
  }
  await inOrg(d, 'changed', async (tx) => {
    const about = event.about === undefined ? null : ((await resultOfEvent(tx, d.program.id, event.about)) ?? heard)
    // it is kept until the message comes, or goes on
    if (event.about !== undefined && (about === null || about.waits)) return endIn(tx, d, 'words_changed', { keeps: true })
    if (event.kind === 'changed' && (about?.result === 'started' || about?.result === 'passed')) await say(tx, d, WORDS.changed, { slot: `changed:${digest(event.about!)}` })
    return endIn(tx, d, 'nothing')
  })
}

// ── a message ──────────────────────────────────────────────────────────

const BUTTONS: Readonly<Record<string, RefusedAtDoor['asked']>> = { stop: 'stop', repo: 'start', which: 'start', start: 'start', pause: 'stop', goon: 'start' }

/** Who wrote, and whether the bot listens to them here. Null: the event has ended. */
async function linkedOf(tx: OrgTx, d: Desk): Promise<Linked | null> {
  const { event, program } = d
  const now = nowOf(d)
  const person = event.person!
  const before = await readConversation(tx, { programId: program.id, place: event.place.id })
  if (event.isAside && !before?.threadId && !(before?.homeId && d.env.workstreams(d.orgId))) return endIn(tx, d, 'nothing').then(() => null)
  const seen = roomOf(event)
  const room = seen
    ? await readRoom(tx, await seeRoom(tx, program.id, roomSeen(seen, true), now))
    : null
  const account = await seeAccount(tx, program.id, { id: person.id, name: person.name, stranger: event.stranger ?? null, privatePlace: event.place.isPrivate && !event.place.within ? event.place.id : null }, now)
  if (account.stranger) {
    await sayHourly(tx, d, 'stranger', WORDS.stranger)
    return endIn(tx, d, 'stranger').then(() => null)
  }
  if (program.pausedAt) {
    if (!event.isAside) await sayHourly(tx, d, 'paused', WORDS.paused)
    return endIn(tx, d, 'paused').then(() => null)
  }
  const command = event.choice === undefined ? commandIn(event.text) : null
  if (account.userId === null) {
    const code = event.place.isPrivate && event.choice === undefined ? codeIn(event.text) : null
    if (code !== null && (await takeCode(tx, d, account, code))) return null
    if (command?.name === 'unlink') {
      await say(tx, d, WORDS.not_linked)
      return endIn(tx, d, 'command').then(() => null)
    }
    // a button and a command are not done later by themselves: nobody knows what stands there by then
    const waits = command === null && event.choice === undefined
    await offerLink(tx, d, account, { waits })
    return endIn(tx, d, waits ? 'waits_link' : 'not_linked', { keeps: waits }).then(() => null)
  }
  /** What they wanted of an agent; a question about the bot itself is nothing that is refused. */
  const asked = event.choice !== undefined ? (BUTTONS[event.choice.split(':')[0]!] ?? 'answer') : command ? (command.name === 'stop' ? 'stop' : null) : before?.threadId || before?.homeId ? 'message' : 'start'
  const who = await memberNow(tx, account.userId)
  if (!who) {
    await sayHourly(tx, d, 'no_member', WORDS.no_member)
    if (asked) await noteRefused(tx, d, account.userId, asked, 'not_member')
    return endIn(tx, d, 'no_member').then(() => null)
  }
  const isHeard = !room || isHeardIn(room, account.userId, who)
  if (!isHeard && !['help', 'link', 'unlink'].includes(command?.name ?? '')) {
    await sayHourly(tx, d, 'room_who', WORDS.room_who)
    if (asked) await noteRefused(tx, d, account.userId, asked, 'room')
    return endIn(tx, d, 'not_heard').then(() => null)
  }
  return { account: { ...account, userId: account.userId }, who, room, conversation: before }
}

/** An event with all that only the chat program can say of it. Null: it has ended. */
async function completed(d: Desk): Promise<Desk | null> {
  const { event, row, channel } = d
  if (event.rest === undefined || !channel.complete) return d
  const whole = await channel.complete(event)
  if ('nobody' in whole) {
    await inOrg(d, 'nobody', async (tx) => {
      if (whole.says) await say(tx, d, whole.says.text, { place: whole.says.place })
      await endIn(tx, d, 'nobody')
    })
    return null
  }
  const { place } = whole
  if (place.id === row.place) return { ...d, event: whole }
  // the chat with somebody alone, whose place was not known: what happens in it goes in one row with everything else there
  await inOrg(d, 'moved', async (tx) => {
    if (whole.says !== undefined) await say(tx, d, whole.says, { place: place.id })
    await keepEvent(tx, d.program.id, { ...whole, key: `${whole.key}@`, writtenAt: row.writtenAt.toISOString() }, place.id, nowOf(d))
    await enqueueHear(tx, { programId: d.program.id, place: place.id })
    await endIn(tx, d, 'moved')
  })
  return null
}

async function message(d: Desk): Promise<void> {
  const { event, row } = d
  const now = nowOf(d)
  const lateMs = event.kind === 'message' ? now.getTime() - row.writtenAt.getTime() : 0
  if (lateMs > (row.content.hasWaited ? WAITS_MS : TOO_OLD_MS)) {
    await inOrg(d, 'too_old', async (tx) => {
      const isKnown = !event.isAside && event.choice === undefined && event.person !== null
      if (isKnown) await say(tx, d, WORDS.too_old(Math.max(1, Math.floor(lateMs / HOUR))))
      await endIn(tx, d, 'too_old')
    })
    return
  }
  // the words as the chat program writes them, as those of the message were: numbers in place of names
  const later = event.choice === undefined ? await inOrg(d, 'later_words', (tx) => laterWords(tx, d.program.id, row.place, event.key, now)) : null
  if (later) {
    if (later.text === null) return inOrg(d, 'taken_back', (tx) => endIn(tx, d, 'taken_back'))
    d = { ...d, event: { ...event, text: later.text } }
  }
  const whole = await completed(d)
  if (!whole) return
  d = whole
  if (!d.event.person) return inOrg(d, 'nobody', (tx) => endIn(tx, d, 'nobody'))
  const linked = await inOrg(d, 'who', (tx) => linkedOf(tx, d))
  if (!linked) return
  await d.env.rights.beforeShowing({ orgId: d.orgId, userId: linked.account.userId })
  if (d.event.choice !== undefined) return pressed(d, linked)
  if (await toWorkstream(d, linked)) return
  const command = commandIn(d.event.text)
  if (command && d.event.files.length === 0) return commanded(d, linked, command)
  return words(d, linked)
}

/** Such a word is no message for an agent that waits for an approval, and no approval either: that takes the button of what is approved. */
const BARE_YES = /^(?:yes|ok(?:ay)?|y|approved?|allow(?:ed)?|go(?: ahead)?|no|n|deny|denied)[.!]*$/i

async function words(d: Desk, linked: Linked): Promise<void> {
  const { event, row } = d
  const { conversation: c, who } = linked
  const text = event.text.trim()
  const goesOn = await inOrg(d, 'words', async (tx) => {
    if (c?.told.includes(event.key)) return endIn(tx, d, 'told_before').then(() => false)
    if (c?.stoppedAt && row.writtenAt <= c.stoppedAt) {
      if (!event.isAside) await say(tx, d, WORDS.before_stop)
      return endIn(tx, d, 'before_stop').then(() => false)
    }
    if (c?.threadId && BARE_YES.test(text) && (await readThreadRow(tx, c.threadId))?.question?.needs === 'approval') {
      await say(tx, d, WORDS.with_button)
      return endIn(tx, d, 'no_button').then(() => false)
    }
    if (!text && event.files.length === 0) {
      if (!event.isAside) await say(tx, d, event.cannotTake === 'voice' ? WORDS.voice : event.cannotTake ? WORDS.other : WORDS.no_words)
      return endIn(tx, d, 'no_words').then(() => false)
    }
    // USE-4: a question for a number of the organisation is answered at once, without a workspace
    if (await askedForNumber(tx, d, linked, text)) return false
    if (!memberAllows(who, 'cowork.threads.start')) {
      await sayHourly(tx, d, 'viewer', WORDS.viewer)
      await noteRefused(tx, d, linked.account.userId, c?.threadId ? 'message' : 'start', 'rights')
      return endIn(tx, d, 'viewer').then(() => false)
    }
    return true
  })
  if (!goesOn) return
  // "task:" says that it is no question for a number, and is nothing that the agent has to read
  const task = d.env.data.isOn(d.orgId) ? withoutTaskSign(text) : text
  if (c?.threadId && (await passOn(d, linked, c, c.threadId, task))) return
  await begin(d, linked, task)
}

// ── to a thread ──────────────────────────────────────────────────────────

const READS_FILES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'application/json'])
const isTaken = (type: string): boolean => READS_FILES.has(type) || type.startsWith('text/')

/** A picture of which the chat program does not say what kind it is: its first bytes do. */
const SOME_PICTURE = 'image/*'

/** The files that a thread can have. `left`: what the person hears about some that it cannot. */
export async function filesOf(d: Desk, all: readonly ReceivedFile[] = d.event.files): Promise<{ files: OutsideFileInput[]; left: string | null }> {
  const files: OutsideFileInput[] = []
  let left: string | null = null
  let bytes = 0
  for (const { name, type, size, ref, cannot } of all) {
    const mediaType = type.split(';')[0]!.trim().toLowerCase()
    if (cannot !== undefined || (!isTaken(mediaType) && mediaType !== SOME_PICTURE) || files.length >= L.files || (size ?? 0) > L.fileBytes || !d.channel.file) {
      left ??= cannot ?? FILES_LEFT
      continue
    }
    let one: OutsideFileInput
    try {
      const given = await d.channel.file(ref)
      const picture = mediaType === SOME_PICTURE ? imageInfo(given) : null
      if (mediaType === SOME_PICTURE && !picture) throw new ChannelProblem('refused', 'no_picture')
      one = { name: picture && !/\.\w+$/.test(name) ? `${name}.${picture.contentType.slice(6)}` : name, mediaType: picture?.contentType ?? mediaType, bytes: given }
      bytes += one.bytes.byteLength
      if (bytes > L.filesBytes) throw new ChannelProblem('refused', 'too_large')
      checkedFiles([one])
    } catch (error) {
      // the chat program is away for a moment: the message waits with its files
      if (!isApiError(error) && !['refused', 'gone'].includes(problemOf(error).code)) throw error
      left ??= (isApiError(error) ? null : d.channel.whyNoFile?.(problemOf(error).word)) ?? FILES_LEFT
      continue
    }
    files.push(one)
  }
  return { files, left }
}
export const withoutWords = (files: readonly OutsideFileInput[]): string => (files.length === 1 ? 'See the attached file.' : 'See the attached files.')

/** Says why the app did not take it, where that is a reason that a person can read. False: it is no such reason. */
async function refused(d: Desk, error: unknown, asked: 'start' | 'message' | 'stop'): Promise<boolean> {
  if (!isApiError(error)) return false
  const reason = (error.details as { reason?: string } | undefined)?.reason
  const text =
    isOwnBudget(error) ? WORDS.budget
    : error.code === 'quota_exceeded' || error.code === 'rate_limited' ? WORDS.limits
    : reason === 'too_many_waiting' ? WORDS.too_many_waiting
    : error.code === 'validation_failed' ? WORDS.too_long
    : error.code === 'forbidden' || error.code === 'not_found' || needsNewWorkspace(error) ? (asked === 'start' ? WORDS.no_workspace : WORDS.not_there)
    : WORDS.failed
  d.env.logger.info('A message from a chat was not taken', { event: 'cowork_chat.not_taken', org_id: d.orgId, program_id: d.program.id, code: error.code, reason })
  await inOrg(d, 'refused', async (tx) => {
    await say(tx, d, text)
    await endIn(tx, d, 'refused')
  })
  return true
}

/** The words go to the thread of the conversation. False: this thread takes none any more, and a new one begins. */
async function passOn(d: Desk, { account, room }: Linked, c: ConversationRow, threadId: string, text: string): Promise<boolean> {
  const { event, row } = d
  const thread = await inOrg(d, 'may_work', async (tx) => {
    const at = await readThreadRow(tx, threadId)
    if (!at || at.workspaceGone || (hasEnded(at) && !at.runnerThreadId) || !at.isFollowed) return null
    if (await mayWork(tx, at.workspaceId, account.userId)) return at
    // nothing here says what the thread is or where it works
    await sayHourly(tx, d, 'not_there', WORDS.not_there)
    await noteRefused(tx, d, account.userId, 'message', 'workspace', { threadId, workspaceId: at.workspaceId })
    await endIn(tx, d, 'not_there')
    return 'ended' as const
  })
  if (thread === 'ended') return true
  if (!thread) return false
  const { files, left } = await filesOf(d)
  const isLate = c.lastAt !== null && row.writtenAt < c.lastAt
  const answers = event.above?.map((one) => `(${ANSWERS_NOTE(one.by)}\n${quoted(one.text)})`) ?? []
  const said = [text || withoutWords(files), ...answers].join('\n\n')
  if (!text && files.length === 0) {
    await inOrg(d, 'files_left', async (tx) => {
      await say(tx, d, left ?? FILES_LEFT)
      await endIn(tx, d, 'files_left')
    })
    return true
  }
  try {
    await sendMessage(callerOf(d, account.userId, room), threadId, { key: keyOf(d), text: isLate ? `${said}\n\n(${LATE_NOTE})` : said, files }, async (tx) => {
      const now = (await readConversation(tx, { id: c.id }, { lock: true }))!
      await saveConversation(tx, now, { lastAt: isLate ? now.lastAt : row.writtenAt, told: [...now.told, event.key] }, nowOf(d))
      if (left !== null) await say(tx, d, left)
      await endIn(tx, d, 'passed')
    })
    return true
  } catch (error) {
    const reason = isApiError(error) ? (error.details as { reason?: string } | undefined)?.reason : undefined
    if (reason === 'never_started' || reason === 'access_lost') return false
    if (await refused(d, error, 'message')) return true
    throw error
  }
}

export const keyOf = (d: Desk): string => `${d.program.id}:${d.event.key.length <= 200 ? d.event.key : digest(d.event.key)}`

type Chosen = { repository: WorkRepository; isDefault: boolean } | 'ask' | 'none' | { unknown: string }
/** What somebody chose in this conversation, else the channel's own, else the only one that there is. */
function chosenOf(all: readonly WorkRepository[], { conversation, room }: Linked): Chosen {
  const of = (id: string) => all.find((r) => r.id === id)
  if (conversation?.repositoryId) {
    const repository = of(conversation.repositoryId)
    if (repository) return { repository, isDefault: false }
  } else if (room?.repositoryId) {
    const repository = of(room.repositoryId)
    return repository ? { repository, isDefault: true } : { unknown: room.repository ?? 'of this channel' }
  }
  return all.length === 0 ? 'none' : all.length === 1 ? { repository: all[0]!, isDefault: false } : 'ask'
}

/** "fix this" says little in a list of threads. The message below which it stands says what it is about. */
const SHORT = { characters: 24, words: 4 }
function titleOf({ title, text }: ChannelEvent, above: string | null): string | undefined {
  if (title !== undefined || above === null || text.trim().length > SHORT.characters || text.trim().split(/\s+/).length > SHORT.words) return title
  return above.split('\n').find((line) => /[\p{L}\p{N}]/u.test(line) && !line.startsWith('[File: '))
}

/** What was written before in the same thread of the chat: the agent reads it as information. The newest words are worth most. `first`: how the thread there begins. */
export async function contextOf(d: Desk): Promise<{ context: Array<{ title: string; text: string }>; first: string | null; keys: string[]; files: ReceivedFile[] }> {
  const before = [...(await beforeOf(d)), ...(d.event.above ?? [])]
  const lines: string[] = []
  let chars = 0
  for (const one of [...before].reverse()) {
    const line = `${one.by}${one.at ? ` (${one.at})` : ''}: ${one.text}`
    chars += line.length + 2
    if (chars > L.context / 2) break
    lines.unshift(line)
  }
  return { context: lines.length > 0 ? [{ title: CONTEXT_TITLE, text: lines.join('\n\n') }] : [], first: before[0]?.text ?? null, keys: before.flatMap(({ key }) => key ?? []), files: before.flatMap(({ files }) => files ?? []).slice(-L.files) }
}

/** So often what stands above is asked for once more. It takes some seconds, and whoever wrote waits for the first sign. */
const ASKS_ABOVE = 3
async function beforeOf({ env, orgId, program, event, channel, row }: Desk): Promise<SaidBefore[]> {
  if (event.place.isPrivate || !channel.before) return []
  try {
    return await channel.before(event.place.id, event.key, { since: null, without: new Set() })
  } catch (error) {
    const problem = problemOf(error)
    // "fix this" says nothing without the words above it, so a chat program that is away for a moment is asked again
    if (['busy', 'away'].includes(problem.code) && row.tries <= ASKS_ABOVE) throw error
    // the task alone is worth more than no thread
    env.logger.info('What was written before was not read', { event: 'cowork_chat.no_context', program_id: program.id, code: problem.code, word: wordOf(problem) })
    if (problem.right) await inOrg({ env, orgId }, 'right', (tx) => noteRights(tx, program.id, { one: problem.right! }))
    return []
  }
}

async function begin(d: Desk, linked: Linked, text: string): Promise<void> {
  const { event, row, program } = d
  const { account, room, who } = linked
  const chosen = await inOrg(d, 'repository', async (tx): Promise<Extract<Chosen, { repository: WorkRepository }> | null> => {
    const all = await repositoriesFor(d.env, tx, account.userId, who)
    const found = chosenOf(all, linked)
    if (typeof found === 'object' && 'repository' in found) return found
    if (found !== 'ask') {
      // CTL-5: the channel's own repository has no name for somebody who may not read it
      const isHidden = room?.repositoryId ? await d.env.rights.isUnread(tx, account.userId, [room.repositoryId]) : false
      await say(tx, d, found === 'none' ? WORDS.no_repository : WORDS.repository_unknown(isHidden ? 'of this channel' : found.unknown))
      await noteRefused(tx, d, account.userId, 'start', 'workspace')
      await endIn(tx, d, 'no_repository')
      return null
    }
    const c = await openConversation(tx, { programId: program.id, place: event.place.id, roomId: room?.id ?? null, accountId: account.id }, nowOf(d))
    const isAsked = (await messagesOf(tx, c.id, ['repository'])).some((m) => !(m.content as unknown as Contents['repository']).chosen)
    if (!isAsked) {
      const content: Contents['repository'] = { options: all.slice(0, REPOSITORIES_SHOWN), more: Math.max(0, all.length - REPOSITORIES_SHOWN) }
      await wantMessage(tx, { programId: program.id, place: event.place.id, conversationId: c.id, slot: `repository:${digest(event.key)}`, kind: 'repository', content: { ...content } }, nowOf(d))
      await enqueueSend(tx, { programId: program.id, place: event.place.id })
    }
    await endIn(tx, d, 'waits_repository', { keeps: true })
    return null
  })
  if (!chosen) return
  const [{ context, first, keys, files: above }, url] = await Promise.all([contextOf(d), linkOfMessage(d)])
  // a picture of what is wrong often stands in the message above the one that calls the bot. Those of the call itself come first
  const { files, left } = await filesOf(d, [...event.files, ...above.filter(({ ref, type }) => (type === SOME_PICTURE || isTaken(type.toLowerCase())) && !event.files.some((one) => one.ref === ref))])
  if (!text && files.length === 0) {
    return inOrg(d, 'files_left', async (tx) => {
      await say(tx, d, left ?? FILES_LEFT)
      await endIn(tx, d, 'files_left')
    })
  }
  try {
    const { created } = await startThread(callerOf(d, account.userId, room, url), { key: keyOf(d), task: text || withoutWords(files), title: titleOf({ ...event, text }, first), repository: chosen.repository.id, context, files }, async (tx, thread) => {
      const at = nowOf(d)
      const c = await openConversation(tx, { programId: program.id, place: event.place.id, roomId: room?.id ?? null, accountId: account.id }, at)
      await saveConversation(tx, c, { accountId: account.id, threadId: thread.id, round: c.round + 1, lastAt: row.writtenAt, told: [...c.told, ...keys, event.key], appSeen: null }, at)
      if (left !== null) await say(tx, d, left)
      await endIn(tx, d, 'started')
    })
    if (!created) await inOrg(d, 'again', (tx) => endIn(tx, d, 'started_before'))
  } catch (error) {
    if (await refused(d, error, 'start')) return
    throw error
  }
  await bringMissed(d)
}

async function linkOfMessage(d: Desk): Promise<string | null> {
  try {
    return (await d.channel.linkTo?.(d.event.place.id, d.event.key)) ?? null
  } catch {
    return null
  }
}

/** The start came late, and people have written below it meanwhile: a chat program tells us of that only once we take part. */
async function bringMissed(d: Desk): Promise<void> {
  if (!d.channel.after || d.event.place.isPrivate || d.env.now() - d.row.writtenAt.getTime() < 5_000) return
  try {
    const missed = await d.channel.after(d.event.place.id, d.event.key)
    await inOrg(d, 'missed', async (tx) => {
      for (const event of missed) await keepEvent(tx, d.program.id, event, event.place.id, nowOf(d))
      if (missed.length > 0) await enqueueHear(tx, { programId: d.program.id, place: d.event.place.id })
    })
  } catch (error) {
    d.env.logger.info('What was written meanwhile was not read', { event: 'cowork_chat.no_missed', program_id: d.program.id, code: problemOf(error).code })
  }
}

// ── commands ──────────────────────────────────────────────────────────

/** Ends the event with some words of the bot. */
const answer = (d: Desk, text: string, buttons?: Button[], result = 'command'): Promise<void> =>
  inOrg(d, 'command', async (tx) => {
    await say(tx, d, text, buttons ? { buttons } : {})
    await endIn(tx, d, result)
  })

async function commanded(d: Desk, linked: Linked, command: Command): Promise<void> {
  const { program, event, row } = d
  const { account, room, conversation: c, who } = linked
  switch (command.name) {
    case 'help':
      return answer(d, WORDS.help(room !== null, await onlyNamedIn(d.channel, event.place.id), d.env.data.isOn(d.orgId)))
    case 'link':
      return inOrg(d, 'link', async (tx) => {
        await say(tx, d, WORDS.already_connected(...(await nameOfOrg(tx, account.userId))))
        await endIn(tx, d, 'command')
      })
    case 'unlink':
      return inOrg(d, 'unlink', async (tx) => {
        await unlinkAccount(tx, account.id, nowOf(d))
        await d.env.audit.record({ action: 'cowork_chat.account_unlinked', orgId: d.orgId, actor: { type: 'user', id: account.userId }, target: { type: 'cowork_chat_account', id: account.id }, outcome: 'success', details: { programId: program.id, kind: program.kind, userId: account.userId } }, tx)
        await say(tx, d, WORDS.unlinked)
        await endIn(tx, d, 'command')
      })
    case 'new':
      return inOrg(d, 'new', async (tx) => {
        if (c) await saveConversation(tx, c, { threadId: null, repositoryId: null, repositoryAt: null, stoppedAt: null, lastAt: null, told: [...c.told, event.key] }, nowOf(d))
        await dropEvents(tx, { programId: program.id, place: event.place.id, result: 'waits_repository' }, 'dropped')
        await say(tx, d, WORDS.new_begins)
        await endIn(tx, d, 'command')
      })
    case 'status':
      return status(d, linked)
    case 'stop':
      return stop(d, linked)
    case 'repo':
      return inOrg(d, 'repo', async (tx) => {
        const thread = c?.threadId ? await readThreadRow(tx, c.threadId) : null
        const name = thread?.repository && (await mayWork(tx, thread.workspaceId, account.userId)) ? thread.repository : null
        const all = name ? [] : await repositoriesFor(d.env, tx, account.userId, who)
        const found = name ? 'none' : chosenOf(all, linked)
        await say(tx, d, name ? WORDS.repository_works(name) : typeof found === 'object' && 'repository' in found ? WORDS.repository_now(found.repository.name) : WORDS.repository_none)
        await endIn(tx, d, 'command')
      })
    case 'repo_default':
      return setDefault(d, linked, command.repository)
    case 'repo_set':
      return inOrg(d, 'repo_set', async (tx) => {
        const found = named(await repositoriesFor(d.env, tx, account.userId, who), command.repository)
        const [repository] = found
        const words = !repository ? WORDS.repository_unknown(command.repository) : found.length > 1 ? WORDS.repository_twice(command.repository) : null
        // an older word does not win over a newer one
        const isOld = c?.repositoryAt && row.writtenAt < c.repositoryAt
        if (words || isOld) {
          if (words) await say(tx, d, words)
          return endIn(tx, d, 'command')
        }
        const at = await openConversation(tx, { programId: program.id, place: event.place.id, roomId: room?.id ?? null, accountId: account.id }, nowOf(d))
        const goesOn = await choose(tx, d, at, repository!, account)
        if (!goesOn) await say(tx, d, at.threadId ? WORDS.repository_works((await readThreadRow(tx, at.threadId))?.repository ?? repository!.name) : WORDS.repository_set(repository!.name))
        return endIn(tx, d, 'command')
      })
  }
}

/** The repository of the conversation from now on. What waited for it goes on. True: something did. */
export async function choose(tx: OrgTx, d: Desk, c: ConversationRow, repository: WorkRepository, account: Pick<AccountRow, 'name'>): Promise<boolean> {
  const now = nowOf(d)
  await saveConversation(tx, c, { repositoryId: repository.id, repositoryAt: d.row.writtenAt }, now)
  for (const m of await messagesOf(tx, c.id, ['repository'])) {
    const content = m.content as unknown as Contents['repository']
    if (!content.chosen) await changeMessage(tx, m.id, { ...content, chosen: { name: repository.name, by: account.name } } satisfies Contents['repository'], now)
  }
  await enqueueSend(tx, { programId: d.program.id, place: c.place })
  const places = await reopenEvents(tx, { programId: d.program.id, place: c.place, result: 'waits_repository' })
  for (const place of places) await enqueueHear(tx, { programId: d.program.id, place })
  return places.length > 0
}

async function setDefault(d: Desk, { account, room, who }: Linked, name: string | null): Promise<void> {
  await inOrg(d, 'repo_default', async (tx) => {
    const words = !room ? WORDS.default_private : !memberAllows(who, 'cowork.settings') ? WORDS.default_right : null
    const found = words || name === null ? [] : named(await repositoriesFor(d.env, tx, account.userId, who), name)
    const problem = words ?? (name === null ? null : found.length === 0 ? WORDS.repository_unknown(name) : found.length > 1 ? WORDS.repository_twice(name) : null)
    if (problem) {
      await say(tx, d, problem)
      return endIn(tx, d, 'command')
    }
    const repositoryId = found[0]?.id ?? null
    await saveRoom(tx, room!.id, { repositoryId }, account.userId, nowOf(d))
    await d.env.audit.record({ action: 'cowork_chat.room_changed', orgId: d.orgId, actor: { type: 'user', id: account.userId }, target: { type: 'cowork_chat_room', id: room!.id }, outcome: 'success', details: { programId: d.program.id, kind: d.program.kind, repositoryId, who: room!.who, showsReports: room!.showsReports, showsCode: room!.showsCode, showsCost: room!.showsCost, ...(d.env.data.isOn(d.orgId) && { showsData: room!.showsData }) } }, tx)
    await say(tx, d, found[0] ? WORDS.default_set(found[0].name) : WORDS.default_none)
    return endIn(tx, d, 'command')
  })
}

async function status(d: Desk, { account, room, conversation: c }: Linked): Promise<void> {
  await inOrg(d, 'status', async (tx) => {
    const thread = c?.threadId ? await readThreadRow(tx, c.threadId) : null
    const may = thread !== null && (await mayWork(tx, thread.workspaceId, account.userId))
    if (!thread || !may) {
      await say(tx, d, thread ? WORDS.not_there : WORDS.no_thread)
      return endIn(tx, d, 'command')
    }
    const link = threadLink(thread, d.env.publicUrl)
    const now = nowOf(d)
    const shown = shownOf(thread, { since: thread.createdAt, isDefault: false, link }, now)
    await say(tx, d, statusText(shown.title, STATE[thread.state], plainLine(shown, showsOf(room), now)), { buttons: [{ label: 'Open in Cowork', link }] })
    return endIn(tx, d, 'command')
  })
}
export const STATE: Readonly<Record<ThreadRow['state'], string>> = { queued: 'It starts.', starting: 'It starts.', working: 'It works.', needs_you: 'It waits for an answer.', finished: 'It is finished.', failed: 'It failed.', stopped: 'It was stopped.' }
/** Words of the bot itself are plain text: the marks of Markdown would be read there. */
const statusText = (title: string, state: string, line: string): string => `${title}\n${state} ${line}`

export async function stop(d: Desk, { account, room, conversation: c }: Linked): Promise<void> {
  const { row, event, program } = d
  // a press of the button is for what stands above it, whenever it was made
  const isLate = event.choice === undefined && c?.lastAt != null && row.writtenAt < c.lastAt
  if (c && isLate) return answer(d, WORDS.stop_late)
  const thread = await inOrg(d, 'may_stop', async (tx) => {
    const dropped = await dropEvents(tx, { programId: program.id, place: event.place.id, result: 'waits_repository' }, 'stopped')
    const at = c?.threadId ? await readThreadRow(tx, c.threadId) : null
    const works = at && !hasEnded(at) ? at : null
    if (works && (await mayWork(tx, works.workspaceId, account.userId))) return works
    if (works && dropped === 0) await noteRefused(tx, d, account.userId, 'stop', 'workspace', { threadId: works.id, workspaceId: works.workspaceId })
    await say(tx, d, dropped > 0 ? WORDS.stopped : works ? WORDS.not_there : WORDS.nothing_to_stop)
    if (c && dropped > 0) await saveConversation(tx, c, { stoppedAt: row.writtenAt }, nowOf(d))
    return endIn(tx, d, 'command').then(() => null)
  })
  if (!thread || !c) return
  try {
    await stopThread(callerOf(d, account.userId, room), thread.id)
  } catch (error) {
    if (await refused(d, error, 'stop')) return
    throw error
  }
  // the message of its end says who stopped it
  await inOrg(d, 'stopped', async (tx) => {
    const now = (await readConversation(tx, { id: c.id }, { lock: true }))!
    await saveConversation(tx, now, { stoppedAt: row.writtenAt }, nowOf(d))
    await endIn(tx, d, 'stopped')
  })
}

// ── one after the other ──────────────────────────────────────────────────────────

async function workOn(d: Desk): Promise<void> {
  switch (d.event.kind) {
    case 'message':
      return message(d)
    case 'changed':
    case 'deleted':
      return changed(d)
    case 'added':
    case 'removed':
    case 'room': {
      const whole = await completed(d)
      return whole ? aboutRoom(whole) : undefined
    }
    case 'home':
      return showHome(d)
    default:
      return inOrg(d, 'nothing', (tx) => endIn(tx, d, 'nothing'))
  }
}

/** It did not work this time: later once more, and at last the person hears it. */
async function putOff(d: Desk, error: unknown): Promise<void> {
  const { row, program, env } = d
  const problem = error instanceof ChannelProblem ? error : null
  env.logger.warn('An event of a chat program did not work', { event: 'cowork_chat.event_failed', org_id: d.orgId, program_id: program.id, event_id: row.id, tries: row.tries, reason: problem?.code ?? (error instanceof Error ? error.name : 'unknown') })
  await inOrg(d, 'put_off', async (tx) => {
    if (problem?.right) await noteRights(tx, program.id, { one: problem.right })
    const isNever = problem !== null && ['refused', 'gone'].includes(problem.code)
    // a chat program that is away comes back: the message is only given up when it is too old
    if (isNever || (problem === null && row.tries >= MOST_TRIES)) {
      if (!(await giveUpTalk(tx, d)) && !d.event.isAside && d.event.kind === 'message') await say(tx, d, WORDS.failed)
      await releasePress(tx, d)
      return endIn(tx, d, 'failed')
    }
    const until = new Date(env.now() + waitAfter(problemOf(error), Math.min(row.tries, 8)))
    await putOffEvent(tx, row.id, d.worker, until)
    return enqueueHear(tx, { programId: program.id, place: row.place }, until)
  })
}

/** Works on what was told of a place, until nothing is left. `worker`: the job; when it runs again after an error, it goes on with what it had. */
export async function hearPlace(env: ChatEnv, orgId: string, { programId, place }: PlaceOf, worker: string, signal?: AbortSignal): Promise<void> {
  for (let n = 0; n < EVENTS_PER_JOB && !signal?.aborted; n++) {
    const d = await env.db.withOrg(orgId, async (tx): Promise<Desk | null> => {
      const program = env.enabled(orgId) ? await readProgram(tx, programId) : null
      const channel = program && (await channelOf(env, tx, program))
      if (!channel) return null
      const now = new Date(env.now())
      const taken = await takeEvent(tx, programId, place, worker, now, new Date(now.getTime() + HELD_MS))
      if (taken === 'held' || taken === 'nothing') return null
      if ('due' in taken) {
        await enqueueHear(tx, { programId, place }, taken.due)
        return null
      }
      return { env, orgId, worker, program, channel, row: taken, event: taken.content }
    }, { name: 'cowork_chat.next_event' })
    if (!d) return
    try {
      await workOn(d)
    } catch (error) {
      if (error instanceof EventLost) return
      await putOff(d, error)
      return
    }
  }
  await env.db.withOrg(orgId, (tx) => enqueueHear(tx, { programId, place }), { name: 'cowork_chat.go_on' })
}

