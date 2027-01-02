/**
 * USE-4 (#2468): a message to the bot that asks for a number of the organisation (docs/cloud/chat-programs.md). It is answered at once, without a workspace: here it is only seen as one,
 * and written down; work.ts answers it. Everything that somebody can press below an answer is here too.
 *
 * What somebody did not ask is never answered: a message that does not name the bot, or stands in the conversation of a thread that works, goes its way as before.
 */
import type { OrgTx } from '@nexgile/db'
import { CHAT_DATA_LIMITS, DATA_NOTE_LIMITS, MAP_WRONG_LIMITS } from '@nexgile/platform-client'
import { askedInChat, couldAskOfThings, withoutTaskSign } from '@nexgile/shared/databases/asked-in-chat'
import { QUESTION_CHARS } from '@nexgile/shared/databases/asks-numbers'
import { readTypedNumber } from '@nexgile/shared/databases/typed-number'
import { memberAllows } from '../../../authz/policy.ts'
import { type ApiError, isApiError } from '../../../http/errors.ts'
import { spendTimeZone } from '../../../modules/usage/budgets.ts'
import { hasEnded, readThreadRow } from '../../threads/store.ts'
import { type Desk, endIn, inOrg, type Linked, nowOf, say, sayHourly } from '../desk.ts'
import { enqueueSend } from '../queue.ts'
import { changeMessage, type MessageRow, readMessage, wantMessage } from '../store.ts'
import { WORDS } from '../words.ts'
import { askedAlone, dataFull, lastDataIn } from './store.ts'
import { type DataContent, type DataNoteContent, DATA_WORDS, NO_SOURCE, NUMBER_FIELD, RIGHT_CHARS, RIGHT_FIELD } from './words.ts'
import { wantAlone } from './work.ts'

const MINUTE = 60_000
/** So long a message to the bot alone goes on with the last answer there. In a channel it stands in the same thread. */
const GOES_ON_MS = 60 * MINUTE
/** A button that is pressed again so soon asks nothing more. */
const PRESSED_MS = MINUTE
/** So many notes somebody writes below one answer. */
const NOTES_EACH = 10
const FORCED = /^(?:data|daten|datos|données|dati|dados)\s*[:：]/iu
const THANKS = /^(?:thanks|thank you|thx|great|ok(?:ay)?|perfect|nice|danke|super|gracias|merci|grazie|obrigad[oa])\b[^?？]{0,40}$/iu

export { withoutTaskSign }

/** The event is done when this says so: it was a question for a number, or words about the last answer that ask for nothing. */
export async function askedForNumber(tx: OrgTx, d: Desk, { account, who, conversation: c, room }: Linked, text: string): Promise<boolean> {
  const { event, program, env } = d
  // "Work on this message" of a menu has a title of its own
  if (event.isAside || event.files.length > 0 || event.title !== undefined || !env.data.isOn(d.orgId)) return false
  const isForced = FORCED.test(text)
  const thread = c?.threadId ? await readThreadRow(tx, c.threadId) : null
  // what is written below the work of a thread is for it. With the bot alone there is one conversation for everything, and what has ended does not go on with each question
  const isBusy = Boolean(c?.homeId) || (thread !== null && !thread.workspaceGone && (room !== null || !hasEnded(thread)))
  if (isBusy && !isForced) return false
  const places = [event.place.id, ...(room === null ? [`~${account.id}`] : [])]
  const before = await lastDataIn(tx, program.id, places, room === null ? new Date(d.row.writtenAt.getTime() - GOES_ON_MS) : null)
  const isBelowAnswer = before !== null && !isBusy
  if (isBelowAnswer && THANKS.test(text)) return endIn(tx, d, 'nothing').then(() => true)
  const person = { userId: account.userId, standing: who }
  const of = { isBelowAnswer, canOnlyAsk: !memberAllows(who, 'cowork.threads.start') }
  let question = askedInChat(text, of)
  if (question === null && text.length <= QUESTION_CHARS) question = askedInChat(text, { ...of, names: await env.data.namesFor(tx, person, 'numbers') })
  if (question === null && couldAskOfThings(text)) question = askedInChat(text, { ...of, things: await env.data.namesFor(tx, person, 'things') })
  if (question === null) return false
  if (!(await env.data.isReady(tx, person))) {
    // without a source for them it is a task like any other, as it was before there was a map. Who wrote "data:" meant no task
    if (!isForced) return false
    await say(tx, d, memberAllows(who, 'data.ask') ? NO_SOURCE : DATA_WORDS.no_right)
    return endIn(tx, d, 'data_no_source').then(() => true)
  }
  await wantData(tx, d, { account, room }, { question, of: null, follows: before?.id ?? null })
  return true
}

