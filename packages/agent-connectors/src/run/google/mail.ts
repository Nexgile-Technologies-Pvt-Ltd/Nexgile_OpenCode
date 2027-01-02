/**
 * Gmail: https://developers.google.com/workspace/gmail/api/reference/rest
 *
 * Gmail knows no key against repeats. So a mail goes out as a draft first, which only its owner sees: a draft can be sent once, and then it is
 * gone. A line in the head of the mail holds our number, by which a draft and a sent mail are found again.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../calls/fill.ts'
import { decoded } from '../../calls/html.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { AppFunction, AppFile, FunctionParts } from '../index.ts'
import { type Answered, answersOf, type FoundThere, isOfCompany } from '../answered.ts'
import { wholeOf } from '../files.ts'
import { type Piece, withAll } from '../mail-files.ts'
import { addressesIn, type Asks, each, got, instant, jsonIn, refusalIn, sent, textsIn, timeIn } from '../asking.ts'
import { isByProgram } from '../automatic.ts'
import { type CameBack, type MailReport, reportedOf, reportIn } from '../came-back.ts'
import { inAnswer, isText, withId } from '../common.ts'
import { DISCLOSURE } from '../disclosure.ts'
import { isInCopy, noteInCopy } from '../in-copy.ts'
import { answersElsewhere, noteSenders, type SenderIs, senderOf } from '../sender.ts'
import { listed } from './common.ts'
import { htmlWith, wordsWith } from '../texts/below.ts'
import { invitationOf, isCalendar, MOST_OF_INVITATION } from '../texts/invitation.ts'
import { letterOf, pageOf } from '../texts/letter.ts'
import { apartBy, foundApart, inParts, type InParts, noteHidden, noteOlder, wholeText, withoutSeen, type Written, writtenIn } from '../texts/mail.ts'
import { MailPictures, nameFor, placeIn } from '../texts/mail-pictures.ts'
import { textFrom } from '../texts/mime.ts'
import { isPressed, noteSign, pressedIn, withLetterBelow } from '../texts/pressed.ts'
import { describedMail, fromBase64, mailOf, peopleIn } from './mime.ts'

interface Part { mimeType?: string; filename?: string; headers?: Array<{ name: string; value: string }>; body?: { size?: number; data?: string; attachmentId?: string }; parts?: Part[] }
interface Mail { id: string; threadId: string; labelIds?: string[]; snippet?: string; internalDate?: string; payload?: Part }

const MB = 1024 * 1024
/** What Gmail lets a person send: https://support.google.com/mail/answer/6584 */
export const MOST_SENT = 25 * MB
/** The list says only numbers, and each mail costs 20 of the 6,000 units that a person has in a minute. */
const MOST_FOUND = 100
const MOST_TEXT = 100_000
/** The same of a mail that starts something. */
const MOST_CAME = 20_000
const MARK = 'X-Nexgile-Call'
const HEAD = ['From', 'To', 'Cc', 'Subject', 'Reply-To', 'Message-ID', 'References', MARK]

const headOf = ({ payload }: Mail, name: string): string | undefined => payload?.headers?.find((one) => one.name.toLowerCase() === name.toLowerCase())?.value
const everyPart = (part: Part): Part[] => [part, ...(part.mimeType === 'message/rfc822' ? [] : (part.parts ?? []).flatMap(everyPart))]
const isFile = ({ filename, mimeType = '', body }: Part): boolean => !isPressed({ type: mimeType }) && (isText(filename) || mimeType === 'message/rfc822' || (body?.attachmentId !== undefined && !mimeType.startsWith('text/') && !mimeType.startsWith('multipart/')))
const filesIn = (mail: Mail): Part[] => everyPart(mail.payload ?? {}).filter(isFile)
const nameOf = (part: Part): string => (isText(part.filename) ? part.filename : nameFor(part.mimeType ?? ''))

