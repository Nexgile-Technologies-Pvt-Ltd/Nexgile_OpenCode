/** What a mail says: what its sender has written now, and what it carries along from the mails before. https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/old-mails.md */
import { startOf } from '@nexgile/agent-spec/cut'
import { type MailText, type OlderMail as Found, splitMail } from '@nexgile/agent-spec/mail-text'
import type { Json, JsonObject } from '../../json.ts'
import { textOfPage } from './page.ts'

/** As an action gives it. */
type OlderMail = Pick<Found, 'head' | 'text'>

/** A mail as its program wrote it. Most have both: the text alone, and a page that looks better. */
export interface Written { plain: string; pages: readonly string[] }

/** All of it, in one text. */
export const wholeText = ({ plain, pages }: Written): string => (plain !== '' ? plain : pages.map((page) => textOfPage(page)).join('\n\n').trim())

function partsOf({ plain, pages }: Written, subject: string): MailText {
  const own = plain === '' ? null : splitMail(plain, subject)
  // some programs mark the old mail only in the page
  if (own !== null && (own.older.length > 0 || own.passesOn || pages.length === 0)) return own
  const page = splitMail(pages.map((one) => textOfPage(one, { marksOlder: true })).join('\n\n'), subject)
  return page.older.length > 0 ? page : { text: wholeText({ plain, pages }), older: [], passesOn: page.passesOn }
}

export type InParts = { text: string; older: OlderMail[]; passesOn: boolean }
/** Its parts, as the actions of a mailbox give them. `most`: so many signs of the new text, and as many of all older ones together. */
export function inParts(written: Written, subject: string, most: number, note: (text: string) => void, name: string): InParts {
  const { text, older, passesOn } = partsOf(written, subject)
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
function partsGiven({ plain, page, subject }: Given): InParts {
  const has = (one: Json | undefined): one is string => typeof one === 'string' && one !== ''
  const written = { plain: has(plain) ? plain.replace(/\r\n?/g, '\n').trim() : '', pages: has(page) ? [page] : [] }
  const { text, older, passesOn } = partsOf(written, has(subject) ? subject : '')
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