/** One more question of this person here, when a limit does not hold it back. */
async function wantData(tx: OrgTx, d: Desk, { account, room }: Pick<Linked, 'account' | 'room'>, { question, of, follows }: Pick<DataContent, 'question' | 'of' | 'follows'>): Promise<void> {
  const { program, event } = d
  const full = await dataFull(tx, { roomId: room?.id ?? null, personId: account.userId, at: nowOf(d) })
  if (full) {
    await sayHourly(tx, d, `data_${full}`, full === 'room' ? DATA_WORDS.room_full(CHAT_DATA_LIMITS.roomDay) : DATA_WORDS.person_full(CHAT_DATA_LIMITS.personDay))
    return endIn(tx, d, 'data_full')
  }
  const content: DataContent = { personId: account.userId, to: room === null ? 'me' : 'all', roomId: room?.id ?? null, question, of, follows, why: null, end: null }
  await wantMessage(tx, { programId: program.id, place: event.place.id, accountId: account.id, slot: `data:${d.row.id}`, kind: 'data', content: { ...content } }, nowOf(d))
  await enqueueSend(tx, { programId: program.id, place: event.place.id })
  return endIn(tx, d, 'data_asked')
}

// ── what somebody presses ──────────────────────────────────────────────────────────

const PRESSES = new Set(['dme', 'dw', 'dr', 'dx', 'dn', 'dt'])
export const isDataPress = (what: string): boolean => PRESSES.has(what)

