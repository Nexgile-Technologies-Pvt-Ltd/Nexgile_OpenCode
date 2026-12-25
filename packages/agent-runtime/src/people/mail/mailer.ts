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
  /** Throws `MailDelayed` when nothing can be sent at this moment. Sends nothing. */
  check(): Promise<void>
  close(): Promise<void>
}

class MailError extends Error {
  /** `code` is what a log may hold: `550`, `550_5_1_1`, `ECONNREFUSED` or `certificate`. The text of the server's answer can name a person. */
  constructor(message: string, readonly code: string) {
    super(message)
  }
}

/** The mail server takes this mail never: the address does not exist, or the server does not send for us. */
export class MailRefused extends MailError {
  override readonly name = 'MailRefused'
}

/** Another try may work: no connection, a busy server, a mailbox that is full. */
export class MailDelayed extends MailError {
  override readonly name = 'MailDelayed'
}

const TIMEOUT_MS = 10_000
const withoutAddresses = (text: string): string => text.replace(/[^\s<>"'@]+@[^\s<>"'@]+/g, '(address)').slice(0, 300)

/** Why there was no answer. Of every such error, the library says only `ESOCKET`, and what it was stands in the words of the operating system or of TLS. */
function withoutAnAnswer(message: string, code: string | undefined): string {
  if (/certificate|altnames|issuer/i.test(message)) return 'certificate'
  if (/\b(?:SSL|TLS)\b|WRONG_VERSION/i.test(message)) return 'handshake'
  return /\bE[A-Z]{4,20}\b/.exec(message)?.[0] ?? code ?? 'unknown'
}

/** What went wrong with the mail server, as one of the two errors above. */
function asMailError(error: unknown): MailError {
  const { code, responseCode, response, command, message } = error as { code?: string; responseCode?: number; response?: string; command?: string; message?: string }
  const said = withoutAddresses(`${responseCode ?? code ?? 'error'}: ${response ?? message ?? ''}`)
  const detail = /^\d{3}[ -](\d\.\d{1,3}\.\d{1,3})\b/.exec(response ?? '')?.[1]?.replaceAll('.', '_')
  const word = command === 'STARTTLS' && responseCode !== undefined ? 'no_encryption' : responseCode === undefined ? withoutAnAnswer(message ?? '', code) : `${responseCode}${detail === undefined ? '' : `_${detail}`}`
  // Without an answer of the server, `EENVELOPE` means that the address is none. A no to the login or to the sender is a fault of the
  // settings, and says nothing about this mail: it goes out once they are right.
  const isForEver = responseCode === undefined ? code === 'EENVELOPE' : responseCode >= 500 && (command === 'RCPT TO' || command === 'DATA')
  return isForEver ? new MailRefused(said, word) : new MailDelayed(said, word)
}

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
        throw asMailError(error)
      }
    },
    async check() {
      try {
        await transport.verify()
      } catch (error) {
        const { message, code } = asMailError(error)
        throw new MailDelayed(message, code)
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
    async check() {
      await mkdir(folder, { recursive: true }).catch((error: NodeJS.ErrnoException) => {
        throw new MailDelayed('The folder for the emails cannot be made', error.code ?? 'unknown')
      })
    },
    async close() {},
  }
}
