/**
 * Where letters stand in what comes in: in the answer of a system that an agent reads, and in what a run begins with. Of each letter what its sender has
 * written now, when, and who that is. What stood in the mails before it (`older`) is no part of it. Pure.
 */
import { asWritten, writerOf } from '@nexgile/agent-spec/no-reply'
import type { Json, JsonObject } from '../contracts/index.ts'

export interface Letter {
  /** As the area lets it be read: what it hides is a sign. */
  text: string
  /** When it came. Null: nobody says. */
  at: Date | null
  by: 'email' | 'page'
  /** Who has sent it, as the system knows them, also where the area hides it. Only to know whether two letters are of the same person. Null: nobody says. */
  sender: string | null
  name: string | null
  /** An address to which an answer can go. Null: there is none, or the area hides it. */
  contact: string | null
  /** In the same conversation stands a later letter of ours. */
  isAnswered?: true
  /** It came as a file (`../letter-files`): its number, and who has sent the mail with it, who can be somebody else than `sender`. Left out: it is what the mail or the form itself says. */
  file?: { id: string; cameFrom: string | null }
  /** The day that stands in its head, such as `2027-01-02`. Left out: nobody has looked, or none does. */
  day?: string
}

/** Where a system keeps the words of a letter. In `older` stand those of the letters before. */
/** Of these, the first one that has words: a system that nobody has written a connection for calls it as it likes. */
const WORDS = ['text', 'body', 'content', 'message', 'description'] as const
const wordsOf = (fields: Fields): string | null => WORDS.map((key) => textOf(fields[key])).find((text) => text !== null) ?? null
const NOT_NEW = new Set(['older', 'head', 'history', 'quoted', 'previous', 'thread'])
const DEEPEST = 6
/** An answer with more letters than this is a list, and nobody has written one letter after the other into it today. */
const MOST_LETTERS = 300
const MOST_READ = 200_000

