/** What a mail says: what its sender has written now, and what it carries along from the mails before. https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/old-mails.md */
import { startOf } from '@nexgile/agent-spec/cut'
import { type Invitation, invitationInWords } from '@nexgile/agent-spec/invitations'
import { type MailText, type OlderMail as Found, splitLetter, splitMail, withoutMark, withoutWarning } from '@nexgile/agent-spec/mail-text'
import { signIn } from '@nexgile/agent-spec/only-a-sign'
import { type PictureSeen, seenIn } from '../../calls/html.ts'
import type { Json, JsonObject } from '../../json.ts'
import { asHtml } from '../common.ts'
import { isIn, signOf, withNames, withoutPictures } from './mail-pictures.ts'

/** As an action gives it. */
type OlderMail = Pick<Found, 'head' | 'text'>

/** A mail as its program wrote it. Most have both: a page, and the text alone for programs that show none. */
export interface Written {
  plain: string
  pages: readonly string[]
  /** The names of the pictures that stand in it (`MailPictures`). Without it the text names only those that say something in words. */
  pictureOf?: (one: PictureSeen) => string | null
  /** What a mail program shows above the text as a box with buttons: an invitation, or an answer to one. `zone`: of whoever reads it. */
  invitation?: { of: Invitation; zone: string | null } | null
  /** Its sender has only pressed this below a mail of ours (`pressedIn`). */
  sign?: string | null
}
/** In front of the text, because a person sees it there. What the invitation tells is the text of a mail that has none. */
const withInvitation = (text: string, { invitation }: Written): string =>
  invitation ? [invitationInWords(invitation.of, invitation), text === '' ? startOf(invitation.of.about, MOST_ABOUT) : text].filter((part) => part !== '').join('\n\n') : text
const MOST_ABOUT = 20_000

/** `picture`: one that stands between the texts, and the address that the page would have for it. */
interface Shape<Part> { type: string; parts: readonly Part[]; isText: boolean; picture?: string | null }
/** The texts of a mail that its reader sees, in their order. Of one text in several forms, a mail program shows the best one (RFC 2046, 5.1.4). */
function shownIn<Part>(part: Part, look: (part: Part) => Shape<Part>, deep = 0): Part[] {
  const { type, parts, isText } = look(part)
  if (parts.length === 0 || deep > 50) return isText ? [part] : []
  // what belongs to a page has its place in the page itself
  const isOneAfterTheOther = !/^multipart\/(?:related|alternative)/i.test(type)
  const all = parts.map((one) => (isOneAfterTheOther && isText_(look(one).picture) ? [one] : shownIn(one, look, deep + 1)))
  if (!/^multipart\/alternative/i.test(type)) return all.flat()
  return all.findLast((some) => some.some((one) => isPage(look(one)))) ?? all.findLast((some) => some.length > 0) ?? []
}
const isText_ = (one: string | null | undefined): one is string => typeof one === 'string'
const isPage = ({ type }: Pick<Shape<unknown>, 'type'>): boolean => /^text\/html/i.test(type)
/** `all`: every part of the mail, whether somebody sees it or not. */
export async function writtenIn<Part>(mail: Part, all: readonly Part[], look: (part: Part) => Shape<Part>, read: (part: Part) => string | Promise<string>): Promise<Written> {
  const textOf = async (part: Part): Promise<string> => (await read(part)).replace(/\r\n?/g, '\n')
  const pages: string[] = []
  const shown = shownIn(mail, look)
  // what a list or a company writes below a page comes as a text of its own
  if (shown.some((part) => isPage(look(part)))) {
    for (const part of shown) pages.push(isPage(look(part)) ? await textOf(part) : isText_(look(part).picture) ? '' : asHtml(await textOf(part)))
    const pictures = shown.map((part) => look(part).picture)
    const all = pictures.some(isText_) ? pages.join('\n').toLowerCase() : ''
    for (const [at, picture] of pictures.entries()) {
      // some programs put the pictures of a page behind it
      if (isText_(picture) && !all.includes(picture.toLowerCase()) && !all.includes(encodeURI(picture.toWellFormed()).toLowerCase())) pages[at] = `<img src="${asHtml(picture).replaceAll('"', '&quot;')}">`
    }
  }
  const plain: string[] = []
  for (const part of all) {
    if (look(part).isText && !isPage(look(part))) plain.push(await textOf(part))
    else if (pages.length === 0 && shown.includes(part) && isText_(look(part).picture)) plain.push(`[${look(part).picture!}]`)
  }
  return { plain: plain.join('\n').trim(), pages }
}

