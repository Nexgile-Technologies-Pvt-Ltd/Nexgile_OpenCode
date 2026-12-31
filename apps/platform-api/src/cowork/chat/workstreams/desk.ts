/**
 * What people write to a workstream in the channel in which it lives, and what they press there (AUT-8).
 *
 * It has the rights of the person who wrote, as in the app: they must be somebody whose account is linked, who may start work, and who may work in the
 * workspace of the workstream. Whoever may not hears why, and nothing of theirs gets there. The workspace is told with the key of the event, so that a
 * process that was stopped passes nothing on twice.
 */
import type { OrgTx } from '@nexgile/db'
import type { WorkstreamAnswer, WorkstreamCall } from '@nexgile/shared/threads/outside-workstream'
import { memberAllows } from '../../../authz/policy.ts'
import { isApiError } from '../../../http/errors.ts'
import { orgSuspended } from '../../../modules/runners/store.ts'
import { requireBudget } from '../../../modules/usage/budget-gate.ts'
import { isUnreachableForGood } from '../../../specs/agent-jobs/runner-workspace.ts'
import { type WhyRefused, whyRefused } from '../../threads/refused.ts'
import { mayWork } from '../../threads/service.ts'
import { STATES } from '../../threads/sync.ts'
import { callerOf, contextOf, type Desk, endIn, filesOf, inOrg, keyOf, type Linked, noteRefused, nowOf, say, sayHourly, withoutWords } from '../desk.ts'
import { enqueueHear, enqueueSend } from '../queue.ts'
import { changeMessage, type ConversationRow, isHeardIn, type MessageRow, messagesOf, namesOf, openConversation, readConversation, readMessage, readRoomOf, reopenEvents, saveConversation, wantMessage } from '../store.ts'
import { ANSWERS_NOTE, quoted, WORDS } from '../words.ts'
import { endTalk, linkOfHome } from './news.ts'
import { namesIn } from './report.ts'
import { callWorkstream, isKnownThere, pushLives, roomNameOf } from './runner.ts'
import { heardInHour, heldOf, type HomeRow, homesWhere, noteHome, readHome, slotIn } from './store.ts'
import { dateIn, standsWords } from './summary.ts'
import { HELD_WORDS, HOME_WORDS, homeCommandIn, type HereItem, type NotTaken, type TalkState, type WorkstreamContents } from './words.ts'

/** So much people may write to one workstream in an hour: each message is work for its coordinator. */
export const HEARD_IN_HOUR = 60
const HOUR = 3_600_000
/** So long nobody else presses while one answer is on its way. */
const PRESSED_MS = 2 * 60_000

/** The workspace takes at most 200 signs. */
const shortKey = (d: Desk): string => (keyOf(d).length <= 200 ? keyOf(d) : `${d.program.id}:${d.row.id}`)
/** Somebody has begun something here that belongs to no workstream. */
const isOwn = (c: ConversationRow): boolean => c.homeId === null && (c.threadId !== null || c.repositoryId !== null || c.repositoryAt !== null || c.round > 0)
const nameOfPerson = async (tx: OrgTx, { account }: Linked): Promise<string> => (await namesOf(tx, [account.userId])).get(account.userId) ?? account.name

async function record(tx: OrgTx, d: Desk, userId: string, h: HomeRow, what: 'say' | 'tell' | 'card' | 'pause' | 'resume' | 'approve' | 'allow_thread' | 'deny'): Promise<void> {
  await d.env.audit.record(
    { action: 'cowork_chat.workstream_asked', orgId: d.orgId, actor: { type: 'user', id: userId }, target: { type: 'cowork_chat_home', id: h.id }, outcome: 'success', details: { programId: h.programId, kind: h.kind, workspaceId: h.workspaceId, what } }, tx,
  )
}
export { record as recordAsked }

