/**
 * The `smtp` email provider (PLT-12 step 5), with `nodemailer` (MIT-0): Mailpit in the local stack, and production
 * through any provider that offers SMTP (D9).
 *
 * - `PLATFORM_SMTP_URL` holds the server, and in production the user name and password (a secret; never logged).
 *   Outside development and test the configuration requires TLS: `smtps://`, or `smtp://` with `?requireTLS=true`
 *   (STARTTLS); `requireTls` also sets nodemailer's `requireTLS` so a server without STARTTLS is refused.
 * - The outbox id is the local part of the `Message-ID` (`<outbox id>@<sender's domain>`), so a message sent twice
 *   (a worker that died after the server accepted it) is recognisable as one.
 * - Replies: 5xx is `EmailPermanentError` (`invalid_address` for the 5.1.x mailbox codes, `rejected` otherwise);
 *   4xx, connection errors and timeouts are `EmailTransientError`. A reply's text is kept without addresses.
 * - A server that has the whole message and says nothing is `EmailUnansweredError`: it may deliver it all the same.
 * - The message never fetches a URL or reads a file (`disableUrlAccess`, `disableFileAccess`).
 */
import { PassThrough } from 'node:stream'
import nodemailer from 'nodemailer'
import { isClosed } from '../../../modules/installation/gate.ts'
import { BY_A_PROGRAM, EmailPermanentError, EmailTransientError, EmailUnansweredError, scrubAddresses, type EmailProvider } from '../provider.ts'

/** Until there is a connection. */
const CONNECT_MS = 10_000
/** Until the server has said its first word. Some let an unknown sender wait for it. */
const GREETING_MS = 60_000
/** How long nothing may come at any later moment: before the yes to a message, some servers look for viruses. */
const QUIET_MS = 90_000

interface SmtpError {
  code?: string
  responseCode?: number
  response?: string
  message?: string
}

/** The provider's error for a nodemailer failure. */
export function smtpError(err: unknown): EmailPermanentError | EmailTransientError {
  const e = (err ?? {}) as SmtpError
  const reply = scrubAddresses(String(e.response ?? e.message ?? 'SMTP error')).slice(0, 300)
  const status = typeof e.responseCode === 'number' ? e.responseCode : null
  if (status !== null && status >= 500 && status < 600) {
    return new EmailPermanentError(/\b5\.1\.\d{1,3}\b/.test(reply) ? 'invalid_address' : 'rejected', `SMTP ${status}: ${reply}`)
  }
  if (status !== null && status >= 400 && status < 500) return new EmailTransientError(`SMTP ${status}: ${reply}`)
  if (e.code === 'EENVELOPE') return new EmailPermanentError('invalid_address', `SMTP envelope refused: ${reply}`)
  return new EmailTransientError(`SMTP ${e.code ?? 'error'}: ${reply}`)
}

/** The domain of an address in `Name <user@domain>` or `user@domain` form. */
export function domainOf(from: string): string {
  const m = /@([A-Za-z0-9.-]+)>?\s*$/.exec(from)
  return m?.[1] ?? 'nexgile.local'
}

export function createSmtpProvider(o: { url: string; requireTls: boolean }): EmailProvider {
  const transport = nodemailer.createTransport({
    url: o.url,
    connectionTimeout: CONNECT_MS,
    greetingTimeout: GREETING_MS,
    socketTimeout: QUIET_MS,
    ...(o.requireTls ? { requireTLS: true } : {}),
    disableUrlAccess: true,
    disableFileAccess: true,
  })
  /** The messages of which the server has every letter, by their `Message-ID`. */
  const whole = new Set<string>()
  transport.use('stream', (mail, done) => {
    const id = String(mail.data.messageId)
    mail.message.processFunc((message) => {
      const read = new PassThrough()
      message.once('error', (error) => read.destroy(error))
      read.once('end', () => whole.add(id))
      return message.pipe(read)
    })
    done()
  })
  return {
    name: 'smtp',
    async send(msg, signal) {
      if (isClosed('mail')) throw new EmailPermanentError('rejected', 'this installation lets no email out')
      signal.throwIfAborted()
      const messageId = `<${msg.idempotencyKey}@${domainOf(msg.from)}>`
      const headers = Object.fromEntries(Object.entries({ ...BY_A_PROGRAM, ...msg.headers }).map(([k, v]) => [k, { prepared: true, value: v.replace(/[\r\n]+/g, ' ') }]))
      const sending = transport.sendMail({
        from: msg.from,
        to: msg.to,
        ...(msg.replyTo ? { replyTo: msg.replyTo } : {}),
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        ...(msg.pictures && { attachments: msg.pictures.map(({ cid, type, data }) => ({ cid, contentType: type, content: Buffer.from(data, 'base64'), contentDisposition: 'inline' as const, filename: false as const })) }),
        headers,
        messageId,
        disableUrlAccess: true,
        disableFileAccess: true,
      })
      const aborted = new Promise<never>((_, reject) => {
        const onAbort = () => reject(whole.has(messageId) ? new EmailUnansweredError('SMTP: no answer to the message yet') : new EmailTransientError('SMTP send timed out'))
        if (signal.aborted) onAbort()
        else signal.addEventListener('abort', onAbort, { once: true })
      })
      try {
        const info = await Promise.race([sending, aborted])
        return { providerMessageId: String(info.messageId ?? messageId) }
      } catch (err) {
        if (err instanceof EmailTransientError || err instanceof EmailPermanentError) throw err
        const error = smtpError(err)
        throw whole.has(messageId) && (err as SmtpError).responseCode === undefined ? new EmailUnansweredError(error.message) : error
      } finally {
        // a send that lost the race still ends on its own (socket timeout); its result is ignored
        void sending.catch(() => {}).finally(() => whole.delete(messageId))
      }
    },
    async close() {
      transport.close()
    },
  }
}
