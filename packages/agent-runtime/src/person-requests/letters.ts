/**
 * Where letters stand in what comes in: in the answer of a system that an agent reads, and in what a run begins with. Of each letter what its sender has
 * written now, when, and who that is. What stood in the mails before it (`older`) is no part of it. Pure.
 */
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
export const isLetter = (fields: Fields): boolean =>
  wordsOf(fields) !== null && !isOurs(fields) && (Object.hasOwn(fields, 'sender') || textOf(fields.from) !== null || fields.isFromCustomer === true || fields.isIncoming === true || fields.isOurs === false)

/** Every group of fields with the same one of `raw`, in which nothing is hidden. */
function* groupsIn(shown: Json, raw: Json | undefined, depth = DEEPEST): Generator<{ shown: Fields; raw: Fields }> {
  if (shown === null || typeof shown !== 'object' || depth === 0) return
  if (Array.isArray(shown)) {
    for (const [index, one] of shown.entries()) yield* groupsIn(one, Array.isArray(raw) ? raw[index] : undefined, depth - 1)
    return
  }
  yield { shown, raw: isFields(raw) ? raw : {} }
  for (const [key, one] of Object.entries(shown)) if (!NOT_NEW.has(key)) yield* groupsIn(one, isFields(raw) ? raw[key] : undefined, depth - 1)
}

function* upTo(letters: Iterable<Letter>): Generator<Letter> {
  let [count, left] = [0, MOST_READ]
  for (const one of letters) {
    if (++count > MOST_LETTERS || left <= 0) return
    left -= one.text.length
    yield one
  }
}

/** The letters in the answer of a ready connection, which says of each who has written it. What the company has written itself is none of them. */
export const lettersOfAnswer = (shown: Json, raw: Json = shown): Letter[] => [...upTo((function* () {
  for (const { shown: fields, raw: true_ } of groupsIn(shown, raw)) {
    if (!isLetter(fields)) continue
    const contact = addressIn(fields.from)
    yield {
      text: titled(textOf(fields.subject), wordsOf(fields)!), at: timeIn(fields), by: 'email', sender: (addressIn(true_.from) ?? textOf(true_.person) ?? textOf(true_.from))?.toLowerCase() ?? null,
      name: nameIn(fields, ['fromName', 'personName', ...(contact === null ? ['from'] : [])]), contact,
    }
  }
})())]

const SENDERS = /^(?:from|sender|absender|von|reply_?to)$/iu
/** Without a field for the sender, the only address there is theirs. Of two nobody knows which. */
const senderIn = (fields: Fields): Json | undefined => {
  const all = Object.entries(fields).filter(([key, one]) => !/^(?:to|cc|bcc|an|recipients?|empf)/iu.test(key) && addressIn(one) !== null)
  return (all.find(([key]) => SENDERS.test(key)) ?? (all.length === 1 ? all[0] : undefined))?.[1]
}
/** What a run begins with: the fields of a mail as its package calls them, a form of a page, a message of another system. So every text counts. */
export const lettersOfInput = (shown: JsonObject, raw: JsonObject = shown, at: Date | null = null): Letter[] => [...upTo((function* () {
  for (const { shown: fields, raw: true_ } of groupsIn(shown, raw)) {
    // a word, a number or an address asks nothing
    const texts = Object.entries(fields).flatMap(([key, one]) => (!NOT_NEW.has(key) && typeof one === 'string' && /\S\s+\S/u.test(one) && !(/^(?:subject|title|betreff)$/iu.test(key) && ANSWERS.test(one)) ? [one] : []))
    if (texts.length === 0) continue
    const sender = senderIn(true_)
    const contact = addressIn(senderIn(fields))
    yield {
      text: texts.join('\n\n'), at: timeIn(fields) ?? at, by: addressIn(sender) === null ? 'page' : 'email', sender: addressIn(sender)?.toLowerCase() ?? null,
      name: nameIn(fields, ['fromName', 'from_name', 'name', 'customerName', 'customer_name', 'kunde']), contact,
    }
  }
})())]

/** Every text in what an agent gets to work on, without the letters before. */
export function textsIn(value: Json): string[] {
  const texts: string[] = []
  if (typeof value === 'string') return [value]
  for (const { shown } of groupsIn(Array.isArray(value) ? { all: value } : value, undefined, DEEPEST + 2)) for (const [key, one] of Object.entries(shown)) if (!NOT_NEW.has(key)) texts.push(...(typeof one === 'string' ? [one] : Array.isArray(one) ? one.filter((each) => typeof each === 'string') : []))
  return texts
}