/** False: it is nothing for a workstream, and goes on as in any other channel. */
export async function toWorkstream(d: Desk, linked: Linked): Promise<boolean> {
  const { event } = d
  if (!d.env.workstreams(d.orgId)) return false
  if (event.typedIn) return typed(d, linked, event.typedIn)
  const { room, conversation: c } = linked
  if (!room || (c && isOwn(c))) return false
  const homes = await inOrg(d, 'homes', async (tx) => {
    const own = c?.homeId ? await readHome(tx, c.homeId) : null
    return own ? [own] : homesWhere(tx, { roomId: room.id })
  })
  if (homes.length === 0) return false
  const text = event.text.trim()
  const command = event.files.length === 0 ? homeCommandIn(text) : null
  const isHelp = /^\/?help[.!?]*$/i.test(text)
  // what is about the person or the channel is the same everywhere
  if (event.files.length === 0 && /^\/?(?:link|unlink|repo(?:sitory)?\s+default\s+\S+)[.!?]*$/i.test(text)) return false
  if (command === 'new') {
    await inOrg(d, 'new', async (tx) => {
      const own = await openConversation(tx, { programId: d.program.id, place: event.place.id, roomId: room.id, accountId: linked.account.id }, nowOf(d))
      await saveConversation(tx, own, { homeId: null, repositoryAt: d.row.writtenAt, told: [...own.told, event.key] }, nowOf(d))
      await say(tx, d, HOME_WORDS.new_begins)
      await endIn(tx, d, 'command')
    })
    return true
  }
  if (isHelp || command === 'other' || /^\/?repo(?:sitory)?\s+[\w.-]+(?:\/[\w.-]+)+[.!?]*$/i.test(text)) {
    await inOrg(d, 'help', async (tx) => {
      await say(tx, d, homes.length === 1 ? HOME_WORDS.commands(homes[0]!.name) : HOME_WORDS.commands_of_many)
      await endIn(tx, d, 'command')
    })
    return true
  }
  if ((command === 'pause' || command === 'resume') && homes.length === 1) {
    await pause(d, linked, homes[0]!, command === 'pause')
    return true
  }
  const isBare = !text && event.files.length === 0 && event.cannotTake === undefined
  if (command !== null || (isBare && !event.isAside)) {
    await here(d, homes, linked)
    return true
  }
  const [only] = homes
  const named = homes.filter(({ name }) => text.toLowerCase().includes(name.toLowerCase()))
  if (homes.length === 1 || named.length === 1) await speak(d, linked, named.length === 1 ? named[0]! : only!)
  else await which(d, homes)
  return true
}

/** A command that somebody typed in the channel: what the bot answers stands before them alone. */
async function typed(d: Desk, linked: Linked, { room: outsideId, isBare }: NonNullable<Desk['event']['typedIn']>): Promise<boolean> {
  const { account, who } = linked
  const command = isBare ? 'status' : homeCommandIn(d.event.text)
  if (command !== 'status' && command !== 'pause' && command !== 'resume') return false
  const homes = await inOrg(d, 'typed', async (tx) => {
    const room = await readRoomOf(tx, d.program.id, outsideId)
    const all = room ? await homesWhere(tx, { roomId: room.id }) : []
    if (!room || all.length === 0) return null
    if (isHeardIn(room, account.userId, who)) return all
    await sayHourly(tx, d, 'room_who', WORDS.room_who)
    if (command !== 'status') await noteRefused(tx, d, account.userId, command === 'pause' ? 'stop' : 'start', 'room')
    await endIn(tx, d, 'not_heard')
    return 'ended' as const
  })
  if (homes === null) return false
  if (homes === 'ended') return true
  if (command !== 'status' && homes.length === 1) await pause(d, linked, homes[0]!, command === 'pause')
  else await here(d, homes)
  return true
}

// ── what lives here ──────────────────────────────────────────────────────────

const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'] as const
export const whenWords = ({ every, day, at, timeZone }: Pick<HomeRow, 'every' | 'day' | 'at' | 'timeZone'>): string => `${every === 'day' ? 'each day' : `on ${WEEKDAYS[day]}`} at ${at.replace(/^0/, '')} (${timeZone.replaceAll('_', ' ')})`

async function itemOf(tx: OrgTx, d: Desk, h: HomeRow): Promise<HereItem> {
  const held = await heldOf(tx, h)
  const link = linkOfHome(h, d.env.publicUrl)
  if (held) return { homeId: h.id, name: h.name, isPaused: h.now?.isPaused === true, isHeld: true, text: HELD_WORDS[held], link }
  const stands = h.now ? standsWords({ now: h.now, work: h.work, names: await namesIn(tx, h) }) : 'Its workspace has not said yet how it stands.'
  const last = h.last?.report ? ` The last one came on ${dateIn(h.last.report.at, h.timeZone)}.` : ''
  return { homeId: h.id, name: h.name, isPaused: h.now?.isPaused === true, text: `${stands} Its summary comes ${whenWords(h)}.${last}`, link }
}

