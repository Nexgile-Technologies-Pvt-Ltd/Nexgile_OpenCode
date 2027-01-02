/**
 * Whether a program has written a mail: an answer from somebody who is away, a receipt, a report that a mail did not arrive, a mail to many. Nobody
 * reads an answer to it, and two programs that answer each other do not stop. https://www.rfc-editor.org/rfc/rfc3834.html#section-2
 *
 * What a list for mails or a shared address adds says nothing about who wrote: `Precedence: list` and `List-Id` stand on each mail of a customer that
 * comes through a group.
 */
import { isText } from './common.ts'

/** These say it whatever their value is. Older programs for answers write them. */
const OF_ANSWERS = ['X-Autoreply', 'X-Autorespond']

/** `headOf`: a line in the head of the mail by its name, in large or small letters. */
export function isByProgram(headOf: (name: string) => string | null | undefined): boolean {
  const said = (name: string): string => (headOf(name) ?? '').trim().toLowerCase()
  // "no" may have a comment or a parameter behind it
  const kind = /^[a-z-]+/.exec(said('Auto-Submitted'))?.[0]
  return (
    (kind !== undefined && kind !== 'no') || OF_ANSWERS.some((name) => isText(headOf(name))) || /^(auto[-_]?reply|bulk|junk)$/.test(said('Precedence')) ||
    // whoever sets it wants no automatic answer: https://learn.microsoft.com/en-us/openspecs/exchange_server_protocols/ms-oxcmail/e489ffaf-19ed-4285-96d9-c31c42cab17f
    /(^|,)\s*(all|autoreply)\s*(,|$)/.test(said('X-Auto-Response-Suppress')) || said('Return-Path') === '<>' || said('Content-Type').startsWith('multipart/report')
  )
}
