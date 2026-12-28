/**
 * Saved emails (DRD-11): `.eml` as mail programs write them (RFC 5322) and `.msg` of Outlook. The text is the subject,
 * who wrote to whom, when, which files were attached, and what was written; a table in it stays a table (`html.ts`).
 *
 * - An email address is in the text by its domain only (`email-addresses.ts`), wherever it stands.
 * - A quoted reply that repeats what stands in the message anyway is left out (`quotes.ts`).
 * - The attached files become files of their own; `attachedFiles` gives them. Which of them can be read, and how many, is
 *   for the caller (`AttachmentRules`); one that cannot is named in the note `attachments_left_out`. Pictures that stand
 *   in the text (a signature's logo) are no attachments.
 */
import MsgReaderModule from '@kenjiuno/msgreader'
import PostalMime, { type Address } from 'postal-mime'
import { decodeText } from './encoding.ts'
import { personOf, withoutAddresses } from './email-addresses.ts'
import { hasStream } from './file-kind.ts'
import type { MessageContentType } from './file-types.ts'
import { convertHtml } from './html.ts'
import { FILE_NAME_MAX_CHARS, numberedName } from './names.ts'
import { READING_PLACES_MAX } from './notes.ts'
import type { Converted } from './pictures.ts'
import { withoutRepeatedQuotes } from './quotes.ts'

/** A file attached to a message; `Type`: the types that its reader reads. */
export interface AttachedFile<Type extends string = string> {
  name: string
  contentType: Type
  bytes: Uint8Array
}

/** Which of the attached files are read. */
export interface AttachmentRules<Type extends string = string> {
  /** The type of a file with this name; null for one that is not read. */
  typeOf: (name: string) => Type | null
  /** Files of one message, at most. */
  max: number
}

interface Person {
  name?: string | undefined
  address?: string | undefined
}

interface Message {
  subject: string
  date: Date | null
  from: Person[]
  to: Person[]
  cc: Person[]
  html: string | null
  text: string | null
  attachments: Array<{ name: string; /** Of the message's own, when it names one. */ contentType: string | null; bytes: () => Uint8Array }>
}

// ── .eml ────────────────────────────────────────────────────────────────────

const peopleOf = (list: readonly Address[] = []): Person[] => list.flatMap((a): Person[] => (a.group ? (a.group.length > 0 ? a.group : [{ name: a.name }]) : [a]))

async function readEml(bytes: Uint8Array): Promise<Message> {
  // Without a header it is some other text, which would read as a message without a sender
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 65_536))
  if (!/^(?:from|to|subject|date|received|message-id|mime-version|return-path):/im.test(head.split(/\r?\n\r?\n/)[0]!)) throw new Error('no message')
  const mail = await PostalMime.parse(bytes, { forceRfc822Attachments: true, attachmentEncoding: 'arraybuffer', maxNestingDepth: 50 })
  const date = mail.date ? new Date(mail.date) : null
  return {
    subject: mail.subject ?? '',
    date: date && !Number.isNaN(date.getTime()) ? date : null,
    from: mail.from ? peopleOf([mail.from]) : [],
    to: peopleOf(mail.to),
    cc: peopleOf(mail.cc),
    html: mail.html ?? null,
    text: mail.text ?? null,
    attachments: mail.attachments
      .filter((a) => !(a.disposition !== 'attachment' && a.contentId && a.mimeType.startsWith('image/')))
      .map((a) => ({
        name: a.filename ?? '',
        contentType: a.mimeType,
        bytes: () => (typeof a.content === 'string' ? new TextEncoder().encode(a.content) : new Uint8Array(a.content)),
      })),
  }
}

// ── .msg ────────────────────────────────────────────────────────────────────

type MsgReader = InstanceType<typeof MsgReaderModule>
// the package is CommonJS: its class is the default export of its default export
const Reader = ((MsgReaderModule as unknown as { default?: typeof MsgReaderModule }).default ?? MsgReaderModule) as unknown as new (bytes: ArrayBuffer) => MsgReader

/** The encodings of old messages by Windows' number of the code page, and by the language when that is all there is. */
const CODE_PAGES: Readonly<Record<number, string>> = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 20127: 'windows-1252', 28591: 'windows-1252', 28592: 'iso-8859-2', 20866: 'koi8-r', 65001: 'utf-8' }
const codePage = (page: number | undefined): string | null => (page === undefined ? null : page >= 1250 && page <= 1258 ? `windows-${page}` : (CODE_PAGES[page] ?? null))

/** The message's page as text: many are UTF-8 whatever code page the message names, which counts when the bytes do not tell. */
function pageText(bytes: Uint8Array, page: string | null): string {
  const { text, guessed } = decodeText(bytes, { isPage: true })
  return guessed && page ? new TextDecoder(page as ConstructorParameters<typeof TextDecoder>[0]).decode(bytes) : text
}