/** `hidden`: in how many places a page has words that nobody sees who opens the mail. `isBeside`: the text is the one beside the page, and can have them. */
interface Shown { text: string; hidden: number; isBeside?: boolean }
function shownOn({ pages, pictureOf }: Written, marksOlder = false): Shown {
  const all = pages.map((page) => seenIn(page, { marksOlder, pictureOf }))
  return { text: all.map(({ text }) => text).filter((text) => text !== '').join('\n\n'), hidden: all.reduce((sum, one) => sum + one.hidden, 0) }
}
/** A page can be one picture. Then the text alone says what stands in it. */
const saysNothing = (text: string): boolean => lettersIn(text.replace(/\[image: [^\]\n]*\](?: \([^()\s]*\))?/g, '')) === ''

/** What each program writes in the place of a picture is no word of the sender. */
function lettersIn(text: string): string {
  return withoutPictures(text).replace(/[^\p{L}\p{N}]+/gu, '')
}
/**
 * All of it, in one text. The page comes first, because that is what people see: nobody notices when the text alone says something else, and it knows no
 * struck words and no tables.
 */
function ownText(written: Written): Shown {
  const names = new Set<string>()
  const page = shownOn({ ...written, ...(written.pictureOf && { pictureOf: (one) => { const name = written.pictureOf!(one); if (name !== null) names.add(name); return name } }) })
  // the page says how large each picture is, so it comes first
  const plain = plainOf(written)
  // a text that stands beside the page can leave them out
  const before = [...names].filter((name) => !isIn(plain, name)).map((name) => `${signOf(name)}\n`).join('')
  const beside = before === '' ? plain : `${before}\n${plain}`
  // some systems put a text without a form into a page as it is, and its lines are lost there
  const hasLostLines = !page.text.includes('\n') && plain.includes('\n') && lettersIn(page.text) === lettersIn(plain)
  if (plain !== '' && hasLostLines) return { ...page, text: beside }
  return plain !== '' && saysNothing(page.text) && !(names.size > 0 && saysNothing(plain)) ? { ...page, text: beside, isBeside: true } : page
}
/** All of it, in one text, below what it says as an invitation. */
export function wholeText(written: Written): Shown {
  const shown = ownText(written)
  return { ...shown, text: withInvitation(shown.text, written) }
}
const plainOf = ({ plain, pictureOf }: Written): string => (pictureOf ? withNames(plain, pictureOf) : plain)
/** Somebody can have hidden them from people, and not from programs. */
export const noteHidden = ({ hidden, isBeside }: Omit<Shown, 'text'>, note: (text: string) => void, name: string): void => {
  if (hidden > 0) note(isBeside === true ? `${name} shows a picture, and has words that nobody sees who opens it. This text stands beside the picture, and can have them.` : `${name} has words that nobody sees who opens it. They are not in this text.`)
}

/** The begin of a text with these letters, and the end of the line in which the last one stands. Null: it begins in another way. */
function beginWith(text: string, letters: string): string | null {
  if (letters === '' || !lettersIn(text).startsWith(letters)) return null
  let [at, left] = [0, letters.length]
  for (const { 0: some, index } of withoutPictures(text).matchAll(/[\p{L}\p{N}]+/gu)) {
    left -= some.length
    at = index + some.length
    if (left <= 0) break
  }
  if (left < 0) return null
  let end = text.indexOf('\n', at)
  if (end < 0) return text
  // a picture below the last word is still from the sender
  for (const sign = /\s*\[image: [^\]\n]{0,1000}\]/y; (sign.lastIndex = end), sign.test(text); ) end = sign.lastIndex
  return text.slice(0, end)
}

const isOnlyPictures = (text: string): boolean => withoutPictures(text).trim() === ''

