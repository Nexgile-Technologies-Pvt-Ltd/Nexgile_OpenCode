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
 * - The message never fetches a URL or reads a file (`disableUrlAccess`, `disableFileAccess`).
 */
import nodemailer from 'nodemailer'
import { isClosed } from '../../../modules/installation/gate.ts'
import { EmailPermanentError, EmailTransientError, scrubAddresses, type EmailProvider } from '../provider.ts'

const TIMEOUT_MS = 10_000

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
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
    ...(o.requireTls ? { requireTLS: true } : {}),
    disableUrlAccess: true,
    disableFileAccess: true,
  })
  return {
    name: 'smtp',
    async send(msg, signal) {
      if (isClosed('mail')) throw new EmailPermanentError('rejected', 'this installation lets no email out')
      signal.throwIfAborted()
      const headers = Object.fromEntries(Object.entries(msg.headers).map(([k, v]) => [k, { prepared: true, value: v.replace(/[\r\n]+/g, ' ') }]))
      const sending = transport.sendMail({
        from: msg.from,
        to: msg.to,
        ...(msg.replyTo ? { replyTo: msg.replyTo } : {}),
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        ...(msg.pictures && { attachments: msg.pictures.map(({ cid, type, data }) => ({ cid, contentType: type, content: Buffer.from(data, 'base64'), contentDisposition: 'inline' as const, filename: false as const })) }),
        headers,
        messageId: `<${msg.idempotencyKey}@${domainOf(msg.from)}>`,
        disableUrlAccess: true,
        disableFileAccess: true,
      })
      const aborted = new Promise<never>((_, reject) => {
        const onAbort = () => reject(new EmailTransientError('SMTP send timed out'))
        if (signal.aborted) onAbort()
        else signal.addEventListener('abort', onAbort, { once: true })
      })
      try {
        const info = await Promise.race([sending, aborted])
        return { providerMessageId: String(info.messageId ?? `<${msg.idempotencyKey}@${domainOf(msg.from)}>`) }
      } catch (err) {
        if (err instanceof EmailTransientError || err instanceof EmailPermanentError) throw err
        throw smtpError(err)
      } finally {
        // a send that lost the race still ends on its own (socket timeout); its result is ignored
        sending.catch(() => {})
      }
    },
    async close() {
      transport.close()
    },
  }
}