/** What follows below an answer of the bot is for the workstream too: "go on" below "paused" needs no name. */
const isWith = (tx: OrgTx, d: Desk, h: HomeRow, { account }: Linked): Promise<ConversationRow> =>
  openConversation(tx, { programId: d.program.id, place: d.event.place.id, roomId: h.roomId, accountId: account.id, homeId: h.id }, nowOf(d))

/** `linked`: it was asked in the channel, where others read the answer too. */
async function here(d: Desk, homes: readonly HomeRow[], linked?: Linked): Promise<void> {
  await inOrg(d, 'here', async (tx) => {
    if (linked && homes.length === 1) await isWith(tx, d, homes[0]!, linked)
    const items: HereItem[] = []
    for (const h of homes) items.push(await itemOf(tx, d, h))
    await wantMessage(tx, { programId: d.program.id, place: d.event.place.id, slot: `here:${d.row.id}`, kind: 'here', content: { items } satisfies WorkstreamContents['here'] }, nowOf(d))
    await enqueueSend(tx, { programId: d.program.id, place: d.event.place.id })
    await endIn(tx, d, 'command')
  })
}

async function which(d: Desk, homes: readonly HomeRow[]): Promise<void> {
  await inOrg(d, 'which', async (tx) => {
    const place = d.event.place.id
    const c = await openConversation(tx, { programId: d.program.id, place, roomId: homes[0]!.roomId, accountId: null }, nowOf(d))
    const isAsked = (await messagesOf(tx, c.id, ['which'])).some((m) => !(m.content as unknown as WorkstreamContents['which']).chosen)
    if (!isAsked) {
      const content: WorkstreamContents['which'] = { options: homes.map(({ id, name }) => ({ homeId: id, name })) }
      await wantMessage(tx, { programId: d.program.id, place, conversationId: c.id, slot: `which:${d.row.id}`, kind: 'which', content: { ...content } }, nowOf(d))
      await enqueueSend(tx, { programId: d.program.id, place })
    }
    // it goes on by itself when somebody has chosen
    await endIn(tx, d, 'waits_repository', { keeps: true })
  })
}

// ── words ──────────────────────────────────────────────────────────

/** Such a word is no message for an agent that waits for an approval, and no approval either. */
const BARE_YES = /^(?:yes|ok(?:ay)?|y|approved?|allow(?:ed)?|go(?: ahead)?|no|n|deny|denied)[.!]*$/i

type Asked = Parameters<typeof noteRefused>[3]

/** Whether this person may steer it now. False: they were told why not, administrators can read who it was, and the event has ended. */
async function maySteer(tx: OrgTx, d: Desk, { account, who }: Linked, h: HomeRow, asked: Asked): Promise<boolean> {
  const no = async (result: string, words: string, refused?: WhyRefused): Promise<false> => {
    await sayHourly(tx, d, result, words)
    if (refused) await noteRefused(tx, d, account.userId, asked, refused, { workspaceId: h.workspaceId })
    await endIn(tx, d, result)
    return false
  }
  if (!memberAllows(who, 'cowork.threads.start')) return no('viewer', WORDS.viewer, 'rights')
  const held = await heldOf(tx, h)
  if (held) return no('held', HOME_WORDS.held(h.name, held))
  if (!(await mayWork(tx, h.workspaceId, account.userId))) return no('not_yours', HOME_WORDS.not_yours(h.name), 'workspace')
  return true
}

/** The money and the state of the organisation, as for work that begins in the app. Null: nothing stands in the way. */
async function limitOf(tx: OrgTx, d: Desk, userId: string, h: HomeRow, asked: Asked): Promise<NotTaken | null> {
  if (await orgSuspended(tx)) return 'limits'
  try {
    await requireBudget(tx, { userId, work: 'thread' })
    return null
  } catch (error) {
    if (!isApiError(error)) throw error
    const refused = whyRefused(error)
    if (refused) await noteRefused(tx, d, userId, asked, refused, { workspaceId: h.workspaceId })
    return 'limits'
  }
}

