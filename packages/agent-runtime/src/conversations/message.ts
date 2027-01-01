/** What a message has to be before an agent gets it: neither empty nor too long, and through the content checks of the area. The same for an employee and for whoever tries a draft. */
import { harmDesk, type HarmDesk } from '../content-checks/harm/desk.ts'
import { saysToWriter } from '../content-checks/judged/words.ts'
import { type ContentNote, saysSomething } from '../content-checks/note.ts'
import type { ContentChecks, HarmFinding, JsonObject } from '../contracts/index.ts'
import type { OpenSheet } from '../sheets/types.ts'
import type { SaidBefore, SaidFile, SaidText } from './texts.ts'
import { refused } from './talking.ts'
import { MOST_CHARACTERS, type TalkRefused } from './types.ts'

/** A message that may go in, with the signs of what the area hides. */
export interface CheckedMessage {
  text: string
  files: SaidFile[]
  before: SaidBefore[]
  sheet?: OpenSheet
  note: ContentNote | null
  /** The area hides something of it. */
  hides: boolean
}
/** One that may not. `harms`: because it can hurt somebody (SAF-4), and the sentence is that of the area. */
export interface HeldMessage {
  hides: boolean
  harms: HarmFinding[]
  refusal: TalkRefused
  /** What the rules of the area found in it. Null: it is not about them. */
  note: ContentNote | null
}

export interface MessageGiven {
  areaId: string
  caseId: string
  /** The digest of the release of the agent, whose own rules hold too. */
  release: string
  text: string
  files?: readonly SaidFile[]
  before?: readonly SaidBefore[]
  /** The words with which the person has filtered it are theirs too. */
  sheet?: OpenSheet
  /** Who shall answer it. Left out: it is no message, such as the name that somebody gives to a conversation. */
  agent?: string
}

/** Null: it is neither empty nor too long. */
export function wrongText(text: string, others: number): TalkRefused | null {
  if (text.length > MOST_CHARACTERS) return refused('too_long', `A message has at most ${MOST_CHARACTERS.toLocaleString('en')} characters, and this one has ${text.length.toLocaleString('en')}.`)
  // also characters that nobody sees
  if (others === 0 && !/[^\s\p{Cf}\p{Cc}]/u.test(text)) return refused('empty', 'The message is empty.')
  return null
}

/** In the place of messages of others that the rules of the area do not let in. */
const NOT_LET_IN = { by: 'The rules of this area', text: 'The messages before this one are left out here.' }

/** The names of files are words of the person too. What stands in a file is checked when the agent reads it. */
export async function checkMessage(
  { content, harm = harmDesk() }: { content: Pick<ContentChecks, 'check'>; harm?: HarmDesk | undefined }, given: MessageGiven, isAgain = false, hasHidden = false,
): Promise<CheckedMessage | HeldMessage> {
  const { areaId, caseId, release, text: said, files = [], before = [], sheet, agent } = given
  const whole = { text: said, files: files.map(({ name }) => name), before: before.map(({ by, at, text }) => ({ by, at, text })), ...(sheet?.view && { view: sheet.view }) }
  const { value, ...note } = await content.check({ areaId, caseId, release, place: 'input', value: files.length === 0 && before.length === 0 && !sheet?.view ? said : (whole as unknown as JsonObject), ...(agent !== undefined && { about: { agent } }) })
  const hides = hasHidden || note.found.length > 0
  const harms = (note.harms ?? []).filter(({ rule }) => rule === 'refuse')
  // what others wrote there is no reason to refuse the question of this person. Then the agent hears only that something is left out
  if (before.length > 0 && !isAgain && (note.verdict === 'refuse' || harms.length > 0)) return checkMessage({ content, harm }, { ...given, before: [{ ...NOT_LET_IN, at: before[0]!.at }] }, true, hides)
  const held = heldBy(harm, areaId, note, said)
  if (held) return { hides, harms, ...held, note }
  const { text, files: names, before: read, view }: typeof whole = typeof value === 'string' ? { text: value, files: [], before: [] } : (value as unknown as typeof whole)
  // where a message comes from is no word of anybody
  const known = read.map((one, index) => { const id = before[index]?.id; return id === undefined || read.length !== before.length ? one : { ...one, id } })
  return { text, files: files.map((file, index) => ({ ...file, name: names[index]! })), before: known, ...(sheet && { sheet: { ...sheet, ...(view && { view }) } }), hides, note: saysSomething(note) ? note : null }
}

/** Why the rules of the area do not let in what a person has written. Null: they do. */
export function heldBy(harm: HarmDesk, areaId: string, note: ContentNote, said: string): { refusal: TalkRefused } | null {
  const harms = (note.harms ?? []).filter(({ rule }) => rule === 'refuse')
  if (harms.length > 0) {
    const say = harm.answer(areaId, harms, said)
    return { refusal: { ...refused('content_refused', say), say } }
  }
  if (note.verdict !== 'refuse') return null
  const { refusedBy } = note
  // the rule and the sentence of theirs that it is about
  const broken = refusedBy ? null : saysToWriter(note, said)
  if (broken !== null) return { refusal: { ...refused('content_refused', broken), say: broken } }
  const refusal = refused('content_refused', refusedBy ? `The check "${refusedBy.name}" does not let this message in: ${refusedBy.reason}` : 'The rules of this area do not let this message in. It holds something that must not be written here.')
  return { refusal: { ...refusal, ...(refusedBy?.forPeople && { say: refusedBy.reason }) } }
}

/** As it goes into the conversation. */
export const saidOf = ({ text, files, before, sheet }: Pick<CheckedMessage, 'text' | 'files' | 'before' | 'sheet'>): SaidText => ({ text, ...(files.length > 0 && { files }), ...(before.length > 0 && { before }), ...(sheet && { sheet }) })

/** The agent takes so many messages in one conversation and no more. */
export const tooMany = (most: number): TalkRefused => refused('too_many_messages', `A conversation with this agent has at most ${most === 1 ? 'one message' : `${most} messages`}. Begin a new one.`)
