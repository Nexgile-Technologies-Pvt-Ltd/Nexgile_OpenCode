/**
 * What a forwarded email says, as feedback (BTN-3). Pure.
 *
 * The first words of a message are what a list shows, what is compared and what an agent reads, so they are the words of the
 * person who wrote: the head that a mail program puts above a forwarded message (From, Date, Subject, To) goes, and so do `Fwd:` and
 * the like before the subject. A note that the member wrote above it stays. Email addresses are cut to their domain, as in an
 * email that becomes a knowledge file: whoever forwarded it has the message itself.
 */
import { withoutAddresses } from '@nexgile/file-readers/email-addresses'
import { cutTo, FEEDBACK_LIMITS, oneLineOf, titleOfWords, withoutBidiControls } from '@nexgile/platform-client'

const PASSED_ON = /^\s*(?:(?:re|aw|antw|res|sv|vs|fw|fwd|wg|tr|rv|enc|doorst)\s*(?:\[\d+\])?\s*:\s*)+/i
/** The line with which many programs begin a forwarded message. */
const SEPARATOR = /^[>*\s]*(?:--.*--|_{8,}|[^:\n]{0,60}(?:forwarded message|weitergeleitete[nr]? (?:nachricht|e-mail)|message (?:transféré|réexpédié)|mensaje reenviado|messaggio inoltrato|doorgestuurd bericht)[^:\n]{0,20}:?)[*\s]*$/i
const FIELD = /^[>*\s]*[\p{L}][\p{L}\p{M} -]{0,24}\*?\s*:/u
const SUBJECT = /^[>*\s]*(?:subject|betreff|objet|asunto|oggetto|onderwerp|assunto|ämne|emne|temat|विषय|الموضوع)\*?\s*:/iu

/** Something to see: not only spaces, controls and characters without a shape. */
const VISIBLE = /[^\p{Cc}\p{Cf}\p{Z}]/u

/** `text` without the head of the first forwarded message in it, and without the line above that head. */
export function withoutForwardHead(text: string): string {
  const paragraphs = text.split(/\n[ \t]*\n/)
  for (const [i, paragraph] of paragraphs.entries()) {
    const lines = paragraph.split('\n')
    const from = lines.findIndex((line) => line.trim() !== '' && !SEPARATOR.test(line))
    if (from === -1 || !FIELD.test(lines[from]!) || !lines.slice(from).some((line) => SUBJECT.test(line))) continue
    const above = i > 0 && SEPARATOR.test(paragraphs[i - 1]!) ? i - 1 : i
    return [...paragraphs.slice(0, above), ...paragraphs.slice(i + 1)].join('\n\n')
  }
  return text
}

/** The title and the body of the feedback; null when the email says nothing. */
export function wordsOfMail(subject: string, text: string): { title: string; body: string } | null {
  const clean = (value: string) =>
    withoutBidiControls(value)
      .toWellFormed()
      .replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
      .replace(/\u00A0/g, ' ')
  const about = oneLineOf(withoutAddresses(clean(subject)).replace(/\s+/g, ' ').replace(PASSED_ON, ''))
  const said = withoutForwardHead(withoutAddresses(clean(text)))
    .replace(/(?<![ \t])[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  const body = VISIBLE.test(said) ? said : about
  if (!VISIBLE.test(body)) return null
  return { title: cutTo(VISIBLE.test(about) ? about : titleOfWords(body), FEEDBACK_LIMITS.titleChars), body: cutTo(body, FEEDBACK_LIMITS.bodyChars) }
}
