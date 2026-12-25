/**
 * Where the emails go. A mailer sends one message, and says with its error whether another try is worth it: `MailRefused` is a no for ever,
 * every other error is tried again. No error holds an address.
 */
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import nodemailer from 'nodemailer'

export interface Mail {
  /** The same for the same mail, also when it is sent twice: it becomes the `Message-ID`. */
  id: string
  to: string
  subject: string
  text: string
}

export interface Mailer {
  send(mail: Mail): Promise<void>
  close(): Promise<void>
}

/** The mail server takes this mail never: the address does not exist, or the server does not send for us. */
export class MailRefused extends Error {
  override readonly name = 'MailRefused'
}

/** Another try may work: no connection, a busy server, a mailbox that is full. */
export class MailDelayed extends Error {
  override readonly name = 'MailDelayed'
}

const TIMEOUT_MS = 10_000
const withoutAddresses = (text: string): string => text.replace(/[^\s<>"'@]+@[^\s<>"'@]+/g, '(address)').slice(0, 300)

export interface SmtpOptions {
  /** `smtps://user:password@mail.example.com`, or `smtp://…`. A secret: it is never logged. */
  url: string
  /** Such as `Agents <agents@example.com>`. */
  from: string
  /** False only for a mail server on the same machine: a server that cannot encrypt is refused otherwise. */
  requireTls: boolean
}

export function smtpMailer(options: SmtpOptions): Mailer {
  const { protocol } = new URL(options.url)
  if (protocol !== 'smtp:' && protocol !== 'smtps:') throw new TypeError('The address of the mail server begins with smtps:// or smtp://')
  const domain = /@([a-z0-9.-]+)>?\s*$/i.exec(options.from)?.[1]
  if (domain === undefined) throw new TypeError('The sender of the emails is an address, such as "Agents <agents@example.com>"')
  const transport = nodemailer.createTransport({
    url: options.url,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
    requireTLS: options.requireTls,
    disableUrlAccess: true,
    disableFileAccess: true,
  })
  return {
    async send(mail) {
      try {
        await transport.sendMail({
          from: options.from,
          to: mail.to,
          subject: mail.subject,
          text: mail.text,
          messageId: `<${mail.id}@${domain}>`,
          // no mail program answers it with "I am on holiday"
          headers: { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' },
          disableUrlAccess: true,
          disableFileAccess: true,
        })
      } catch (error) {
        const { code, responseCode, response, message } = error as { code?: string; responseCode?: number; response?: string; message?: string }
        const said = withoutAddresses(`${responseCode ?? code ?? 'error'}: ${response ?? message ?? ''}`)
        // without an answer of the server, `EENVELOPE` means that the address is none
        if (responseCode === undefined ? code === 'EENVELOPE' : responseCode >= 500) throw new MailRefused(said)
        throw new MailDelayed(said)
      }
    },
    async close() {
      transport.close()
    },
  }
}

/** For a developer's machine: each mail becomes a file in `folder`. */
export function fileMailer(folder: string): Mailer {
  return {
    async send(mail) {
      await mkdir(folder, { recursive: true })
      const file = join(folder, `${mail.id}.txt`)
      // whoever reads the folder never sees half of a mail
      await writeFile(`${file}.part`, `To: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}`)
      await rename(`${file}.part`, file)
    },
    async close() {},
  }
}
