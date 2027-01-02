/** Approvals and questions in the program, and the part that works for them by itself: reminders, stand-ins, last ends, emails. */
import type { ClassDesk } from '@nexgile/agent-runtime/classes'
import type { HarmDesk } from '@nexgile/agent-runtime/content-checks'
import type { Clock, ContentChecks, DurableEngine } from '@nexgile/agent-runtime/contracts'
import { fileMailer, InboxClockwork, MailDelayed, MailRefused, OutsideDesk, OutsideRules, PostgresApprovals, PostgresQuestions, smtpMailer, type Mailer, type OutsideParts, type PeopleDeps, type RecordInTx } from '@nexgile/agent-runtime/people'
import type { MailDesigns } from '@nexgile/agent-runtime/mail-designs'
import { PlanDesk } from '@nexgile/agent-runtime/plans'
import { lettersRefused } from '@nexgile/agent-runtime/said-no'
import { type AzureParts, azureLogin, localSecrets } from '@nexgile/agent-runtime/secrets'
import { hasSignedInSince, readWhereabouts, type Store } from '@nexgile/agent-runtime/store'
import { NOTHING_SAID, workTimes } from '@nexgile/agent-runtime/work-time'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import type { FileDesk } from './files-part.ts'
import { errorWords, type Log } from './log.ts'
import type { Environment } from './models-part.ts'
import type { Part } from './parts.ts'
import type { MailSettings, Settings } from './settings.ts'

/** People outside the company who answer (FLW-9): their page, and what the areas allow. */
export interface Outside {
  parts: OutsideParts
  desk: OutsideDesk
  rules: OutsideRules
}

export interface Inbox {
  approvals: PostgresApprovals
  questions: PostgresQuestions
  /** What a person says to a plan that goes on, and the worker that they stop. */
  plans: PlanDesk
  outside: Outside
  /** The one of this program, which the part opens and closes. Null: the settings name no mail server. */
  mailer: Pick<Mailer, 'send'> | null
  part: Part
}

/** What the program has to sign in to a mail server with: its way to the internet, and the variables and the folder of its secrets. */
type SignsInWith = Pick<AzureParts, 'fetch' | 'now'> & { env: Environment; folder: string }

/** Microsoft switches passwords off for its mail servers in 2027. https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth */
export function microsoftMailer({ mailbox, from, server, ...identity }: Extract<MailSettings, { kind: 'microsoft365' }>, { env, folder, ...parts }: SignsInWith): Mailer {
  const login = azureLogin({ ...identity, setting: 'mail.microsoft365.access' }, { ...parts, own: localSecrets(env, folder), env })
  return smtpMailer({ url: `smtp://${server}`, from, requireTls: true, token: { user: mailbox, get: (refused) => login.token(refused) } })
}

const mailerOf = (mail: MailSettings, store: Store, outside: SignsInWith): Mailer =>
  mail.kind === 'folder' ? fileMailer(mail.folder) : onlyToTesters(mail.kind === 'smtp' ? smtpMailer(mail) : microsoftMailer(mail, outside), store)

/**
 * Of a Runtime that was made from a copy of another one, only who has signed in there gets an email: it knows everybody whom the first one knows, and a question
 * out of a test would look to them like the real one.
 */
function onlyToTesters(mailer: Mailer, store: Store): Mailer {
  // nobody sets a Runtime apart while it works
  let apart: Promise<Date | null> | null = null
  const since = (): Promise<Date | null> =>
    (apart ??= store.asAdministrator(async (tx) => (await readWhereabouts(tx))?.apart?.at ?? null, 'mail.apart').catch((err: unknown) => {
      apart = null
      throw err
    }))
  return {
    async send(mail) {
      const at = await since()
      if (at !== null && !(await store.asAdministrator((tx) => hasSignedInSince(tx, mail.to, at), 'mail.tester'))) {
        throw new MailRefused('This Runtime was made from a copy of another one. It writes only to people who have signed in here since.', 'not_signed_in_at_the_copy')
      }
      await mailer.send(mail)
    },
    check: () => mailer.check(),
    close: () => mailer.close(),
  }
}

