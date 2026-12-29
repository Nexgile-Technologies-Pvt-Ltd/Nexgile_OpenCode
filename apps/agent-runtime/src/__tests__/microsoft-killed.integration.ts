/**
 * Microsoft 365 (CNX-4, #2012) with the real program as processes of its own, which are killed and stopped again and again, also in the moment in which
 * Microsoft has done its work and the answer is still on its way. Each mail that comes starts one run, its file is filed once and answered once, and each
 * meeting, entry and task is there once. Microsoft knows no key of ours for most of that, so our own mark over there has to be enough.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { DEV_ENTRA } from '../../../../infra/dev/fake-apps/microsoft/entra.ts'
import { type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { names, runsOf, untilSame, allDone } from './falling-programs.ts'
import { actionWorkflow, filesOfOffice, FREE } from './google-office.ts'
import { entry, INVOICES, MAIL_EVENTS, MICROSOFT, microsoftCompany, OFFICE } from './microsoft-office.ts'
import { ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'

setDefaultTimeout(420_000)
/** Nobody hears any more what a killed program was told. The next one asks again a minute later, at most three times, and may fall as well. */
const AFTER_FALLS_MS = 270_000

const KILLS = Number(process.env.KILLS ?? 52)
const DAY = '2030-03-04'
const [OTTO, EDDIE] = ['otto@northwind.test', 'editor@acme.test']
const IN_BOX = { mailbox: INVOICES }
const FINAL = { effect: 'final', undo: null }
/** A call that never got there three times counts as not done half a minute after the last one, in place of five minutes. */
const SOON = { late: '30s' }
const AGAIN = { retry: { attempts: 5, wait: '1s' } }
const NAME = { type: 'string', maxLength: 100 }