async function wantTalk(tx: OrgTx, d: Desk, c: ConversationRow, content: WorkstreamContents['talk']): Promise<ConversationRow> {
  const isOpen = (await messagesOf(tx, c.id, ['talk'])).some((m) => ['reads', 'passes'].includes((m.content as unknown as WorkstreamContents['talk']).state))
  if (isOpen) {
    if (content.state === 'refused') await endTalk(tx, c, 'refused', nowOf(d), content.why ? { why: content.why } : {})
    return c
  }
  const next = await saveConversation(tx, c, { round: c.round + 1 }, nowOf(d))
  await wantMessage(tx, { programId: c.programId, place: c.place, conversationId: c.id, slot: slotIn(c, `talk:${next.round}`), kind: 'talk', content: { ...content } }, nowOf(d))
  return next
}

/** Ends the sign that it reads, with why it did not. */
async function notTaken(d: Desk, c: ConversationRow, why: NotTaken): Promise<void> {
  await inOrg(d, 'not_taken', async (tx) => {
    await endTalk(tx, c, 'refused', nowOf(d), { why })
    await enqueueSend(tx, { programId: c.programId, place: c.place })
    await endIn(tx, d, 'refused')
  })
}

async function speak(d: Desk, linked: Linked, h: HomeRow): Promise<void> {
  const { event, row, orgId, env } = d
  const { account, room } = linked
  const text = event.text.trim()
  const c0 = linked.conversation
  // a conversation of a workstream that lives here no more is one of whoever lives here now
  const thread = c0?.homeId === h.id ? c0.runnerThread : null
  const begun = await inOrg(d, 'words', async (tx) => {
    if (c0?.told.includes(event.key)) return endIn(tx, d, 'told_before').then(() => null)
    const seen = thread ? h.work.threads[thread] : undefined
    if (seen && STATES[seen.state] === 'needs_you' && seen.needs === 'approval' && BARE_YES.test(text)) {
      await say(tx, d, WORDS.with_button)
      return endIn(tx, d, 'no_button').then(() => null)
    }
    if (!text && event.files.length === 0) {
      if (!event.isAside) await say(tx, d, event.cannotTake === 'voice' ? WORDS.voice : event.cannotTake ? WORDS.other : WORDS.no_words)
      return endIn(tx, d, 'no_words').then(() => null)
    }
    const asked = linked.conversation?.homeId ? 'message' : 'start'
    if (!(await maySteer(tx, d, linked, h, asked))) return null
    if ((await heardInHour(tx, h.id, new Date(env.now() - HOUR))) >= HEARD_IN_HOUR) {
      await sayHourly(tx, d, 'too_many', HOME_WORDS.too_many(h.name))
      return endIn(tx, d, 'too_many').then(() => null)
    }
    const link = linkOfHome(h, env.publicUrl, thread ?? undefined)
    const c = await openConversation(tx, { programId: d.program.id, place: event.place.id, roomId: room!.id, accountId: account.id, homeId: h.id }, nowOf(d))
    const talk: WorkstreamContents['talk'] = seen && thread ? { name: seen.title, link, state: 'passes' } : { name: h.name, link, state: 'reads' }
    const why = (await limitOf(tx, d, account.userId, h, asked)) ?? (h.now?.isPaused ? ('paused' as const) : null)
    const now = await wantTalk(tx, d, c, why ? { ...talk, name: h.name, state: 'refused', why } : talk)
    await enqueueSend(tx, { programId: c.programId, place: c.place })
    if (why) return endIn(tx, d, 'refused').then(() => null)
    return { c: now, isFirst: c.told.length === 0, name: await nameOfPerson(tx, linked) }
  })
  if (!begun) return
  const { c, isFirst, name } = begun
  const [{ files, left }, above] = await Promise.all([filesOf(d), isFirst ? contextOf(d) : null])
  if (!text && files.length === 0) {
    return notTaken(d, c, 'files')
  }
  const answers = event.above?.map((one) => `(${ANSWERS_NOTE(one.by)}\n${quoted(one.text)})`) ?? []
  const said = {
    projectId: h.projectId, key: shortKey(d), person: { id: account.userId, name }, door: callerOf(d, account.userId, room).door, room: roomNameOf(env, h), text: text || withoutWords(files),
    ...(files.length > 0 ? { files: files.map(({ name: file, mediaType, bytes }) => ({ name: file, mediaType, data: Buffer.from(bytes).toString('base64') })) } : {}),
  }
  const before = [...(above?.context.map((one) => one.text) ?? []), ...(isFirst ? [] : answers)].join('\n\n')
  const how = { actingFor: { userId: account.userId }, wake: true }
  const call: Extract<WorkstreamCall, { do: 'say' | 'tell' }> = thread !== null
    ? { do: 'tell', ...said, threadId: thread, text: isFirst || answers.length === 0 ? said.text : [said.text, ...answers].join('\n\n') }
    : { do: 'say', ...said, home: h.id, conversation: c.id, ...(before ? { before } : {}) }
  let answer: WorkstreamAnswer
  try {
    if (call.do === 'say' && !isKnownThere(h)) await pushLives(env, orgId, h, how)
    answer = await callWorkstream(env, orgId, h.workspaceId, call, how)
    // it was put back to an earlier time, and does not know its channel any more
    if (!answer.ok && answer.code === 'workstream_gone' && (await pushLives(env, orgId, h, how))) answer = await callWorkstream(env, orgId, h.workspaceId, call, how)
  } catch (error) {
    if (isUnreachableForGood(error)) return notTaken(d, c, 'limits')
    throw error
  }
  if (!answer.ok) return notTaken(d, c, answer.code)
  await inOrg(d, 'told', async (tx) => {
    const now = (await readConversation(tx, { id: c.id }, { lock: true }))!
    await saveConversation(tx, now, { accountId: account.id, lastAt: row.writtenAt, told: [...now.told, ...(above?.keys ?? []), event.key] }, nowOf(d))
    if (call.do === 'tell') await endTalk(tx, now, 'passed', nowOf(d))
    if (left !== null) await say(tx, d, left)
    await enqueueSend(tx, { programId: c.programId, place: c.place })
    await record(tx, d, account.userId, h, call.do)
    await endIn(tx, d, 'to_workstream')
  })
}