/** The labels of the person by their names. Those of Gmail itself are called as they are written: INBOX, UNREAD. */
async function labelsOf(parts: Asks): Promise<Array<{ id: string; name: string; type?: string }>> {
  return ((await got(parts, '/users/me/labels')) as unknown as { labels?: Array<{ id: string; name: string; type?: string }> }).labels ?? []
}
/** https://developers.google.com/workspace/gmail/api/guides/labels#types_of_labels */
const OF_GMAIL = /^(INBOX|UNREAD|STARRED|IMPORTANT|SENT|DRAFT|SPAM|TRASH|CATEGORY_(PERSONAL|SOCIAL|PROMOTIONS|UPDATES|FORUMS))$/
async function labelsNamed(parts: Asks, asked: readonly string[]): Promise<Array<{ id: string; name: string }>> {
  if (asked.every((name) => OF_GMAIL.test(name))) return asked.map((name) => ({ id: name, name }))
  const there = await labelsOf(parts)
  return asked.map((name) => {
    const found = there.find((one) => one.id === name || one.name.toLowerCase() === name.trim().toLowerCase())
    if (found) return found
    const own = there.filter(({ type }) => type === 'user').map((one) => `"${one.name}"`)
    throw new BadInput(`This mailbox has no label "${startOf(name, 100)}". ${own.length === 0 ? 'It has only those of Gmail itself, such as INBOX.' : `It has ${own.slice(0, 50).join(', ')}, and those of Gmail itself, such as INBOX.`}`)
  })
}

function shown(mail: Mail, names: ReadonlyMap<string, string>): JsonObject {
  const [from] = peopleIn(headOf(mail, 'From'))
  return {
    mail: mail.id, conversation: mail.threadId, from: from?.mail ?? headOf(mail, 'From') ?? '', fromName: from?.name ?? null,
    to: peopleIn(headOf(mail, 'To')).map((one) => one.mail), cc: peopleIn(headOf(mail, 'Cc')).map((one) => one.mail), subject: headOf(mail, 'Subject') ?? '', at: instant(Number(mail.internalDate ?? 0)),
    about: decoded(mail.snippet ?? ''), isUnread: (mail.labelIds ?? []).includes('UNREAD'), labels: (mail.labelIds ?? []).map((id) => names.get(id) ?? id),
  }
}
/** Whether it comes from the address in it. What this mailbox has sent itself, nobody has to prove. */
function proofOf(mail: Mail, before: string | undefined): { sender: SenderIs | null; answersTo: string[] } {
  const from = peopleIn(headOf(mail, 'From'))[0]?.mail ?? ''
  return {
    sender: (mail.labelIds ?? []).includes('SENT') ? 'proven' : senderOf({ head: mail.payload?.headers, from, by: 'google', before }),
    answersTo: answersElsewhere(peopleIn(headOf(mail, 'Reply-To')).map((one) => one.mail), from),
  }
}
/**
 * The addresses over which this mail has come into the mailbox, also another name of it. Google writes both lines when it takes the mail in: "the address that was
 * used by the service to reach the recipient" (https://www.rfc-editor.org/rfc/rfc9228#section-4), and for whom it was handed over
 * (https://www.rfc-editor.org/rfc/rfc5321#section-4.4).
 */
function ownIn({ payload }: Mail): string[] {
  const lines = (name: string): string[] => (payload?.headers ?? []).flatMap((one) => (one.name.toLowerCase() === name ? [one.value] : []))
  const handed = lines('received').flatMap((line) => (/\bby mx\.google\.com\b/i.test(line) ? [/\bfor <([^<>\s]+)>/i.exec(line)?.[1]] : []))
  return [...lines('delivered-to').flatMap((line) => peopleIn(line).map((one) => one.mail)), ...handed].filter(isText)
}
const copyOf = (mail: Mail): { inCopy: boolean | null } => {
  const [from, to, cc] = ['From', 'To', 'Cc'].map((name) => peopleIn(headOf(mail, name)).map((one) => one.mail)) as [string[], string[], string[]]
  return { inCopy: isInCopy({ from: from[0] ?? '', to, cc }, ownIn(mail)) }
}
/** The names are asked for only when a label of the person is among them. */
async function namesFor(parts: Asks, mails: readonly Mail[]): Promise<Map<string, string>> {
  return new Map(mails.some(({ labelIds = [] }) => labelIds.some((id) => id.startsWith('Label_'))) ? (await labelsOf(parts)).map(({ id, name }) => [id, name]) : [])
}

/** Null: it was deleted since. */
async function mailWith({ ask }: Asks, id: string, format: 'metadata' | 'full'): Promise<Mail | null> {
  const { status, value } = await ask({ method: 'GET', path: '/users/me/messages/{id}', query: { format, ...(format === 'metadata' && { metadataHeaders: HEAD }) } }, { id: inAnswer(id, 'the number of a mail') }, { takes: [404] })
  return status === 404 ? null : (value as unknown as Mail)
}
const there = <One>(all: ReadonlyArray<One | null>): One[] => all.filter((one): one is One => one !== null)

