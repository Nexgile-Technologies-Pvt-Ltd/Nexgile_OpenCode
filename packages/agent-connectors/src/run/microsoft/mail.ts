/**
 * Outlook: https://learn.microsoft.com/en-us/graph/api/resources/mail-api-overview
 *
 * Graph knows no key against repeats, and says no number of a mail that it has sent. So a mail goes out as a draft first. A draft keeps its number
 * when it is sent, as every request here asks for numbers that stay (https://learn.microsoft.com/en-us/graph/outlook-immutable-id): a second try reads
 * by it whether the mail has gone out. A mark that only programs see says which draft is ours.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { withoutMark } from '@nexgile/agent-spec/mail-text'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { addressesIn, type Asks, each, got, instant, jsonIn, refusalIn, sent, textsIn, timeIn } from '../asking.ts'
import { type Answered, answersOf, type FoundThere, isOfCompany } from '../answered.ts'
import { isByProgram } from '../automatic.ts'
import { type CameBack, type MailReport, reportedOf, reportIn } from '../came-back.ts'
import { asHtml, inAnswer, isText } from '../common.ts'
import { DISCLOSURE } from '../disclosure.ts'
import { answersElsewhere, noteSenders, type SenderIs, senderOf } from '../sender.ts'
import { base64Of, wholeOf } from '../files.ts'
import type { AppFile, AppFunction, FunctionParts } from '../index.ts'
import { type Addressed, hasCopy, isInCopy, noteInCopy } from '../in-copy.ts'
import { filesAt, type Piece, withAll } from '../mail-files.ts'
import { htmlWith, wordsWith } from '../texts/below.ts'
import { invitationOf, isCalendar, MOST_OF_INVITATION } from '../texts/invitation.ts'
import { letterOf } from '../texts/letter.ts'
import { type Apart, apartBy, foundApart, inParts, type InParts, noteHidden, noteOlder, wholeText, withoutSeen, type Written, writtenIn } from '../texts/mail.ts'
import { MailPictures, nameFor, namesPictures, placeIn } from '../texts/mail-pictures.ts'
import { everyPart, type MimePart, partsOf, textFrom } from '../texts/mime.ts'
import { isPressed, noteSign, pressedIn, withLetterBelow } from '../texts/pressed.ts'
import { boxOf, listed, quoted, sentInParts, timeOf } from './common.ts'
import { invitationOfMail } from './invitations.ts'

export interface Somebody { emailAddress?: { name?: string; address?: string } }
export interface Mail {
  /** Graph says it only of a mail that is more than one, such as an invitation. */
  '@odata.type'?: string
  id: string
  conversationId?: string
  subject?: string | null
  bodyPreview?: string
  from?: Somebody
  toRecipients?: Somebody[]
  ccRecipients?: Somebody[]
  replyTo?: Somebody[]
  receivedDateTime?: string
  isRead?: boolean
  isDraft?: boolean
  hasAttachments?: boolean
  parentFolderId?: string
  body?: { contentType?: string; content?: string }
  attachments?: Attached[]
  /** Only when it is asked for. */
  internetMessageId?: string | null
  internetMessageHeaders?: Array<{ name: string; value: string }> | null
}
export interface Attached { '@odata.type'?: string; id: string; name?: string | null; contentType?: string | null; size?: number; isInline?: boolean; contentId?: string | null }
export interface Folder { id: string; displayName: string; parentFolderId?: string; childFolderCount?: number; totalItemCount?: number; unreadItemCount?: number }
export type Box = ReturnType<typeof boxOf>

export const MB = 1024 * 1024
/** A company can allow more, and many do not: https://learn.microsoft.com/en-us/office365/servicedescriptions/exchange-online-service-description/exchange-online-limits#message-limits */
export const MOST_SENT = 25 * MB
/** "This operation limits the size of the attachment you can add to under 3 MB": https://learn.microsoft.com/en-us/graph/api/message-post-attachments */
const MOST_AT_ONCE = 3 * MB
const MOST_TEXT = 100_000
export const SHOWN = 'id,conversationId,subject,bodyPreview,from,toRecipients,ccRecipients,receivedDateTime,isRead,isDraft,hasAttachments,parentFolderId'
const ATTACHED = 'id,name,contentType,size,isInline'
/** By it the page names a picture. Only files have one, and Graph refuses it without the kind: https://learn.microsoft.com/en-us/graph/api/resources/fileattachment */
const NUMBER_IN_PAGE = 'microsoft.graph.fileAttachment/contentId'
/** Only programs see it: https://learn.microsoft.com/en-us/graph/api/resources/extended-properties-overview */
const MARK = 'String {5c1b7a0e-3f0d-4d0b-9a52-6c1f0a7d2e84} Name NexgileCall'
/** Graph refuses every name of a line that does not begin with x-. */
const SAYS = `x-${DISCLOSURE.name.toLowerCase()}`

export const mailsOf = (all: readonly Somebody[] | undefined): string[] => (all ?? []).flatMap(({ emailAddress }) => (isText(emailAddress?.address) ? [emailAddress.address] : []))

/** What has to be asked for beside `SHOWN`, so that `proofOf` can say something. */
export const PROOF = 'replyTo,internetMessageHeaders'
/** Whether it comes from the address in it. Exchange keeps no lines of a mail that this mailbox has sent itself. */
export function proofOf(mail: Mail, before: string | undefined): { sender: SenderIs | null; answersTo: string[] } {
  const from = mail.from?.emailAddress?.address ?? ''
  return { sender: senderOf({ head: mail.internetMessageHeaders, from, by: 'microsoft', before }), answersTo: answersElsewhere(mailsOf(mail.replyTo), from) }
}