const filesFor = ({ library, list }: { library: string; list: string }, plan: string): Record<string, string> => filesOfOffice({ office: OFFICE },
  entry('one-mail', { action: 'read-mail', title: 'One mail with its files', takes: ['mail', 'withFiles'], values: IN_BOX }),
  entry('sent', { action: 'find-mails', title: 'What was sent', takes: ['subject'], values: { ...IN_BOX, folder: 'sentitems' } }),
  entry('filed', { action: 'find-files', title: 'What lies in the folder', takes: ['folder'], values: { library } }),
  entry('list', { action: 'find-list-items', title: 'The list', takes: [], values: { list } }),
  entry('meetings', { action: 'find-events', title: 'Meetings', takes: ['words', 'from', 'until'], values: IN_BOX }),
  entry('tasks', { action: 'find-plan-tasks', title: 'Tasks', takes: ['words'], values: { plan } }),
  entry('answer', { action: 'answer-mail', title: 'Answer a mail', takes: ['mail', 'to', 'text'], values: IN_BOX, decides: { key: ['${input.mail}'], check: { ...SOON, read: 'sent', expect: 'contains(join(pick(${output}, "about"), " | "), ${input.text})' }, ...FREE } }),
  entry('file-away', { action: 'put-file', title: 'File it', takes: ['content', 'name', 'folder'], values: { library }, undo: 'take-out', decides: { key: ['${input.name}'], check: { ...SOON, read: 'filed', expect: 'contains(pick(${output}, "name"), ${input.name})' }, ...FREE } }),
  entry('take-out', { action: 'delete-file', title: 'Take a file out', takes: ['file'], values: { library }, decides: { ...FINAL, key: ['${input.file}'], check: { ...SOON, read: 'filed', with: {}, expect: 'true' }, ...FREE } }),
  entry('meeting', { action: 'make-event', title: 'Make a meeting', takes: ['title', 'from', 'until', 'guests'], values: IN_BOX, decides: { ...FINAL, key: ['${input.title}'], check: { ...SOON, read: 'meetings', with: { words: '${input.title}', from: '${input.from}', until: '${input.until}' }, expect: 'contains(pick(${output}, "title"), ${input.title})' }, ...FREE } }),
  entry('note', { action: 'make-list-item', title: 'Enter it', own: { takes: [{ name: 'Title', title: 'Title', type: 'text' }], gives: [] }, values: { list }, decides: { ...FINAL, key: ['${input.more.Title}'], check: { ...SOON, read: 'list', expect: 'contains(pick(${output}, "title"), ${input.more.Title})' }, ...FREE } }),
  entry('task', { action: 'make-plan-task', title: 'Give a task', takes: ['title', 'text', 'people'], values: { plan }, decides: { ...FINAL, key: ['${input.title}'], check: { ...SOON, read: 'tasks', with: { words: '${input.title}' }, expect: 'contains(pick(${output}, "title"), ${input.title})' }, ...FREE } }),
  actionWorkflow('meeting', { order: NAME }, { title: '${input.order}', from: `${DAY}T10:00:00+01:00`, until: `${DAY}T11:00:00+01:00`, guests: [EDDIE] }, AGAIN),
  actionWorkflow('note', { order: NAME }, { more: { Title: '${input.order}' } }, AGAIN),
  actionWorkflow('task', { order: NAME }, { title: '${input.order}', text: 'It is about ${input.order}.', people: [EDDIE] }, AGAIN),
  ['workflows/mail-in.yaml', JSON.stringify({
    id: 'mail-in', title: 'A mail came', time_zone: 'Europe/Berlin', case: { key: '${input.subject}' },
    triggers: [{ id: 'came', kind: 'app', connection: 'office', start: 'mail-came', version: '1', with: { mailbox: INVOICES, from: 'northwind.test' }, input: { mail: '${output.mail}', subject: '${output.subject}' } }],
    input: { type: 'object', properties: { mail: { type: 'string' }, subject: NAME }, required: ['mail', 'subject'] },
    steps: [
      { id: 'look', title: 'Open it', kind: 'read', read: 'one-mail', with: { mail: '${input.mail}', withFiles: true }, ...AGAIN, on_failure: 'stop' },
      {
        id: 'all', title: 'Every file of it', kind: 'each', items: '${steps.look.output.files}', at_once: 1, max: 5,
        steps: [{ id: 'file', title: 'File it', kind: 'action', action: 'file-away', with: { content: '${item.file}', name: '${input.subject}.txt', folder: 'Invoices/2026' }, ...AGAIN, on_failure: 'stop' }],
      },
      { id: 'answer', title: 'Answer it', kind: 'action', action: 'answer', with: { mail: '${input.mail}', to: [OTTO], text: 'We have filed ${input.subject}.' }, ...AGAIN, on_failure: 'stop' },
    ],
    deadline: '1d',
  })],
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'An entry is made', workflow: 'note', input: { order: 'one' }, must: true, expect: { actions: [{ action: 'note', times: 1 }] } })],
)

let apps: FakeApps
let line: SlowLine
let programs: ProgramsWithSystems
const state = () => apps.state('microsoft') as any
const order = (workflow: string, title: string): Promise<unknown> => programs.post(`/workflows/${workflow}/runs`, { input: { order: title } })

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  line = slowLine(apps.url)
  const company = await microsoftCompany(apps)
  const office = {
    settings: { app: MICROSOFT, sign_in: { program: { client_id: DEV_ENTRA.connections.clientId, acts_for: [INVOICES] } }, fields: { tenant: DEV_ENTRA.tenantId } },
    key: DEV_ENTRA.connections.clientSecret, events: MAIL_EVENTS, workflows: ['meeting', 'note', 'task', 'mail-in'],
  }
  programs = await ProgramsWithSystems.open(line, { office }, filesFor(company, state().plans[0].id), ['connections', 'files'])
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

