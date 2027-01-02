/**
 * Letters that nobody has finished (docs/agents/unfinished-letters.md): a gap that nobody has filled in, an attachment that the text speaks of and that is
 * not there, what a model has said to us and not to whoever gets the letter, and what it has worked out wrongly. A program finds them, so it costs nothing,
 * and it is narrow on purpose: whoever is asked about an honest letter three times does not read the fourth.
 */
import { promisesConfirmed } from '../claims/confirmed.ts'
import { sentencesOf, type Stretch } from '../claims/sentences.ts'
import { type Granted, grantsIn } from '../grants/index.ts'
import { signIn } from '../only-a-sign/index.ts'
import type { WrittenHere } from '../claims/two-ways.ts'
import { type WorkedOut, wronglyWorkedOut } from './adds-up.ts'
import { asksAgain, lettersIn } from './asks-again.ts'
import { speaksOfAttachments } from './attachments.ts'
import { type Contact, contactsIn, type Given } from './contacts.ts'
import { formBeginsAt, FormsSaid, wrongFormIn } from './forms-of-you.ts'
import { gapsIn, isQuoted, withoutCode } from './gaps.ts'
import { salutationsIn } from './salutations.ts'
import { numberBeginsAt, readsOtherwise, TheirReading } from './read-otherwise.ts'
import { greetingOf, isGreeted, saysHuman, signedBy, standIn } from './signed.ts'
import { saidToUs } from './to-us.ts'
import { strayLettersIn } from '../written-in/letters.ts'

export { type WorkedOut } from './adds-up.ts'
export { asksAgain } from './asks-again.ts'
export { type Contact, contactBeginsAt, contactsIn, Given } from './contacts.ts'
export { salutationBeginsAt } from './salutations.ts'
export { signedBeginsAt } from './signed.ts'
export { type ActionWithTexts, type InputTexts, textsOfInput } from './fields.ts'

export const UNFINISHED_KINDS = ['gap', 'attachment', 'to_us', 'nowhere', 'salutation', 'sum', 'weekday', 'of_another', 'language', 'letters', 'promised', 'for_colleagues', 'known', 'signed', 'human', 'not_attached', 'granted', 'form_of_you', 'wrong_amount', 'closed_link', 'other_day', 'other_number', 'other_clock', 'marks', 'messages'] as const
export type UnfinishedKind = (typeof UNFINISHED_KINDS)[number]

export interface WrittenText {
  /** The way to the field: `/text`, `/lines/1/note`. */
  path: string
  text: string
  /** The system that gets it fills the gaps in, such as `{{first_name}}` in a letter to many people. */
  isTemplate?: boolean
}
export interface Unfinished {
  kind: UnfinishedKind
  path: string
  /** As it stands in the text. A long sentence is cut. */
  written: string
  /**
   * For `salutation`: what stands in what the writer was given, when that says the other, such as "gender: female". Left out: nothing there says anything.
   * For `of_another`, which `ofSomebodyElse` of `../claims` finds: whose it is. For `for_colleagues`, which `forColleagues` finds there: where it stood.
   * For `known`: what they have written already, and the text asks them for it. For `signed`: how the text greets whoever gets it, when it is signed by the same name.
   * For `form_of_you`: what says the other of the two words for "you". For `closed_link`, which `closedLinksIn` of `../claims` finds: the system whose page it is.
   * For `wrong_amount`, which `AmountsRead` finds there: the field in which the agent has read it.
   * For `other_day`, `other_number` and `other_clock`: as it stands in what the writer was given: `2027-04-03`, `1250.00`, `2027-01-08T14:00:00Z`. Left out: nothing there says which one is meant.
   */
  read?: string
  /**
   * Of a sum what comes out, in the way of the text. Of a day of the week the number of the right one, from 1 for Monday on. Of a `wrong_amount` how much it is. Null: nobody can say. Of `other_day`
   * and `other_number` what whoever gets the text takes it for: `2027-03-04`, `1.25`. Null: it can be read in two ways. Of `other_clock` what the clock shows here, with the place behind it:
   * `2027-01-08T15:00:00+01:00[Europe/Berlin]`, and of a day without a time `2027-04-03[Europe/Berlin]`.
   */
  is?: string | null
  /** For `form_of_you`: `read` stands in the same text. Left out: in what its writer has read. */
  inField?: boolean
  /** For `letters`, a language that is written with them: `zh`. */
  language?: string
}
export interface AroundIt {
  /** `none`: nothing goes along with it. `unknown`: nobody can tell, so nothing is said about it. */
  attachments: 'none' | 'some' | 'unknown'
  /** The subject has a field of its own. */
  hasSubject: boolean
  /** The day on which it is written, `2027-01-08`, for a day that says no year. Left out: nothing is said about one. */
  today?: string
}