// ── Finding and reading ───────────────────────────────────────────────────────────────────────────────────────────────

/** A value in the search of Gmail. A quotation mark would end it. */
const quoted = (value: string): string => `"${value.replace(/["\r\n]+/g, ' ').trim()}"`
const seconds = (at: number): string => String(Math.floor(at / 1000))

/** Their numbers, the newest first. */
async function numbersOf(parts: Asks, q: string | undefined, labels: ReadonlyArray<{ id: string }>, most: number): Promise<{ all: Array<{ id: string }> }> {
  const found = await listed<{ id: string }>(parts, '/users/me/messages', 'messages', most, { query: { q, labelIds: labels.map(({ id }) => id) }, page: 500 })
  // an empty list says that it is one
  if (found.last.messages === undefined && found.last.resultSizeEstimate === undefined) throw new TypeError('This is no list of mails.')
  return found
}

const findMails = (isApart: boolean): AppFunction => async (parts) => {
  const { words, from, to, subject, label, since, until, isUnread, hasFile } = parts.input
  const query = [
    isText(from) && `from:${quoted(from)}`, isText(to) && `to:${quoted(to)}`, isText(subject) && `subject:${quoted(subject)}`,
    since !== undefined && since !== null && `after:${seconds(timeIn(since, 'since'))}`, until !== undefined && until !== null && `before:${seconds(timeIn(until, 'until'))}`,
    isUnread === true && 'is:unread', isUnread === false && 'is:read', hasFile === true && 'has:attachment',
  ].filter((one) => one !== false)
  if (isText(words)) query.unshift(query.length === 0 ? words.trim() : `(${words.trim()})`)
  const labels = isText(label) ? await labelsNamed(parts, [label]) : []
  const most = Math.min(parts.limit, MOST_FOUND)
  const found = await numbersOf(parts, query.join(' ') || undefined, labels, most + 1)
  const isCut = found.all.length > most && parts.limit > most
  if (isCut) parts.note(`These are the newest ${most} mails, and there are more. Narrow the search to see others.`)
  const mails = there(await each(isCut ? found.all.slice(0, most) : found.all, ({ id }) => mailWith(parts, id, 'metadata')))
  const names = await namesFor(parts, mails)
  const inOurWords = mails.map((mail) => shown(mail, names))
  return { mails: isApart ? inOurWords.map((mail) => foundApart(mail, String(mail.about ?? ''), apartBy(parts))) : inOurWords }
}

/** The bytes of a part. A large one has a number, by which it is asked for. JSON holds it as a text that is longer by a third. */
async function bytesOf({ ask }: Asks, mail: string, { body }: Part, most: number): Promise<Uint8Array> {
  if (body?.data !== undefined) return fromBase64(body.data)
  if (body?.attachmentId === undefined) return new Uint8Array()
  const { data } = jsonIn(await ask({ method: 'GET', path: '/users/me/messages/{mail}/attachments/{id}' }, { mail: inAnswer(mail, 'the number of the mail'), id: body.attachmentId }, { asFile: Math.ceil(most * 1.4) + 10_000 }))
  return fromBase64(data as string)
}

