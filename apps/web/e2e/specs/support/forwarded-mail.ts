/**
 * An email that somebody forwarded to an address of a project (SRC-13, BTN-3). No mail server runs on the local stack: the test hands it to
 * platform-api as our mail Worker does (infra/cloudflare/worker/mail.ts, tested in scripts/__tests__/cloudflare-mail-worker.test.ts), with
 * the secret of this stack (`infra/.env.local`), which is read here and never printed.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect } from '@playwright/test'
import { stack } from '../../support/stack.ts'

const secret = (): string => /^PLATFORM_INBOUND_MAIL_SECRET=(.+)$/m.exec(readFileSync(resolve(import.meta.dirname, '../../../../../infra/.env.local'), 'utf8'))?.[1]?.trim() ?? ''

export interface ForwardedFile {
  name: string
  type: string
  bytes: Buffer
}

/** Forwards an email as `from`; `proven: false` is one with a forged sender. Answers whether it was taken. */
export async function forwardMail(from: string, to: string, subject: string, { proven = true, text, files = [] }: { proven?: boolean; text: string; files?: readonly ForwardedFile[] }): Promise<boolean> {
  const domain = from.split('@')[1]
  const result = proven ? 'pass' : 'fail'
  const boundary = `=_${randomUUID()}`
  const raw = [
    `Authentication-Results: mx.cloudflare.net; dkim=${result} header.d=${domain}; dmarc=${result} header.from=${domain}; spf=${result} smtp.mailfrom=bounces@${domain}`,
    `Message-ID: <${randomUUID()}@${domain}>`,
    `Subject: ${subject}`,
    `From: "Eddie Editor" <${from}>`,
    `To: <${to}>`,
    'Date: Mon, 21 Dec 2026 09:30:00 +0000',
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    text,
    '',
    ...files.flatMap(({ name, type, bytes }) => [`--${boundary}`, `Content-Type: ${type}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, 'Content-Transfer-Encoding: base64', '', bytes.toString('base64').replace(/.{76}/g, '$&\r\n')]),
    `--${boundary}--`,
    '',
  ].join('\r\n')
  const answer = await fetch(`${stack.api}/api/v1/webhooks/mail`, { method: 'POST', body: raw, headers: { 'content-type': 'message/rfc822', 'x-nexgile-mail-to': encodeURIComponent(to), 'x-nexgile-mail-secret': secret() } })
  expect(answer.status).toBe(202)
  return ((await answer.json()) as { taken: boolean }).taken
}
