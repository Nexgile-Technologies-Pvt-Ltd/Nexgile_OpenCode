/**
 * The form on the website sends what Anna has typed from `noreply@shop.test`, and her address stands in the text. Whoever answers the mail writes to a mailbox
 * that nobody opens, and nothing comes back (#2215, docs/agents/nobody-reads-it.md). Pure: what it knows is what stands in the address and in the mail.
 */
import { startOf } from '../cut/index.ts'
import { addressesInText, partyOf } from '../mail-addresses/index.ts'
import { splitMail } from '../mail-text/index.ts'
import { addressesIn, ANSWERS_TO, AUTOMATIC, fieldsOfMail, FROM, isFields, NAME, nameOf, SUBJECT, TEXT, TO, type Fields, under, WAITS } from './fields.ts'
import { passedOn } from '../passed-on/index.ts'
import { LABELLED, NAMED, NOBODY_THERE, ONLY_IF, SAYS_SO } from './words.ts'

/** What is looked at of one mail. */
const MOST_READ = 20_000
const MOST_BEHIND = 3
const DEEPEST = 8

/** Whether nobody opens this mailbox, as its name says: `no-reply@`, `shop_noreply+4711@`, `bitte-nicht-antworten@`, `reply@noreply.shop.test`. */
export function takesNoMail(address: string): boolean {
  const at = address.lastIndexOf('@')
  if (at <= 0) return false
  const name = address.slice(0, at).replace(/\+.*$/u, '')
  return isNobody(name) || address.slice(at + 1).split('.').slice(0, -2).some(isNobody)
}
/** One or several of its words that stand beside each other are such a name. "norbert.reply" and "snoreply" are none. */
function isNobody(name: string): boolean {
  const words = name.normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/gu, 'l').toLowerCase().split(/[^\p{L}\p{N}]+/u).map((word) => word.replace(/^\d+(?=\p{L})|(?<=\p{L})\d+$/gu, '')).filter((word) => word !== '').slice(0, 12)
  return words.some((_, from) => {
    let joined = ''
    return words.slice(from, from + 5).some((word) => NOBODY_THERE.has((joined += word)))
  })
}

/** The sentence in which a mail says that nobody reads an answer to it. Null: it says nothing of the kind, also where an older mail below it does. */
export function saysNoReply(text: string): string | null {
  const own = startOf(splitMail(startOf(text, MOST_READ)).text, MOST_READ)
  for (const line of own.split(/\n+/u)) {
    for (const sentence of line.match(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]*/gu) ?? []) {
      if (!ONLY_IF.test(sentence) && SAYS_SO.some((one) => one.test(sentence))) return sentence.trim()
    }
  }
  return null
}

/** A mail as a system gives it or as a run begins with it, and who has to read the answer to it. */
export interface AnswerTo {
  /** The address from which it came. */
  from: string
  /** Who has really written it, each in small letters, the most likely first. Empty: nobody knows. */
  behind: string[]
  /** The one who is waiting is somebody else than the one whose program has sent it, and nobody has to guess who: it is their letter. */
  isTheirs: boolean
  /** What they are called, as the form says it. */
  name: string | null
  /** The sentence that says so. Null: the name of the address does, or the mail wants its answer somewhere else. */
  says: string | null
}

/**
 * Whether an answer to the address in `from` of this mail reaches nobody, and who wants it instead. Null: it is an ordinary mail, or none at all. With a field for
 * the answers (`Reply-To`) the mail says it itself. Otherwise the address stands in the form that it has passed on, beside its label.
 */
export function answerTo(mail: unknown): AnswerTo | null {
  if (!isFields(mail)) return null
  const senders = under(mail, FROM)
  const [from, ...others] = senders.length > 0 ? senders : under(mail, WAITS).filter(takesNoMail)
  if (from === undefined || others.length > 0) return null
  const text = startOf(Object.entries(mail).flatMap(([name, one]) => (TEXT.has(nameOf(name)) && typeof one === 'string' ? [one] : [])).join('\n\n'), MOST_READ)
  const wanted = under(mail, ANSWERS_TO).filter((one) => one !== from && !takesNoMail(one))
  const to = under(mail, TO)
  const isNobodys = takesNoMail(from)
  // the website writes from the domain of the company to the company, and names in the head who is waiting
  const isOwnProgram = wanted.length > 0 && to.some((one) => partyOf(one) === partyOf(from)) && wanted.every((one) => partyOf(one) !== partyOf(from))
  const says = isNobodys || isOwnProgram ? null : saysNoReply(text)
  if (!isNobodys && !isOwnProgram && says === null) return null
  const isOther = (one: string): boolean => partyOf(one) !== partyOf(from)
  // a newsletter wants its answers at the same company
  if (wanted.length > 0) return { from, behind: wanted.slice(0, MOST_BEHIND), isTheirs: says === null && wanted.length === 1 && isOther(wanted[0]!), name: wanted.length === 1 ? nameIn(text, wanted[0]!) : null, says }
  // what an ordinary mailbox writes names addresses of itself, and not of somebody who waits
  if (!isNobodys) return { from, behind: [], isTheirs: false, name: null, says }
  const own = splitMail(text).text
  const mayBe = (one: string): boolean => !takesNoMail(one) && !to.includes(one)
  const labelled = [...new Set([...own.matchAll(LABELLED)].flatMap(([, value = '']) => addressesInText(value)))].filter(mayBe)
  // the address of the company stands below each of its mails. Only where no other one does, somebody of the company can have filled it in
  const all = [labelled.filter(isOther), labelled, addressesInText(own).filter((one) => mayBe(one) && isOther(one))].find((some) => some.length > 0) ?? []
  const isTheirs = all.length === 1 && labelled.includes(all[0]!) && isOther(all[0]!)
  return { from, behind: all.slice(0, MOST_BEHIND), isTheirs, name: isTheirs ? nameIn(own, all[0]!) : null, says }
}