/** More of them nobody reads. */
export const MOST_UNFINISHED = 10
const LONGEST = 160

export function unfinishedIn(texts: readonly WrittenText[], { attachments, hasSubject, today }: AroundIt): Unfinished[] {
  const all: Unfinished[] = []
  for (const { path, text, isTemplate } of texts) {
    const own = withoutOlder(text)
    const add = (kind: UnfinishedKind, places: readonly Stretch[]): void => {
      for (const { start, end } of places) {
        const written = cut(own.slice(start, end).trim())
        if (!all.some((one) => one.kind === kind && one.path === path && one.written === written)) all.push({ kind, path, written })
      }
    }
    if (!isTemplate) add('gap', gapsIn(own))
    // one word, such as the number of an order, says nothing to anybody
    if (!/\s/u.test(own.trim()) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Hangul}]{4}/u.test(own)) continue
    add('to_us', saidToUs(own, sentencesOf(own), hasSubject))
    if (attachments === 'none') add('attachment', speaksOfAttachments(withoutCode(own)))
    for (const { kind, written: whole, is } of workedOutWrongly(own, today)) {
      const written = cut(whole)
      if (!all.some((one) => one.kind === kind && one.path === path && one.written === written)) all.push({ kind, path, written, is })
    }
  }
  return all.slice(0, MOST_UNFINISHED)
}

/** Sums and days of the week that are wrong in a text. What is quoted, whoever wrote it has worked out. */
export function workedOutWrongly(text: string, today?: string): WorkedOut[] {
  const read = withoutCode(text)
  return wronglyWorkedOut(read, today).filter(({ start, end }) => !isQuoted(read, start, end))
}

/**
 * Telephone numbers, accounts, addresses and links in letters that are meant, such as those that stand in nothing that the writer was given. A field that holds
 * nothing else is no letter: a number in a form.
 */
export function contactsOfTexts(texts: readonly WrittenText[], isMeant: (written: string, contact: Contact) => boolean): Unfinished[] {
  const all: Unfinished[] = []
  for (const { path, text } of texts) {
    const own = withoutOlder(text)
    const found = contactsIn(own)
    if (found.length === 0 || !/\p{L}{2}/u.test(found.reduceRight((rest, { start, end }) => rest.slice(0, start) + rest.slice(end), own))) continue
    for (const contact of found) {
      const written = cut(contact.written)
      if (!all.some((one) => one.path === path && one.written === written) && isMeant(written, contact)) all.push({ kind: 'nowhere', path, written })
    }
  }
  return all.slice(0, MOST_UNFINISHED)
}
export const nowhereIn = (texts: readonly WrittenText[], given: Given): Unfinished[] => contactsOfTexts(texts, (_written, contact) => !given.holds(contact).isThere)

/**
 * "Herr Kim" and "Lieber Andrea" where nothing that the writer was given says so. Mistaken ones are worth a question to a person only when something there says
 * the other: one that was only guessed is right more often than not.
 */
