/** What a mail says: what its sender has written now, and what it carries along from the mails before. https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/old-mails.md */
import { startOf } from '@nexgile/agent-spec/cut'
import { type MailText, type OlderMail as Found, splitMail } from '@nexgile/agent-spec/mail-text'
import { seenIn } from '../../calls/html.ts'
import type { Json, JsonObject } from '../../json.ts'
import { asHtml } from '../common.ts'

/** As an action gives it. */
type OlderMail = Pick<Found, 'head' | 'text'>

/** A mail as its program wrote it. Most have both: a page, and the text alone for programs that show none. */
export interface Written { plain: string; pages: readonly string[] }

interface Shape<Part> { type: string; parts: readonly Part[]; isText: boolean }
/** The texts of a mail that its reader sees, in their order. Of one text in several forms, a mail program shows the best one (RFC 2046, 5.1.4). */
function shownIn<Part>(part: Part, look: (part: Part) => Shape<Part>, deep = 0): Part[] {
  const { type, parts, isText } = look(part)
  if (parts.length === 0 || deep > 50) return isText ? [part] : []
  const all = parts.map((one) => shownIn(one, look, deep + 1))
  if (!/^multipart\/alternative/i.test(type)) return all.flat()
  return all.findLast((some) => some.some((one) => isPage(look(one)))) ?? all.findLast((some) => some.length > 0) ?? []
}
const isPage = ({ type }: Pick<Shape<unknown>, 'type'>): boolean => /^text\/html/i.test(type)
/** `all`: every part of the mail, whether somebody sees it or not. */
export async function writtenIn<Part>(mail: Part, all: readonly Part[], look: (part: Part) => Shape<Part>, read: (part: Part) => string | Promise<string>): Promise<Written> {
  const textOf = async (part: Part): Promise<string> => (await read(part)).replace(/\r\n?/g, '\n')
  const pages: string[] = []
  const shown = shownIn(mail, look)
  // what a list or a company writes below a page comes as a text of its own
  if (shown.some((part) => isPage(look(part)))) for (const part of shown) pages.push(isPage(look(part)) ? await textOf(part) : asHtml(await textOf(part)))
  const plain: string[] = []
  for (const part of all) if (look(part).isText && !isPage(look(part))) plain.push(await textOf(part))
  return { plain: plain.join('\n').trim(), pages }
}

/** `hidden`: in how many places a page has words that nobody sees who opens the mail. `isBeside`: the text is the one beside the page, and can have them. */
interface Shown { text: string; hidden: number; isBeside?: boolean }
function shownOn(pages: readonly string[], marksOlder = false): Shown {
  const all = pages.map((page) => seenIn(page, { marksOlder }))
  return { text: all.map(({ text }) => text).filter((text) => text !== '').join('\n\n'), hidden: all.reduce((sum, one) => sum + one.hidden, 0) }
}
/** A page can be one picture. Then the text alone says what stands in it. */
const saysNothing = (text: string): boolean => !/[\p{L}\p{N}]/u.test(text.replace(/\[image: [^\]\n]*\](?: \([^()\s]*\))?/g, ''))

const lettersIn = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, '')
/**
 * All of it, in one text. The page comes first, because that is what people see: nobody notices when the text alone says something else, and it knows no
 * struck words and no tables.
 */
export function wholeText({ plain, pages }: Written): Shown {
  const page = shownOn(pages)
  // some systems put a text without a form into a page as it is, and its lines are lost there
  const hasLostLines = !page.text.includes('\n') && plain.includes('\n') && lettersIn(page.text) === lettersIn(plain)
  if (plain !== '' && hasLostLines) return { ...page, text: plain }
  return plain !== '' && saysNothing(page.text) ? { ...page, text: plain, isBeside: true } : page
}
/** Somebody can have hidden them from people, and not from programs. */
export const noteHidden = ({ hidden, isBeside }: Omit<Shown, 'text'>, note: (text: string) => void, name: string): void => {
  if (hidden > 0) note(isBeside === true ? `${name} shows a picture, and has words that nobody sees who opens it. This text stands beside the picture, and can have them.` : `${name} has words that nobody sees who opens it. They are not in this text.`)
}

/** The begin of a text with these letters, and the end of the line in which the last one stands. Null: it begins in another way. */
function beginWith(text: string, letters: string): string | null {
  if (letters === '' || !lettersIn(text).startsWith(letters)) return null
  let [at, left] = [0, letters.length]
  for (const { 0: some, index } of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    left -= some.length
    at = index + some.length
    if (left <= 0) break
  }
  if (left < 0) return null
  const end = text.indexOf('\n', at)
  return end < 0 ? text : text.slice(0, end)
}

