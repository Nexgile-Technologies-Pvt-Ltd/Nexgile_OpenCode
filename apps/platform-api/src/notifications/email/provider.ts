/**
 * How an email leaves the control plane (PLT-12 step 5). The sending job (`sender.ts`) renders a message and hands
 * it to one `EmailProvider`:
 *
 * - `log` (development): writes each message as a `multipart/alternative` file to `PLATFORM_EMAIL_DIR`;
 * - `memory` (tests): keeps the messages in a list;
 * - `smtp` (the local stack's Mailpit, and production through any provider that offers SMTP).
 *
 * A provider adapter for an HTTPS API (the provider chosen under D9) implements the same interface: it passes
 * `idempotencyKey` (the outbox id) as the provider's idempotency key, maps the provider's answers to the two error
 * classes below, and checks the signature of the provider's bounce webhook before calling `recordEmailEvent`
 * (`suppressions.ts`).
 */
import type { EmailConfig } from '../../config.ts'
import type { Logger } from '../../observability/logger.ts'
import { createLogProvider } from './providers/log.ts'
import { MemoryEmailProvider } from './providers/memory.ts'
import { createSmtpProvider } from './providers/smtp.ts'
import { microsoftMailTokens } from './microsoft.ts'

export interface EmailMessage {
  to: string
  from: string
  replyTo?: string
  subject: string
  text: string
  html: string
  /** Pictures inside the email, which its HTML shows with `cid:` (STP-3): in Base64. */
  pictures?: ReadonlyArray<{ cid: string; type: string; data: string }>
  /** List-Unsubscribe, List-Unsubscribe-Post, X-Nexgile-Notification; values are free of CR and LF. */
  headers: Record<string, string>
  /** The outbox id: a second send with the same key is the same message (a worker that died after sending). */
  idempotencyKey: string
}

const SENDER = /^(?:"?([^"<]*?)"?\s*<)?([^\s<>]+)>?$/

/** `Nexgile` of `Nexgile <no-reply@…>`; undefined for an address alone. */
export const nameOf = (from: string): string | undefined => SENDER.exec(from.trim())?.[1] || undefined

/** `"Rain & Lamps via Nexgile" <no-reply@…>`: the same address with another name before it. */
export function fromNamed(from: string, wanted: string): string {
  const address = SENDER.exec(from.trim())?.[2]
  const name = wanted.replace(/[\p{Cc}\p{Cf}"\\<>]+/gu, ' ').replace(/\s+/g, ' ').trim()
  return address && name ? `"${name}" <${address}>` : from
}

export type EmailPermanentKind = 'invalid_address' | 'rejected' | 'bounced'

/** The provider refused the message for good: the row ends `failed`; `bounced` also suppresses the address. */
export class EmailPermanentError extends Error {
  constructor(
    readonly kind: EmailPermanentKind,
    message: string,
  ) {
    super(message)
    this.name = 'EmailPermanentError'
  }
}

/** Try again later (a 4xx SMTP answer, a connection error, a timeout, the provider's rate limit). */
export class EmailTransientError extends Error {
  constructor(
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message)
    this.name = 'EmailTransientError'
  }
}

/**
 * The mail server has the whole message, and has said neither yes nor no to it within our time. Most of them deliver it all the same: some look for viruses
 * first, and Exchange can keep its yes back for 30 seconds. Who holds a page for it takes it for sent; the outbox asks once more, with the same key.
 */
export class EmailUnansweredError extends EmailTransientError {
  constructor(message: string) {
    super(message)
    this.name = 'EmailUnansweredError'
  }
}

/** How long a job waits for the yes of a mail server, with everything before it. Whoever goes away sooner gets the message delivered, and sends it again. */
export const EMAIL_SEND_TIMEOUT_MS = 240_000

/** No mail program answers our emails with "I am on holiday". A report that an address does not exist still comes. */
export const BY_A_PROGRAM: Readonly<Record<string, string>> = { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'OOF, AutoReply' }

export interface EmailProvider {
  readonly name: string
  send(msg: EmailMessage, signal: AbortSignal): Promise<{ providerMessageId: string }>
  /** Closes connections (shutdown). */
  close?(): Promise<void>
}

/**
 * Sends while somebody waits for the page. A message that the server has, and to which it has not said yes in that time, counts as sent: it arrives, and whoever
 * was told "could not be sent" would hold an email that no longer works.
 */
export async function sendForPage(provider: EmailProvider, msg: EmailMessage, signal: AbortSignal): Promise<void> {
  try {
    await provider.send(msg, signal)
  } catch (error) {
    if (!(error instanceof EmailUnansweredError)) throw error
  }
}

/** The provider of the configuration; `memory` gives a fresh `MemoryEmailProvider`. */
export function createEmailProvider(config: EmailConfig, log: Logger): EmailProvider {
  switch (config.provider) {
    case 'log':
      return createLogProvider({ dir: config.dir, log })
    case 'memory':
      return new MemoryEmailProvider()
    case 'smtp':
      if (config.smtpUrl === null) throw new Error('PLATFORM_SMTP_URL is required for the smtp email provider')
      return createSmtpProvider({ url: config.smtpUrl, requireTls: config.requireTls || config.microsoft !== null, ...(config.microsoft && { token: microsoftMailTokens(config.microsoft) }) })
    case 'none':
      // nobody asks it: whoever writes an email asks `isClosed('mail')` before
      return { name: 'none', send: () => Promise.reject(new EmailPermanentError('rejected', 'this installation has no mail server')) }
  }
}

/** Text with every email address replaced by `<address>` (an SMTP reply often repeats the recipient). */
export function scrubAddresses(text: string): string {
  return text.replace(/[^\s<>()"',;:@]+@[^\s<>()"',;:@]+/g, '<address>')
}

/** A short, safe text of an error for `email_outbox.last_error` and the log: no address, no message content. */
export function errorText(err: unknown): string {
  if (err instanceof EmailPermanentError) return scrubAddresses(`${err.kind}: ${err.message}`).slice(0, 500)
  if (err instanceof Error) return scrubAddresses(`${err.name}: ${err.message}`).slice(0, 500)
  return 'unknown error'
}
