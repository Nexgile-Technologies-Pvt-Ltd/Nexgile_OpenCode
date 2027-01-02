/**
 * Saved emails (DRD-11): `.eml` as mail programs write them (RFC 5322) and `.msg` of Outlook. The text is the subject,
 * who wrote to whom, when, which files were attached, and what was written; a table in it stays a table (`html.ts`).
 *
 * - An email address is in the text by its domain only (`email-addresses.ts`), wherever it stands.
 * - A quoted reply that repeats what stands in the message anyway is left out (`quotes.ts`).
 * - The attached files become files of their own; `attachedFiles` (`message-parts.ts`) gives them. Which of them can be read, and how many, is
 *   for the caller (`AttachmentRules`); one that cannot is named in the note `attachments_left_out`.
 * - A picture that stands in the text is no attachment: it is marked where it stands, as in a Word file (`message-pictures.ts`), and a signature's
 *   logo is left out. One that the text does not name, such as the photo of a telephone, is an attached file.
 */
import { type FileBytes } from './bytes.ts'
import { personOf, withoutAddresses } from './email-addresses.ts'
import type { MessageContentType } from './file-types.ts'
import { convertHtml } from './html.ts'
import { withoutMarks } from './marks.ts'
import { attachmentsOf, type AttachmentRules, type Person, readMessage } from './message-parts.ts'
import { holdsSign, MessagePictures, plainOf, saysAnything, words } from './message-pictures.ts'
import { READING_PLACES_MAX } from './notes.ts'
import { type Converted, withoutPictures } from './pictures.ts'
import { withoutRepeatedQuotes } from './quotes.ts'

const time = (date: Date): string => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

const BESIDE = 'This email holds another text for programs that show no pages. A person who opens the email does not see it:'
const ENCRYPTED = 'This email is encrypted. What it says can be read only in the mail program of a person to whom it was sent.'

/** PGP in the text itself: a signature is no words, and an encrypted text is none that anybody can read. */
const withoutArmour = (text: string): string =>
  text
    .replace(/-----BEGIN PGP MESSAGE-----[\s\S]*?(?:-----END PGP MESSAGE-----|$)/g, ENCRYPTED)
    .replace(/-----BEGIN PGP SIGNED MESSAGE-----\n(?:[A-Za-z-]+: .*\n)*\n?/g, '')
    .replace(/\n?-----BEGIN PGP SIGNATURE-----[\s\S]*?(?:-----END PGP SIGNATURE-----|$)/g, '')
    .trim()

/** The message as Markdown. */
export async function convertMessage(bytes: FileBytes, contentType: MessageContentType, rules: AttachmentRules): Promise<Required<Omit<Converted, 'seenAnyway'>>> {
  const message = await readMessage(bytes, contentType)
  const { names, nameOf, leftOut } = attachmentsOf(message, rules)
  const pictures = new MessagePictures(message, nameOf)
  const page = message.html ? convertHtml(message.html, { mail: true, picture: pictures.onPage }) : null
  const plain = pictures.inText(withoutArmour(plainOf(message)))
  const own = page !== null && (saysAnything(page.markdown) || (plain === '' && holdsSign(page.markdown))) ? page : { markdown: plain, notes: page?.notes ?? [] }
  // the page is what people see. Where the text beside it says far more, both are there, and nobody takes one for the other
  const isMoreBeside = own === page && words(own.markdown) * 2 < words(plain)
  const said = [...withoutRepeatedQuotes([own.markdown]), ...(isMoreBeside ? [BESIDE, ...withoutRepeatedQuotes([plain])] : [])].join('\n\n')
  const { meeting } = message
  // the text of an invitation is in the invitation when there is no other
  const text = [message.isEncrypted ? ENCRYPTED : '', saysAnything(said) || holdsSign(said) ? said : (meeting?.about ?? '')].filter((part) => part !== '').join('\n\n')
  const people = (list: readonly Person[], write: (person: Person) => string | null) => list.map(write).filter((p) => p !== null && p !== '').join('; ')
  const written = (write: (person: Person) => string | null) => {
    const lines: Array<[string, string]> = [
      ['From', people(message.from, write)],
      ['To', people(message.to, write)],
      ['Cc', people(message.cc, write)],
      ['Date', message.date ? time(message.date) : ''],
      ['Answer', meeting?.answer ?? ''],
      [meeting?.isCancelled ? 'Meeting, called off' : 'Meeting', meeting ? [message.subject.includes(meeting.title) ? '' : meeting.title, meeting.when].filter((part) => part !== '').join(', ') : ''],
      ['Where', meeting?.where ?? ''],
      ['Attached', names.join('; ')],
    ]
    const facts = lines.filter(([, value]) => value !== '').map(([label, value]) => `- ${label}: ${oneLine(value)}`)
    const head = [message.subject.trim() ? `# ${oneLine(message.subject)}` : '', facts.join('\n')].map(withoutMarks)
    return [...head, text].filter((part) => part !== '').join('\n\n')
  }
  const placed = pictures.place(withoutAddresses(written(personOf)))
  const notes = [...own.notes, ...placed.notes]
  if (leftOut.length > 0) notes.push({ code: 'attachments_left_out', count: leftOut.length, places: leftOut.slice(0, READING_PLACES_MAX) })
  return {
    markdown: placed.markdown,
    notes,
    pictures: placed.pictures,
    holds: { files: names.length },
    whole: withoutPictures(written(({ name, address }) => oneLine(`${name ?? ''} ${address ?? ''}`))),
  }
}