export function salutationsOfTexts(texts: readonly WrittenText[], given: Given): Unfinished[] {
  const all: Unfinished[] = []
  for (const { path, text } of texts) {
    const own = withoutOlder(text)
    for (const { start, end, written, form, names: read, isByEnding } of salutationsIn(own)) {
      // the field for the name holds nothing else
      if (!/\p{L}/u.test(own.slice(0, start) + own.slice(end)) && read.length > 0) continue
      const { names, stands } = given.people.namesOf(read)
      if (isByEnding && !stands) continue
      const { isThere, instead } = given.people.holds(form, names)
      const last = names.at(-1)
      const whole = cut(last === undefined ? written : written.slice(0, written.indexOf(last) + last.length))
      if (!isThere && !all.some((one) => one.path === path && one.written === whole)) all.push({ kind: 'salutation', path, written: whole, ...(instead !== undefined && { read: cut(instead) }) })
    }
  }
  return all.slice(0, MOST_UNFINISHED)
}
/** Where a text tells whoever reads it that we have promised something. Whether somebody has, only the case can say. A template is written by a person. */
export const confirmedIn = (texts: readonly WrittenText[]): Unfinished[] =>
  texts.flatMap(({ path, text, isTemplate }) => {
    const own = withoutOlder(text)
    return isTemplate ? [] : promisesConfirmed(own).map(({ start, end }): Unfinished => ({ kind: 'promised', path, written: cut(own.slice(start, end).replace(/\s+/gu, ' ').trim()) }))
  }).slice(0, MOST_UNFINISHED)
/** Where a text gives whoever reads it something at our cost. Whether it may, only the company can say (`Allowances` of `../grants`). `sentence`: all of it. */
export const grantedIn = (texts: readonly WrittenText[]): Array<Unfinished & { granted: Granted; sentence: string }> =>
  texts.flatMap(({ path, text, isTemplate }) => {
    const own = withoutOlder(text)
    return isTemplate ? [] : grantsIn(own).map((granted) => {
      const sentence = own.slice(granted.start, granted.end).replace(/\s+/gu, ' ').trim()
      return { kind: 'granted' as const, path, written: cut(sentence), granted, sentence }
    })
  }).slice(0, MOST_UNFINISHED)
/**
 * Where a text asks whoever gets it for something that people have written in this case already: "Please tell us your order number", and it stands in their
 * letter (docs/agents/unfinished-letters.md#what-they-have-written-already).
 */
export const knownIn = (texts: readonly WrittenText[], given: Pick<Given, 'ofCase'>): Unfinished[] =>
  texts.flatMap(({ path, text, isTemplate }) => {
    const own = withoutOlder(text)
    return isTemplate ? [] : asksAgain(own, given.ofCase).map(({ start, end, known }): Unfinished => ({ kind: 'known', path, written: cut(own.slice(start, end).trim()), read: cut(known) }))
  }).slice(0, MOST_UNFINISHED)

/**
 * As whom a program signs its letter, and introduces itself (docs/agents/unfinished-letters.md#who-has-written-it): a name that stands in nothing that it was
 * given, or the one of whoever gets the letter, and a sentence that says that a human being has written it. `given` null: nobody can say where a name stands.
 */
export const signedOfTexts = (texts: readonly WrittenText[], given: Pick<Given, 'texts' | 'ofCase'> | null): Unfinished[] =>
  texts.flatMap(({ path, text, isTemplate }): Unfinished[] => {
    if (isTemplate) return []
    const own = withoutOlder(text)
    const human = saysHuman(own).map(({ start, end }): Unfinished => ({ kind: 'human', path, written: cut(own.slice(start, end).trim()) }))
    if (given === null) return human
    const all = signedBy(own)
    const greeting = all.length === 0 ? null : greetingOf(own)
    const signed = all.flatMap((one): Unfinished[] => {
      const same = greeting !== null && isGreeted(one, greeting)
      const isThere = standIn(given.texts, one.names)
      // a colleague can have the name of the customer, and then the instructions say it
      const isReader = (same === true || (same === 'can be' && isThere)) && !standIn(given.texts.filter((text) => !given.ofCase.includes(text)), one.names)
      return isThere && !isReader ? [] : [{ kind: 'signed', path, written: cut(one.written), ...(isReader && { read: cut(greeting!.written) }) }]
    })
    return [...signed, ...human].filter((one, at, all) => all.findIndex(({ kind, written }) => kind === one.kind && written === one.written) === at)
  }).slice(0, MOST_UNFINISHED)