/** A message that is given up: the sign that it is read ends with why. False: there is none. */
export async function giveUpTalk(tx: OrgTx, d: Desk): Promise<boolean> {
  if (d.event.kind !== 'message' || d.event.choice !== undefined) return false
  const c = await readConversation(tx, { programId: d.program.id, place: d.event.place.id })
  if (!c?.homeId || !(await endTalk(tx, c, 'refused' satisfies TalkState, nowOf(d), { why: 'unreachable' }))) return false
  await enqueueSend(tx, { programId: c.programId, place: c.place })
  return true
}

// ── pause and go on ──────────────────────────────────────────────────────────

/** Null: it was done. Otherwise what stands in the way. */
async function callPause(d: Desk, { account }: Linked, h: HomeRow, by: string, on: boolean): Promise<{ again: boolean } | NotTaken> {
  try {
    const how = { actingFor: { userId: account.userId }, wake: true }
    const answer = await callWorkstream(d.env, d.orgId, h.workspaceId, { do: 'pause', projectId: h.projectId, key: shortKey(d), person: { id: account.userId, name: by }, door: d.env.kinds.get(d.program.kind)!.door, on }, how)
    return answer.ok ? { again: answer.again === true } : answer.code
  } catch (error) {
    if (isUnreachableForGood(error)) return 'limits'
    throw error
  }
}
async function paused(tx: OrgTx, d: Desk, userId: string, h: HomeRow, on: boolean): Promise<void> {
  const now = await readHome(tx, h.id, { lock: true })
  if (now?.now) await noteHome(tx, h.id, { now: { ...now.now, isPaused: on } }, nowOf(d))
  await record(tx, d, userId, h, on ? 'pause' : 'resume')
}

async function pause(d: Desk, linked: Linked, h: HomeRow, on: boolean): Promise<void> {
  const by = await inOrg(d, 'may_pause', async (tx) => ((await maySteer(tx, d, linked, h, on ? 'stop' : 'start')) ? nameOfPerson(tx, linked) : null))
  if (by === null) return
  const done = await callPause(d, linked, h, by, on)
  await inOrg(d, 'paused', async (tx) => {
    if (typeof done === 'string') {
      await say(tx, d, done === 'limits' ? WORDS.limits : WORDS.failed)
      return endIn(tx, d, 'refused')
    }
    const words = on ? HOME_WORDS.paused(h.name, by) : HOME_WORDS.goes_on(h.name, by)
    if (!done.again) await paused(tx, d, linked.account.userId, h, on)
    // a command that is typed is answered before one person alone: the others in the channel hear of what it did
    if (!d.event.typedIn) await isWith(tx, d, h, linked)
    else if (!done.again) await tellRoom(tx, d, h, words)
    await say(tx, d, done.again ? (on ? HOME_WORDS.paused_already(h.name) : HOME_WORDS.goes_on_already(h.name)) : words)
    return endIn(tx, d, 'command')
  })
}