/** `isInTests`: the tests of a package, in which nobody gets an email and every address may stand there. */
export function createInbox(base: { settings: Settings; areaSettings: Pick<AreaSettingsNow, 'of'>; store: Store; record: RecordInTx; engine: Pick<DurableEngine, 'signal'>; content: ContentChecks; classes: ClassDesk; belowEmails: NonNullable<OutsideParts['belowEmails']>; harm?: HarmDesk; files: FileDesk; designs: MailDesigns; isInTests: boolean; signsInWith: Omit<SignsInWith, 'folder'>; log: Log; clock: Clock }): Inbox {
  const { settings, areaSettings, store, record, engine, content, classes, belowEmails, harm, files, designs, isInTests, signsInWith, log, clock } = base
  const looksIntoFiles: PeopleDeps['looksIntoFiles'] = (areaId) => (files.isOn(areaId) || classes.isOn(areaId) ? ({ person, ...file }) => files.lookAt(areaId, { ...file, by: { kind: 'person', id: person } }) : null)
  const parts: OutsideParts = { isOn: (areaId) => isInTests || hasFeature(settings, areaId, 'flows'), sends: settings.mail !== null, keys: settings.encryptionKeys, designs, belowEmails, refusesLetters: lettersRefused(settings.encryptionKeys), ...(isInTests && { isInTests }) }
  const zones = new Map(settings.areas.map(({ id, timeZone }) => [id, timeZone]))
  const over = new AbortController()
  /** To the second, and not in the next round of the clockwork. When the program ends before, that one does it, here or in another program. */
  const soon = (at: Date, work: () => Promise<unknown>): void => {
    void clock.waitUntil(at, over.signal).then(work).catch((err: unknown) => {
      if (!over.signal.aborted) log.warn('people.not_in_time', errorWords(err))
    })
  }
  const deps = {
    store, record, engine, content, classes, ...(harm && { harm }), clock, log, looksIntoFiles, outside: parts,
    // what the test of a package answers counts at once: nobody is there who could take it back
    takeBackMs: (areaId: string) => (isInTests ? 0 : areaSettings.of(areaId, 'takeBackSeconds') * 1000),
    soon,
    // a test of a package gives the same result in every area, so the usual week counts there
    workTimes: workTimes((area) => ({ said: isInTests ? NOTHING_SAID : areaSettings.of(area, 'workingTime'), timeZone: zones.get(area) ?? 'UTC' })),
  }
  const [approvals, questions] = [new PostgresApprovals(deps), new PostgresQuestions(deps)]
  // one for everything, so that a mail server sees one program
  let mailer: Mailer | null = null
  const open = (): Mailer | null => (mailer ??= settings.mail && mailerOf(settings.mail, store, { ...signsInWith, folder: settings.folder }))
  const shared: Inbox['mailer'] = settings.mail && { send: (mail) => open()!.send(mail) }
  const desk = new OutsideDesk(deps, { questions, approvals, mailer: shared })
  return { approvals, questions, plans: new PlanDesk(deps), outside: { parts, desk, rules: new OutsideRules({ store, clock }) }, mailer: shared, part: inboxPart(deps, over, open, settings, log) }
}

function inboxPart(deps: PeopleDeps & { clock: Clock }, over: AbortController, open: () => Mailer | null, { address }: Settings, log: Log): Part {
  let mailer: Mailer | null = null
  let working: Promise<void> = Promise.resolve()
  return {
    name: 'inbox',
    async start() {
      mailer = open()
      if (mailer === null) log.warn('no_emails', { why: 'the setting "mail" is missing' })
      // Nobody waits for it, and nothing stops because of it: the emails go out when the server is there. But whoever starts the program
      // hears now that a setting is wrong, and not when the first approval waits. When it is right, what could not go out before goes out now.
      const clockwork = new InboxClockwork(deps, { mail: mailer && { mailer, address: `${address.origin}${address.path}` } })
      void clockwork.hurryMails(over.signal).catch((err: unknown) => log.warn('mail_server_does_not_take_emails', { ...errorWords(err), ...(err instanceof MailDelayed && err.why !== undefined && { why: err.why }) }))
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