interface Content { written: Written; all: Piece[]; pictures: MailPictures<Piece> }
async function contentOf(parts: Asks & Pick<FunctionParts, 'zone'>, mail: Mail): Promise<Content> {
  const head = (part: Part, name: string): string | undefined => part.headers?.find((one) => one.name.toLowerCase() === name)?.value
  const pieces = new Map(filesIn(mail).map((part, at): [Part, Piece] => {
    const isInline = /^\s*inline/i.test(head(part, 'content-disposition') ?? '')
    return [part, { id: head(part, 'content-id') ?? `part-${at}`, name: nameOf(part), type: part.mimeType ?? null, size: part.body?.size ?? 0, isInline, bytes: () => bytesOf(parts, mail.id, part, MOST_SENT * 2) }]
  }))
  const all = [...pieces.values()]
  const pictures = new MailPictures(all)
  const look = (part: Part) => ({
    type: part.mimeType ?? '', parts: part.mimeType === 'message/rfc822' ? [] : (part.parts ?? []), isText: /^text\/(?:plain|html)$/i.test(part.mimeType ?? '') && !isFile(part), picture: placeIn(pieces.get(part)),
  })
  const written = await writtenIn<Part>(mail.payload ?? {}, everyPart(mail.payload ?? {}), look, async (part) => textFrom(await bytesOf(parts, mail.id, part, 5 * MB), head(part, 'content-type')))
  const calendars = everyPart(mail.payload ?? {}).filter((part) => isCalendar({ type: part.mimeType, name: part.filename }) && (part.body?.size ?? 0) <= MOST_OF_INVITATION)
  const sign = await pressedIn(everyPart(mail.payload ?? {}).filter(({ mimeType }) => isPressed({ type: mimeType })), async (part) => textFrom(await bytesOf(parts, mail.id, part, MB), head(part, 'content-type')))
  return { written: { ...written, sign, pictureOf: pictures.nameOf, invitation: await invitationOf(parts, calendars, async (part) => textFrom(await bytesOf(parts, mail.id, part, MOST_OF_INVITATION), head(part, 'content-type'))) }, all, pictures }
}
const nameIn = (mail: Mail): string => `The mail of ${instant(Number(mail.internalDate ?? 0))}`
/** The text of a mail: in its parts, or in one piece as the older versions say it. */
function saidIn(says: Pick<Says, 'parts' | 'apart'>, { note, settings }: Pick<FunctionParts, 'note' | 'settings'>, mail: Mail, written: Written, most = MOST_TEXT): JsonObject & { text: string } {
  // what the sender has written now, and what stood in the mails before
  if (says.parts) return { ...inParts(written, headOf(mail, 'Subject') ?? '', most, note, nameIn(mail), says.apart ? apartBy({ settings }) : null) }
  const { text, ...hidden } = wholeText(written)
  noteHidden(hidden, note, nameIn(mail))
  if (text.length <= most) return { text }
  note(`${nameIn(mail)} is longer: its first ${most.toLocaleString('en')} signs stand here.`)
  return { text: text.slice(0, most).toWellFormed() }
}
/** The same, and the message below which its sender has only pressed a sign. */
const withBelow = <Said extends JsonObject & { text: string }>(parts: Asks & Pick<FunctionParts, 'zone'>, mail: Mail, said: Said): Promise<Said> =>
  withLetterBelow(said, headOf(mail, 'In-Reply-To'), async (number) => {
    const [found] = (await numbersOf(parts, `rfc822msgid:${number}`, [], 1)).all
    const below = found ? await mailWith(parts, found.id, 'full') : null
    return below === null || below.threadId !== mail.threadId ? null : { from: peopleIn(headOf(below, 'From'))[0]?.mail ?? '', at: instant(Number(below.internalDate ?? 0)), written: (await contentOf(parts, below)).written }
  })
/** What an action says of each mail. Every version goes on saying what it said: the first one nothing of the sender, the second one the text in one piece. */
interface Says { sender: boolean; parts: boolean; /** Whether the mailbox stands only in the copy. */ copy?: boolean; /** What the mail server of the company has written above it stands for itself. */ apart?: true }

const readMail = (says: Says & { pictures: boolean }): AppFunction => async (parts) => {
  const mail = (await got(parts, '/users/me/messages/{mail}', { values: { mail: parts.input.mail! }, query: { format: 'full' } })) as unknown as Mail
  const { written, all, pictures } = await contentOf(parts, mail)
  const said = await withBelow(parts, mail, await withAll({ parts, all, pictures: says.pictures ? pictures : null, most: MOST_SENT * 2, isNamed: says.pictures }, (note) => saidIn(says, { note, settings: parts.settings }, mail, written)))
  const proof = says.sender && proofOf(mail, parts.settings.mail_checked_by)
  if (proof) noteSenders(parts, [proof])
  const copy = says.copy && copyOf(mail)
  if (copy) noteInCopy(parts, copy)
  noteOlder(parts, [said])
  noteSign(parts, said)
  return { ...shown(mail, await namesFor(parts, [mail])), ...proof, ...copy, ...said }
}

