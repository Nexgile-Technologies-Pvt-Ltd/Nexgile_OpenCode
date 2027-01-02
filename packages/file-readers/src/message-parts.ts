/** Opens saved emails: who wrote to whom and when, the text and the page as they were written, and the files attached to it. `message.ts` makes the text of it. */
import { isSmallPicture } from '@nexgile/agent-spec/page-looks'
import PostalMime, { type Address } from 'postal-mime'
import { AttachedNames } from './attached-names.ts'
import { type FileBytes, partOf, viewOf, wholeOf } from './bytes.ts'
import { answerOfClass, type Meeting, type Time, timeInWords } from './calendar.ts'
import { codePage } from './code-pages.ts'
import { decodeText } from './encoding.ts'
import { hasStream } from './file-kind.ts'
import type { MessageContentType } from './file-types.ts'
import { imageInfo } from './image-info.ts'
import { withoutLargeFiles } from './large-email.ts'
import { opened } from './message-opened.ts'
import { type FileInObject, fileInObject } from './ole-object.ts'
import { OF_PICTURE } from './picture-names.ts'
import { pageOfRich } from './rich-text-body.ts'
import type { PlacedFile } from './rich-text-words.ts'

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
  /**
   * For a reader that looks at every picture (`picturesShown` of `message-pictures.ts`): one that stands in the text of an email is an attached file too, and
   * the text says its name where it stands. It is no import, since a page in a browser opens emails with this file.
   */
  picturesShown?: (message: Message) => ReadonlyMap<MessagePart, MessagePart>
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
  /** The number by which the page names it, as in `<img src="cid:image001.png@01DB…">` (`Content-ID`). */
  id?: string | null
  /** A mail program shows it in the text only, and not among the attached files. */
  isHidden?: boolean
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