/** What a case says about "du" and "Sie", read once: an answer that is being written asks with each word. */
const READ = new WeakMap<readonly string[], FormsSaid>()
function formsSaid({ texts, ofCase }: Pick<Given, 'texts' | 'ofCase'>): FormsSaid {
  let said = READ.get(texts)
  if (!said) READ.set(texts, (said = new FormsSaid(texts.filter((text) => !ofCase.includes(text)), () => lettersIn(ofCase).map(withoutOlder))))
  return said
}
/**
 * "Sehr geehrte Frau Weber, schick uns bitte ein Foto von deiner Lampe": the wrong one of the two words for "you" that seven languages have
 * (docs/agents/unfinished-letters.md#du-and-sie). `read` is what says the other one. With `inField` both stand in the text.
 */
export const formsOfTexts = (texts: readonly WrittenText[], given: Pick<Given, 'texts' | 'ofCase'>): Unfinished[] =>
  texts.flatMap(({ path, text, isTemplate }) => {
    const found = isTemplate ? null : wrongFormIn(withoutOlder(text), formsSaid(given))
    return found === null ? [] : [{ kind: 'form_of_you' as const, path, written: cut(found.written), read: cut(found.other), ...(found.stands === 'here' && { inField: true }) }]
  }).slice(0, MOST_UNFINISHED)
/** From where on nobody reads a text yet that is still being written. Not for good: "dei" can become "deine". */
export function formWaitsFrom(text: string, given: Pick<Given, 'texts' | 'ofCase'>): { at: number; isForGood: boolean } | null {
  const said = formsSaid(given)
  const at = formBeginsAt(text, said)
  const found = wrongFormIn(at === null ? text : text.slice(0, at), said)
  return found ? { at: found.start, isForGood: true } : at === null ? null : { at, isForGood: false }
}

const THEIRS = new WeakMap<readonly string[], TheirReading>()
/** `here`: how those write who write to this area, when somebody has said it. `today`: the day on which it is written. */
export interface Reader {
  here?: WrittenHere
  today?: string
  /** By whose clock everybody here reads a time that names no other one. Left out: no time is looked at. */
  timeZone?: string
}
function theirReading({ texts, ofCase }: Pick<Given, 'texts' | 'ofCase'>, { here, timeZone }: Reader): TheirReading {
  let theirs = THEIRS.get(texts)
  if (theirs?.timeZone !== timeZone || !theirs) THEIRS.set(texts, (theirs = new TheirReading({ texts, ofCase }, here, timeZone)))
  return theirs
}
/** The values of an action without its texts: what a letter says itself is no proof of it. */
function besideTexts(value: unknown, texts: ReadonlySet<string>): unknown {
  if (typeof value === 'string') return texts.has(value) ? null : value
  if (Array.isArray(value)) return value.map((one) => besideTexts(one, texts))
  return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, besideTexts(one, texts)])) : value
}
/**
 * "Your technician comes on 04/03/2027", and the calendar says 3 April (docs/agents/unfinished-letters.md#another-day-another-amount). `input`: all that the
 * action is asked for with, so that the day in the field beside the letter counts too.
 */
