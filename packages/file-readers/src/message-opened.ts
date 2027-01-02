/**
 * What mail programs pack around an email, or into one file on it: a signature, `winmail.dat`, an invitation. A person who opens the email sees what is in it and nothing of the
 * package, and so does a reader here.
 */
import { meetingIn } from './calendar.ts'
import { openCms } from './cms.ts'
import { decodeText } from './encoding.ts'
import { bareId, isPicture, type Message, type MessagePart } from './message-parts.ts'
import { isEmptyPage, isEmptyText } from './rich-text-body.ts'
import { openWinmail } from './winmail.ts'

/** How a part of an email is read that is one itself; `textIn`: a text or a page in a code page of Windows. */
export interface PartReaders {
  entity: (bytes: Uint8Array) => Promise<Message>
  textIn: (bytes: Uint8Array, page: number) => string
}

/** A signed email can be signed again, and a list of readers adds its own. */
const MOST_PACKAGES = 5

const isOf = (part: MessagePart, types: RegExp, names: RegExp): boolean => types.test(part.contentType ?? '') || names.test(part.name)
/** Only a mail program reads it. */
const isSignature = (part: MessagePart): boolean => isOf(part, /^application\/(?:x-)?pkcs7-signature$|^application\/pgp-signature$/i, /^smime\.p7s$/i)
const isSignedPackage = (part: MessagePart): boolean => isOf(part, /^application\/(?:x-)?pkcs7-mime$/i, /\.p7m$/i)
const isWinmail = (part: MessagePart): boolean => isOf(part, /^application\/(?:vnd\.)?ms-tnef$/i, /^win(?:mail)?\.dat$/i)
const isCalendar = (part: MessagePart): boolean => isOf(part, /^text\/calendar$|^application\/ics$/i, /\.ics$/i)

const escaped = (text: string): string => text.replace(/[&<>]/g, (sign) => `&#${sign.charCodeAt(0)};`)
const saysNothing = ({ html, text }: Message): boolean => isEmptyText(text) && isEmptyPage(html)

/** Both texts, one behind the other, as a page when one of them is a page. */
function withTextOf(message: Message, inner: Message): void {
  if (saysNothing(inner)) return
  const own = saysNothing(message) ? [inner] : [message, inner]
  const page = own.some(({ html }) => html) ? own.map(({ html, text }) => html ?? `<div>${escaped(text ?? '').replace(/\r?\n/g, '<br>')}</div>`).join('\n') : null
  const text = own.every(({ text }) => !isEmptyText(text)) ? own.map(({ text }) => text).join('\n\n') : null
  message.html = page
  message.text = text
}

/** The message as a person sees it. `hasOwnText`: its text is there beside a signed package, as Outlook saves it. */
export async function opened(message: Message, readers: PartReaders, { hasOwnText = false, packages = 0 } = {}): Promise<Message> {
  const given = message.attachments
  message.attachments = []
  for (const part of given) {
    if (isSignature(part)) continue
    // it says that the next part is encrypted, and that one holds the whole email
    if (part.contentType === 'application/pgp-encrypted') message.isEncrypted = true
    else if (message.isEncrypted && isOf(part, /^$/, /\.(?:asc|gpg|pgp)$/i)) continue
    else if (isSignedPackage(part)) await unsigned(message, part, readers, hasOwnText, packages)
    else if (isWinmail(part)) await unpacked(message, part, readers)
    else if (!(isCalendar(part) && invited(message, part))) message.attachments.push(part)
  }
  return message
}

async function unsigned(message: Message, part: MessagePart, readers: PartReaders, hasOwnText: boolean, packages: number): Promise<void> {
  const bytes = part.bytes()
  const cms = openCms(bytes)
  if (cms === 'encrypted') {
    message.isEncrypted = true
    message.attachments.push(part)
    return
  }
  // a file that was signed by itself has its own name in front: `offer.pdf.p7m`
  const [, name] = /^(.+\.[a-z0-9]{2,5})\.p7m$/i.exec(part.name) ?? []
  const signed = cms?.signed ?? (/^content-type:/i.test(new TextDecoder('latin1').decode(bytes.subarray(0, 64))) ? bytes : null)
  if (name && cms) message.attachments.push({ name, contentType: null, bytes: () => cms.signed })
  else if (!signed || packages >= MOST_PACKAGES) message.attachments.push(part)
  else {
    const inner = await opened(await readers.entity(signed), readers, { packages: packages + 1 })
    if (!hasOwnText || saysNothing(message)) withTextOf(message, inner)
    message.meeting ??= inner.meeting
    message.isEncrypted ||= inner.isEncrypted
    message.attachments.push(...inner.attachments)
  }
}

async function unpacked(message: Message, part: MessagePart, { textIn }: PartReaders): Promise<void> {
  const winmail = await openWinmail(part.bytes(), textIn)
  if (!winmail) {
    message.attachments.push(part)
    return
  }
  if (saysNothing(message)) {
    // nothing else has its text
    if (winmail.isTextUnseen) message.attachments.push(part)
    message.text = winmail.text
    message.html = winmail.html
    // the text beside it was made for programs that know nothing of its tables
  } else message.html ??= winmail.html
  message.attachments.push(...winmail.files.filter((file) => !file.isHidden || isPicture(file)).map(({ bytes, id, ...file }) => ({ ...file, id: bareId(id), isInText: id !== null && isPicture(file), bytes: () => bytes })))
}

/** Programs send the same invitation twice, as a part of the text and as a file. */
function invited(message: Message, part: MessagePart): boolean {
  const meeting = meetingIn(decodeText(part.bytes()).text)
  if (!meeting || (message.meeting && inWords(message.meeting) !== inWords(meeting))) return false
  message.meeting = meeting
  return true
}
const inWords = ({ title, when, where, answer }: NonNullable<Message['meeting']>): string => [title, when, where, answer].join('\n')