/** A supplier writes, and Microsoft tells it until a program has taken it, and once more. */
async function writes(subject: string): Promise<void> {
  await apps.do('microsoft', 'mail', { to: INVOICES, from: OTTO, subject, text: 'Please find it attached.', files: [{ name: 'invoice.txt', type: 'text/plain', text: `This is ${subject}` }] })
  const body = JSON.stringify({ value: [{ subscriptionId: crypto.randomUUID(), clientState: MAIL_EVENTS, changeType: 'created', resource: 'Users/x/Messages/y' }] })
  for (let time = 0; time < 2; time++) await programs.again(subject, async (url) => {
    const answer = await fetch(`${url}/api/v1/connection-events/finance.office`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    return { status: answer.status, body: await answer.text() }
  })
}
const starting = (all: readonly string[], prefix: string): string[] => all.filter((name) => name?.startsWith(prefix)).sort()
const there = () => {
  const { mail_to_outside: outside, drives, calendars, lists, plans, mailboxes } = state()
  return {
    answers: outside.map(({ subject }: any) => subject.replace(/^RE: /, '')), files: drives.Finance.items.map(({ path }: any) => path.replace('Invoices/2026/', '')),
    meetings: calendars[INVOICES].map(({ subject }: any) => subject), entries: lists.Approvals.items.map(({ Title }: any) => Title), tasks: plans[0].tasks.map(({ title }: any) => title), drafts: mailboxes[INVOICES].drafts ?? [],
  } as Record<'answers' | 'files' | 'meetings' | 'entries' | 'tasks' | 'drafts', string[]>
}

test(`two programs are killed ${KILLS} times while 12 mails come and are filed and answered, and 30 meetings, entries and tasks are made: each is there once`, async () => {
  const [mails, meetings, entries, tasks] = [names('M-', 12), names('E-', 10), names('L-', 10), names('T-', 10)]
  const soon = () => Bun.sleep(Math.random() * KILLS * 550)
  const falls = await programs.fallWhile(KILLS, () => Promise.all([
    ...mails.map(async (subject) => (await soon(), writes(subject))),
    ...Object.entries({ meeting: meetings, note: entries, task: tasks }).flatMap(([workflow, titles]) => titles.map(async (title) => (await soon(), order(workflow, title)))),
  ]))
  // the next minute is far away: nobody waits for it here
  await programs.t.owner`update app_starts set next_at = now()`
  await untilSame('the runs of the mails', () => runsOf(programs.t, 'mail-in', 'M-'), allDone(mails), AFTER_FALLS_MS)
  for (const [workflow, titles] of [['meeting', meetings], ['note', entries], ['task', tasks]] as const) await untilSame(`the runs of ${workflow}`, () => runsOf(programs.t, workflow, titles[0]!.slice(0, 2)), allDone(titles), AFTER_FALLS_MS)
  const is = there()
  expect({ answers: starting(is.answers, 'M-'), files: starting(is.files, 'M-'), meetings: starting(is.meetings, 'E-'), entries: starting(is.entries, 'L-'), tasks: starting(is.tasks, 'T-') })
    .toEqual({ answers: mails, files: mails.map((name) => `${name}.txt`), meetings, entries, tasks })
  expect(await programs.unknown()).toEqual([])
  console.log(`${falls} falls, ${mails.length} mails, ${meetings.length + entries.length + tasks.length} orders, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back, ${is.drafts.length} drafts left behind`)
  // else nothing was tried
  expect(falls).toBeGreaterThanOrEqual(KILLS)
  expect(line.cut.before + line.cut.after).toBeGreaterThan(KILLS / 10)
  expect(is.drafts).toEqual([])
})

test('the database is away for 30 seconds while mails are answered and things are made: each is there once', async () => {
  const orders = ['meeting', 'note', 'task'].flatMap((workflow) => ['a', 'b'].map((at) => ({ workflow, title: `away ${workflow} ${at}` })))
  const program = await programs.withoutDatabase(30_000, () => [...orders.map(({ workflow, title }) => order(workflow, title)), writes('away mail')])
  await programs.t.owner`update app_starts set next_at = now()`
  await untilSame('the runs', () => Promise.all(['mail-in', 'meeting', 'note', 'task'].map((workflow) => runsOf(programs.t, workflow, 'away'))), [['away mail'], ...['meeting', 'note', 'task'].map((workflow) => [`away ${workflow} a`, `away ${workflow} b`])].map((titles) => allDone(titles)))
  const { answers, files, meetings, entries, tasks } = there()
  expect(starting([...answers, ...files, ...meetings, ...entries, ...tasks], 'away')).toEqual(['away mail', 'away mail.txt', ...orders.map(({ title }) => title)].sort())
  expect(program.child.exitCode).toBeNull()
})

test('no secret is in the log of a program or in a table afterwards', async () => {
  expect(await programs.keysSeen()).toEqual([])
  await programs.stopAll()
})