const readConversation = (says: Says): AppFunction => async (parts) => {
  const { messages } = jsonIn(await parts.ask({ method: 'GET', path: '/users/me/threads/{conversation}', query: { format: 'full' } }, { conversation: parts.input.conversation! }, { asFile: 50 * MB })) as unknown as { messages: Mail[] }
  // a draft is nothing that somebody has said
  const all = messages.filter(({ labelIds = [] }) => !labelIds.includes('DRAFT'))
  const last = all.slice(-Math.min(parts.limit, MOST_FOUND))
  if (last.length < all.length) parts.note(`This conversation has ${all.length} mails. These are the last ${last.length}.`)
  const names = await namesFor(parts, last)
  const most = Math.max(2_000, Math.floor((3 * MOST_TEXT) / last.length))
  const mails: JsonObject[] = []
  for (const mail of last) mails.push({ ...shown(mail, names), ...(says.sender && proofOf(mail, parts.settings.mail_checked_by)), ...saidIn(says, parts, mail, (await contentOf(parts, mail)).written, most), files: filesIn(mail).map(nameOf) })
  noteSenders(parts, mails)
  if (!says.parts) return { mails }
  const own = withoutSeen(mails as Array<JsonObject & InParts>, says.apart ? apartBy(parts) : null)
  noteOlder(parts, own)
  return { mails: own }
}

// ── Writing ───────────────────────────────────────────────────────────────────────────────────────────────────────────

async function filesFor(parts: Pick<FunctionParts, 'input' | 'file'>): Promise<Array<{ name: string; type: string; bytes: Uint8Array }>> {
  const files: AppFile[] = textsIn(parts.input.files).map((id) => parts.file(id))
  const size = files.reduce((sum, file) => sum + file.size, 0)
  if (size > MOST_SENT) throw new BadInput(`These files have ${Math.ceil(size / 100_000) / 10} MB together, and Gmail sends at most 25 MB with one mail. Put them into Drive and send the links.`)
  const all = []
  for (const file of files) all.push({ name: file.name, type: file.type, bytes: await wholeOf(file, MOST_SENT) })
  return all
}

/** What an answer needs to stand in the conversation: https://developers.google.com/workspace/gmail/api/guides/threads */
async function answerTo(parts: Asks, id: string): Promise<{ thread: string; subject: string; head: Array<[string, string]> }> {
  const mail = await mailWith(parts, id, 'metadata')
  if (mail === null) throw new BadInput(`There is no mail "${startOf(id, 40)}" to answer.`)
  const [subject, own] = [headOf(mail, 'Subject') ?? '', headOf(mail, 'Message-ID')]
  const before = headOf(mail, 'References')?.match(/<[^<>\s]+>/g) ?? []
  return {
    thread: mail.threadId, subject: /^\s*(re|aw)\s*:/i.test(subject) ? subject : `Re: ${subject}`,
    // the first one and the newest: a line of a head must not grow without an end
    head: own === undefined ? [] : [['In-Reply-To', own], ['References', [...(before.length > 20 ? [before[0]!, ...before.slice(-19)] : before), own].join('\r\n ')]],
  }
}

const wordsOf = ({ input: { text, marked }, below }: Pick<FunctionParts, 'input' | 'below'>): { text: string; html?: string } => {
  if (marked !== true) return { text: wordsWith(String(text ?? ''), below) }
  const { words, html } = letterOf(String(text ?? ''))
  return { text: wordsWith(words, below), html: pageOf(htmlWith(html, below)) }
}

/** `isOnWay`: only until it is sent. Otherwise the draft is what somebody wanted. */
async function makeDraft(parts: FunctionParts, mark: string, answered: unknown, isOnWay: boolean): Promise<{ id: string; message: Mail }> {
  const { input } = parts
  const [to, cc, bcc] = [addressesIn(input.to), addressesIn(input.cc), addressesIn(input.bcc)]
  const files = await filesFor(parts)
  const answer = isText(answered as Json) ? await answerTo(parts, answered as string) : null
  const line = `nexgile_${mark}`
  const mail = mailOf({ to, cc, bcc, subject: answer?.subject ?? String(input.subject ?? ''), ...wordsOf(parts), head: [[MARK, mark], ...(parts.aiWords ? [[DISCLOSURE.name, DISCLOSURE.value] as const] : []), ...(answer?.head ?? [])], files }, line)
  const { value } = await parts.ask({ method: 'POST', at: 'mail-upload', path: '/users/me/drafts', query: { uploadType: 'multipart' } }, {}, {
    bytes: { data: describedMail(JSON.stringify({ message: answer === null ? {} : { threadId: answer.thread } }), mail, `upload_${line}`), type: `multipart/related; boundary="upload_${line}"` }, ...(isOnWay && { prepares: true }),
  })
  return withId(value as unknown as { id: string; message: Mail }, 'the number of the draft')
}