/** Every address of the account that is signed in. */
export async function ownAddresses(parts: Asks): Promise<string[]> {
  const { mail, userPrincipalName, proxyAddresses } = await got(parts, '/me', { query: { $select: 'mail,userPrincipalName,proxyAddresses' } }) as JsonObject
  return [mail, userPrincipalName, ...textsIn(proxyAddresses).map((one) => one.replace(/^smtp:/i, ''))].filter(isText)
}
/** Whether this mailbox stands only in the copy of a mail. Its addresses are asked for once, and only when a mail has a copy. */
export function copiesIn(parts: Asks & Pick<FunctionParts, 'input'>): (mail: Mail) => Promise<{ inCopy: boolean | null }> {
  const { mailbox } = parts.input
  const find = async (): Promise<string[] | null> => {
    if (isText(mailbox)) return mailbox.includes('@') ? [mailbox] : null
    try {
      return await ownAddresses(parts)
    } catch (error) {
      if (refusalIn(error) === 'not_allowed') return null
      throw error
    }
  }
  let own: ReturnType<typeof find> | undefined
  return async (mail) => {
    const who: Addressed = { from: mail.from?.emailAddress?.address ?? '', to: mailsOf(mail.toRecipients), cc: mailsOf(mail.ccRecipients) }
    return { inCopy: isInCopy(who, hasCopy(who) ? await (own ??= find()) : null) }
  }
}

export function shown(mail: Mail): JsonObject {
  const from = mail.from?.emailAddress
  return {
    mail: mail.id, conversation: mail.conversationId ?? '', from: from?.address ?? '', fromName: isText(from?.name) && from.name !== from.address ? from.name : null,
    to: mailsOf(mail.toRecipients), cc: mailsOf(mail.ccRecipients), subject: mail.subject ?? '', at: timeOf(mail.receivedDateTime),
    about: (mail.bodyPreview ?? '').replace(/\s+/g, ' ').trim(), isUnread: mail.isRead === false, isDraft: mail.isDraft === true, hasFiles: mail.hasAttachments === true,
  }
}

// ── Folders ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Graph knows them by these names in every language: https://learn.microsoft.com/en-us/graph/api/resources/mailfolder */
export const OF_OUTLOOK = ['inbox', 'drafts', 'sentitems', 'deleteditems', 'archive', 'junkemail', 'outbox']
const MOST_FOLDERS = 500

/** All of them with their whole names, "Invoices/2026". */
export async function foldersOf(parts: Pick<FunctionParts, 'ask' | 'note'>, box: Box): Promise<Array<Folder & { path: string | null }>> {
  const all: Array<Folder & { path: string | null }> = []
  const query = { $select: 'id,displayName,childFolderCount,totalItemCount,unreadItemCount' }
  const below: Array<Folder & { path: string | null }> = []
  const take = (found: readonly Folder[], path: string | null): void => {
    for (const one of found) {
      const folder = { ...one, path: path === null || !isText(one.displayName) ? null : path + one.displayName }
      all.push(folder)
      if ((one.childFolderCount ?? 0) > 0) below.push(folder)
    }
  }
  take((await listed<Folder>(parts, `${box.path}/mailFolders`, MOST_FOLDERS, { values: box.values, query })).all, '')
  for (let folder = below.shift(); folder !== undefined; folder = below.shift()) {
    if (all.length >= MOST_FOLDERS) {
      parts.note(`This mailbox has more folders than these ${MOST_FOLDERS}.`)
      break
    }
    take((await listed<Folder>(parts, `${box.path}/mailFolders/{folder}/childFolders`, MOST_FOLDERS - all.length, { values: { ...box.values, folder: inAnswer(folder.id, 'the number of a folder') }, query })).all, folder.path === null ? null : `${folder.path}/`)
  }
  return all
}

export const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
/** By its number, by the name that Outlook gives it in every language, or by the name that the person sees. */
export async function folderNamed(parts: Pick<FunctionParts, 'ask' | 'note'>, box: Box, asked: string): Promise<string> {
  const name = asked.trim()
  const known = name.toLowerCase().replace(/ /g, '')
  if (OF_OUTLOOK.includes(known)) return known
  const all = await foldersOf(parts, box)
  const found = all.filter((one) => one.id === name || sameName(one.path ?? '', name))
  if (found.length === 0) found.push(...all.filter((one) => sameName(one.displayName ?? '', name)))
  if (found.length === 1) return inAnswer(found[0]!.id, 'the number of the folder')
  const names = (found.length === 0 ? all : found).slice(0, 50).flatMap(({ path }) => (path === null ? [] : [`"${path}"`])).join(', ')
  throw new BadInput(found.length === 0 ? `This mailbox has no folder "${startOf(name, 100)}". It has ${names}.` : `This mailbox has more than one folder "${startOf(name, 100)}": ${names}. Say the whole name, or its number.`)
}

const findFolders: AppFunction = async (parts) => ({
  folders: (await foldersOf(parts, boxOf(parts.input))).map(({ id, path, totalItemCount, unreadItemCount }) => ({ folder: id, name: path, mails: totalItemCount ?? 0, unread: unreadItemCount ?? 0 })),
})

// ── Finding and reading ───────────────────────────────────────────────────────────────────────────────────────────────

/** "A $search request returns up to 1,000 results": https://learn.microsoft.com/en-us/graph/search-query-parameter */
const MOST_SEARCHED = 1_000
const DAY = 24 * 60 * 60_000
/** A value of the search. A quotation mark would end it. */
const phrase = (value: string): string => `"${value.replace(/["\\\s]+/g, ' ').trim()}"`
/** All of the words, and several in quotation marks as they stand there. No word of the input is one of the search itself. */
const wordsIn = (value: string): string[] => [...value.matchAll(/"([^"]*)"|[^\s"]+/g)].map(([word, whole]) => phrase(whole ?? word)).filter((one) => one !== '""')
const dayOf = (time: number): string => new Date(time).toISOString().slice(0, 10)

