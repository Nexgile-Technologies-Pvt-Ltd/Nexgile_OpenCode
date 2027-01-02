/**
 * Notification emails from the command line (PLT-12). Run it from apps/platform-api:
 *
 *   bun scripts/emails.ts preview <type> | --all
 *       Renders the email of a notification type (or of every type, and a digest) with sample data to
 *       `.data/email-preview/<type>.html` and `.txt`, for a reader to check. Needs no database.
 *
 *   bun scripts/emails.ts suppress <address> --reason bounce|complaint
 *       Adds the address to the suppression list (a bounce or complaint the provider reported, until D9's adapter
 *       records them itself), with an `email.suppressed` audit row. Its queued emails end `suppressed`.
 *
 *   bun scripts/emails.ts unsuppress <address>
 *       Removes the address from the suppression list (`email.unsuppressed`).
 *
 * The address is never printed or logged. Exit code 0 when done, 1 when something refused it, 2 for usage.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createAuditSink } from '../src/audit/sink.ts'
import { ConfigError, loadConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { isNotificationType, NOTIFICATION_TYPES, type NotificationType } from '../src/notifications/catalogue.ts'
import { recordEmailEvent, unsuppressIn } from '../src/notifications/email/suppressions.ts'
import { renderDigest, renderEmail } from '../src/notifications/email/templates/index.ts'
import { emailTranslator, type RenderContext } from '../src/notifications/email/templates/layout.ts'
import { SAMPLE_ORG, SAMPLE_PAYLOADS, SAMPLE_PUBLIC_URL } from '../src/notifications/email/templates/samples.ts'
import { createLogger } from '../src/observability/logger.ts'

export const EMAILS_USAGE = `Usage (from apps/platform-api):
  bun scripts/emails.ts preview <type> | --all
  bun scripts/emails.ts suppress <address> --reason bounce|complaint
  bun scripts/emails.ts unsuppress <address>`

export class EmailsUsageError extends Error {
  override readonly name = 'EmailsUsageError'
}

export type EmailsArgs =
  | { command: 'preview'; types: NotificationType[]; digest: boolean }
  | { command: 'suppress'; address: string; reason: 'bounce' | 'complaint' }
  | { command: 'unsuppress'; address: string }

const ADDRESS = /^[^\s@<>]{1,64}@[A-Za-z0-9.-]{1,253}$/

export function parseEmailsArgs(argv: readonly string[]): EmailsArgs {
  const [command, ...rest] = argv
  if (command === 'preview') {
    if (rest.length !== 1) throw new EmailsUsageError('preview takes one type, or --all')
    const what = rest[0] as string
    if (what === '--all') return { command, types: Object.keys(NOTIFICATION_TYPES) as NotificationType[], digest: true }
    if (what === 'digest') return { command, types: [], digest: true }
    if (!isNotificationType(what)) throw new EmailsUsageError(`unknown notification type "${what.slice(0, 60)}"`)
    return { command, types: [what], digest: false }
  }
  if (command === 'suppress' || command === 'unsuppress') {
    const address = rest[0]
    if (!address || !ADDRESS.test(address)) throw new EmailsUsageError(`${command} takes an email address`)
    if (command === 'unsuppress') {
      if (rest.length !== 1) throw new EmailsUsageError('unsuppress takes only the address')
      return { command, address }
    }
    if (rest.length !== 3 || rest[1] !== '--reason' || (rest[2] !== 'bounce' && rest[2] !== 'complaint')) throw new EmailsUsageError('suppress needs --reason bounce or --reason complaint')
    return { command, address, reason: rest[2] }
  }
  throw new EmailsUsageError(command ? `unknown command "${command.slice(0, 40)}"` : 'name a command')
}

/** The rendering context of previews: the sample organisation on the sample public URL. */
export function previewContext(publicUrl = SAMPLE_PUBLIC_URL): RenderContext {
  return {
    t: emailTranslator(),
    publicUrl,
    replyTo: null,
    orgName: SAMPLE_ORG.name,
    orgSlug: SAMPLE_ORG.slug,
    personal: false,
    detail: 'full',
    preferencesPath: '/account/notifications',
    // what the footer shows; a sample token, not one that verifies
    unsubscribeUrl: `${publicUrl}/unsubscribe#t=sample-token`,
    unsubscribeAllUrl: `${publicUrl}/unsubscribe#t=sample-token-all`,
  }
}

/** Writes `<dir>/<name>.html` and `.txt` for each type (and `digest`); returns the file names. */
export function writePreviews(dir: string, types: readonly NotificationType[], digest: boolean): string[] {
  mkdirSync(dir, { recursive: true })
  const ctx = previewContext()
  const written: string[] = []
  const write = (name: string, e: { subject: string; text: string; html: string }) => {
    writeFileSync(join(dir, `${name}.html`), e.html)
    writeFileSync(join(dir, `${name}.txt`), `Subject: ${e.subject}\n\n${e.text}`)
    written.push(`${name}.html`, `${name}.txt`)
  }
  for (const type of types) {
    const c = type === 'invitation.received' ? { ...ctx, preferencesPath: null, unsubscribeUrl: null, unsubscribeAllUrl: null } : ctx
    write(type, renderEmail(type, SAMPLE_PAYLOADS[type], c))
  }
  if (digest) {
    const kinds: NotificationType[] = ['thread.finished', 'thread.turn_finished', 'member.joined']
    const items = Array.from({ length: 25 }, (_, i) => {
      const type = kinds[i % kinds.length] as NotificationType
      const data = type === 'member.joined' ? SAMPLE_PAYLOADS['member.joined'] : { ...SAMPLE_PAYLOADS['thread.finished'], title: `Thread ${i + 1}` }
      return { type, data }
    })
    write('digest', renderDigest(items, ctx))
  }
  return written
}

export async function runEmails(argv: readonly string[], io: { out(line: string): void; err(line: string): void } = { out: (l) => console.log(l), err: (l) => console.error(l) }): Promise<number> {
  let args: EmailsArgs
  try {
    args = parseEmailsArgs(argv)
  } catch (e) {
    if (e instanceof EmailsUsageError) {
      io.err(`emails.ts: ${e.message}\n${EMAILS_USAGE}`)
      return 2
    }
    throw e
  }
  if (args.command === 'preview') {
    const dir = resolve(process.cwd(), '.data/email-preview')
    const files = writePreviews(dir, args.types, args.digest)
    for (const f of files) io.out(join(dir, f))
    return 0
  }

  let config
  try {
    config = loadConfig(process.env)
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(`emails.ts: ${e.message}`)
      return 1
    }
    throw e
  }
  const logger = createLogger({ env: config.env, version: config.version, level: 'warn', format: 'json', write: (line) => io.err(line.replace(/\n$/, '')) })
  let db
  try {
    db = await connectDatabase(config)
  } catch {
    io.err('emails.ts: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    const auditSink = createAuditSink({ db, env: config.env, logger })
    const actor = { type: 'operator' as const, id: null }
    if (args.command === 'suppress') {
      await recordEmailEvent({ db, auditSink }, { type: args.reason, address: args.address }, actor)
      io.out(`suppressed (${args.reason})`)
      return 0
    }
    const address = args.address
    const removed = await db.system('email.send', (tx) => unsuppressIn(tx, auditSink, address, 'operator', actor), { name: 'email.unsuppress' })
    io.out(removed ? `unsuppressed (was ${removed})` : 'not on the suppression list')
    return 0
  } finally {
    await db.close()
  }
}

if (import.meta.main) process.exit(await runEmails(process.argv.slice(2)))
