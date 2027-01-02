/** Opens saved emails: who wrote to whom and when, the text and the page as they were written, and the files attached to it. `message.ts` makes the text of it. */
import PostalMime, { type Address } from 'postal-mime'
import { AttachedNames } from './attached-names.ts'
import { type FileBytes, partOf, wholeOf } from './bytes.ts'
import { type Meeting, type Time, timeInWords } from './calendar.ts'
import { decodeText } from './encoding.ts'
import { hasStream } from './file-kind.ts'
import type { MessageContentType } from './file-types.ts'
import { withoutLargeFiles } from './large-email.ts'
import { opened } from './message-opened.ts'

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

export interface Person {
  name?: string | undefined
  address?: string | undefined
}

export interface MessagePart {
  name: string
  /** Of the message's own, when it names one. */
  contentType: string | null
  /** A picture that stands in the text, such as the logo of a signature: nobody has attached it. */
  isInText?: boolean
  bytes: () => Uint8Array
}

export interface Message {
  subject: string
  date: Date | null
  from: Person[]
  to: Person[]
  cc: Person[]
  html: string | null
  text: string | null
  attachments: MessagePart[]
  /** What it invites to. */
  meeting: Meeting | null
  /** What it says is there for nobody but those to whom it was sent. */
  isEncrypted: boolean
}

interface ReadingOptions {
  /** `.eml` only: what an email forwards as a whole is a part of its text, where nobody asks for a file of it. */
  isForwardedInText?: boolean
}

// ── .eml ────────────────────────────────────────────────────────────────────

const peopleOf = (list: readonly Address[] = []): Person[] => list.flatMap((a): Person[] => (a.group ? (a.group.length > 0 ? a.group : [{ name: a.name }]) : [a]))

/**
 * The message from its first header on. Scripts that save emails put the sign for UTF-8 or an empty line in front, and everything would be
 * the text of a message without a sender; those of Windows write all of it in UTF-16.
 */
function fromFirstHeader(file: FileBytes): FileBytes {
  const [first, second] = file.subarray(0, 2)
  if ((first === 0xff && second === 0xfe) || (first === 0xfe && second === 0xff)) return new TextEncoder().encode(decodeText(wholeOf(file)).text.trimStart())
  const before = /^(?:\u00ef\u00bb\u00bf)?(?:[\t ]*\r?\n)*/.exec(new TextDecoder('latin1').decode(file.subarray(0, 1024)))![0].length
  return before === 0 ? file : partOf(file, before, file.length)
}

function readEml(given: FileBytes, options: ReadingOptions): Promise<Message> {
  const file = fromFirstHeader(given)
  // Without a header it is some other text, which would read as a message without a sender
  const head = new TextDecoder('latin1').decode(file.subarray(0, 65_536))
  if (!/^(?:from|to|subject|date|received|message-id|mime-version|return-path):/im.test(head.split(/\r?\n\r?\n/)[0]!)) throw new Error('no message')
  return readEntity(file, options)
}

/** A message, or what was signed of one: that begins with the type of its text. */
async function readEntity(file: FileBytes, options: ReadingOptions, isLight = true): Promise<Message> {
  const light = isLight ? withoutLargeFiles(file) : null
  const mail = await PostalMime.parse(light?.bytes ?? wholeOf(file), { forceRfc822Attachments: !options.isForwardedInText, attachmentEncoding: 'arraybuffer', maxNestingDepth: 50 })
  // the text of the message itself was as long
  if (light?.isIn(mail.html) || light?.isIn(mail.text)) return readEntity(file, options, false)
  const own = (content: Uint8Array): Uint8Array => light?.restored(content) ?? content
  const date = mail.date ? new Date(mail.date) : null
  return {
    subject: mail.subject ?? '',
    date: date && !Number.isNaN(date.getTime()) ? date : null,
    from: mail.from ? peopleOf([mail.from]) : [],
    to: peopleOf(mail.to),
    cc: peopleOf(mail.cc),
    html: mail.html ?? null,
    text: mail.text ?? null,
    attachments: mail.attachments.map((a) => ({
      name: a.filename ?? '',
      contentType: a.mimeType,
      isInText: a.disposition !== 'attachment' && Boolean(a.contentId) && a.mimeType.startsWith('image/'),
      bytes: () => own(typeof a.content === 'string' ? new TextEncoder().encode(a.content) : new Uint8Array(a.content)),
    })),
    meeting: null,
    isEncrypted: false,
  }
}

// ── .msg ────────────────────────────────────────────────────────────────────

type MsgReader = InstanceType<typeof import('@kenjiuno/msgreader').default>

/** Only who opens a file of Outlook needs it. The package is CommonJS: its class can be the default export of its default export. */
async function loadReader(): Promise<new (bytes: ArrayBuffer) => MsgReader> {
  const { default: given } = await import('@kenjiuno/msgreader')
  return ((given as unknown as { default?: typeof given }).default ?? given) as unknown as new (bytes: ArrayBuffer) => MsgReader
}