const findMails = (isApart: boolean): AppFunction => async (parts) => {
  const found = (mail: Mail): JsonObject => (isApart ? foundApart(shown(mail), mail.bodyPreview ?? '', apartBy(parts)) : shown(mail))
  const { words, from, to, subject, folder, since, until, isUnread, hasFile } = parts.input
  const box = boxOf(parts.input)
  const after = isText(since) ? timeIn(since, 'since') : null
  const before = isText(until) ? timeIn(until, 'until') : null
  const search = [...(isText(words) ? wordsIn(words) : []), ...(isText(from) ? [`from:${phrase(from)}`] : []), ...(isText(to) ? [`to:${phrase(to)}`] : []), ...(isText(subject) ? [`subject:${phrase(subject)}`] : [])]
  const path = `${box.path}${isText(folder) ? '/mailFolders/{folder}' : ''}/messages`
  const values = { ...box.values, ...(isText(folder) && { folder: await folderNamed(parts, box, folder) }) }
  // whoever looks for a mail means none that was thrown away
  let away: string[] | null = isText(folder) ? [] : null
  const meets = async (mails: Mail[]): Promise<Mail[]> => {
    away ??= [await numberOf('junkemail'), await numberOf('deleteditems')]
    return mails.filter((mail) => {
      const at = Date.parse(mail.receivedDateTime!)
      return !away!.includes(mail.parentFolderId!) && (after === null || at >= after) && (before === null || at < before) && (isUnread !== true || mail.isRead === false) && (hasFile !== true || mail.hasAttachments === true)
    })
  }
  const numberOf = async (name: string): Promise<string> => ((await got(parts, `${box.path}/mailFolders/{name}`, { values: { ...box.values, name }, query: { $select: 'id' } })) as unknown as Folder).id
  if (search.length === 0) {
    // what sorts the list has to stand first in the filter: https://learn.microsoft.com/en-us/graph/api/user-list-messages
    const filter = [
      `receivedDateTime ge ${instant(after ?? 0)}`, ...(before === null ? [] : [`receivedDateTime lt ${instant(before)}`]), ...(isUnread === true ? ['isRead eq false'] : []), ...(hasFile === true ? ['hasAttachments eq true'] : []),
    ].join(' and ')
    const { all } = await listed<Mail>(parts, path, parts.limit + 1, { values, query: { $select: SHOWN, $filter: filter, $orderby: 'receivedDateTime desc' } }, meets)
    return { mails: all.map(found) }
  }
  // the search knows only whole days, in the time zone of the mailbox
  if (after !== null) search.push(`received>=${dayOf(after - DAY)}`)
  if (before !== null) search.push(`received<=${dayOf(before + DAY)}`)
  if (hasFile === true) search.push('hasAttachments:true')
  const { all, seen } = await listed<Mail>(parts, path, parts.limit + 1, { values, query: { $select: SHOWN, $search: `"${search.join(' ').replaceAll('"', '\\"')}"` } }, meets)
  if (seen >= MOST_SEARCHED && all.length <= parts.limit) parts.note(`The search of Outlook looks through the newest ${MOST_SEARCHED.toLocaleString('en')} mails that it finds. Narrow it with a time or a folder to see older ones.`)
  return { mails: all.map(found).sort((a, b) => Date.parse(b.at as string) - Date.parse(a.at as string)) }
}