const RECENT = 25
/** Among the newest ones, the one with our number. */
async function withMark(parts: Asks, mark: string, mails: ReadonlyArray<{ id: string }>): Promise<Mail | null> {
  for (let at = 0; at < mails.length; at += 5) {
    const found = there(await Promise.all(mails.slice(at, at + 5).map(({ id }) => mailWith(parts, id, 'metadata')))).find((mail) => headOf(mail, MARK) === mark)
    if (found) return found
  }
  return null
}
async function draftWith(parts: Asks, mark: string): Promise<{ id: string; message: Mail } | null> {
  const { drafts = [] } = (await got(parts, '/users/me/drafts', { query: { maxResults: RECENT } })) as unknown as { drafts?: Array<{ id: string; message: Mail }> }
  const mail = await withMark(parts, mark, drafts.map(({ message }) => message))
  return drafts.find(({ message }) => message.id === mail?.id) ?? null
}
async function sentWith(parts: Asks, mark: string): Promise<Mail | null> {
  const { messages = [] } = (await got(parts, '/users/me/messages', { query: { labelIds: ['SENT'], maxResults: RECENT * 2 } })) as unknown as { messages?: Mail[] }
  return withMark(parts, mark, messages)
}

const draftMail: AppFunction = async (parts) => {
  const { id, message } = await makeDraft(parts, parts.run.attempt!, parts.input.answerTo, false)
  return { draft: id, mail: message.id }
}
const drafted: AppFunction = async (parts) => {
  const found = await draftWith(parts, parts.run.attempt!)
  return { found: found ? [{ draft: found.id, mail: found.message.id }] : [] }
}
/** A second time it is gone already, by the first one. So a request whose answer got lost goes again only as the next try, which knows of the first. */
const deleteDraft: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  if (known === null) await writeDown({ begun: true })
  await sent(parts, 'DELETE', '/users/me/drafts/{draft}', { values: { draft: input.draft! }, how: known === null ? {} : { mayRepeat: true, takes: [404] } })
  return {}
}

const sendMail = (isAnswer: boolean): AppFunction => async (parts) => {
  const { known, run, writeDown, input } = parts
  const mark = run.uuid!
  if (addressesIn(input.to).length === 0) throw new BadInput('Say to whom it goes.')
  let draft = isText(known?.draft) ? known.draft : null
  if (known === null) await writeDown({ begun: true })
  // nothing goes out before the number of its draft is written down
  else draft ??= (await draftWith(parts, mark))?.id ?? null
  if (draft === null || known?.draft !== draft) {
    draft ??= (await makeDraft(parts, mark, isAnswer ? input.mail : undefined, true)).id
    await writeDown({ draft })
  }
  try {
    const { status, value } = await sent(parts, 'POST', '/users/me/drafts/send', { body: { id: draft }, how: known === null ? {} : { takes: [404] } })
    if (status !== 404) return { mail: (value as unknown as Mail).id, conversation: (value as unknown as Mail).threadId }
  } catch (error) {
    // nobody has sent it, so nobody should find it among the drafts and wonder
    if (refusalIn(error) !== null) await writeDown({ begun: true }).then(() => parts.ask({ method: 'DELETE', path: '/users/me/drafts/{draft}' }, { draft }, { takes: [404], prepares: true, mayRepeat: true })).catch(() => undefined)
    throw error
  }
  // the draft is gone, so the try before this one has sent it
  const mail = await sentWith(parts, mark)
  if (mail === null) parts.note('The mail went out before, but it is no longer among the sent ones, so nobody can say its number.')
  return (mail === null ? {} : { mail: mail.id, conversation: mail.threadId }) as JsonObject
}