// ── buttons ──────────────────────────────────────────────────────────

const PRESSES: ReadonlySet<string> = new Set(['which', 'pause', 'goon', 'start', 'later', 'pick'])
export const isWorkstreamPress = (what: string): boolean => PRESSES.has(what)
type MessageIn = (tx: OrgTx, d: Desk, id: string) => Promise<MessageRow | null>

export async function pressedWorkstream(d: Desk, linked: Linked, what: string, id: string, option: number, messageIn: MessageIn): Promise<void> {
  if (what === 'which') return choose(d, linked, id, option, messageIn)
  if (what === 'pause' || what === 'goon') return pressPause(d, linked, id, option, what === 'pause', messageIn)
  return pressCard(d, linked, id, what as 'start' | 'later' | 'pick', option, messageIn)
}

async function choose(d: Desk, linked: Linked, id: string, n: number, messageIn: MessageIn): Promise<void> {
  await inOrg(d, 'choose', async (tx) => {
    const m = await messageIn(tx, d, id)
    const content = m?.kind === 'which' ? (m.content as unknown as WorkstreamContents['which'] | null) : null
    const option = content?.options[n]
    const h = option ? await readHome(tx, option.homeId) : null
    if (!m || !content || !option || !h) return endIn(tx, d, 'unknown_button')
    if (content.chosen) return endIn(tx, d, 'over')
    const place = { programId: d.program.id, place: m.place }
    await openConversation(tx, { ...place, roomId: h.roomId, accountId: linked.account.id, homeId: h.id }, nowOf(d))
    await changeMessage(tx, m.id, { ...content, chosen: { name: h.name, by: await nameOfPerson(tx, linked) } } satisfies WorkstreamContents['which'], nowOf(d))
    await reopenEvents(tx, { ...place, result: 'waits_repository' })
    await enqueueHear(tx, place)
    await enqueueSend(tx, place)
    return endIn(tx, d, 'chosen')
  })
}

async function pressPause(d: Desk, linked: Linked, id: string, n: number, on: boolean, messageIn: MessageIn): Promise<void> {
  const open = await inOrg(d, 'press', async (tx) => {
    const m = await messageIn(tx, d, id)
    const item = m?.kind === 'here' ? (m.content as unknown as WorkstreamContents['here'] | null)?.items[n] : undefined
    const h = item ? await readHome(tx, item.homeId) : null
    if (!m || !h) return endIn(tx, d, 'unknown_button').then(() => null)
    return (await maySteer(tx, d, linked, h, on ? 'stop' : 'start')) ? { m, h, by: await nameOfPerson(tx, linked) } : null
  })
  if (!open) return
  const { m, h, by } = open
  const done = await callPause(d, linked, h, by, on)
  await inOrg(d, 'paused', async (tx) => {
    if (typeof done === 'string') {
      await say(tx, d, done === 'limits' ? WORDS.limits : WORDS.failed)
      return endIn(tx, d, 'refused')
    }
    if (!done.again) {
      await paused(tx, d, linked.account.userId, h, on)
      // the others in the channel hear of it too, when it was done from a message that only one person sees
      if (d.event.place.isPrivate) await tellRoom(tx, d, h, on ? HOME_WORDS.paused(h.name, by) : HOME_WORDS.goes_on(h.name, by))
    }
    const now = (await readMessage(tx, { id: m.id }, { lock: true }))?.content as unknown as WorkstreamContents['here'] | null
    const after = await readHome(tx, h.id)
    if (now && after) {
      const item = await itemOf(tx, d, after)
      await changeMessage(tx, m.id, { items: now.items.map((one, i) => (i === n ? item : one)) } satisfies WorkstreamContents['here'], nowOf(d))
      await enqueueSend(tx, { programId: d.program.id, place: m.place })
    }
    return endIn(tx, d, 'command')
  })
}

async function tellRoom(tx: OrgTx, d: Desk, h: HomeRow, text: string): Promise<void> {
  const place = d.env.kinds.get(h.kind)?.placeOf?.({ outsideId: h.room.outsideId, isPrivate: h.room.isPrivate })
  if (!place) return
  await wantMessage(tx, { programId: h.programId, place, slot: `told:${d.row.id}`, kind: 'say', content: { text } }, nowOf(d))
  await enqueueSend(tx, { programId: h.programId, place })
}