const isSigned = (one: Attached): boolean => /^multipart\/signed/i.test(one.contentType ?? '')
const isSealed = (one: Attached): boolean => /^application\/(x-)?pkcs7-mime/i.test(one.contentType ?? '')
const isSignature = ({ type }: MimePart): boolean => /^application\/(x-)?pkcs7-signature$/.test(type)
const typeOf = (one: Attached): string => (one['@odata.type'] ?? '').replace(/^#?microsoft\.graph\./, '')

/**
 * What lies beside the text of a mail. Graph does not count what stands in the text (`hasAttachments`), and says to look for the pictures in the page:
 * https://learn.microsoft.com/en-us/graph/api/resources/message#properties. `always`: also when nothing speaks for it.
 */
export async function attachedTo(parts: Asks, box: Box, mail: Mail, always = false): Promise<Attached[]> {
  const hasPictures = mail.body?.contentType?.toLowerCase() === 'html' && namesPictures(mail.body.content ?? '')
  if (mail.hasAttachments !== true && !always && !hasPictures) return []
  if (mail.attachments && !hasPictures) return mail.attachments
  const ask = async (select: string): Promise<Attached[]> =>
    (await listed<Attached>(parts, `${box.path}/messages/{mail}/attachments`, 1_000, { values: { ...box.values, mail: inAnswer(mail.id, 'the number of the mail') }, query: { $select: select }, page: null })).all
  if (!hasPictures) return ask(ATTACHED)
  try {
    return await ask(`${ATTACHED},${NUMBER_IN_PAGE}`)
  } catch (error) {
    if (refusalIn(error) === null) throw error
    // then the names say which one is meant, as far as they can
    return ask(ATTACHED)
  }
}
async function bytesOf({ ask }: Asks, box: Box, mail: string, file: string, most: number): Promise<Uint8Array> {
  return (await ask({ method: 'GET', path: `${box.path}/messages/{mail}/attachments/{file}/$value` }, { ...box.values, mail, file: inAnswer(file, 'the number of a file at the mail') }, { asFile: most })).file!.bytes
}

const plain = (text: string): string => text.replace(/\r\n?/g, '\n').trim()
const isText_ = ({ type, name }: MimePart): boolean => name === null && (type === 'text/plain' || type === 'text/html')

/** What a mail holds. A signed one comes from Graph as one file, with the text and the files in it. */
interface Content { written: Written; all: Piece[]; pictures: MailPictures<Piece> }
export async function contentOf(parts: Pick<FunctionParts, 'ask' | 'note' | 'zone'>, box: Box, mail: Mail, attached: readonly Attached[]): Promise<Content> {
  const [first] = attached.filter((one) => one.isInline !== true)
  if (first && isSealed(first)) parts.note(`The mail of ${timeOf(mail.receivedDateTime)} is encrypted. Only the mail program of whoever got it can read it.`)
  if (first && isSigned(first)) {
    parts.note(`The mail of ${timeOf(mail.receivedDateTime)} is signed. Nobody has checked the signature here.`)
    const whole = partsOf(await bytesOf(parts, box, mail.id, first.id, MOST_SENT * 2))
    const every = everyPart(whole)
    const pieces = new Map(every.filter((one) => !isText_(one) && !isSignature(one) && !isPressed(one)).map((one, at): [MimePart, Piece] =>
      [one, { id: one.id ?? `part-${at}`, name: one.name ?? nameFor(one.type), type: one.type, size: one.bytes.length, isInline: one.isInline, bytes: async () => one.bytes }]))
    const all = [...pieces.values()]
    const pictures = new MailPictures(all)
    const look = (one: MimePart) => ({ type: one.type, parts: one.parts, isText: isText_(one), picture: placeIn(pieces.get(one)) })
    const invitation = await invitationOf(parts, every.filter((one) => isCalendar(one) && one.bytes.length <= MOST_OF_INVITATION), async (one) => textFrom(one.bytes, one.line))
    const sign = await pressedIn(every.filter(isPressed), async (one) => textFrom(one.bytes, one.line))
    return { written: { ...(await writtenIn(whole, every, look, (one) => textFrom(one.bytes, one.line))), sign, pictureOf: pictures.nameOf, invitation }, all, pictures }
  }
  const { contentType = 'text', content = '' } = mail.body ?? {}
  const isSign = (one: Attached): boolean => isPressed({ type: one.contentType })
  const sign = await pressedIn(attached.filter(isSign), async (one) => textFrom(await bytesOf(parts, box, mail.id, one.id, MB), one.contentType ?? undefined))
  const all = attached.filter((one) => !isSign(one)).map((one): Piece => {
    // a mail, an event or a person that was attached. Its name is the subject of it.
    const isItem = typeOf(one) === 'itemAttachment'
    const isLink = typeOf(one) === 'referenceAttachment'
    const name = isText(one.name) ? one.name : 'file'
    return {
      id: one.contentId ?? null, name: isItem && !/\.(eml|ics|vcf)$/i.test(name) ? `${name}.eml` : name, type: isItem ? 'message/rfc822' : (one.contentType ?? null), size: one.size ?? 0, isInline: one.isInline === true, ...(isLink && { isLink }),
      bytes: () => bytesOf(parts, box, mail.id, one.id, MOST_SENT * 2),
    }
  })
  const pictures = new MailPictures(all)
  return { written: { ...(contentType.toLowerCase() === 'html' ? { plain: '', pages: [content] } : { plain: plain(content), pages: [] }), sign, pictureOf: pictures.nameOf, invitation: await invitationOfMail(parts, box, mail) }, all, pictures }
}

const nameIn = (mail: Mail): string => `The mail of ${timeOf(mail.receivedDateTime)}`
function shortened(parts: Pick<FunctionParts, 'note'>, mail: Mail, text: string, most: number): string {
  if (text.length <= most) return text
  parts.note(`${nameIn(mail)} is longer: its first ${most.toLocaleString('en')} signs stand here.`)
  return text.slice(0, most).toWellFormed()
}
/** The same, and the message below which its sender has only pressed a sign. Graph gives its number only to an action that asks for the head of a mail (`PROOF`). */
export const withBelow = <Said extends JsonObject & { text: string }>(parts: Pick<FunctionParts, 'ask' | 'note' | 'zone'>, box: Box, mail: Mail, said: Said): Promise<Said> =>
  withLetterBelow(said, mail.internetMessageHeaders?.find(({ name }) => name.toLowerCase() === 'in-reply-to')?.value, async (number) => {
    const query = { $select: `${SHOWN},body`, $filter: `internetMessageId eq ${quoted(`<${number}>`)}` }
    const below = (await listed<Mail>(parts, `${box.path}/messages`, 5, { values: box.values, query })).all.find((one) => one.conversationId === mail.conversationId && one.isDraft !== true)
    return below === undefined ? null : { from: below.from?.emailAddress?.address ?? '', at: timeOf(below.receivedDateTime), written: (await contentOf(parts, box, below, [])).written }
  })
/** What the sender has written now, and what stood in the mails before. */
export const partsIn = (parts: Pick<FunctionParts, 'note'>, mail: Mail, written: Written, most: number, apart: Apart): InParts => inParts(written, mail.subject ?? '', most, parts.note, nameIn(mail), apart)
/** What an action says of each mail. Every version goes on saying what it said: the first one nothing of the sender, the second one the text in one piece. */
interface Says { sender: boolean; parts: boolean; /** Whether the mailbox stands only in the copy. */ copy?: boolean; /** What the mail server of the company has written above it stands for itself. */ apart?: true }
function saidIn(says: Says, parts: Pick<FunctionParts, 'note' | 'settings'>, mail: Mail, written: Written, most: number): JsonObject & { text: string } {
  if (says.parts) return { ...partsIn(parts, mail, written, most, says.apart ? apartBy(parts) : null) }
  const { text, ...hidden } = wholeText(written)
  noteHidden(hidden, parts.note, nameIn(mail))
  return { text: shortened(parts, mail, text, most) }
}

/** With its page in it a mail can be longer than other answers. */
export const MOST_PAGE = 40 * MB
const readMail = (says: Says & { pictures: boolean }): AppFunction => async (parts) => {
  const { input } = parts
  const box = boxOf(input)
  const mail = jsonIn(await parts.ask({ method: 'GET', path: `${box.path}/messages/{mail}`, query: { $select: `${SHOWN},body${says.sender ? `,${PROOF}` : ''}` } }, { ...box.values, mail: input.mail! }, { asFile: MOST_PAGE })) as unknown as Mail
  const { written, all, pictures } = await contentOf(parts, box, mail, await attachedTo(parts, box, mail, says.pictures))
  const read = (note: (text: string) => void) => saidIn(says, { note, settings: parts.settings }, mail, written, MOST_TEXT)
  const said = await withBelow(parts, box, mail, await withAll({ parts, all: says.pictures ? all : filesAt(all), pictures: says.pictures ? pictures : null, most: MOST_SENT * 2 }, read, ({ name, type }, bytes) => (type === 'message/rfc822' ? itemIn(bytes, name) : null)))
  const proof = says.sender && proofOf(mail, parts.settings.mail_checked_by)
  if (proof) noteSenders(parts, [proof])
  const copy = says.copy && (await copiesIn(parts)(mail))
  if (copy) noteInCopy(parts, copy)
  noteOlder(parts, [said])
  noteSign(parts, said)
  return { ...shown(mail), ...proof, ...copy, ...said }
}
/** Graph says only that something of Outlook is attached. What it is stands at its beginning: https://learn.microsoft.com/en-us/graph/api/attachment-get */
function itemIn(bytes: Uint8Array, name: string): { name: string; type: string } | null {
  const begin = new TextDecoder().decode(bytes.subarray(0, 40))
  const kind = /^\s*BEGIN:VCALENDAR/i.test(begin) ? ['ics', 'text/calendar'] : /^\s*BEGIN:VCARD/i.test(begin) ? ['vcf', 'text/vcard'] : null
  return kind && { name: name.replace(/\.eml$/i, `.${kind[0]}`), type: kind[1]! }
}

const MOST_READ = 100
const readConversation = (says: Says): AppFunction => async (parts) => {
  const { input } = parts
  const box = boxOf(input)
  // together with an order Graph calls this filter too complex, so they are sorted here
  const { all } = await listed<Mail>(parts, `${box.path}/messages`, MOST_SEARCHED, {
    values: box.values, query: { $select: `${SHOWN},body${says.sender ? `,${PROOF}` : ''}`, $filter: `conversationId eq ${quoted(String(input.conversation))}`, $expand: `attachments($select=${ATTACHED})` }, page: 20, asFile: MOST_PAGE,
  }, (mails) => mails.filter(({ isDraft }) => isDraft !== true))
  all.sort((a, b) => Date.parse(a.receivedDateTime!) - Date.parse(b.receivedDateTime!))
  const last = all.slice(-Math.min(parts.limit, MOST_READ))
  if (last.length < all.length) parts.note(`This conversation has ${all.length} mails. These are the last ${last.length}.`)
  const most = Math.max(2_000, Math.floor((3 * MOST_TEXT) / Math.max(last.length, 1)))
  const mails: JsonObject[] = []
  for (const mail of last) {
    const { written, all: beside } = await contentOf(parts, box, mail, await attachedTo(parts, box, mail))
    mails.push({ ...shown(mail), ...(says.sender && proofOf(mail, parts.settings.mail_checked_by)), ...saidIn(says, parts, mail, written, most), files: filesAt(beside).map(({ name }) => name) })
  }
  noteSenders(parts, mails)
  if (!says.parts) return { mails }
  const own = withoutSeen(mails as Array<JsonObject & InParts>, says.apart ? apartBy(parts) : null)
  noteOlder(parts, own)
  return { mails: own }
}

// ── Writing ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const somebody = (address: string): Json => ({ emailAddress: { address } })
interface Made { draft: string; conversation: string }

async function filesFor(parts: Pick<FunctionParts, 'input' | 'file'>): Promise<AppFile[]> {
  const files = textsIn(parts.input.files).map((id) => parts.file(id))
  const size = files.reduce((sum, file) => sum + file.size, 0)
  if (size > MOST_SENT) throw new BadInput(`These files have ${Math.ceil(size / 100_000) / 10} MB together, and a mail takes at most 25 MB. Put them into OneDrive or SharePoint and send the links.`)
  return files
}

async function attach(parts: FunctionParts, box: Box, draft: string, file: AppFile): Promise<void> {
  const path = `${box.path}/messages/{draft}/attachments`
  const values = { ...box.values, draft }
  if (file.size < MOST_AT_ONCE) {
    const body = { '@odata.type': '#microsoft.graph.fileAttachment', name: file.name, contentType: file.type, contentBytes: base64Of(await wholeOf(file, MOST_AT_ONCE)) }
    await sent(parts, 'POST', path, { values, body, how: { prepares: true } })
    return
  }
  const { value } = await sent(parts, 'POST', `${path}/createUploadSession`, { values, body: { AttachmentItem: { attachmentType: 'file', name: file.name, size: file.size, contentType: file.type } }, how: { prepares: true, mayRepeat: true } })
  await sentInParts(parts, 'mail-files', (value as { uploadUrl: string }).uploadUrl, file, { prepares: true })
}

/** What this mail comes from. Null: it is a new one. */
export interface From { mail: Json; as: 'createReply' | 'createReplyAll' | 'createForward' }
type Body = NonNullable<Mail['body']>
/** Outlook itself writes the words alone beside a page, for whoever reads no HTML. */
const bodyOf = ({ input: { text, marked }, below }: Pick<FunctionParts, 'input' | 'below'>): Body =>
  marked === true ? { contentType: 'html', content: htmlWith(letterOf(String(text ?? '')).html, below) } : { contentType: 'text', content: wordsWith(String(text ?? ''), below) }
/** Our text above the mail that goes on, as Outlook writes it. */
function above(ours: Body, { contentType = 'text', content = '' }: Body): Body {
  const isPage = contentType.toLowerCase() === 'html'
  if (!isPage && ours.contentType === 'text') return { contentType: 'text', content: `${ours.content}\n\n${content}` }
  const [first, old] = [`<div>${ours.contentType === 'html' ? ours.content : asHtml(ours.content!)}</div><br>`, isPage ? content : `<div>${asHtml(content)}</div>`]
  return { contentType: 'html', content: /<body[^>]*>/i.test(old) ? old.replace(/<body[^>]*>/i, (tag) => `${tag}${first}`) : `${first}${old}` }
}
/** Nobody but its owner sees a draft, so when something goes wrong here, nothing has happened. */
async function makeDraft(parts: FunctionParts, box: Box, from: From | null): Promise<Made> {
  const { input } = parts
  const [to, cc, bcc] = [addressesIn(input.to), addressesIn(input.cc), addressesIn(input.bcc)]
  const files = await filesFor(parts)
  const marks = { singleValueExtendedProperties: [{ id: MARK, value: parts.run.uuid! }] }
  const content = {
    body: bodyOf(parts) as Json, ...(to.length > 0 && { toRecipients: to.map(somebody) }), ccRecipients: cc.map(somebody), bccRecipients: bcc.map(somebody),
    ...(isText(input.mailbox) && { from: somebody(input.mailbox) }), ...marks,
  }
  // Graph takes only names with x-, and only in a new mail. An answer has it as the property that Exchange makes such a line from.
  const [inNew, inAnswered] = !parts.aiWords ? [{}, {}] : [
    { internetMessageHeaders: [{ name: SAYS, value: DISCLOSURE.value }] },
    { singleValueExtendedProperties: [...marks.singleValueExtendedProperties, { id: `String {00020386-0000-0000-C000-000000000046} Name ${SAYS}`, value: DISCLOSURE.value }] },
  ]
  const how = { prepares: true } as const
  // Graph writes the old mail below its answer. Only what somebody has seen before goes out, so our text takes the place of all of it.
  const asked = from !== null
    ? sent(parts, 'POST', `${box.path}/messages/{from}/${from.as}`, { values: { ...box.values, from: from.mail }, body: { message: marks }, how: { ...how, asFile: MOST_PAGE } })
    : sent(parts, 'POST', `${box.path}/messages`, { values: box.values, body: { subject: String(input.subject ?? ''), ...content, ...inNew }, how })
  const answer = await asked.catch(async (error: unknown) => {
    // perhaps only the answer was lost, and the next try is another call that does not know of this draft
    if (refusalIn(error) === null) await cleared(parts, box).catch(() => undefined)
    throw error
  })
  const value = (answer.file === null ? answer.value : jsonIn(answer)) as unknown as Mail
  const { id, conversationId = '', body: old = {} } = value
  if (!isText(id)) throw new TypeError('This is no draft.')
  try {
    // only a mail that goes on as a whole keeps the old one below
    const body = { ...content, ...inAnswered, ...(from?.as === 'createForward' && { body: above(bodyOf(parts), old) as Json }) }
    const change = (values: JsonObject) => sent(parts, 'PATCH', `${box.path}/messages/{id}`, { values: { ...box.values, id }, body: values, how: { ...how, mayRepeat: true } })
    // "[EXTERNAL]" before the subject is from our own mail server: whoever has written to us has never seen it, and their mailbox looks for the subject that it knows
    const title = from === null || from.as === 'createForward' ? null : withoutMark(value.subject ?? '')
    if (from !== null) {
      const now = (await change({ ...body, ...(title?.mark && { subject: title.subject }) })).value as unknown as Mail | undefined
      // it stays in its conversation, whatever its subject is
      if (title?.mark && isText(now?.conversationId) && now.conversationId !== conversationId) await change({ subject: value.subject! })
    }
    for (const file of files) await attach(parts, box, id, file)
  } catch (error) {
    await thrownAway(parts, box, id).catch(() => undefined)
    throw error
  }
  return { draft: id, conversation: conversationId }
}
const thrownAway = (parts: Asks, box: Box, draft: string): Promise<unknown> => sent(parts, 'DELETE', `${box.path}/messages/{draft}`, { values: { ...box.values, draft }, how: { takes: [404], prepares: true, mayRepeat: true } })

/** What a try before this one has begun and not finished. */
async function cleared(parts: FunctionParts, box: Box): Promise<void> {
  const filter = `singleValueExtendedProperties/Any(ep: ep/id eq ${quoted(MARK)} and ep/value eq ${quoted(parts.run.uuid!)})`
  const { all } = await listed<Mail>(parts, `${box.path}/mailFolders/drafts/messages`, 10, { values: box.values, query: { $select: 'id,isDraft', $filter: filter } })
  for (const { id } of all) await thrownAway(parts, box, inAnswer(id, 'the number of the draft of before'))
}

/** The draft of this call, whole and with its files. It is made once, however often the call runs. */
async function readyDraft(parts: FunctionParts, box: Box, from: From | null): Promise<Made & { isNew: boolean }> {
  const { known, writeDown } = parts
  if (known !== null && isText(known.draft)) return { draft: known.draft, conversation: String(known.conversation), isNew: false }
  if (known === null) await writeDown({ begun: true })
  else await cleared(parts, box)
  const made = await makeDraft(parts, box, from)
  await writeDown({ ...made })
  return { ...made, isNew: true }
}

const draftMail: AppFunction = async (parts) => {
  const { draft, conversation } = await readyDraft(parts, boxOf(parts.input), isText(parts.input.answerTo) ? { mail: parts.input.answerTo, as: 'createReply' } : null)
  return { draft, conversation }
}

/** As many of the newest mails of a conversation as are looked at. */
const MOST_ANSWERED = 200
/** What has gone to those who get ours since, in the same conversation: from this mailbox, or from a colleague who has answered from an address of their own. */
const answeredSince: Answered = async (parts) => {
  const { input } = parts
  const box = boxOf(input)
  const mail = await parts.ask({ method: 'GET', path: `${box.path}/messages/{mail}`, query: { $select: 'conversationId' } }, { ...box.values, mail: input.mail! }, { takes: [404] })
  // there is nothing to answer any more, and the answer itself says so
  if (mail.status === 404) return { conversation: '', answers: [] }
  const talk = inAnswer((mail.value as unknown as Mail).conversationId, 'the number of the conversation')
  const since = Date.parse(parts.since)
  const { all } = await listed<Mail>(parts, `${box.path}/messages`, MOST_ANSWERED, { values: box.values, query: { $select: `${SHOWN},internetMessageHeaders`, $filter: `conversationId eq ${quoted(talk)}` }, page: 50 },
    (mails) => mails.filter(({ isDraft, receivedDateTime: at }) => isDraft !== true && Date.parse(at ?? '') > since))
  if (all.length === 0) return { conversation: talk, answers: [] }
  const sentItems = ((await parts.ask({ method: 'GET', path: `${box.path}/mailFolders/sentitems`, query: { $select: 'id' } }, box.values)).value as { id?: string }).id
  const own = async (): Promise<string> => {
    if (isText(input.mailbox)) return input.mailbox
    const { mail: address, userPrincipalName: name } = (await parts.ask({ method: 'GET', path: '/me', query: { $select: 'mail,userPrincipalName' } })).value as { mail?: string | null; userPrincipalName?: string }
    return address ?? name ?? ''
  }
  const found: FoundThere[] = []
  for (const one of all) {
    const from = one.from?.emailAddress
    const headOf = (name: string) => one.internetMessageHeaders?.find((line) => line.name.toLowerCase() === name.toLowerCase())?.value
    if (!isText(from?.address) || isByProgram(headOf)) continue
    if (!(await isOfCompany({ from: from.address, to: [...mailsOf(one.toRecipients), ...mailsOf(one.ccRecipients)], isSent: one.parentFolderId === sentItems }, addressesIn(input.to), own))) continue
    found.push({ message: one.id, by: isText(from.name) ? from.name : from.address, text: (one.bodyPreview ?? '').replace(/\s+/g, ' ').trim(), at: Date.parse(one.receivedDateTime!) })
  }
  return answersOf(talk, found, parts)
}
export const ANSWERED: Readonly<Record<string, Answered>> = { 'answered-since': answeredSince }

/** Exchange makes a mail of this class of each report, also of one that came from outside: https://learn.microsoft.com/en-us/openspecs/exchange_server_protocols/ms-oxcmail/d0b2d172-ec08-4c01-b43f-377b860cba1b */
const CLASS = 'String 0x001A'
const MOST_REPORTS = 300
const cameBack: CameBack = async (parts) => {
  const box = boxOf(parts.input)
  const filter = `receivedDateTime ge ${instant(timeIn(parts.since, 'since'))} and singleValueExtendedProperties/Any(ep: ep/id eq ${quoted(CLASS)} and startswith(ep/value, 'REPORT.'))`
  const { all } = await listed<Mail>(parts, `${box.path}/messages`, MOST_REPORTS, { values: box.values, query: { $select: 'id,conversationId,receivedDateTime', $filter: filter, $orderby: 'receivedDateTime desc' } })
  const reports = (await each(all, async ({ id, conversationId, receivedDateTime: at }): Promise<MailReport | null> => {
    // as it went over the net: https://learn.microsoft.com/en-us/graph/outlook-get-mime-message
    const { status, file } = await parts.ask({ method: 'GET', path: `${box.path}/messages/{mail}/$value` }, { ...box.values, mail: id }, { takes: [404], asFile: MOST_PAGE })
    const report = status === 404 ? null : reportIn(file!.bytes)
    return report && { id, at: Date.parse(at!), conversation: conversationId ?? null, ...report }
  }, 4)).filter((one) => one !== null)
  return reportedOf(reports, parts.sent, {
    conversation: ({ output }) => ((output as JsonObject | null)?.conversation as string | undefined) ?? null, mark: null,
    numberOf: async ({ output }) => {
      const id = (output as JsonObject | null)?.mail
      const mail = isText(id) ? await mailWith(parts, box, id, 'internetMessageId') : null
      return mail?.internetMessageId ?? null
    },
  })
}
export const CAME_BACK: Readonly<Record<string, CameBack>> = { 'came-back': cameBack }

/** Null: there is no such mail any more. */
async function mailWith({ ask }: Asks, box: Box, mail: string, select: string): Promise<Mail | null> {
  const { status, value } = await ask({ method: 'GET', path: `${box.path}/messages/{mail}`, query: { $select: select } }, { ...box.values, mail }, { takes: [404] })
  return status === 404 ? null : (value as unknown as Mail)
}

/** Only a draft: the number of any other mail would throw that one away. */
const deleteDraft: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const box = boxOf(input)
  const draft = String(input.draft)
  const mail = await mailWith(parts, box, draft, 'id,isDraft,parentFolderId')
  if (mail === null && known === null) throw new BadInput(`There is no draft "${startOf(draft, 40)}".`)
  if (mail?.isDraft === false) throw new BadInput('This mail is no draft: it was sent, or it came from somebody.')
  if (known === null) await writeDown({ begun: true, folder: mail!.parentFolderId ?? '' })
  // the first try has thrown it away already, so it lies in another folder now
  else if (mail === null || mail.parentFolderId !== known.folder) return {}
  // Once in one try: a draft keeps its number among the deleted mails, and the second one would delete it there for good
  await sent(parts, 'DELETE', `${box.path}/messages/{draft}`, { values: { ...box.values, draft }, how: { takes: [404] } })
  return {}
}