function readMsg(bytes: Uint8Array): Message {
  // the reader gives an empty message for any other OLE file
  if (!hasStream(bytes, ['__properties_version1.0'])) throw new Error('no message')
  const buffer = bytes.slice().buffer
  let reader = new Reader(buffer)
  let mail = reader.getFileData()
  if (mail.error || mail.dataType !== 'msg') throw new Error('no message')
  // a message written before Unicode holds its texts in the code page it names
  const page = codePage(mail.messageCodepage) ?? codePage(mail.internetCodepage)
  if (page && page !== 'windows-1252') {
    reader = new Reader(buffer)
    reader.parserConfig = { ansiEncoding: page }
    mail = reader.getFileData()
  }
  const recipients = (kind: 'to' | 'cc') => (mail.recipients ?? []).filter((r) => (r.recipType ?? 'to') === kind).map((r): Person => ({ name: r.name, address: r.smtpAddress ?? r.email }))
  const when = mail.clientSubmitTime ?? mail.messageDeliveryTime ?? mail.creationTime
  const date = when ? new Date(when) : null
  return {
    subject: mail.subject ?? '',
    date: date && !Number.isNaN(date.getTime()) ? date : null,
    from: mail.senderName || mail.senderEmail || mail.senderSmtpAddress ? [{ name: mail.senderName, address: mail.senderSmtpAddress ?? mail.senderEmail }] : [],
    to: recipients('to'),
    cc: recipients('cc'),
    html: mail.bodyHtml ?? (mail.html ? pageText(mail.html, page) : null),
    text: mail.body ?? null,
    attachments: (mail.attachments ?? [])
      .filter((a) => !a.attachmentHidden && !(a.pidContentId && !a.innerMsgContent && /\.(?:png|jpe?g|gif|bmp|webp|svg)$/i.test(a.fileName ?? a.fileNameShort ?? '')))
      .map((a) => ({
        name: a.innerMsgContent ? `${a.name ?? a.fileName ?? ''}.msg` : (a.fileName ?? a.fileNameShort ?? a.name ?? ''),
        contentType: a.innerMsgContent ? 'application/vnd.ms-outlook' : (a.attachMimeTag ?? null),
        bytes: () => reader.getAttachment(a).content,
      })),
  }
}

const readMessage = async (bytes: Uint8Array, contentType: MessageContentType): Promise<Message> => (contentType === 'message/rfc822' ? readEml(bytes) : readMsg(bytes))

// ── its text ────────────────────────────────────────────────────────────────

/** An attachment's name as a file here may have it. */
function nameOf(given: string, contentType: string | null, number: number): string {
  const name = given
    .toWellFormed()
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/[/\\]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
  const known = withoutAddresses(name)
  if (known && known === known.trim() && known.length <= FILE_NAME_MAX_CHARS && known !== '.' && known !== '..') return known
  return contentType === 'message/rfc822' ? `Message ${number}.eml` : `Attachment ${number}`
}

interface Attachments<Type extends string> {
  /** All of them, as the text names them. */
  names: string[]
  read: AttachedFile<Type>[]
  leftOut: string[]
}

function attachmentsOf<Type extends string>(message: Message, rules: AttachmentRules<Type>): Attachments<Type> {
  const out: Attachments<Type> = { names: [], read: [], leftOut: [] }
  for (const [i, a] of message.attachments.entries()) {
    const given = nameOf(a.name, a.contentType, i + 1)
    let name = given
    for (let n = 2; out.names.includes(name); n++) name = numberedName(given, n)
    const contentType = rules.typeOf(name)
    out.names.push(name)
    const bytes = contentType && out.read.length < rules.max ? a.bytes() : null
    if (contentType && bytes && bytes.byteLength > 0) out.read.push({ name, contentType, bytes })
    else out.leftOut.push(name)
  }
  return out
}

/** The files attached to a message that are read. */
export async function attachedFiles<Type extends string>(bytes: Uint8Array, contentType: MessageContentType, rules: AttachmentRules<Type>): Promise<AttachedFile<Type>[]> {
  return attachmentsOf(await readMessage(bytes, contentType), rules).read
}

const time = (date: Date): string => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`
const words = (text: string): number => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The message as Markdown. */
export async function convertMessage(bytes: Uint8Array, contentType: MessageContentType, rules: AttachmentRules): Promise<Required<Omit<Converted, 'pictures'>>> {
  const message = await readMessage(bytes, contentType)
  const page = message.html ? convertHtml(message.html, { mail: true }) : null
  const plain = message.text?.replace(/\r\n?/g, '\n').trim() ?? ''
  // the page has the tables; a page that says less than the plain text beside it is a cover for programs that show no pages
  const own = page !== null && words(page.markdown) * 2 >= words(plain) ? page : { markdown: plain, notes: [] }
  const text = withoutRepeatedQuotes([own.markdown])[0]!
  const { names, leftOut } = attachmentsOf(message, rules)
  const people = (list: readonly Person[], write: (person: Person) => string | null) => list.map(write).filter((p) => p !== null && p !== '').join('; ')
  const written = (write: (person: Person) => string | null) => {
    const lines: Array<[string, string]> = [
      ['From', people(message.from, write)],
      ['To', people(message.to, write)],
      ['Cc', people(message.cc, write)],
      ['Date', message.date ? time(message.date) : ''],
      ['Attached', names.join('; ')],
    ]
    const facts = lines.filter(([, value]) => value !== '').map(([label, value]) => `- ${label}: ${oneLine(value)}`)
    return [message.subject.trim() ? `# ${oneLine(message.subject)}` : '', facts.join('\n'), text].filter((part) => part !== '').join('\n\n')
  }
  const notes = [...own.notes]
  if (leftOut.length > 0) notes.push({ code: 'attachments_left_out', count: leftOut.length, places: leftOut.slice(0, READING_PLACES_MAX) })
  return {
    markdown: withoutAddresses(written(personOf)),
    notes,
    holds: { files: names.length },
    whole: written(({ name, address }) => oneLine(`${name ?? ''} ${address ?? ''}`)),
  }
}