type Card = WorkstreamContents['card']
async function changeCard(tx: OrgTx, d: Desk, m: Pick<MessageRow, 'id' | 'place'>, content: Card): Promise<void> {
  await changeMessage(tx, m.id, { ...content }, nowOf(d))
  await enqueueSend(tx, { programId: d.program.id, place: m.place })
}

async function pressCard(d: Desk, linked: Linked, id: string, what: 'start' | 'later' | 'pick', n: number, messageIn: MessageIn): Promise<void> {
  const { account } = linked
  const open = await inOrg(d, 'press', async (tx) => {
    const m = await messageIn(tx, d, id)
    const content = m?.kind === 'card' ? (m.content as unknown as Card | null) : null
    const c = m?.conversationId ? await readConversation(tx, { id: m.conversationId }) : null
    const h = c?.homeId ? await readHome(tx, c.homeId) : null
    if (!m || !content || !h || (what === 'pick' && content.card.options[n] === undefined)) return endIn(tx, d, 'unknown_button').then(() => null)
    const asked = what === 'start' ? 'start' : 'answer'
    if (!(await maySteer(tx, d, linked, h, asked))) return null
    const isAgain = content.pressed?.event === d.row.id
    const isPressed = content.pressed && !isAgain && nowOf(d).getTime() - Date.parse(content.pressed.at) < PRESSED_MS
    if (content.card.done || isPressed) return endIn(tx, d, 'over').then(() => null)
    const by = await nameOfPerson(tx, linked)
    const why = (await limitOf(tx, d, account.userId, h, asked)) ?? (h.now?.isPaused ? 'paused' : null)
    if (why) {
      await sayHourly(tx, d, why, why === 'paused' ? HOME_WORDS.is_paused(h.name) : WORDS.limits)
      return endIn(tx, d, 'refused').then(() => null)
    }
    if (!isAgain) await changeCard(tx, d, m, { ...content, pressed: { by, at: nowOf(d).toISOString(), event: d.row.id } })
    return { m, content, h, by }
  })
  if (!open) return
  const { m, content, h, by } = open
  let answer: WorkstreamAnswer | null = null
  try {
    answer = await callWorkstream(d.env, d.orgId, h.workspaceId, {
      do: 'card', projectId: h.projectId, key: d.row.id, person: { id: account.userId, name: by }, door: d.env.kinds.get(d.program.kind)!.door, cardId: content.card.id, press: what === 'pick' ? 'choose' : what === 'start' ? 'start' : 'dismiss', ...(what === 'pick' ? { option: n } : {}),
    }, { actingFor: { userId: account.userId }, wake: true })
  } catch (error) {
    d.env.logger.warn('A press did not reach its workspace', { event: 'cowork_chat.card_failed', org_id: d.orgId, workspace_id: h.workspaceId, reason: error instanceof Error ? error.name : 'unknown' })
  }
  await inOrg(d, 'pressed', async (tx) => {
    const { pressed: _pressed, problem: _problem, ...rest } = (await readMessage(tx, { id: m.id }, { lock: true }))!.content as unknown as Card
    if (answer?.ok) {
      await changeCard(tx, d, m, { ...rest, by, card: { ...rest.card, done: what === 'pick' ? { chose: content.card.options[n]! } : what === 'start' ? 'started' : 'dismissed' } })
      if (!('again' in answer)) await record(tx, d, account.userId, h, 'card')
      return endIn(tx, d, 'card')
    }
    // somebody was first: the news of the workspace says who, when it is not there already
    const isOver = answer?.ok === false && answer.code === 'over'
    await changeCard(tx, d, m, { ...rest, ...(rest.card.done || isOver ? {} : { problem: answer?.code === 'paused' ? HOME_WORDS.is_paused(h.name) : HOME_WORDS.not_heard }) })
    return endIn(tx, d, isOver ? 'over' : 'refused')
  })
}

/** A press that never got through: the button is there again. */
export async function releaseCard(tx: OrgTx, d: Desk, m: MessageRow): Promise<void> {
  const content = m.content as unknown as Card | null
  if (content?.pressed?.event !== d.row.id) return
  const { pressed: _pressed, ...rest } = content
  await changeCard(tx, d, m, { ...rest, problem: HOME_WORDS.not_heard })
}