const GONE = 'The draft of this mail is gone: the try before this one has sent it, or somebody has deleted it. Look among the sent mails.'
/** `as`: how it comes from the mail that the input names. Null: it is a new one. */
export const sendMail = (as: From['as'] | null): AppFunction => async (parts) => {
  const { input, writeDown } = parts
  if (addressesIn(input.to).length === 0) throw new BadInput('Say to whom it goes.')
  const box = boxOf(input)
  const { draft, conversation, isNew } = await readyDraft(parts, box, as === null ? null : { mail: input.mail!, as })
  const answer = { mail: draft, conversation }
  if (!isNew) {
    const mail = await mailWith(parts, box, draft, 'id,isDraft')
    if (mail === null) parts.note(GONE)
    if (mail === null || mail.isDraft === false) return answer
  }
  try {
    const { status } = await sent(parts, 'POST', `${box.path}/messages/{draft}/send`, { values: { ...box.values, draft }, how: isNew ? {} : { takes: [404] } })
    if (status === 404) parts.note(GONE)
  } catch (error) {
    // nobody has sent it, so nobody should find it among the drafts and wonder
    if (refusalIn(error) !== null) await writeDown({ begun: true }).then(() => thrownAway(parts, box, draft)).catch(() => undefined)
    throw error
  }
  return answer
}

