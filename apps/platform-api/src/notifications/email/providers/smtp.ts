/**
 * The `smtp` email provider (PLT-12 step 5), with `nodemailer` (MIT-0): Mailpit in the local stack, and production
 * through any provider that offers SMTP (D9).
 *
 * - `PLATFORM_SMTP_URL` holds the server, and in production the user name and password (a secret; never logged).
 *   Outside development and test the configuration requires TLS: `smtps://`, or `smtp://` with `?requireTLS=true`
 *   (STARTTLS); `requireTls` also sets nodemailer's `requireTLS` so a server without STARTTLS is refused.
 * - `token`: in place of a password, for a server that takes none (`AUTH XOAUTH2`; Microsoft 365, ../microsoft.ts). The address then names the mailbox alone.
 * - The outbox id is the local part of the `Message-ID` (`<outbox id>@<sender's domain>`), so a message sent twice
 *   (a worker that died after the server accepted it) is recognisable as one.
 * - Replies: 5xx is `EmailPermanentError` (`invalid_address` for the 5.1.x mailbox codes, `rejected` otherwise);
 *   4xx, connection errors and timeouts are `EmailTransientError`, and so is a no to the login or to the sender: that is a fault of the settings, and every email
 *   that waits goes out once it is repaired. A reply's text is kept without addresses.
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
  command?: string
}

/** A server wants a login, takes no password, does not know this one, or wants encryption first (RFC 4954). */
const LOGIN_REFUSED = new Set([530, 534, 535, 538])
/** Microsoft's words for a login that may not write in the name of this sender. */
const NOT_THIS_SENDER = /\b5\.(?:7\.60|2\.252)\b/

/** The provider's error for a nodemailer failure. */
export function smtpError(err: unknown): EmailPermanentError | EmailTransientError {
  const e = (err ?? {}) as SmtpError
  const reply = scrubAddresses(String(e.response ?? e.message ?? 'SMTP error')).slice(0, 300)
  const status = typeof e.responseCode === 'number' ? e.responseCode : null
  if (status !== null && (LOGIN_REFUSED.has(status) || NOT_THIS_SENDER.test(reply) || e.command?.startsWith('AUTH'))) return new EmailTransientError(`SMTP ${status}: ${reply}`)
  if (status !== null && status >= 500 && status < 600) {
    return new EmailPermanentError(/\b5\.1\.\d{1,3}\b/.test(reply) ? 'invalid_address' : 'rejected', `SMTP ${status}: ${reply}`)
  }
  if (status !== null && status >= 400 && status < 500) return new EmailTransientError(`SMTP ${status}: ${reply}`)
  if (e.code === 'EENVELOPE') return new EmailPermanentError('invalid_address', `SMTP envelope refused: ${reply}`)
  return new EmailTransientError(`SMTP ${e.code ?? 'error'}: ${reply}`)
}

/** Whether the server has every letter of a message. */
interface Sent { isWhole: boolean }

/** The domain of an address in `Name <user@domain>` or `user@domain` form. */
export function domainOf(from: string): string {
  const m = /@([A-Za-z0-9.-]+)>?\s*$/.exec(from)
  return m?.[1] ?? 'nexgile.local'
}

/** `token`: gives the one that holds now, or a new one in place of the one that was refused. */
export function createSmtpProvider(o: { url: string; requireTls: boolean; token?: (refused: string | null) => Promise<string> }): EmailProvider {
  const { token } = o
  const transport = nodemailer.createTransport({
    url: o.url,
    connectionTimeout: CONNECT_MS,
    greetingTimeout: GREETING_MS,
    socketTimeout: QUIET_MS,
    ...(o.requireTls ? { requireTLS: true } : {}),
    disableUrlAccess: true,
    disableFileAccess: true,
    ...(token && { auth: { type: 'OAuth2' as const, user: decodeURIComponent(new URL(o.url).username) } }),
  })
  let last: string | null = null
  let refused: string | null = null
  // it asks for each connection: a token that ends at 1 counts as over
  transport.set('oauth2_provision_cb', (_user, isRefused, done) => {
    token!(isRefused ? last : refused).then((given) => done(null, (last = given), 1), (err: Error) => done(err))
  })
  /** A token can be taken back before its end. The server says no before it has heard anything of an email, so the same is done once more with a new one. */
  const signedIn = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work()
    } catch (err) {
      const { command, responseCode } = err as SmtpError
      if (command !== 'AUTH XOAUTH2' || responseCode === undefined) throw err
      refused = last
      return await work()
    }
  }
  transport.use('stream', (mail, done) => {
    const { sent } = mail.data as { sent?: Sent }
    mail.message.processFunc((message) => {
      const read = new PassThrough()
      message.once('error', (error) => read.destroy(error))
      read.once('end', () => { if (sent) sent.isWhole = true })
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
      // of this send alone: the same message may be on its way a second time
      const sent: Sent = { isWhole: false }
      const sending = signedIn(() => transport.sendMail({
        ...{ sent },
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
      }))
      const aborted = new Promise<never>((_, reject) => {
        const onAbort = () => reject(sent.isWhole ? new EmailUnansweredError('SMTP: no answer to the message yet') : new EmailTransientError('SMTP send timed out'))
        if (signal.aborted) onAbort()
        else signal.addEventListener('abort', onAbort, { once: true })
      })
      try {
        const info = await Promise.race([sending, aborted])
        return { providerMessageId: String(info.messageId ?? messageId) }
      } catch (err) {
        if (err instanceof EmailTransientError || err instanceof EmailPermanentError) throw err
        const error = smtpError(err)
        throw sent.isWhole && (err as SmtpError).responseCode === undefined ? new EmailUnansweredError(error.message) : error
      } finally {
        // a send that lost the race still ends on its own (socket timeout); its result is ignored
        void sending.catch(() => {})
      }
    },
    async close() {
      transport.close()
    },
  }
}
