/**
 * Where the emails go. A mailer sends one message, and says with its error whether another try is worth it: `MailRefused` is a no for ever,
 * every other error is tried again. No error holds an address.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import nodemailer from 'nodemailer'
import { takePlace } from '../../own-process/take-place.ts'

export interface Mail {
  /** The same for the same mail, also when it is sent twice: it becomes the `Message-ID`. */
  id: string
  to: string
  subject: string
  text: string
  /** The same once more with a button. Without it the mail has only its text. */
  html?: string
  /** What goes along with it, such as a report. */
  files?: ReadonlyArray<{ name: string; type: string; bytes: Uint8Array }>
  /** What the HTML shows, inside the mail: `<img src="cid:…">`. A mail never loads anything from anywhere. */
  pictures?: ReadonlyArray<{ cid: string; name: string; type: string; /** In Base64. */ data: string }>
  /** Where an answer goes (`reply.ts`). To the sender when nobody reads it, and then these words stand in place of a name, where whoever writes the answer sees them. */
  reply: { to: string } | { nobody: string }
}

export interface Mailer {
  send(mail: Mail): Promise<void>
  /** Throws `MailDelayed` when nothing can be sent at this moment. Sends nothing. */
  check(): Promise<void>
  /** Ends what is on its way. */
  close(): Promise<void>
}

class MailError extends Error {
  /** `code` is what a log may hold: `550`, `550_5_1_1`, `ECONNREFUSED` or `certificate`. The text of the server's answer can name a person. */
  constructor(message: string, readonly code: string) {
    super(message)
  }
}

/** The mail server takes this mail never: the address does not exist. */
export class MailRefused extends MailError {
  override readonly name = 'MailRefused'
}

/** Another try may work: no connection, a busy server, a mailbox that is full. */
export class MailDelayed extends MailError {
  override readonly name = 'MailDelayed'
  /** `why`: what a person has to repair, for a log. It names no person and no secret. */
  constructor(message: string, code: string, readonly why?: string) {
    super(message, code)
  }
}

/**
 * How long until the server has said its first word, and how long nothing may come at any later moment. Some servers look for
 * viruses before they say yes to a mail, and Exchange keeps its yes back for up to 30 seconds. Whoever goes away before the yes gets the mail
 * delivered all the same, and sends it once more.
 */
