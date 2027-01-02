/**
 * The `log` email provider (development, platform-api alone): each message becomes one `multipart/alternative` file
 * in `PLATFORM_EMAIL_DIR` (default `apps/platform-api/.data/emails/`, ignored by git), named
 * `<time>-<outbox id>.eml`, so `ls -t` shows the newest first and any mail program opens it. The text part is kept
 * as plain UTF-8 so a link in it can be copied from the file. The log line names the outbox id and the file, never
 * the address or the content. A second send with the same idempotency key finds its file and writes nothing.
 */
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Logger } from '../../../observability/logger.ts'
import { BY_A_PROGRAM, EmailPermanentError, type EmailMessage, type EmailProvider } from '../provider.ts'

const KEY = /^[A-Za-z0-9-]{1,100}$/

/** RFC 2047 encoded-word for a header value with characters outside ASCII. */
function headerText(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ')
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`
}

/** The HTML with the pictures that it shows. */
function withPictures(html: readonly string[], pictures: NonNullable<EmailMessage['pictures']>, boundary: string): string[] {
  return [
    `Content-Type: multipart/related; type="text/html"; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    ...html,
    ...pictures.flatMap(({ cid, type, data }) => [`--${boundary}`, `Content-Type: ${type}`, `Content-ID: <${cid}>`, 'Content-Disposition: inline', 'Content-Transfer-Encoding: base64', '', ...(data.match(/.{1,76}/g) ?? [])]),
    `--${boundary}--`,
  ]
}

/** The message as an RFC 5322 text with a text and an HTML part. */
export function mimeText(msg: EmailMessage, messageId: string, date: Date): string {
  const boundary = `nexgile-${messageId.replace(/[^A-Za-z0-9]/g, '')}`
  const html = ['Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '', msg.html]
  const lines = [
    `Message-ID: <${messageId}>`,
    `Date: ${date.toUTCString()}`,
    `From: ${headerText(msg.from)}`,
    `To: ${headerText(msg.to)}`,
    ...(msg.replyTo ? [`Reply-To: ${headerText(msg.replyTo)}`] : []),
    `Subject: ${headerText(msg.subject)}`,
    ...Object.entries({ ...BY_A_PROGRAM, ...msg.headers }).map(([k, v]) => `${k}: ${headerText(v)}`),
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    msg.text,
    `--${boundary}`,
    ...(msg.pictures?.length ? withPictures(html, msg.pictures, `pictures-${boundary}`) : html),
    `--${boundary}--`,
    '',
  ]
  return lines.join('\r\n')
}

export function createLogProvider(o: { dir: string; log: Logger; now?: () => Date }): EmailProvider {
  const now = o.now ?? (() => new Date())
  return {
    name: 'log',
    async send(msg, signal) {
      signal.throwIfAborted()
      if (!KEY.test(msg.idempotencyKey)) throw new EmailPermanentError('rejected', 'idempotency key is not an id')
      mkdirSync(o.dir, { recursive: true, mode: 0o700 })
      const existing = readdirSync(o.dir).find((name) => name.endsWith(`-${msg.idempotencyKey}.eml`))
      if (existing) return { providerMessageId: `log:${existing}` }
      const at = now()
      const file = `${at.toISOString().replace(/[:.]/g, '-')}-${msg.idempotencyKey}.eml`
      writeFileSync(join(o.dir, file), mimeText(msg, `${msg.idempotencyKey}@nexgile.local`, at), { mode: 0o600, flag: 'wx' })
      o.log.info('Email written to a file (log provider)', { event: 'email_logged', outbox_id: msg.idempotencyKey, file })
      return { providerMessageId: `log:${file}` }
    },
  }
}
