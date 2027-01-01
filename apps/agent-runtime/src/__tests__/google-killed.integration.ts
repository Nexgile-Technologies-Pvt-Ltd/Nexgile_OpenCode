/**
 * Google Workspace (CNX-5) with the real program as processes of its own, which are killed again and again while they work: each mail leaves once,
 * each row is added once, each meeting stands once, and each paper is there once. Google knows no key of ours for most of that, so what a program
 * wrote down before it fell has to be enough.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { allDone, FallingPrograms, names, runsOf, untilSame } from './falling-programs.ts'
import { ADAM, actionWorkflow, EDDIE, entry, FREE, MIA, officeFiles, officeKey, officeLine } from './google-office.ts'
import { activate } from './orders.ts'
import { killAll } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

/** With 60 reads a minute for both programs this takes three minutes, and on a machine that has other work more than six. */
setDefaultTimeout(720_000)

const AREA = '/api/v1/areas/finance'
const [NAME, FILE] = [{ type: 'string', maxLength: 100 }, { file: { type: 'string', maxLength: 100 } }]
const DAY = '2030-03-04'
/** A call that is cut for the third time is not sent again by itself. This Google shows at once whether it came there, and then the step does it anew. */
const AGAIN = { retry: { attempts: 5, wait: '1s' } }
/** Google takes 60 reads of tables a minute from one person, and a row takes four with its check. More rows would only wait. */
const FILES = officeFiles(
  entry('mails', { action: 'find-mails', title: 'Mails with this subject', takes: ['subject', 'label'], who: MIA }),
  entry('mail', { action: 'send-mail', title: 'Send a mail', takes: ['to', 'subject', 'text'], who: MIA, decides: { key: ['${input.subject}'], check: { read: 'mails', with: { subject: '${input.subject}', label: 'SENT' }, expect: 'len(${output}) == 1', late: '10s' }, ...FREE } }),
  entry('rows', { action: 'read-rows', title: 'What the table holds', takes: ['file', 'columns'], who: EDDIE }),
  entry('row', { action: 'add-rows', title: 'Write into the table', takes: ['file', 'rows'], who: EDDIE, decides: { key: ['${run.caseId}'], check: { read: 'rows', with: { file: '${input.file}', columns: 'A' }, expect: 'contains(flatten(${output}, "values"), join(pick(first(flatten(${input.rows}, "cells"), 1), "text"), ""))', late: '10s' }, ...FREE } }),
  entry('meetings', { action: 'find-events', title: 'Meetings with this title', takes: ['words', 'from', 'until'], who: ADAM }),
  entry('meeting', { action: 'make-event', title: 'Make a meeting', takes: ['title', 'from', 'until', 'guests'], who: ADAM, decides: { effect: 'final', undo: null, key: ['${input.title}'], check: { read: 'meetings', with: { words: '${input.title}', from: '${input.from}', until: '${input.until}' }, expect: 'len(${output}) == 1', late: '10s' }, ...FREE } }),
  entry('papers', { action: 'find-files', title: 'Papers with this name', takes: ['name'], who: EDDIE }),
  entry('paper', { action: 'fill-template', title: 'Write a paper', takes: ['template', 'name', 'values'], who: EDDIE, decides: { effect: 'final', undo: null, key: ['${input.name}'], check: { read: 'papers', expect: 'len(${output}) == 1', late: '10s' }, ...FREE } }),
  actionWorkflow('mail', { order: NAME }, { to: [EDDIE], subject: '${input.order}', text: 'It is written.' }, AGAIN),
  actionWorkflow('row', { order: NAME, ...FILE }, { file: '${input.file}', rows: [{ cells: [{ column: 'Order', text: '${input.order}' }] }] }, AGAIN),
  actionWorkflow('meeting', { order: NAME }, { title: '${input.order}', from: `${DAY}T10:00:00+01:00`, until: `${DAY}T11:00:00+01:00`, guests: [EDDIE] }, AGAIN),
  actionWorkflow('paper', { order: NAME, ...FILE }, { template: '${input.file}', name: '${input.order}', values: [{ place: 'order', value: '${input.order}' }] }, AGAIN),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A mail is sent', workflow: 'mail', input: { order: 'one' }, must: true, expect: { actions: [{ action: 'mail', times: 1 }] } })],
)