/**
 * What the mail server of the company has written above a letter from outside stands apart (docs/agents/warnings-above-a-letter.md). `own`: its words, when the
 * company has entered them. Null: an older version of an action, which gives it as a part of the letter.
 */
export type Apart = { own: string | undefined } | null
/** The setting of a connection with these words. */
export const apartBy = ({ settings }: { settings: Readonly<Record<string, string>> }): NonNullable<Apart> => ({ own: settings.mail_warning })

export function partsOf(written: Written, subject: string, apart: Apart): MailText & Omit<Shown, 'text'> {
  const parts = inTheirParts(written, subject, apart)
  return written.sign ? { ...parts, text: written.sign } : parts
}
function inTheirParts(written: Written, subject: string, apart: Apart): MailText & Omit<Shown, 'text'> {
  const split = (text: string): MailText => (apart === null ? splitLetter(text, subject) : splitMail(text, subject, apart.own))
  const { text, ...hidden } = ownText(written)
  const plain = plainOf(written)
  const own = plain === '' ? null : split(plain)
  if (own !== null && text.endsWith(plain) && isOnlyPictures(text.slice(0, -plain.length))) return { ...own, text: `${text.slice(0, -plain.length)}${own.text}`, ...hidden }
  const page = split(shownOn(written, true).text)
  if (page.older.length > 0 || signIn(page.text) !== null) return { ...page, ...hidden }
  // some programs mark the old mail only in the text alone
  const { text: letter, warning } = apart === null ? { text, warning: null } : withoutWarning(text, apart.own)
  const isNew = own === null || own.older.length === 0 ? null : beginWith(letter, lettersIn(own.text))
  const above = warning === null ? {} : { warning }
  return isNew === null ? { text: letter, older: [], passesOn: page.passesOn, ...above, ...hidden } : { text: isNew, older: own!.older, passesOn: false, ...above, ...hidden }
}

/** `mailWarning` and `subject`: only for an action that gives them apart. */
export type InParts = { text: string; older: OlderMail[]; passesOn: boolean; mailWarning?: string | null; subject?: string; about?: string }
/** What the mail server has written before the subject and above the text, and the subject without it. */
function warnedOf(apart: Apart, subject: string, warning: string | undefined): Pick<InParts, 'mailWarning' | 'subject'> {
  if (apart === null) return {}
  const { subject: own, mark } = withoutMark(subject)
  return { subject: own, mailWarning: [mark, warning].filter((one) => typeof one === 'string').join('\n') || null }
}
const FIRST_WORDS = 200
const inOneLine = (text: string): string => startOf(text, FIRST_WORDS * 4).replace(/\s+/g, ' ').trim()
/** A mail in a list of those that were found: its subject without the mark, and its first words without the warning. The system gives only these, so the warning can fill them. `words`: as the system gives them. */
export function foundApart(mail: JsonObject, words: string, apart: NonNullable<Apart>): JsonObject {
  const { text, warning } = withoutWarning(words, apart.own)
  // the last sentence of it is cut off where the words end
  const isItsRest = warning !== null && text.length < 80 && withoutWarning(`${warning} ${text} links`, apart.own).text === ''
  return { ...mail, subject: withoutMark(String(mail.subject ?? '')).subject, ...(warning !== null && { about: isItsRest ? '' : inOneLine(text) }) }
}
/** Its parts, as the actions of a mailbox give them. `most`: so many signs of the new text, and as many of all older ones together. */
export function inParts(written: Written, subject: string, most: number, note: (text: string) => void, name: string, apart: Apart = null): InParts {
  const { text, older, passesOn, warning, ...hidden } = partsOf(written, subject, apart)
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
  // as a person sees it there, with an invitation above the text
  const shown = withInvitation(text, written)
  // a list of mails shows its first words
  const about = warning === undefined ? {} : { about: startOf(inOneLine(shown), FIRST_WORDS) }
  return { text: startOf(shown, most), older: kept, passesOn, ...warnedOf(apart, subject, warning), ...about }
}