/** What stands beside "Name:". An address, a number and a whole sentence are no name. */
function nameIn(text: string, address: string): string | null {
  for (const [, value = ''] of splitMail(text).text.matchAll(NAMED)) {
    const name = value.replace(/<[^<>]*>|\([^()]*@[^()]*\)|[*_|]+/gu, ' ').replaceAll(address, ' ').replace(/\s+/gu, ' ').trim()
    if (/^\p{L}[\p{L}\p{M}.'’ -]{1,79}$/u.test(name) && name.split(' ').length <= 6) return name
  }
  return null
}

export interface AsWrittenOptions {
  depth?: number
  /** What becomes of the text that somebody has typed into a form. */
  ofText?: (text: string) => string
  /** Whether somebody with this address belongs to the company (`passedOn`). */
  isOurs?: (address: string) => boolean
  /** What the colleague has written above a letter that they have passed on stays in its text. `noted`: only when they have written something. Otherwise the letter is there as if they had never had it, also with its own subject. */
  isWhole?: boolean | 'noted'
}
/**
 * The same value with the real writer in the place of the address of the form, for every look at who has written something: in which language they write, how often
 * they have written, and whose letter it is. A letter that a form has passed on is the letter of a person, also when its head says that a program has sent it.
 * So is the one that a colleague has passed on. When it was sent says `passedOn`. What nobody can be sure of stays as it is. Nothing changed: the very
 * same value.
 */
export function asWritten<T>(value: T, { depth = DEEPEST, ofText, isOurs, isWhole = false }: AsWrittenOptions = {}): T {
  if (typeof value !== 'object' || value === null || depth === 0) return value
  const inside = <One>(one: One): One => asWritten(one, { depth: depth - 1, isWhole, ...(ofText && { ofText }), ...(isOurs && { isOurs }) })
  if (Array.isArray(value)) {
    const all = value.map(inside)
    return all.some((one, at) => one !== value[at]) ? (all as T) : value
  }
  const passed = answerTo(value)
  const letter = passed === null ? passedOn(value, isOurs) : null
  const isAlone = isWhole === 'noted' && letter?.note === ''
  const writer = passed?.isTheirs ? { instead: passed.from, address: passed.behind[0]!, name: passed.name } : letter && { instead: letter.by, address: letter.from, name: letter.name }
  const fields = Object.entries(value as Fields).map(([name, one]): [string, unknown] => {
    if (writer === null) return [name, inside(one)]
    const called = nameOf(name)
    if (TEXT.has(called) && typeof one === 'string' && (letter || ofText)) return [name, letter ? (isWhole === true || (isWhole === 'noted' && !isAlone) ? one : letter.text) : ofText!(one)]
    if (isAlone && SUBJECT.has(called) && typeof one === 'string') return [name, letter!.subject ?? one]
    if ((FROM.has(called) || WAITS.has(called)) && addressesIn(one).includes(writer.instead)) return [name, typeof one === 'string' ? writer.address : { address: writer.address }]
    if (AUTOMATIC.has(called) && letter === null) return [name, false]
    if (NAME.has(called)) return [name, writer.name]
    return [name, inside(one)]
  })
  return fields.some(([name, one]) => one !== (value as Fields)[name]) ? (Object.fromEntries(fields) as T) : value
}

/** What somebody has typed into a form, without the names of its fields: those are in the language of the company. */
export const typedIn = (text: string): string =>
  startOf(text, MOST_READ).split('\n').map((line) => line.replace(/^[\s|*_#>-]*\p{L}[^:|?!.\n]{0,60}[:|][\s|*_]*/u, '')).filter((line) => /\p{L}\p{M}*\s+\S/u.test(line)).join('\n')

/** The address alone, for a list of senders. */
export const writerOf = (mail: unknown, isOurs?: (address: string) => boolean): string | null => {
  const passed = answerTo(mail)
  return passed === null ? (passedOn(mail, isOurs)?.from ?? null) : passed.isTheirs ? passed.behind[0]! : null
}