/** Their lines say whether a program has written a mail (`isByProgram`). */
const OF_PROGRAMS = ['Auto-Submitted', 'X-Autoreply', 'X-Autorespond', 'Precedence', 'X-Auto-Response-Suppress', 'Return-Path', 'Content-Type']
/** What has gone to those who get ours since, in the same conversation: from this mailbox, or from a colleague who has answered from an address of their own. */
const answeredSince: Answered = async (parts) => {
  const mail = await parts.ask({ method: 'GET', path: '/users/me/messages/{id}', query: { format: 'minimal' } }, { id: parts.input.mail! }, { takes: [404] })
  // there is nothing to answer any more, and the answer itself says so
  if (mail.status === 404) return { conversation: '', answers: [] }
  const { threadId: thread } = mail.value as unknown as Mail
  const { value } = await parts.ask({ method: 'GET', path: '/users/me/threads/{thread}', query: { format: 'metadata', metadataHeaders: [...HEAD, ...OF_PROGRAMS] } }, { thread: inAnswer(thread, 'the number of the conversation') })
  // the rights for mail are enough for it, also where a service account acts for somebody: https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile
  const own = async (): Promise<string> => String(((await parts.ask({ method: 'GET', path: '/users/me/profile' })).value as { emailAddress?: string }).emailAddress ?? '')
  const found: FoundThere[] = []
  for (const one of (value as unknown as { messages: Mail[] }).messages) {
    const [labels, at, from] = [one.labelIds ?? [], Number(one.internalDate ?? 0), peopleIn(headOf(one, 'From'))[0]]
    if (labels.includes('DRAFT') || at <= Date.parse(parts.since) || from === undefined) continue
    // an agent of ours writes as a program too, and its answer counts
    if (headOf(one, MARK) === undefined && isByProgram((name) => headOf(one, name))) continue
    const to = ['To', 'Cc'].flatMap((name) => peopleIn(headOf(one, name)).map(({ mail: address }) => address))
    if (!(await isOfCompany({ from: from.mail, to, isSent: labels.includes('SENT') }, addressesIn(parts.input.to), own))) continue
    found.push({ message: one.id, by: from.name ?? from.mail, text: decoded(one.snippet ?? ''), at, mark: headOf(one, MARK) ?? null })
  }
  return answersOf(thread, found, parts)
}
export const ANSWERED: Readonly<Record<string, Answered>> = { 'answered-since': answeredSince }

/** Their senders are programs of the mail systems: that of Gmail, and that of whoever should have got it. A report can lie in the spam, where nobody looks at all. */
const REPORTS = '{from:mailer-daemon from:postmaster}'
const MOST_REPORTS = 300
/** A larger one has the whole mail with its files in it. Its head says enough. */
const MOST_READ = 15 * MB
const OF_REPORT = ['Content-Type', 'X-Failed-Recipients', 'In-Reply-To', 'References']
const cameBack: CameBack = async (parts) => {
  const query = { q: `${REPORTS} after:${seconds(timeIn(parts.since, 'since'))}`, includeSpamTrash: true }
  const { all } = await listed<{ id: string }>(parts, '/users/me/messages', 'messages', MOST_REPORTS, { query, page: 500 })
  const reports = there(await each(all, async ({ id }): Promise<MailReport | null> => {
    const head = await parts.ask({ method: 'GET', path: '/users/me/messages/{id}', query: { format: 'metadata', metadataHeaders: OF_REPORT } }, { id }, { takes: [404] })
    if (head.status === 404) return null
    const mail = head.value as unknown as Mail & { sizeEstimate?: number }
    let bytes: Uint8Array = new TextEncoder().encode((mail.payload?.headers ?? []).map(({ name, value }) => `${name}: ${value}\r\n`).join(''))
    if ((mail.sizeEstimate ?? 0) <= MOST_READ) {
      const whole = await parts.ask({ method: 'GET', path: '/users/me/messages/{id}', query: { format: 'raw' } }, { id }, { takes: [404], asFile: MOST_READ * 2 })
      if (whole.status === 404) return null
      bytes = fromBase64(String(jsonIn(whole).raw))
    }
    const report = reportIn(bytes)
    return report && { id, at: Number(mail.internalDate ?? 0), conversation: mail.threadId, ...report }
  }, 5))
  return reportedOf(reports, parts.sent, {
    conversation: ({ output }) => ((output as JsonObject | null)?.conversation as string | undefined) ?? null, mark: MARK,
    numberOf: async ({ output }) => {
      const id = (output as JsonObject | null)?.mail
      const mail = isText(id) ? await mailWith(parts, id, 'metadata') : null
      return (mail && headOf(mail, 'Message-ID')) ?? null
    },
  })
}
export const CAME_BACK: Readonly<Record<string, CameBack>> = { 'came-back': cameBack }

