/**
 * The report that a mail did not arrive, as mail systems write it (RFC 3464), for the made-up Gmail and Outlook. Outside of the made-up company nobody has a mailbox, so the address
 * says what becomes of a mail: `nobody@…` and `gone@…` are not there, the mailbox of `full@…` is full, and at `slow@…` it waits for now and is tried again.
 */
import { randomBytes } from 'node:crypto'

interface Why { action: 'failed' | 'delayed'; status: string; said: string; words: (address: string) => string }
const NO_ADDRESS: Why = { action: 'failed', status: '5.1.1', said: 'The email account that you tried to reach does not exist. Please try double-checking the address.', words: address => `** Address not found **\r\n\r\nYour message wasn't delivered to ${address} because the address couldn't be found, or is unable to receive mail.` }
const WHYS = {
  nobody: NO_ADDRESS,
  gone: NO_ADDRESS,
  full: { action: 'failed', status: '5.2.2', said: 'The recipient\'s mailbox is full and can\'t accept messages now.', words: address => `** Recipient inbox full **\r\n\r\nYour message couldn't be delivered to ${address}. Their inbox is full, or it's getting too much mail right now.` },
  slow: { action: 'delayed', status: '4.4.1', said: 'The recipient server did not accept our requests to connect.', words: address => `** Delivery incomplete **\r\n\r\nThere was a temporary problem delivering your message to ${address}. It will be tried again for 45 more hours.` },
} satisfies Record<string, Why>
export type Undelivered = keyof typeof WHYS

export const undeliveredAt = (address: string): Undelivered | null => (Object.keys(WHYS) as Undelivered[]).find(why => address.toLowerCase().startsWith(`${why}@`)) ?? null

/** What the other side says to a mail that it does not take. Null: it takes it, or is tried again later. */
export function refusedAt(address: string): string | null {
  const why = undeliveredAt(address)
  return why === null || WHYS[why].action !== 'failed' ? null : `550 ${WHYS[why].status} ${WHYS[why].said}`
}

/** `head`: the head of the mail that did not arrive, which comes back in the report. */
export function undelivered(why: Undelivered, address: string, head: string, at: Date): { type: string; bytes: Buffer } {
  const { action, status, said, words } = WHYS[why]
  const line = `made-up-${randomBytes(12).toString('hex')}`
  const when = at.toUTCString().replace('GMT', '+0000')
  const parts = [
    `Content-Type: text/plain; charset="UTF-8"\r\n\r\n${words(address)}\r\n\r\nThe response was:\r\n\r\n${status[0]}50 ${status} ${said}`,
    `Content-Type: message/delivery-status\r\n\r\nReporting-MTA: dns; mail.fabrikam.test\r\nArrival-Date: ${when}\r\n\r\nFinal-Recipient: rfc822; ${address}\r\nAction: ${action}\r\nStatus: ${status}\r\nDiagnostic-Code: smtp; ${status[0]}50-${status} ${said}\r\nLast-Attempt-Date: ${when}`,
    `Content-Type: text/rfc822-headers\r\n\r\n${head.trim()}`,
  ]
  return { type: `multipart/report; boundary="${line}"; report-type=delivery-status`, bytes: Buffer.from(`--${line}\r\n${parts.join(`\r\n--${line}\r\n`)}\r\n--${line}--\r\n`, 'latin1') }
}
