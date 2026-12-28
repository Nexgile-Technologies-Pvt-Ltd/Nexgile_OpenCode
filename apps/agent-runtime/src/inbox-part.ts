/** Approvals and questions in the program, and the part that works for them by itself: reminders, stand-ins, last ends, emails. */
import type { Clock, ContentChecks, DurableEngine } from '@nexgile/agent-runtime/contracts'
import { fileMailer, InboxClockwork, PostgresApprovals, PostgresQuestions, smtpMailer, type Mailer, type PeopleDeps, type RecordInTx } from '@nexgile/agent-runtime/people'
import type { Store } from '@nexgile/agent-runtime/store'
import type { FileDesk } from './files-part.ts'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { MailSettings, Settings } from './settings.ts'

export interface Inbox {
  approvals: PostgresApprovals
  questions: PostgresQuestions
  part: Part
}

const mailerOf = (mail: MailSettings): Mailer => (mail.kind === 'folder' ? fileMailer(mail.folder) : smtpMailer(mail))

export function createInbox(base: { settings: Settings; store: Store; record: RecordInTx; engine: Pick<DurableEngine, 'signal'>; content: ContentChecks; files: FileDesk; log: Log; clock: Clock }): Inbox {
  const { settings, store, record, engine, content, files, log, clock } = base
  const looksIntoFiles: PeopleDeps['looksIntoFiles'] = (areaId) => (files.isOn(areaId) ? ({ person, ...file }) => files.lookAt(areaId, { ...file, by: { kind: 'person', id: person } }) : null)
  const deps: PeopleDeps & { clock: Clock } = { store, record, engine, content, clock, log, looksIntoFiles }
  return { approvals: new PostgresApprovals(deps), questions: new PostgresQuestions(deps), part: inboxPart(deps, settings, log) }
}

function inboxPart(deps: PeopleDeps & { clock: Clock }, { mail, address }: Settings, log: Log): Part {
  const over = new AbortController()
  let mailer: Mailer | null = null
  let working: Promise<void> = Promise.resolve()
  return {
    name: 'inbox',
    async start() {
      mailer = mail && mailerOf(mail)
      if (mailer === null) log.warn('no_emails', { why: 'the setting "mail" is missing' })
      // Nobody waits for it, and nothing stops because of it: the emails go out when the server is there. But whoever starts the program
      // hears now that a setting is wrong, and not when the first approval waits. When it is right, what could not go out before goes out now.
      const clockwork = new InboxClockwork(deps, { mail: mailer && { mailer, address: `${address.origin}${address.path}` } })
      void clockwork.hurryMails(over.signal).catch((err: unknown) => log.warn('mail_server_does_not_take_emails', errorWords(err)))
      working = clockwork.run(over.signal)
    },
    // Without `check`: when a mail server is away, the program can do its work all the same
    async stop(deadline) {
      over.abort()
      // The mail server may take longer for the email that is on its way. Then another program sends it later, maybe for the second time
      const isDone = new AbortController()
      await Promise.race([working.finally(() => isDone.abort()), deps.clock.waitUntil(deadline, isDone.signal).catch(() => {})])
      await mailer?.close()
      await working
    },
  }
}