// ── Labels ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const findLabels: AppFunction = async (parts) => ({ labels: (await labelsOf(parts)).map(({ id, name, type }) => ({ label: id, name, isOwn: type === 'user' })).sort((a, b) => Number(b.isOwn) - Number(a.isOwn)) })

const relabel = (add: boolean): AppFunction => async (parts) => {
  const { input, known, writeDown } = parts
  const mail = String(input.mail)
  const wanted = [...new Map((await labelsNamed(parts, textsIn(input.labels))).map((one) => [one.id, one])).values()]
  // what the first try has found to do. The second one may find it done already.
  let ids = known === null ? null : textsIn(known.labels)
  if (ids === null) {
    const { labelIds = [] } = (await got(parts, '/users/me/messages/{mail}', { values: { mail }, query: { format: 'minimal' } })) as unknown as Mail
    ids = wanted.map(({ id }) => id).filter((id) => labelIds.includes(id) !== add)
    await writeDown({ labels: ids })
  }
  if (ids.length > 0) await sent(parts, 'POST', '/users/me/messages/{mail}/modify', { values: { mail }, body: { [add ? 'addLabelIds' : 'removeLabelIds']: ids }, how: { mayRepeat: true } })
  return { labels: wanted.filter(({ id }) => ids.includes(id)).map(({ name }) => name) }
}

// ── A new mail ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Only the numbers when there are more than fit: then a shorter time is asked about. */
const mailsSince = (says: Pick<Says, 'parts' | 'copy' | 'apart'>): AppFunction => async (parts) => {
  const [since, until] = [timeIn(parts.run.since, 'since'), timeIn(parts.run.until, 'until')]
  const labels = await labelsNamed(parts, [isText(parts.input.label) ? parts.input.label : 'INBOX'])
  const { all } = await numbersOf(parts, `after:${seconds(since)} before:${seconds(until + 1000)}`, labels, parts.limit + 1)
  if (all.length > parts.limit) return { mails: all.map(({ id }) => ({ mail: id })) }
  const proofs = new Map<string, ReturnType<typeof proofOf>>()
  const mails = there(await each(all, ({ id }) => mailWith(parts, id, 'full'))).filter((mail) => {
    if ((mail.labelIds ?? []).includes('DRAFT')) return false
    const proof = proofOf(mail, parts.settings.mail_checked_by)
    proofs.set(mail.id, proof)
    return (parts.input.onlyProven !== true || proof.sender === 'proven') && (parts.input.onlyToUs !== true || copyOf(mail).inCopy !== true)
  })
  const names = await namesFor(parts, mails)
  const quiet = { ...parts, note: () => undefined }
  return { mails: await each(mails, async (mail) => ({ ...shown(mail, names), ...proofs.get(mail.id), ...(says.copy && copyOf(mail)), isAutomatic: isByProgram((name) => headOf(mail, name)), ...(await withBelow(quiet, mail, saidIn(says, quiet, mail, (await contentOf(quiet, mail)).written, MOST_CAME))), files: filesIn(mail).map(nameOf) }), 1) }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-mails': findMails(false), 'find-mails-apart': findMails(true), 'read-mail-apart': readMail({ sender: true, parts: true, pictures: true, copy: true, apart: true }), 'read-conversation-apart': readConversation({ sender: true, parts: true, apart: true }), 'read-mail': readMail({ sender: false, parts: false, pictures: false }), 'read-mail-and-sender': readMail({ sender: true, parts: false, pictures: false }), 'read-mail-in-parts': readMail({ sender: true, parts: true, pictures: false }), 'read-mail-and-pictures': readMail({ sender: true, parts: true, pictures: true }), 'read-mail-to-whom': readMail({ sender: true, parts: true, pictures: true, copy: true }),
  'read-conversation': readConversation({ sender: false, parts: false }), 'read-conversation-and-sender': readConversation({ sender: true, parts: false }), 'read-conversation-in-parts': readConversation({ sender: true, parts: true }),
  'draft-mail': draftMail, drafted, 'delete-draft': deleteDraft, 'send-mail': sendMail(false), 'answer-mail': sendMail(true),
  'find-labels': findLabels, 'add-labels': relabel(true), 'take-labels-off': relabel(false), 'mail-came': mailsSince({ parts: false }), 'mail-came-in-parts': mailsSince({ parts: true }), 'mail-came-to-whom': mailsSince({ parts: true, copy: true }), 'mail-came-apart': mailsSince({ parts: true, copy: true, apart: true }),
}