/** Everybody who reads an answer can press what stands below it, each with their own rights. What comes of it is theirs: it is asked in their name. */
export async function pressedData(d: Desk, linked: Linked, what: string, id: string, which: string): Promise<void> {
  const { account, who, room } = linked
  const { env } = d
  await inOrg(d, 'data_press', async (tx) => {
    const m = await readMessage(tx, { id }, { lock: true })
    const isHere = m !== null && m.programId === d.program.id && (m.place === d.event.place.id || m.place === `~${account.id}`)
    if (!isHere || m.content === null || !env.data.isOn(d.orgId)) return endIn(tx, d, 'unknown_button')
    if (!memberAllows(who, 'data.ask')) {
      await sayHourly(tx, d, 'data_right', DATA_WORDS.no_right)
      return endIn(tx, d, 'not_allowed')
    }
    if (what === 'dn' || what === 'dt') return m.kind === 'data_note' ? (what === 'dn' ? written : called)(tx, d, linked, m, m.content as unknown as DataNoteContent) : endIn(tx, d, 'unknown_button')
    const content = m.kind === 'data' ? (m.content as unknown as DataContent) : null
    if (content === null) return endIn(tx, d, 'unknown_button')
    // it is being answered at this moment, or somebody was first
    if (content.end === null || content.end.what === 'chosen' || content.end.what === 'alone') return endIn(tx, d, 'over')
    switch (what) {
      case 'dme': {
        if (content.to !== 'all' || (await askedAlone(tx, { of: id, personId: account.userId, since: new Date(env.now() - PRESSED_MS) }))) return endIn(tx, d, 'over')
        if (await isFull(tx, d, null, account.userId)) return
        await wantAlone(tx, env, { ...m, content: { ...content, roomId: room?.id ?? content.roomId } }, { accountId: account.id, personId: account.userId, why: 'asked', slot: `data:${d.row.id}` })
        return endIn(tx, d, 'data_alone')
      }
      case 'dw': {
        const text = which.trim().slice(0, CHAT_DATA_LIMITS.optionChars)
        if (content.end.what !== 'shown' || text === '') return endIn(tx, d, 'unknown_button')
        await change(tx, d, m, { ...content, end: { what: 'chosen', by: account.name, text } })
        return wantData(tx, d, { account, room }, { question: text, of: null, follows: id })
      }
      case 'dr': {
        if (await isFull(tx, d, content.to === 'all' ? content.roomId : null, account.userId)) return
        const isOwn = content.personId === account.userId
        // somebody else's question is asked in the name of whoever presses, below it
        if (!isOwn) return wantData(tx, d, { account, room }, { question: content.question, of: content.question === null ? id : null, follows: content.follows })
        await change(tx, d, m, { ...content, end: null, round: (content.round ?? 0) + 1 })
        return endIn(tx, d, 'data_asked')
      }
      default: {
        if (content.end.what !== 'shown') return endIn(tx, d, 'unknown_button')
        const person = { userId: account.userId, standing: who }
        const { source, hasRows } = content
        const connection = source?.table ? (await env.data.sourcesFor(tx, person)).find((one) => one.id === source.id) : undefined
        const isLooked = await env.data.canCallWrong(tx, person, id)
        if (!connection && !isLooked) {
          // whoever reads along in a channel may ask less than it took: they hear it alone
          await say(tx, d, DATA_WORDS.no_look, { slot: `data_no_look:${id}:${account.id}`, place: `~${account.id}`, accountId: account.id })
          return endIn(tx, d, 'data_no_look')
        }
        const note: DataNoteContent = { of: id, ...(isLooked ? { isLooked } : {}), ...(hasRows ? { hasRows } : {}), ...(connection && source?.table ? { connectionId: connection.id, source: connection.name, table: source.table } : {}) }
        // the form that stands there already is the one to fill in, and after a note there is a new one
        for (let n = 0; n < NOTES_EACH; n++) {
          const slot = `data_note:${id}:${account.id}:${n}`
          const before = await readMessage(tx, { programId: d.program.id, place: m.place, slot })
          if (before?.content) break
          if (before) continue
          await wantMessage(tx, { programId: d.program.id, place: m.place, accountId: m.accountId, slot, kind: 'data_note', content: { ...note } }, nowOf(d))
          await enqueueSend(tx, { programId: d.program.id, place: m.place })
          break
        }
        return endIn(tx, d, 'data_note')
      }
    }
  })
}

const change = async (tx: OrgTx, d: Desk, m: Pick<MessageRow, 'id' | 'place'>, content: DataContent | DataNoteContent): Promise<void> => {
  await changeMessage(tx, m.id, { ...content }, nowOf(d))
  await enqueueSend(tx, { programId: d.program.id, place: m.place })
}

async function isFull(tx: OrgTx, d: Desk, roomId: string | null, personId: string): Promise<boolean> {
  const full = await dataFull(tx, { roomId, personId, at: nowOf(d) })
  if (!full) return false
  await sayHourly(tx, d, `data_${full}`, full === 'room' ? DATA_WORDS.room_full(CHAT_DATA_LIMITS.roomDay) : DATA_WORDS.person_full(CHAT_DATA_LIMITS.personDay))
  await endIn(tx, d, 'data_full')
  return true
}

/** What somebody has written in the form. */
const typed = (d: Desk, field: string): string => d.event.fields?.[field]?.trim() ?? ''
const notTaken = async (tx: OrgTx, d: Desk, m: MessageRow, content: DataNoteContent, problem: string): Promise<void> => {
  await change(tx, d, m, { ...content, problem })
  return endIn(tx, d, 'data_note_not')
}

