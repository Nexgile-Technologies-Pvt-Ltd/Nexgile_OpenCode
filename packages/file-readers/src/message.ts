/**
 * Saved emails (DRD-11): `.eml` as mail programs write them (RFC 5322) and `.msg` of Outlook. The text is the subject,
 * who wrote to whom, when, which files were attached, and what was written; a table in it stays a table (`html.ts`).
 *
 * - An email address is in the text by its domain only (`email-addresses.ts`), wherever it stands.
 * - A quoted reply that repeats what stands in the message anyway is left out (`quotes.ts`).
 * - The attached files become files of their own; `attachedFiles` (`message-parts.ts`) gives them. Which of them can be read, and how many, is
 *   for the caller (`AttachmentRules`); one that cannot is named in the note `attachments_left_out`. Pictures that stand
 *   in the text (a signature's logo) are no attachments.
 */
import { type FileBytes } from './bytes.ts'
import { personOf, withoutAddresses } from './email-addresses.ts'
import type { MessageContentType } from './file-types.ts'
import { convertHtml } from './html.ts'
import { attachmentsOf, type AttachmentRules, type Person, readMessage } from './message-parts.ts'
import { READING_PLACES_MAX } from './notes.ts'
import type { Converted } from './pictures.ts'
import { withoutRepeatedQuotes } from './quotes.ts'

const time = (date: Date): string => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`
const words = (text: string): number => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The message as Markdown. */
export async function convertMessage(bytes: FileBytes, contentType: MessageContentType, rules: AttachmentRules): Promise<Required<Omit<Converted, 'pictures'>>> {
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