let apps: FakeApps
let t: TestInstallation
let text = ''
let otto: TestCaller
const programs = new FallingPrograms(() => t, () => text)
const google = (command: string, fields: object): Promise<any> => apps.do('google', command, fields as never)
const there = () => apps.state('google') as any

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  t = await createInstallation((sound) => (text = sound.replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    features: [connections]
    connections:
${officeLine(apps, [MIA, EDDIE, ADAM])}
    roles:
      administrator: { people: [owner@acme.test] }
`)))
  Object.assign(t.env, await officeKey(apps))
  const program = await t.start({ fetch: undefined, env: t.env })
  await activate(program, FILES)
  const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const id of ['mail', 'row', 'meeting', 'paper']) expect((await call(program, ada, 'PUT', `${AREA}/identities/workflow/orders/${id}`, { sponsor: ada.id, until, connections: { office: 'office' } })).status).toBe(200)
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  await program.stop()
}, 60_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await apps?.stop()
})

const start = async (workflow: string, order: string, more: object = {}): Promise<void> => {
  const key = crypto.randomUUID()
  await Bun.sleep(Math.random() * 30_000)
  await programs.again(order, (url) => call({ url } as Program, otto, 'POST', `${AREA}/workflows/${workflow}/runs`, { input: { order, ...more } }, { 'idempotency-key': key }))
}
const sorted = (all: string[], prefix: string): string[] => all.filter((name) => name?.startsWith(prefix)).sort()

test('two programs are killed more than 50 times while they send 25 mails, add 14 rows, make 25 meetings and fill 15 templates: each is there once', async () => {
  const [mails, rows, meetings, papers] = [names('M-', 25), names('R-', 14), names('E-', 25), names('P-', 15)]
  const { id: table } = await google('file', { in: 'eddie', name: 'Orders', type: 'spreadsheet' })
  await google('sheet', { file: table, range: 'A1', values: [['Order']] })
  const { id: template } = await google('file', { in: 'eddie', name: 'Paper', type: 'document', text: 'Order: {{order}}' })
  const falls = await programs.while([
    ...mails.map((order) => start('mail', order)), ...rows.map((order) => start('row', order, { file: table })),
    ...meetings.map((order) => start('meeting', order)), ...papers.map((order) => start('paper', order, { file: template })),
  ], 52)
  for (const [workflow, orders] of [['mail', mails], ['row', rows], ['meeting', meetings], ['paper', papers]] as const) await untilSame(`the runs of ${workflow}`, () => runsOf(t, workflow, orders[0]!.slice(0, 2)), allDone(orders), 420_000)

  const { mailboxes, events, files, documents, spreadsheets } = there()
  expect(sorted(mailboxes.eddie.messages.map(({ subject }: any) => subject), 'M-')).toEqual(mails)
  expect(mailboxes.mia.drafts).toEqual({})
  expect(((JSON.stringify(spreadsheets.find(({ id }: any) => id === table)).match(/R-\d{3}/g) ?? []) as string[]).sort()).toEqual(rows)
  expect(sorted(events.map(({ summary }: any) => summary), 'E-')).toEqual(meetings)
  expect(sorted(documents.map(({ name }: any) => name), 'P-')).toEqual(papers)
  expect(documents.filter(({ name }: any) => name.startsWith('P-')).map(({ text: is }: any) => is.trim()).sort()).toEqual(papers.map((order) => `Order: ${order}`))
  expect(files.filter(({ path }: any) => /\/P-\d+$/.test(path))).toHaveLength(papers.length)
  expect(falls).toBeGreaterThan(50)
  console.log(`${falls} falls, ${mails.length} mails, ${rows.length} rows, ${meetings.length} meetings and ${papers.length} papers`)
  for (const program of [...programs.running]) await programs.end(program, 'SIGTERM')
})