/** An agent hears once what stands beside the words of the sender: the older mails, and the warning of the mail server. */
export function noteOlder({ note }: { note(text: string): void }, mails: readonly JsonObject[]): void {
  if (mails.some(({ older }) => Array.isArray(older) && older.length > 0)) note('"older" holds mails from before that came along with this one. They say what was written then, and not what the sender wants now, and the sender can have changed them.')
  if (mails.some(({ mailWarning }) => typeof mailWarning === 'string')) note('"mailWarning" is what the mail server of the company has written above a mail from outside. The sender has not written it, and it proves nothing about them.')
}

/** Only letters and numbers: each program breaks the lines of an old mail in its own way. */
const squeezed = (text: string): string => withoutPictures(text).replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase()
/** So often an old mail is looked for in the ones before it, at most. */
const MOST_LOOKS = 2_000

/**
 * In a conversation the older mails stand there themselves, so each mail names only those that do not: what came to somebody else, and what the sender
 * has changed before it went out again.
 */
export function withoutSeen(mails: ReadonlyArray<JsonObject & InParts>, apart: Apart = null): JsonObject[] {
  const seen: string[] = []
  let looks = 0
  return mails.map((mail) => {
    const older = mail.older.filter(({ text }) => {
      // whoever answers quotes the letter as they have seen it, with the warning above it
      const own = squeezed(withoutWarning(text, apart?.own).text)
      return own !== '' && !seen.some((one) => ++looks <= MOST_LOOKS && one.includes(own))
    })
    seen.unshift(squeezed(mail.text))
    return { ...mail, older }
  })
}

/** A mail as a system for customers gives it: one of the two, or both. `pictureOf`: as in `Written`. */
export interface Given { plain?: Json | undefined; page?: Json | undefined; subject?: Json | undefined; pictureOf?: Written['pictureOf'] }
const has = (one: Json | undefined): one is string => typeof one === 'string' && one !== ''
const writtenAs = ({ plain, page, pictureOf }: Given): Written => ({ plain: has(plain) ? plain.replace(/\r\n?/g, '\n').trim() : '', pages: has(page) ? [page] : [], ...(pictureOf && { pictureOf }) })
/** All of it in one text, as people see it. */
export const wholeGiven = (given: Given): string => wholeText(writtenAs(given)).text
function partsGiven(given: Given, apart: Apart): InParts {
  const subject = has(given.subject) ? given.subject : ''
  const { text, older, passesOn, warning } = partsOf(writtenAs(given), subject, apart)
  return { text, older: older.map(({ head, text: old }) => ({ head, text: old })), passesOn, ...warnedOf(apart, subject, warning) }
}
/** `letter`: the same with the warning of the mail server apart, and the subject without its mark. The newest version of an action takes these. */
export type Said = JsonObject & { said: string; older: OlderMail[]; passesOn: boolean; letter: JsonObject & InParts }
const named = ({ text: said, older, passesOn }: InParts, letter: InParts, { subject }: Given): Said =>
  ({ said, older, passesOn, letter: { ...letter, subject: has(subject) ? letter.subject : null } }) as unknown as Said

/** In place of one that is not read here. */
export const NO_LETTER: Json = { text: '', older: [], passesOn: false, mailWarning: null, subject: null }

/** The fields that a mail has beside all of it in one text. */
export const saidIn = (given: Given, apart: NonNullable<Apart> = { own: undefined }): Said => named(partsGiven(given, null), partsGiven(given, apart), given)
/** The same for the messages of one case or ticket, the oldest first. */
export function saidApart(messages: ReadonlyArray<Readonly<Record<string, Json | Given | undefined>> & { given: Given }>, apart: NonNullable<Apart> = { own: undefined }): JsonObject[] {
  const partsBy = (way: Apart): InParts[] => withoutSeen(messages.map(({ given }) => partsGiven(given, way) as unknown as JsonObject & InParts), way) as unknown as InParts[]
  const [parts, letters] = [partsBy(null), partsBy(apart)]
  // a note and a comment are no mail: their title stays as it is
  return messages.map(({ given, ...one }, index) => {
    const said = named(parts[index]!, letters[index]!, given)
    return { ...(one as JsonObject), ...said, letter: { ...said.letter, subject: said.letter.subject ?? (one as JsonObject).subject ?? null } }
  })
}