/** "This is wrong": the agent looks why, as on every other page (DRF-5), with the rights of whoever pressed it. */
async function called(tx: OrgTx, d: Desk, { account, who }: Linked, m: MessageRow, content: DataNoteContent): Promise<void> {
  if (content.kept || content.told || !content.isLooked) return endIn(tx, d, 'over')
  const no = (problem: string): Promise<void> => notTaken(tx, d, m, content, problem)
  const [text, number] = [typed(d, RIGHT_FIELD), content.hasRows ? '' : typed(d, NUMBER_FIELD)]
  if (text === '' && number === '') return no(content.hasRows ? 'Say what is wrong.' : 'Say what is wrong, or write the right number.')
  if (text.length > MAP_WRONG_LIMITS.saidChars) return no(`Write it shorter: at most ${MAP_WRONG_LIMITS.saidChars} characters.`)
  // what the bot says is English, and its numbers are written like this too
  const right = number === '' ? null : readTypedNumber(number, ',')
  if (number !== '' && right === null) return no('Write the right number with digits alone, such as 1234.5.')
  let wrongId: string
  try {
    wrongId = await d.env.data.callWrong(tx, { userId: account.userId, standing: who }, { id: m.id, questionId: content.of, said: text, right, timeZone: await spendTimeZone(tx) })
  } catch (error) {
    if (!isApiError(error)) throw error
    return no(whyNotCalled(error))
  }
  const { problem: _, ...rest } = content
  const link = `${d.env.publicUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(d.program.orgSlug)}/map/quality?wrong=${wrongId}`
  await change(tx, d, m, { ...rest, told: { by: account.name, link } })
  return endIn(tx, d, 'data_called_wrong')
}
function whyNotCalled({ code, details }: ApiError): string {
  switch (code) {
    case 'not_found':
    case 'conflict': return DATA_WORDS.no_look
    case 'forbidden': return DATA_WORDS.no_right
    case 'validation_failed': return 'This cannot be sent as it is. Look at what you wrote once more.'
    case 'limit_reached': return (details as { limit?: string } | undefined)?.limit === 'company_wrong_answers_person'
      ? 'You have called so many answers wrong that nobody has looked at yet. Take one back in the app first.' : 'Too many answers wait for somebody to look at them. Say it again when some are decided.'
    default: return WORDS.failed
  }
}

/** Whoever knows a rule of the source: it becomes a note, as on the page Ask, with the rights of whoever wrote it. */
async function written(tx: OrgTx, d: Desk, { account, who }: Linked, m: MessageRow, content: DataNoteContent): Promise<void> {
  const { connectionId, table } = content
  if (content.kept || content.told || connectionId === undefined || !table) return endIn(tx, d, 'over')
  const no = (problem: string): Promise<void> => notTaken(tx, d, m, content, problem)
  const text = typed(d, RIGHT_FIELD)
  if (text === '') return no('Write a sentence first.')
  if (text.length > Math.min(RIGHT_CHARS, DATA_NOTE_LIMITS.noteChars)) return no(`Write it shorter: at most ${RIGHT_CHARS} characters.`)
  try {
    await d.env.data.addNote(tx, { userId: account.userId, standing: who }, { connectionId, about: { schema: table.schema, table: table.name }, note: text })
  } catch (error) {
    if (!isApiError(error)) throw error
    if (error.code === 'not_found' || error.code === 'validation_failed') return no('This table is not there any more, or you may not ask it now.')
    return no(error.code === 'limit_reached' ? 'This source has as many notes as it can have. Delete one in the app first.' : WORDS.failed)
  }
  const { problem: _, ...rest } = content
  await change(tx, d, m, { ...rest, kept: { by: account.name } })
  return endIn(tx, d, 'data_noted')
}