/** Gmail sends 👍 a second time for programs, beside the text: https://developers.google.com/workspace/gmail/reactions/format */
const OF_SIGN = /^text\/vnd\.google\.email-reaction\+json\b/i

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
    attachments: mail.attachments.filter(({ mimeType }) => !OF_SIGN.test(mimeType)).map((a) => ({
      name: a.filename ?? '',
      contentType: a.mimeType,
      isInText: a.disposition !== 'attachment' && Boolean(a.contentId) && a.mimeType.startsWith('image/'),
      id: bareId(a.contentId),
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

/** The message's page as text: many are UTF-8 whatever code page the message names, which counts when the bytes do not tell. */
function pageText(bytes: Uint8Array, page: string | null): string {
  const { text, guessed } = decodeText(bytes, { isPage: true })
  return guessed && page ? new TextDecoder(page as ConstructorParameters<typeof TextDecoder>[0]).decode(bytes) : text
}

type MsgFile = NonNullable<ReturnType<MsgReader['getFileData']>['attachments']>[number]
type MsgPart = MessagePart & Partial<Pick<FileInObject, 'shown'>>

function partOfFile(file: MsgFile, reader: MsgReader): MsgPart {
  const isMessage = file.innerMsgContent === true
  const name = isMessage ? `${file.name ?? file.fileName ?? ''}.msg` : (file.fileName ?? file.fileNameShort ?? file.name ?? '')
  return {
    isHidden: file.attachmentHidden === true,
    id: bareId(file.pidContentId),
    name,
    contentType: isMessage ? 'application/vnd.ms-outlook' : (file.attachMimeTag ?? null),
    isInText: Boolean(file.pidContentId) && !isMessage && OF_PICTURE.test(name),
    bytes: () => reader.getAttachment(file).content,
  }
}
/** A screenshot that somebody has pasted into rich text, or a sheet of another program. */
async function partOfObject(file: MsgFile, reader: MsgReader, number: number): Promise<MsgPart> {
  const { bytes, ...own } = await fileInObject(file.name ?? file.fileName ?? file.fileNameShort ?? 'Object', reader.getAttachment(file).content)
  return { ...own, id: `object-${number}`, isInText: isPicture(own), bytes: () => bytes }
}
/** As the text shows it: a picture itself, and of every other file its name. */
function placedFile({ name, id, isInText, contentType, shown }: MsgPart): PlacedFile {
  return shown !== undefined && isInText ? { name, address: `cid:${id}`, shown } : { name, isPicture: isPicture({ name, contentType }) }
}

/** Whether the rich text says what the plain text says (`PidTagRtfInSync`), before which sign of it a file stands (`PidTagRenderingPosition`), and how it is kept (`PidTagAttachMethod`). */
const [RICH_IS_NEW, PLACE_IN_TEXT, WAY] = [0x0e1f000b, 0x370b0003, 0x37050003]
const NOWHERE = 0xffffffff
/** As an object of another program. */
const IS_OBJECT = 6

/** `hasOwnText`: a signed one has its text beside the package. */
async function readMsg(file: FileBytes): Promise<Message & { hasOwnText: boolean }> {
  const bytes = wholeOf(file)
  // the reader gives an empty message for any other OLE file
  if (!hasStream(bytes, ['__properties_version1.0'])) throw new Error('no message')
  const Reader = await loadReader()
  const buffer = bytes.slice().buffer
  /** What the library reads and does not say: messages whose rich text is an old one, where files stand in the text, and which of them are objects. */
  const [stale, places, objects] = [new Set<object>(), new Map<object, number>(), new Set<object>()]
  const propertyObserver = (of: object, tag: number, value: Uint8Array | null): void => {
    if (tag === RICH_IS_NEW && value?.[0] === 0) stale.add(of)
    else if (tag === PLACE_IN_TEXT && value) places.set(of, viewOf(value).getUint32(0, true))
    else if (tag === WAY && value?.[0] === IS_OBJECT) objects.add(of)
  }
  let reader = new Reader(buffer)
  reader.parserConfig = { propertyObserver }
  let mail = reader.getFileData()
  if (mail.error || mail.dataType !== 'msg') throw new Error('no message')
  // a message written before Unicode holds its texts in the code page it names
  const page = codePage(mail.messageCodepage) ?? codePage(mail.internetCodepage)
  if (page && page !== 'windows-1252') {
    reader = new Reader(buffer)
    reader.parserConfig = { ansiEncoding: page, propertyObserver }
    mail = reader.getFileData()
  }
  const recipients = (kind: 'to' | 'cc') => (mail.recipients ?? []).filter((r) => (r.recipType ?? 'to') === kind).map((r): Person => ({ name: r.name, address: r.smtpAddress ?? r.email }))
  const when = mail.clientSubmitTime ?? mail.messageDeliveryTime ?? mail.creationTime
  const date = when ? new Date(when) : null
  const kind = mail.messageClass ?? ''
  const start = /^ipm\.(?:schedule\.meeting|appointment)/i.test(kind) ? timeOf(mail.apptStartWhole) : null
  const text = mail.body ?? null
  const given = mail.attachments ?? []
  const parts = new Map<MsgFile, MsgPart>()
  for (const file of given) parts.set(file, objects.has(file) ? await partOfObject(file, reader, parts.size) : partOfFile(file, reader))
  const files = given.filter((file) => (places.get(file) ?? NOWHERE) !== NOWHERE).sort((a, b) => places.get(a)! - places.get(b)!).map((file) => placedFile(parts.get(file)!))
  const from: Person[] = mail.senderName || mail.senderEmail || mail.senderSmtpAddress ? [{ name: mail.senderName, address: mail.senderSmtpAddress ?? mail.senderEmail }] : []
  const answer = answerOfClass(kind, from)
  const ofRich = (): string | null => (mail.compressedRtf && !(stale.has(mail) && text) ? pageOfRich({ packed: mail.compressedRtf, text, files }) : null)
  return {
    subject: mail.subject ?? '',
    date: date && !Number.isNaN(date.getTime()) ? date : null,
    from,
    to: recipients('to'),
    cc: recipients('cc'),
    html: mail.bodyHtml ?? (mail.html ? pageText(mail.html, page) : ofRich()),
    text,
    // Outlook hides the pictures of the text from the list of the files
    attachments: [...parts.values()].filter((part) => !part.isHidden || OF_PICTURE.test(part.name)),
    meeting: start || answer !== '' ? { title: '', when: start ? timeInWords(start, timeOf(mail.apptEndWhole)) : '', where: mail.apptLocation ?? '', about: '', answer, isCancelled: /\.canceled$/i.test(kind) } : null,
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
  return withPicturesOfPage(await openedMessage(bytes, contentType, options))
}
async function openedMessage(bytes: FileBytes, contentType: MessageContentType, options: ReadingOptions): Promise<Message> {
  const readers = { entity: (part: Uint8Array) => readEntity(part, options), textIn: (part: Uint8Array, page: number) => pageText(part, codePage(page)) }
  if (contentType === 'message/rfc822') return opened(await readEml(bytes, options), readers)
  const { hasOwnText, ...message } = await readMsg(bytes)
  return opened(message, readers, { hasOwnText })
}

// ── the pictures of its text ────────────────────────────────────────────────

export const isPicture = ({ name, contentType }: Pick<MessagePart, 'name' | 'contentType'>): boolean => /^image\//i.test(contentType ?? '') || (!/^(?:text|audio|video)\//i.test(contentType ?? '') && OF_PICTURE.test(name))
/** No browser and no model shows the photo of an iPhone. As a file of its own it can become one that they show. */
const isPhonePhoto = (part: MessagePart): boolean =>
  /\.hei[cf]$/i.test(part.name) || /^image\/hei[cf]/i.test(part.contentType ?? '') || new TextDecoder('latin1').decode(part.bytes().subarray(4, 8)) === 'ftyp'

/** A `Content-ID` without its brackets, for a comparison. */
export const bareId = (id: string | null | undefined): string | null => id?.trim().replace(/^<|>$/g, '').toLowerCase() || null
function decodedId(said: string): string {
  try {
    return decodeURIComponent(said)
  } catch {
    return said
  }
}
/** Which picture `cid:image001.png@01DB…` means. An old message has the name of the file only. */
export type PictureAt = (address: string) => MessagePart | undefined
export function picturesByNumber(parts: readonly MessagePart[]): PictureAt {
  const [byId, byName] = [new Map<string, MessagePart>(), new Map<string, MessagePart>()]
  for (const part of parts) {
    if (!isPicture(part)) continue
    const [all, key] = part.id ? [byId, part.id] : [byName, part.name.toLowerCase()]
    if (!all.has(key)) all.set(key, part)
  }
  return (address) => {
    const id = bareId(decodedId(/^\s*cid:([\s\S]{1,500})$/i.exec(address)?.[1] ?? ''))
    return id === null ? undefined : (byId.get(id) ?? byName.get(id.split('@')[0]!))
  }
}
/** The parts that the page or the text names. What a page says for other programs, in a comment or in a style, counts as well. */
function namedIn({ html, text, attachments }: Message): ReadonlySet<MessagePart | undefined> {
  const named = new Set<MessagePart | undefined>()
  if (!attachments.some(isPicture)) return named
  const pictureAt = picturesByNumber(attachments)
  // in quotes the number can have spaces in it, and without quotes it ends at the first
  for (const said of [html, text]) for (const [address] of (said ?? '').matchAll(/\bcid:[^"'<>\]\r\n]{1,500}/gi)) named.add(pictureAt(address) ?? pictureAt(/^[^\s)]+/.exec(address)![0]))
  return named
}

/** Also drawings of Windows, which stand so in the page that is made of a rich text. */
const IN_PAGE = /\bdata:image\/(png|jpe?g|gif|webp|bmp|x-[ew]mf)(?:;[\w=-]{1,40}){0,3};base64,/gi
/** Pictures whose bytes stand in the page itself lie beside it from here on, as the others do. */
function withPicturesOfPage(message: Message): Message {
  const { html } = message
  if (!html) return message
  let [page, from] = ['', 0]
  for (const { 0: begin, 1: kind, index } of html.matchAll(IN_PAGE)) {
    if (index < from) continue
    const start = index + begin.length
    // in quotes the letters can stand on many lines, and without quotes they end at the first that is none
    const around = { '"': '"', "'": "'", '(': ')' }[html[index - 1] ?? '']
    const end = around ? html.indexOf(around, start) : start + /^[A-Za-z0-9+/=]*/.exec(html.slice(start))![0].length
    const data = html.slice(start, end < 0 ? start : end)
    if (!/^[A-Za-z0-9+/=\s]+$/.test(data)) continue
    const type = kind!.toLowerCase().replace('jpg', 'jpeg')
    const id = `in-the-page-${message.attachments.length}`
    message.attachments.push({ name: `picture.${type.replace('jpeg', 'jpg').replace('x-', '')}`, contentType: `image/${type}`, isInText: true, id, bytes: () => bytesOf(data) })
    page += `${html.slice(from, index)}cid:${id}`
    from = end
  }
  message.html = page + html.slice(from)
  return message
}
/** None when they are damaged. */
function bytesOf(data: string): Uint8Array {
  try {
    return Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))
  } catch {
    return new Uint8Array()
  }
}

/** Whether a picture belongs to the text, so that nobody looks for it among the files. */
function standsInText(part: MessagePart, isNamed: boolean): boolean {
  if (!isPicture(part)) return part.isHidden === true
  if (isNamed) return !isPhonePhoto(part)
  // a telephone sends its photos as parts of the text, and no word says where they are: they are files like all others, and the logo of a signature is none
  return part.isHidden === true || (part.isInText === true && !isPhonePhoto(part) && isSmallPicture(imageInfo(part.bytes()) ?? { width: null, height: null }))
}

// ── its files ───────────────────────────────────────────────────────────────

interface Attachments<Type extends string> {
  /** All of them, as the text names them. */
  names: string[]
  nameOf: ReadonlyMap<MessagePart, string>
  read: AttachedFile<Type>[]
  leftOut: string[]
}

/**
 * The files that a message holds. First come those that its program calls attached, in their order, and then the photos and pictures of its text: whoever has
 * kept the number of a file finds the same one.
 */
export function attachmentsOf<Type extends string>(message: Message, rules: AttachmentRules<Type>): Attachments<Type> {
  const nameOf = new Map<MessagePart, string>()
  const out: Attachments<Type> = { names: [], nameOf, read: [], leftOut: [] }
  const names = new AttachedNames()
  const named = namedIn(message)
  const shown = rules.picturesShown?.(message)
  const isAttached = (part: MessagePart): boolean => part.isInText !== true && part.isHidden !== true
  const isFile = (part: MessagePart): boolean => (shown && isAttached(part) ? true : shown?.has(part) ? shown.get(part) === part : !standsInText(part, named.has(part)))
  for (const a of [...message.attachments.filter(isAttached), ...message.attachments.filter((part) => !isAttached(part))]) {
    if (!isFile(a)) continue
    const name = names.next(a.name, a.contentType)
    const contentType = rules.typeOf(name)
    out.names.push(name)
    nameOf.set(a, name)
    const bytes = contentType && out.read.length < rules.max ? a.bytes() : null
    if (contentType && bytes && bytes.byteLength > 0) out.read.push({ name, contentType, bytes })
    else out.leftOut.push(name)
  }
  for (const [part, same] of shown ?? []) if (!nameOf.has(part)) nameOf.set(part, nameOf.get(same)!)
  return out
}

/** The files attached to a message that are read. */
export async function attachedFiles<Type extends string>(bytes: FileBytes, contentType: MessageContentType, rules: AttachmentRules<Type>): Promise<AttachedFile<Type>[]> {
  return attachmentsOf(await readMessage(bytes, contentType), rules).read
}