type Fields = JsonObject
const isFields = (one: Json | undefined): one is Fields => one !== null && typeof one === 'object' && !Array.isArray(one)
const textOf = (one: Json | undefined): string | null => (typeof one === 'string' && one.trim() !== '' ? one.trim() : null)
const ADDRESS = /^[^\s@<>[\]"]{1,64}@[^\s@<>[\]"]+\.[^\s@<>[\]"]{2,}$/u
const addressIn = (one: Json | undefined): string | null => {
  const text = textOf(one)
  if (text === null) return null
  const inside = /<([^<>]+)>\s*$/u.exec(text)?.[1] ?? text
  return ADDRESS.test(inside) ? inside : null
}
const timeIn = (fields: Fields): Date | null => {
  for (const key of ['at', 'sentAt', 'writtenAt', 'receivedAt', 'createdAt', 'date']) {
    const text = textOf(fields[key])
    const at = text !== null && /^\d{4}-\d{2}-\d{2}T/u.test(text) ? Date.parse(text) : NaN
    if (!Number.isNaN(at)) return new Date(at)
  }
  return null
}
/** The title of an answer is the one of the letter before. */
const ANSWERS = /^\s*(?:re|aw|antw|antwort|sv|fwd?|wg|r|tr|rv|i|res|enc|odp|pd)\s*:/iu
const titled = (subject: string | null, text: string): string => (subject === null || ANSWERS.test(subject) ? text : `${subject}\n\n${text}`)

/** A name is only one that somebody can write to: a number of an account says nothing to a person. */
const nameIn = (fields: Fields, keys: readonly string[]): string | null => {
  for (const key of keys) {
    const text = textOf(fields[key])
    if (text !== null && text.length <= 100 && /\p{L}/u.test(text) && !/[@[\]{}]/u.test(text)) return text
  }
  return null
}

/** What the company or a program has written is no letter of a person. */
export const isOurs = ({ isOurs: ours, isFromCustomer, isIncoming, isAutomatic, labels }: Fields): boolean => ours === true || isAutomatic === true || isFromCustomer === false || isIncoming === false || (Array.isArray(labels) && labels.includes('SENT'))
const isSent = (fields: Fields): boolean => Object.hasOwn(fields, 'sender') || textOf(fields.from) !== null || fields.isFromCustomer === true || fields.isIncoming === true || fields.isOurs === false
export const isLetter = (fields: Fields): boolean => wordsOf(fields) !== null && !isOurs(fields) && isSent(fields)

/** What stands beside a letter in the same list: who has written there, and what we have sent. Read once for the whole list and only when somebody asks: a list can have thousands. */
type Among = () => { senders: ReadonlySet<string | null>; ours: ReadonlyArray<{ at: Date | null; to: string }> }
const NOTHING: Among = () => ({ senders: new Set(), ours: [] })
function amongOf(list: readonly Json[]): Among {
  let read: ReturnType<Among> | null = null
  return () => {
    if (read !== null) return read
    const all = list.filter(isFields).map((one) => asWritten(one, 1))
    return read = {
      senders: new Set(all.filter(isLetter).map(senderOf)),
      ours: all.filter((one) => isOurs(one) && one.isAutomatic !== true && wordsOf(one) !== null).map((one) => ({ at: timeIn(one), to: JSON.stringify([one.to, one.cc]).toLowerCase() })),
    }
  }
}

/** Every group of fields with the same one of `raw`, in which nothing is hidden, with those around it, and with the whole list in which it stands. */
function* groupsIn(shown: Json, raw: Json | undefined, depth = DEEPEST, around: readonly Fields[] = [], among: Among = NOTHING): Generator<{ shown: Fields; raw: Fields; around: readonly Fields[]; among: Among }> {
  if (shown === null || typeof shown !== 'object' || depth === 0) return
  if (Array.isArray(shown)) {
    const all = amongOf(shown)
    for (const [index, one] of shown.entries()) yield* groupsIn(one, Array.isArray(raw) ? raw[index] : undefined, depth - 1, around, all)
    return
  }
  const inside = isFields(raw) ? raw : {}
  const letter = theirOwn(shown, inside)
  yield { ...letter, around, among }
  for (const [key, one] of Object.entries(shown)) if (!NOT_NEW.has(key)) yield* groupsIn(one, inside[key], depth - 1, [...around, letter.raw])
}
/** What a form has passed on is the letter of whoever has filled it in, and no mail of a program. Where the area hides the address, nobody reads it here either. */
function theirOwn(shown: Fields, raw: Fields): { shown: Fields; raw: Fields } {
  if (writerOf(raw) === null) return { shown, raw }
  return { shown: writerOf(shown) === null ? { ...shown, isAutomatic: false, fromName: null } : asWritten(shown, 1), raw: asWritten(raw, 1) }
}

const senderOf = ({ from, person }: Fields): string | null => (addressIn(from) ?? textOf(person) ?? textOf(from))?.toLowerCase() ?? null
/** Whether we have answered since. In a list of letters of many people only a letter to this one counts. */
function isAnsweredIn(among: Among, fields: Fields): boolean {
  const at = timeIn(fields)
  if (at === null) return false
  const [sender, { senders, ours }] = [senderOf(fields), among()]
  return ours.some((one) => (one.at ?? at) > at && (senders.size === 1 || (sender !== null && one.to.includes(sender))))
}

function* upTo<One extends Pick<Letter, 'text'>>(letters: Iterable<One>): Generator<One> {
  let [count, left] = [0, MOST_READ]
  for (const one of letters) {
    if (++count > MOST_LETTERS || left <= 0) return
    left -= one.text.length
    yield one
  }
}

/** What a group of fields can be called by: a number, an id, an address. In small letters, and never a text or a day. */
const MOST_NAMES = 40
const namesIn = (groups: readonly Fields[]): string[] => groups.flatMap((fields) => Object.values(fields).flatMap((one) => {
  if (typeof one === 'number') return [String(one)]
  const text = textOf(one)
  return text === null || text.length > 200 || /\s/u.test(text) || /^\d{4}-\d{2}-\d{2}(?:T|$)/u.test(text) ? [] : [text.toLowerCase()]
})).slice(0, MOST_NAMES)

export interface NamedLetter extends Letter {
  /** By what something else can name it, such as the number of its ticket. */
  names: string[]
}
/** Also what only a look at who has written it needs. Nothing of that is kept or shown. */
export interface WholeLetter extends NamedLetter {
  /** As the head of a mail calls its sender: "Anna Miller" of "Anna Miller <anna@hill.test>". Null: it says an address alone. */
  called: string | null
  /** Its text with what the area hides, to find a number in it again. */
  rawText: string
}
function calledIn(fields: Fields): string | null {
  const text = textOf(fields.from) ?? ''
  const end = text.lastIndexOf('<')
  const name = end > 0 && end <= 200 ? text.slice(0, end).replaceAll('"', ' ').trim() : ''
  return /\p{L}/u.test(name) && !/[@<>]/u.test(name) ? name : null
}
const named = ({ called: _called, rawText: _raw, ...letter }: WholeLetter): NamedLetter => letter
const withoutNames = ({ names: _, ...letter }: NamedLetter): Letter => letter

export const wholeLettersOfAnswer = (shown: Json, raw: Json = shown): WholeLetter[] => [...upTo<WholeLetter>((function* () {
  for (const { shown: fields, raw: true_, around, among } of groupsIn(shown, raw)) {
    if (!isLetter(fields)) continue
    const contact = addressIn(fields.from)
    yield {
      text: titled(textOf(fields.subject), wordsOf(fields)!), at: timeIn(fields), by: 'email', sender: senderOf(true_),
      name: nameIn(fields, ['fromName', 'personName', ...(contact === null ? ['from'] : [])]), contact, ...(isAnsweredIn(among, fields) && { isAnswered: true as const }), names: namesIn([true_, ...around]),
      called: calledIn(true_), rawText: titled(textOf(true_.subject), wordsOf(true_) ?? ''),
    }
  }
})())]
export const namedLettersOfAnswer = (shown: Json, raw: Json = shown): NamedLetter[] => wholeLettersOfAnswer(shown, raw).map(named)
/** The letters in the answer of a ready connection, which says of each who has written it. What the company has written itself is none of them. */
export const lettersOfAnswer = (shown: Json, raw: Json = shown): Letter[] => namedLettersOfAnswer(shown, raw).map(withoutNames)

const SENDERS = /^(?:from|sender|absender|von|reply_?to)$/iu
/** Without a field for the sender, the only address there is theirs. Of two nobody knows which. */
const senderIn = (fields: Fields): Json | undefined => {
  const all = Object.entries(fields).filter(([key, one]) => !/^(?:to|cc|bcc|an|recipients?|empf)/iu.test(key) && addressIn(one) !== null)
  return (all.find(([key]) => SENDERS.test(key)) ?? (all.length === 1 ? all[0] : undefined))?.[1]
}
/** A word, a number or an address asks nothing. */
const wordsOfInput = (fields: Fields): string[] => Object.entries(fields).flatMap(([key, one]) => (!NOT_NEW.has(key) && typeof one === 'string' && /\S\s+\S/u.test(one) && !(/^(?:subject|title|betreff)$/iu.test(key) && ANSWERS.test(one)) ? [one] : []))
const NAMES = ['fromName', 'from_name', 'name', 'customerName', 'customer_name', 'kunde'] as const
/** What a run begins with: the fields of a mail as its package calls them, a form of a page, a message of another system. So every text counts. */
export const wholeLettersOfInput = (shown: JsonObject, raw: JsonObject = shown, at: Date | null = null): WholeLetter[] => [...upTo<WholeLetter>((function* () {
  for (const { shown: fields, raw: true_, around } of groupsIn(shown, raw)) {
    const texts = wordsOfInput(fields)
    if (texts.length === 0) continue
    const sender = senderIn(true_)
    const contact = addressIn(senderIn(fields))
    yield {
      text: texts.join('\n\n'), at: timeIn(fields) ?? at, by: addressIn(sender) === null ? 'page' : 'email', sender: addressIn(sender)?.toLowerCase() ?? null,
      name: nameIn(fields, NAMES), contact, names: namesIn([true_, ...around]), called: calledIn(true_), rawText: wordsOfInput(true_).join('\n\n'),
    }
  }
})())]
export const namedLettersOfInput = (shown: JsonObject, raw: JsonObject = shown, at: Date | null = null): NamedLetter[] => wholeLettersOfInput(shown, raw, at).map(named)
export const lettersOfInput = (shown: JsonObject, raw: JsonObject = shown, at: Date | null = null): Letter[] => namedLettersOfInput(shown, raw, at).map(withoutNames)

const holds = (value: Json | undefined, file: string, depth = DEEPEST): boolean =>
  typeof value === 'string' ? value === file : typeof value === 'object' && value !== null && depth > 0 && Object.values(value).some((one) => holds(one, file, depth - 1))
type Came = NamedLetter
/**
 * The mail or the ticket of an answer with which this file came, without its words: "see attached" can be all that stands there, or nothing. Null: nobody
 * has sent it, as what lies in a folder of a system, or the company has.
 */
export function cameInAnswer(shown: Json, raw: Json, file: string): Came | null {
  const around = [...groupsIn(shown, raw)].filter((one) => holds(one.shown, file))
  // the innermost one is the letter to which it belongs
  const of = around.findLast(({ shown: fields }) => isOurs(fields) || isSent(fields))
  if (of === undefined || isOurs(of.shown)) return null
  const { shown: fields, raw: true_ } = of
  const contact = addressIn(fields.from)
  return {
    text: titled(textOf(fields.subject), wordsOf(fields) ?? ''), at: timeIn(fields), by: 'email', sender: senderOf(true_), name: nameIn(fields, ['fromName', 'personName', ...(contact === null ? ['from'] : [])]), contact,
    ...(isAnsweredIn(of.among, fields) && { isAnswered: true as const }), names: namesIn([true_, ...of.around]),
  }
}
/** The same for a file with which a run began. Everybody who hands one in there is somebody outside, or has got it from them. */
export function cameInInput(shown: JsonObject, raw: JsonObject, file: string, at: Date): Came {
  const around = [...groupsIn(shown, raw)].filter((one) => holds(one.shown, file))
  const of = around.findLast((one) => senderIn(one.raw) !== undefined) ?? around.at(-1) ?? { shown, raw, around: [] }
  const sender = addressIn(senderIn(of.raw))
  return { text: '', at: timeIn(of.shown) ?? at, by: sender === null ? 'page' : 'email', sender: sender?.toLowerCase() ?? null, name: nameIn(of.shown, NAMES), contact: addressIn(senderIn(of.shown)), names: namesIn([of.raw, ...of.around]) }
}

/** What stands beside the words of a letter, for whoever looks for what came with it. */
export interface LetterFields {
  /** What its sender has written now, with its title. */
  text: string
  at: Date | null
  fields: JsonObject
  /** The group of fields in which it stands, from the outside in. */
  around: readonly JsonObject[]
  /** In the same conversation stands a later letter of ours. */
  isAnswered: boolean
}
/** `isInput`: what a run begins with, where every text counts. */
export const fieldsOfLetters = (value: Json, isInput: boolean): LetterFields[] => [...upTo<LetterFields>((function* () {
  for (const { shown: fields, around, among } of groupsIn(value, value)) {
    const texts = isInput ? wordsOfInput(fields) : isLetter(fields) ? [titled(textOf(fields.subject), wordsOf(fields)!)] : []
    if (texts.length > 0) yield { text: texts.join('\n\n'), at: timeIn(fields), fields, around, isAnswered: isAnsweredIn(among, fields) }
  }
})())]

/** Every text in what an agent gets to work on, without the letters before. */
export function textsIn(value: Json): string[] {
  const texts: string[] = []
  if (typeof value === 'string') return [value]
  for (const { shown } of groupsIn(Array.isArray(value) ? { all: value } : value, undefined, DEEPEST + 2)) for (const [key, one] of Object.entries(shown)) if (!NOT_NEW.has(key)) texts.push(...(typeof one === 'string' ? [one] : Array.isArray(one) ? one.filter((each) => typeof each === 'string') : []))
  return texts
}