// ── Moving and marking ────────────────────────────────────────────────────────────────────────────────────────────────

/** Gives the folder where it was, so the same action puts it back. A mail keeps its number here when it is moved. */
export const moveMail: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const box = boxOf(input)
  const mail = String(input.mail)
  const to = await folderNamed(parts, box, String(input.folder))
  let folder = known === null ? null : String(known.folder)
  if (folder === null) {
    folder = ((await got(parts, `${box.path}/messages/{mail}`, { values: { ...box.values, mail }, query: { $select: 'id,parentFolderId' } })) as unknown as Mail).parentFolderId!
    await writeDown({ folder })
  }
  await sent(parts, 'POST', `${box.path}/messages/{mail}/move`, { values: { ...box.values, mail }, body: { destinationId: to }, how: { mayRepeat: true } })
  return { folder }
}

interface Marks { isRead?: boolean; flag?: { flagStatus?: string }; categories?: string[] }
/** Gives what stood there before, in the words of the input. */
const markMail: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const box = boxOf(input)
  const values = { ...box.values, mail: input.mail! }
  const body = {
    ...(typeof input.isRead === 'boolean' && { isRead: input.isRead }), ...(typeof input.isFlagged === 'boolean' && { flag: { flagStatus: input.isFlagged ? 'flagged' : 'notFlagged' } }),
    ...(Array.isArray(input.categories) && { categories: textsIn(input.categories) }),
  }
  if (Object.keys(body).length === 0) throw new BadInput('Say what to change: "isRead", "isFlagged" or "categories".')
  let before = known
  if (before === null) {
    const { isRead, flag, categories } = (await got(parts, `${box.path}/messages/{mail}`, { values, query: { $select: 'id,isRead,flag,categories' } })) as unknown as Marks
    before = { ...('isRead' in body && { isRead: isRead === true }), ...('flag' in body && { isFlagged: flag?.flagStatus === 'flagged' }), ...('categories' in body && { categories: categories ?? [] }) }
    await writeDown(before)
  }
  await sent(parts, 'PATCH', `${box.path}/messages/{mail}`, { values, body, how: { mayRepeat: true } })
  return before
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-mails': findMails(false), 'find-mails-apart': findMails(true), 'read-mail-apart': readMail({ sender: true, parts: true, pictures: true, copy: true, apart: true }), 'read-conversation-apart': readConversation({ sender: true, parts: true, apart: true }), 'read-mail': readMail({ sender: false, parts: false, pictures: false }), 'read-mail-and-sender': readMail({ sender: true, parts: false, pictures: false }), 'read-mail-in-parts': readMail({ sender: true, parts: true, pictures: false }), 'read-mail-and-pictures': readMail({ sender: true, parts: true, pictures: true }), 'read-mail-to-whom': readMail({ sender: true, parts: true, pictures: true, copy: true }),
  'read-conversation': readConversation({ sender: false, parts: false }), 'read-conversation-and-sender': readConversation({ sender: true, parts: false }), 'read-conversation-in-parts': readConversation({ sender: true, parts: true }),
  'find-folders': findFolders, 'draft-mail': draftMail, 'delete-draft': deleteDraft, 'send-mail': sendMail(null), 'answer-mail': sendMail('createReply'),
  'move-mail': moveMail, 'mark-mail': markMail,
}