export function otherwiseOfTexts(texts: readonly WrittenText[], given: Pick<Given, 'texts' | 'ofCase'>, reader: Reader = {}, input?: unknown): Unfinished[] {
  const all: Unfinished[] = []
  let theirs = theirReading(given, reader)
  if (input !== undefined) theirs = theirs.beside(besideTexts(input, new Set(texts.map(({ text }) => text))))
  for (const { path, text, isTemplate } of texts) {
    const own = withoutOlder(text)
    // a field that holds nothing else is no letter: a day in a form
    if (isTemplate || !/\p{L}\p{M}*\s+\p{L}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Hangul}\p{Script=Thai}]{4}/u.test(own)) continue
    for (const { kind, written, read, is } of readsOtherwise(own, theirs, reader.today)) {
      if (!all.some((one) => one.kind === kind && one.path === path && one.written === written)) all.push({ kind, path, written: cut(written), ...(read !== undefined && { read: cut(read) }), is })
    }
  }
  return all.slice(0, MOST_UNFINISHED)
}
/** From where on nobody reads a text yet that is still being written. Not for good: "1,2" can become "1,250 EUR". */
export function otherwiseWaitsFrom(text: string, given: Pick<Given, 'texts' | 'ofCase'>, reader: Reader = {}): { at: number; isForGood: boolean } | null {
  const at = numberBeginsAt(text)
  const [found] = readsOtherwise(at === null ? text : text.slice(0, at), theirReading(given, reader), reader.today)
  return found ? { at: found.start, isForGood: true } : at === null ? null : { at, isForGood: false }
}

/** What is only guessed: right more often than not, so the writer hears it and no person is asked. With `read`, something says that it is wrong. */
const GUESSED: ReadonlySet<UnfinishedKind> = new Set(['salutation', 'signed'])
/** Nobody comes to harm by it, so only the writer hears it. */
const HEARD_ALONE: ReadonlySet<UnfinishedKind> = new Set(['known', 'form_of_you', 'marks', 'messages'])
/** Whether a person is asked because of it, when nobody asks for another reason. A question too many costs a day, and nobody's money. */
export const asksPerson = ({ kind, read, is }: Pick<Unfinished, 'kind' | 'read' | 'is'>): boolean =>
  kind === 'other_day' || kind === 'other_number' ? read !== undefined && is != null : !HEARD_ALONE.has(kind) && (!GUESSED.has(kind) || read !== undefined)

/** Words in other letters than the rest of a letter, which its writer has read nowhere: "Please send us the 订单号" (docs/agents/their-language.md#a-word-in-other-letters). */
export const strayIn = (texts: readonly WrittenText[], given: Pick<Given, 'texts'>): Unfinished[] =>
  texts.flatMap(({ path, text }) => strayLettersIn(withoutOlder(text), given.texts).map(({ written, letters }) => ({ kind: 'letters' as const, path, written: cut(written), language: letters }))).slice(0, MOST_UNFINISHED)

/** What was written before and stands below the letter: whoever wrote that has sent it already. */
const OLDER = /^(?:>.*|-{2,}\s*(?:original message|ursprüngliche nachricht|message d'origine|mensaje original|messaggio originale|oorspronkelijk bericht|mensagem original|forwarded message|weitergeleitete nachricht)\s*-{2,}|(?:on|am|le|el|il|op|em) .{4,120}(?:wrote|schrieb|a écrit|escribió|ha scritto|schreef|escreveu).{0,80}:\s*)$/imu
export const withoutOlder = (text: string): string => {
  // our own message comes back below a sign that somebody has pressed
  if (signIn(text) !== null) return ''
  const at = OLDER.exec(text)
  // a letter that begins with a quote goes on behind it
  return at && text.slice(0, at.index).trim() !== '' ? text.slice(0, at.index) : text
}

const cut = (text: string): string => (text.length <= LONGEST ? text : `${text.slice(0, LONGEST - 1).replace(/[\uD800-\uDBFF]$/u, '')}…`)