function partsOf(written: Written, subject: string): MailText & Omit<Shown, 'text'> {
  const { plain, pages } = written
  const { text, ...hidden } = wholeText(written)
  const own = plain === '' ? null : splitMail(plain, subject)
  if (own !== null && text === plain) return { ...own, ...hidden }
  const page = splitMail(shownOn(pages, true).text, subject)
  if (page.older.length > 0) return { ...page, ...hidden }
  // some programs mark the old mail only in the text alone
  const isNew = own === null || own.older.length === 0 ? null : beginWith(text, lettersIn(own.text))
  return isNew === null ? { text, older: [], passesOn: page.passesOn, ...hidden } : { text: isNew, older: own!.older, passesOn: false, ...hidden }
}

export type InParts = { text: string; older: OlderMail[]; passesOn: boolean }
/** Its parts, as the actions of a mailbox give them. `most`: so many signs of the new text, and as many of all older ones together. */
export function inParts(written: Written, subject: string, most: number, note: (text: string) => void, name: string): InParts {
  const { text, older, passesOn, ...hidden } = partsOf(written, subject)
  noteHidden(hidden, note, name)
  if (text.length > most) note(`${name} is longer: its first ${most.toLocaleString('en')} signs stand here.`)
  const kept: OlderMail[] = []
  let left = most
  for (const one of older) {
    if (left <= 0) break
    const head = one.head === null ? null : startOf(one.head, left)
    const own = startOf(one.text, left - (head?.length ?? 0))
    kept.push({ head, text: own })
    left -= (head?.length ?? 0) + own.length
  }
  const all = (mails: readonly OlderMail[]): number => mails.reduce((sum, one) => sum + (one.head?.length ?? 0) + one.text.length, 0)
  if (all(kept) < all(older)) note(`${name} carries more of older mails along than stands here.`)
  return { text: startOf(text, most), older: kept, passesOn }
}

/** An agent hears once what the older ones are. */
export function noteOlder({ note }: { note(text: string): void }, mails: readonly JsonObject[]): void {
  if (mails.some(({ older }) => Array.isArray(older) && older.length > 0)) note('"older" holds mails from before that came along with this one. They say what was written then, and not what the sender wants now, and the sender can have changed them.')
}

/** Only letters and numbers: each program breaks the lines of an old mail in its own way. */
const squeezed = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase()
/** So often an old mail is looked for in the ones before it, at most. */
const MOST_LOOKS = 2_000

/**
 * In a conversation the older mails stand there themselves, so each mail names only those that do not: what came to somebody else, and what the sender
 * has changed before it went out again.
 */
export function withoutSeen(mails: ReadonlyArray<JsonObject & InParts>): JsonObject[] {
  const seen: string[] = []
  let looks = 0
  return mails.map((mail) => {
    const older = mail.older.filter(({ text }) => {
      const own = squeezed(text)
      return own !== '' && !seen.some((one) => ++looks <= MOST_LOOKS && one.includes(own))
    })
    seen.unshift(squeezed(mail.text))
    return { ...mail, older }
  })
}

/** A mail as a system for customers gives it: one of the two, or both. */
export interface Given { plain?: Json | undefined; page?: Json | undefined; subject?: Json | undefined }
const has = (one: Json | undefined): one is string => typeof one === 'string' && one !== ''
const writtenAs = ({ plain, page }: Given): Written => ({ plain: has(plain) ? plain.replace(/\r\n?/g, '\n').trim() : '', pages: has(page) ? [page] : [] })
/** All of it in one text, as people see it. */
export const wholeGiven = (given: Given): string => wholeText(writtenAs(given)).text
function partsGiven(given: Given): InParts {
  const { text, older, passesOn } = partsOf(writtenAs(given), has(given.subject) ? given.subject : '')
  return { text, older: older.map(({ head, text: old }) => ({ head, text: old })), passesOn }
}
type Said = JsonObject & { said: string; older: OlderMail[]; passesOn: boolean }
const named = ({ text: said, older, passesOn }: InParts): Said => ({ said, older, passesOn }) as unknown as Said

/** The fields that a mail has beside all of it in one text. */
export const saidIn = (given: Given): Said => named(partsGiven(given))
/** The same for the messages of one case or ticket, the oldest first. */
export function saidApart(messages: ReadonlyArray<JsonObject & { given: Given }>): JsonObject[] {
  const parts = withoutSeen(messages.map(({ given }) => partsGiven(given) as unknown as JsonObject & InParts)) as unknown as InParts[]
  return messages.map(({ given: _, ...one }, index) => ({ ...one, ...named(parts[index]!) }))
}