/** The encodings of old messages by Windows' number of the code page, and by the language when that is all there is. */
const CODE_PAGES: Readonly<Record<number, string>> = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 20127: 'windows-1252', 28591: 'windows-1252', 28592: 'iso-8859-2', 20866: 'koi8-r', 65001: 'utf-8' }
const codePage = (page: number | undefined): string | null => (page === undefined ? null : page >= 1250 && page <= 1258 ? `windows-${page}` : (CODE_PAGES[page] ?? null))

/** The message's page as text: many are UTF-8 whatever code page the message names, which counts when the bytes do not tell. */
function pageText(bytes: Uint8Array, page: string | null): string {
  const { text, guessed } = decodeText(bytes, { isPage: true })
  return guessed && page ? new TextDecoder(page as ConstructorParameters<typeof TextDecoder>[0]).decode(bytes) : text
}

/** `hasOwnText`: a signed one has its text beside the package. */
async function readMsg(file: FileBytes): Promise<Message & { hasOwnText: boolean }> {
  const bytes = wholeOf(file)
  // the reader gives an empty message for any other OLE file
  if (!hasStream(bytes, ['__properties_version1.0'])) throw new Error('no message')
  const Reader = await loadReader()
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
  const kind = mail.messageClass ?? ''
  const start = /^ipm\.(?:schedule\.meeting|appointment)/i.test(kind) ? timeOf(mail.apptStartWhole) : null
  return {
    subject: mail.subject ?? '',
    date: date && !Number.isNaN(date.getTime()) ? date : null,
    from: mail.senderName || mail.senderEmail || mail.senderSmtpAddress ? [{ name: mail.senderName, address: mail.senderSmtpAddress ?? mail.senderEmail }] : [],
    to: recipients('to'),
    cc: recipients('cc'),
    html: mail.bodyHtml ?? (mail.html ? pageText(mail.html, page) : null),
    text: mail.body ?? null,
    attachments: (mail.attachments ?? [])
      .filter((a) => !a.attachmentHidden)
      .map((a) => ({
        name: a.innerMsgContent ? `${a.name ?? a.fileName ?? ''}.msg` : (a.fileName ?? a.fileNameShort ?? a.name ?? ''),
        contentType: a.innerMsgContent ? 'application/vnd.ms-outlook' : (a.attachMimeTag ?? null),
        isInText: Boolean(a.pidContentId) && !a.innerMsgContent && /\.(?:png|jpe?g|gif|bmp|webp|svg)$/i.test(a.fileName ?? a.fileNameShort ?? ''),
        bytes: () => reader.getAttachment(a).content,
      })),
    meeting: start ? { title: '', when: timeInWords(start, timeOf(mail.apptEndWhole)), where: mail.apptLocation ?? '', about: '', isCancelled: /\.canceled$/i.test(kind) } : null,
    isEncrypted: false,
    hasOwnText: /^ipm\.note\.(?:secure|smime)/i.test(kind),
  }
}

/** A day and a time of a meeting, which Outlook keeps in UTC. */
function timeOf(given: string | undefined): Time | null {
  const date = given ? new Date(given) : null
  if (!date || Number.isNaN(date.getTime())) return null
  const [day, time] = date.toISOString().split('T')
  return { day: day!, time: time!.slice(0, 5), zone: 'UTC' }
}

/** The message as a person sees it who opens it in a mail program. */
export async function readMessage(bytes: FileBytes, contentType: MessageContentType, options: ReadingOptions = {}): Promise<Message> {
  const readers = { entity: (part: Uint8Array) => readEntity(part, options), textIn: (part: Uint8Array, page: number) => pageText(part, codePage(page)) }
  if (contentType === 'message/rfc822') return opened(await readEml(bytes, options), readers)
  const { hasOwnText, ...message } = await readMsg(bytes)
  return opened(message, readers, { hasOwnText })
}

// ── its files ───────────────────────────────────────────────────────────────

interface Attachments<Type extends string> {
  /** All of them, as the text names them. */
  names: string[]
  read: AttachedFile<Type>[]
  leftOut: string[]
}

export function attachmentsOf<Type extends string>(message: Message, rules: AttachmentRules<Type>): Attachments<Type> {
  const out: Attachments<Type> = { names: [], read: [], leftOut: [] }
  const names = new AttachedNames()
  for (const a of message.attachments) {
    if (a.isInText) continue
    const name = names.next(a.name, a.contentType)
    const contentType = rules.typeOf(name)
    out.names.push(name)
    const bytes = contentType && out.read.length < rules.max ? a.bytes() : null
    if (contentType && bytes && bytes.byteLength > 0) out.read.push({ name, contentType, bytes })
    else out.leftOut.push(name)
  }
  return out
}

/** The files attached to a message that are read. */
export async function attachedFiles<Type extends string>(bytes: FileBytes, contentType: MessageContentType, rules: AttachmentRules<Type>): Promise<AttachedFile<Type>[]> {
  return attachmentsOf(await readMessage(bytes, contentType), rules).read
}