const BEGIN_MS = 60_000
const QUIET_MS = 90_000
/** All of it together. After five minutes another program tries (`outbox.ts`). */
const MOST_MS = 240_000
const withoutAddresses = (text: string): string => startOf(text.replace(/[^\s<>"'@]+@[^\s<>"'@]+/g, '(address)'), 300)

/** Why there was no answer. Of every such error, the library says only `ESOCKET`, and what it was stands in the words of the operating system or of TLS. */
function withoutAnAnswer(message: string, code: string | undefined): string {
  if (/certificate|altnames|issuer/i.test(message)) return 'certificate'
  if (/\b(?:SSL|TLS)\b|WRONG_VERSION/i.test(message)) return 'handshake'
  return /\bE[A-Z]{4,20}\b/.exec(message)?.[0] ?? code ?? 'unknown'
}

/**
 * Whether a no at `RCPT TO` is about this address. Postfix keeps its no to the login, the sender and the relay back until then, and Microsoft
 * says some of them after the text. Those are faults of the settings, and say nothing about this mail: it goes out once they are right.
 * In the longer codes (RFC 3463) `1` is about addresses, of which 7, 8 and 90 are the sender's, `2` about the mailbox and `7` about rights.
 * One try too many costs nothing, and one too few leaves a person without a word.
 */
function isAboutTheAddress(response: string): boolean {
  if (/\brelay|\bsender\b|\bsend as\b|authenti|\blog ?in\b/i.test(withoutAddresses(response))) return false
  const longer = /^\d{3}[ -]5\.(\d{1,3}\.\d{1,3})\b/.exec(response)?.[1]
  return longer === undefined || (/^1\./.test(longer) && !/\.(?:7|8|90)$/.test(longer)) || /^(?:2\.[01]|4\.1|5\.0)$/.test(longer)
}

/** What went wrong with the mail server, as one of the two errors above. */
function asMailError(error: unknown): MailError {
  const { code, responseCode, response, command, message } = error as { code?: string; responseCode?: number; response?: string; command?: string; message?: string }
  if (error instanceof NoToken) return new MailDelayed(`no_token: ${message}`, 'no_token', message)
  const said = withoutAddresses(`${responseCode ?? code ?? 'error'}: ${response ?? message ?? ''}`)
  const detail = /^\d{3}[ -](\d\.\d{1,3}\.\d{1,3})\b/.exec(response ?? '')?.[1]?.replaceAll('.', '_')
  const word = command === 'STARTTLS' && responseCode !== undefined ? 'no_encryption' : responseCode === undefined ? withoutAnAnswer(message ?? '', code) : `${responseCode}${detail === undefined ? '' : `_${detail}`}`
  // Without an answer of the server, `EENVELOPE` means that the address is none.
  const isForEver = responseCode === undefined ? code === 'EENVELOPE' : responseCode >= 500 && command === 'RCPT TO' && isAboutTheAddress(response ?? '')
  return isForEver ? new MailRefused(said, word) : new MailDelayed(said, word)
}

export interface SmtpOptions {
  /** `smtps://user:password@mail.example.com`, or `smtp://…`. A secret: it is never logged. */
  url: string
  /** Such as `Agents <agents@example.com>`. */
  from: string
  /** False only for a mail server on the same machine: a server that cannot encrypt is refused otherwise. */
  requireTls: boolean
  /**
   * In place of a password in the address, where the server takes none: who signs in, and a token for it (OAuth 2.0, `AUTH XOAUTH2`). `refused`: this one was not
   * taken, although it should still hold. Its error says in its message what a person has to repair, and is logged: it holds no secret and no address of a person.
   */
  token?: { user: string; get(refused: string | null): Promise<string> }
}

/** There is no token to sign in with, so the mail server was not even asked. */
class NoToken extends Error {}

export function smtpMailer(options: SmtpOptions): Mailer {
  const { protocol } = new URL(options.url)
  if (protocol !== 'smtp:' && protocol !== 'smtps:') throw new TypeError('The address of the mail server begins with smtps:// or smtp://')
  const [sender, domain] = /([^\s<>"@]+@([a-z0-9.-]+))>?\s*$/i.exec(options.from)?.slice(1) ?? []
  if (sender === undefined || domain === undefined) throw new TypeError('The sender of the emails is an address, such as "Agents <agents@example.com>"')
  const transport = nodemailer.createTransport({
    url: options.url,
    // the first one is for the connection, the first word and the beginning of the encryption together
    connectionTimeout: BEGIN_MS,
    greetingTimeout: BEGIN_MS,
    socketTimeout: QUIET_MS,
    requireTLS: options.requireTls,
    disableUrlAccess: true,
    disableFileAccess: true,
    ...(options.token && { auth: { type: 'OAuth2', user: options.token.user } }),
  })
  let last: string | null = null
  let refused: string | null = null
  // it asks for each connection: a token that ends at 1 counts as over
  transport.set('oauth2_provision_cb', (_user, isRefused, done) => {
    options.token!.get(isRefused ? last : refused).then(
      (token) => done(null, (last = token), 1),
      (error: unknown) => done(new NoToken(error instanceof Error ? error.message : 'unknown error')),
    )
  })
  /** A token can be taken back before its end. The server says no before it has heard anything of a mail, so the same is done once more with a new one. */
  const signedIn = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work()
    } catch (error) {
      const { command, responseCode } = error as { command?: string; responseCode?: number }
      if (command !== 'AUTH XOAUTH2' || responseCode === undefined) throw error
      refused = last
      return await work()
    }
  }
  const closing = new AbortController()
  return {
    async send(mail) {
      try {
        await signedIn(() => transport.sendMail({
          signal: AbortSignal.any([closing.signal, AbortSignal.timeout(MOST_MS)]),
          from: options.from,
          to: mail.to,
          replyTo: 'to' in mail.reply ? mail.reply.to : { name: mail.reply.nobody, address: sender },
          subject: mail.subject,
          text: mail.text,
          ...(mail.html !== undefined && { html: mail.html }),
          ...((mail.pictures ?? mail.files) && { attachments: [
            ...(mail.pictures ?? []).map(({ cid, name, type, data }) => ({ cid, filename: name, contentType: type, content: data, encoding: 'base64', contentDisposition: 'inline' as const })),
            ...(mail.files ?? []).map(({ name, type, bytes }) => ({ filename: name, contentType: type, content: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) })),
          ] }),
          messageId: `<${mail.id}@${domain}>`,
          // no mail program answers it with "I am on holiday"
          headers: { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' },
          disableUrlAccess: true,
          disableFileAccess: true,
        }))
      } catch (error) {
        throw asMailError(error)
      }
    },
    async check() {
      try {
        await signedIn(() => transport.verify())
      } catch (error) {
        const failed = asMailError(error)
        throw failed instanceof MailDelayed ? failed : new MailDelayed(failed.message, failed.code)
      }
    },
    async close() {
      closing.abort()
      transport.close()
    },
  }
}

/** The page of a mail as a browser shows it from a folder: its pictures stand in it. */
const alone = ({ html = '', pictures = [] }: Mail): string => pictures.reduce((page, { cid, type, data }) => page.replaceAll(`cid:${cid}`, `data:${type};base64,${data}`), html)

/** Whoever reads the folder never sees half of a mail, also when two programs send the same one at once. */
async function writeWhole(file: string, is: string | Uint8Array): Promise<void> {
  const part = `${file}.${crypto.randomUUID()}.part`
  await writeFile(part, is)
  await takePlace(part, file)
}

/** For a developer's machine: each mail becomes a file in `folder`. Beside it stand its page when it has a design, and what goes along with it as `<id>-<name>`. */
export function fileMailer(folder: string): Mailer {
  return {
    async send(mail) {
      await mkdir(folder, { recursive: true })
      for (const { name, bytes } of mail.files ?? []) await writeWhole(join(folder, `${mail.id}-${basename(name)}`), bytes)
      if (mail.pictures) await writeWhole(join(folder, `${mail.id}.html`), alone(mail))
      await writeWhole(join(folder, `${mail.id}.txt`), `To: ${mail.to}\nSubject: ${mail.subject}\nReply-To: ${'to' in mail.reply ? mail.reply.to : mail.reply.nobody}\n\n${mail.text}`)
    },
    async check() {
      await mkdir(folder, { recursive: true }).catch((error: NodeJS.ErrnoException) => {
        throw new MailDelayed('The folder for the emails cannot be made', error.code ?? 'unknown')
      })
    },
    async close() {},
  }
}
