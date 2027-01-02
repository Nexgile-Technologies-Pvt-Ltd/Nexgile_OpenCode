/**
 * Letters that nobody has finished (docs/agents/unfinished-letters.md): a gap that nobody has filled in, an attachment that the text speaks of and that is
 * not there, what a model has said to us and not to whoever gets the letter, and what it has worked out wrongly. A program finds them, so it costs nothing,
 * and it is narrow on purpose: whoever is asked about an honest letter three times does not read the fourth.
 */
import { sentencesOf, type Stretch } from '../claims/sentences.ts'
import { type WorkedOut, wronglyWorkedOut } from './adds-up.ts'
import { speaksOfAttachments } from './attachments.ts'
import { type Contact, contactsIn, type Given } from './contacts.ts'
import { gapsIn, isQuoted, withoutCode } from './gaps.ts'
import { saidToUs } from './to-us.ts'

export { type WorkedOut } from './adds-up.ts'
export { type Contact, contactBeginsAt, contactsIn, Given } from './contacts.ts'
export { type ActionWithTexts, type InputTexts, textsOfInput } from './fields.ts'

export const UNFINISHED_KINDS = ['gap', 'attachment', 'to_us', 'nowhere', 'sum', 'weekday'] as const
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
  /** Of a sum what comes out, in the way of the text. Of a day of the week the number of the right one, from 1 for Monday on. Null: nobody can say. */
  is?: string | null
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

/** What was written before and stands below the letter: whoever wrote that has sent it already. */
const OLDER = /^(?:>.*|-{2,}\s*(?:original message|ursprüngliche nachricht|message d'origine|mensaje original|messaggio originale|oorspronkelijk bericht|mensagem original|forwarded message|weitergeleitete nachricht)\s*-{2,}|(?:on|am|le|el|il|op|em) .{4,120}(?:wrote|schrieb|a écrit|escribió|ha scritto|schreef|escreveu).{0,80}:\s*)$/imu
const withoutOlder = (text: string): string => {
  const at = OLDER.exec(text)
  // a letter that begins with a quote goes on behind it
  return at && text.slice(0, at.index).trim() !== '' ? text.slice(0, at.index) : text
}

const cut = (text: string): string => (text.length <= LONGEST ? text : `${text.slice(0, LONGEST - 1).replace(/[\uD800-\uDBFF]$/u, '')}…`)
