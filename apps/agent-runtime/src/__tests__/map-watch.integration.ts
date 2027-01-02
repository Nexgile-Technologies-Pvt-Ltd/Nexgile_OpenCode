/**
 * The watch over the business map in the running program, with the real engine, gateway, connectors and emails (ONT-7): a column is renamed
 * in the database of the company, and from then on no refund is booked, a person goes on with each case, and the owner knows what to do.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import type { ActionRequest, RunScope } from '@nexgile/agent-runtime/contracts'
import { listAreaEvents, listEntryStates } from '@nexgile/agent-runtime/store'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { ManualClock } from '@nexgile/agent-runtime/testing'
import { SQL } from 'bun'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
/** The entries of the example. Its agent stays out, so that no model is needed, and three workflows of this file book refunds. */
const exampleFiles = () => new Map(['agent-package.yaml', ...['objects/invoice', 'reads/get-invoice', 'actions/book-refund'].map((entry) => `ontology/${entry}.yaml`)].map((file) => [file, new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
const DAY = 24 * 3_600_000
const CHANGES = '/api/v1/areas/finance/source-changes'
const INVOICE = `${CHANGES}/refund/object/invoice`
const bookingWorkflow = (id: string, title: string) => `id: ${id}
title: ${title}
time_zone: Europe/Berlin
case: { key: "\${input.invoiceId}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input:
  type: object
  properties:
    invoiceId: { type: string, minLength: 1, maxLength: 80 }
    amount: { type: string, format: decimal, currency: EUR }
  required: [invoiceId, amount]
steps:
  - id: book
    title: Book the refund
    kind: action
    action: book-refund
    with: { invoiceId: "\${input.invoiceId}", amount: "\${input.amount}", reason: broken }
    on_failure:
      steps:
        - id: ask-finance
          title: Ask finance what happens now
          kind: ask
          to: role:finance-lead
          question: The refund for the invoice \${input.invoiceId} was not booked. What happens now?
          form: [{ id: note, label: What happens now?, kind: text, required: true, max_length: 1000 }]
          deadline: 48h
      then: stop
deadline: 10d
`
const WORKFLOWS: Array<[id: string, title: string]> = [['book-now', 'Book a refund now'], ['book-again', 'Book a refund again'], ['book-late', 'Book a late refund']]
const MAY_BOOK = WORKFLOWS.map(([id]) => id).flatMap((id) => ['book-refund', 'get-invoice'].map((action) => `permit (principal == Workflow::"${id}", action == Action::"${action}", resource);`)).join('\n')
const OBJECT = `id: invoice
title: Invoice
table: finance.invoices
key: [id]
fields:
  id: { type: string }
  total: { type: string, format: decimal, currency_field: currency }
  currency: { type: string }
state: approved
source: { kind: database, ref: erp }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`

let t: TestInstallation
let business: FakeBusiness
let erp: TestDatabase
let admin: SQL
let program: Program
let head: TestCaller
let lead: TestCaller
let clerk: TestCaller
const password = `pw-${randomBytes(9).toString('hex')}`
const reader = `erp_reader_${randomBytes(4).toString('hex')}`
const clock = new ManualClock('2027-01-04T09:00:00Z')

beforeAll(async () => {
  ;[business, erp] = await Promise.all([startFakeBusiness({ port: 0 }), createTestDatabase({ migrate: false, report: false })])
  admin = new SQL(erp.url, { max: 1 })
  await admin.unsafe(`
    create role ${reader} login password '${password}';
    create schema finance;
    create table finance.invoices (id text primary key, total numeric(12, 2) not null, currency char(3) not null);
    insert into finance.invoices values ('inv-1001', 480, 'EUR');
    grant usage on schema finance to ${reader};
    grant select on finance.invoices to ${reader}`)
  const { hostname, port, pathname } = new URL(erp.url)
  t = await createInstallation((text) => text.replace('  sales:\n', `    forTests: true
    documentsFolder: ./documents
    connections:
      ledgerly: { kind: http, settings: { url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key }, openapi: /openapi.json }, secret: { env: LEDGERLY_KEY } }
      erp: { kind: sql, settings: { system: postgresql, host: ${hostname}, port: ${port}, database: ${pathname.slice(1)}, user: ${reader}, tls: "off" }, secret: { env: ERP_PASSWORD } }
  sales:\n`))
  await mkdir(join(t.folder, 'documents'))
  await writeFile(join(t.folder, 'documents/refund-policy.pdf.md'), 'Refunds above 500 euros need a second person.\n')
  program = await t.start({ clock, env: { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk, ERP_PASSWORD: password } })
  const endsAt = new Date('2027-12-01T00:00:00Z')
  head = await addPerson(program, 'Cora', { finance: ['finance-head'] }, { endsAt })
  lead = await addPerson(program, 'Lena', { finance: ['finance-lead', 'approver'] }, { endsAt })
  clerk = await addPerson(program, 'Olga', { finance: ['operator'] }, { endsAt })
  const { releases, store } = program.runtime
  const releaseId = await installedRelease(program, {
    files: exampleFiles(),
    report: null,
    add: {
      ...Object.fromEntries(WORKFLOWS.map(([id, title]) => [`workflows/${id}.yaml`, bookingWorkflow(id, title)])),
      'ontology/objects/invoice.yaml': OBJECT, 'policies/booking.cedar': MAY_BOOK,
      'connections.yaml': 'connections:\n  ledgerly: { kind: http, title: Ledgerly, access: itself }\n  erp: { kind: sql, title: The ERP, access: itself }\n',
    },
  })
  const did = await releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (did.kind === 'refused') throw new Error(did.message)
  for (const pkg of await releases.inUse('finance')) await openConnections(store, 'finance', pkg)
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await business?.stop()
  await admin?.unsafe(`drop owned by ${reader}; drop role ${reader}`)
  await admin?.close()
  await erp?.drop()
})

/** The parts work in the background, and the clock stands still unless it is moved. */
async function until<T>(what: string, look: () => Promise<T | false | null | undefined>, moveBy = 0): Promise<T> {
  const end = performance.now() + 20_000
  for (;;) {
    const found = await look()
    if (found) return found
    if (performance.now() > end) throw new Error(`It did not happen: ${what}`)
    if (moveBy > 0) await clock.advance(moveBy)
    await Bun.sleep(20)
  }
}
const run = async (runId: string) => (await call(program, clerk, 'GET', `/api/v1/areas/finance/runs/${runId}`)).body
async function start(invoiceId: string, amount: string, workflow = 'book-now'): Promise<string> {
  const { status, body } = await call(program, clerk, 'POST', `/api/v1/areas/finance/workflows/${workflow}/runs`, { input: { invoiceId, amount } })
  if (status !== 201) throw new Error(JSON.stringify(body))
  return body.runId
}
const stateOf = async (runId: string, ...states: string[]) => until(`${runId} is ${states.join(' or ')}`, async () => { const one = await run(runId); return states.includes(one.state) && one }, 10_000)
const waits = (runId: string) => stateOf(runId, 'waiting')
const invoiceState = (one = program) => one.runtime.store.inArea('finance', async (tx) => (await listEntryStates(tx, 'refund', ['object/invoice']))[0]?.state ?? null)
/** What the record says that became of the refund. */
const refusals = async (runId: string) => {
  const { body } = await call(program, clerk, 'GET', `/api/v1/areas/finance/runs/${runId}/events`)
  return (body.events as Array<{ event: { type: string; problem?: { code: string; message: string } } }>).filter(({ event }) => event.type === 'action.refused').map(({ event }) => event.problem)
}
const booked = () => (business.state().ledgerly as { refunds: Array<{ route: string; invoiceId: string }> }).refunds.filter(({ route }) => route !== 'seed').map(({ invoiceId }) => invoiceId)
const inbox = async (who: TestCaller) => (await call(program, who, 'GET', '/api/v1/areas/finance/inbox')).body.entries as Array<{ kind: string; id: string; run: string; title: string; caseKey: string }>
const changes = async (who = head) => (await call(program, who, 'GET', CHANGES)).body
const mails = async (): Promise<string[]> => Promise.all((await readdir(join(t.folder, 'mail')).catch(() => [])).map((file) => readFile(join(t.folder, 'mail', file), 'utf8')))
/** The time of day at which the next look comes, or a little after it. */
const later = async (ms: number) => clock.jump(new Date(clock.now().getTime() + ms))
const looks = async () => (await t.owner`select kind, source, failures from source_looks order by kind, source`) as Array<{ kind: string; source: string; failures: number }>

test('a renamed column stops the refunds of three workflows at the next look, people go on with the cases, and the owner reads why', async () => {
  expect((await stateOf(await start('inv-1001', '20.00'), 'done')).error).toBeNull()
  // a look that has begun says when the next one comes only at its end
  await until('the end of the first look at each source', async () => (await t.owner`select 1 from source_looks where failures = 0 and next_at > started_at + interval '12 hours'`).length === 3, 60_000)
  expect(await looks()).toEqual([{ kind: 'database', source: 'erp', failures: 0 }, { kind: 'document', source: 'refund-policy.pdf', failures: 0 }, { kind: 'service', source: 'ledgerly', failures: 0 }])
  expect(await changes()).toEqual({ changes: [], more: false, unseen: [] })

  // one cent more than 500 euros: this one waits for a person when the column goes
  const large = await start('inv-1012', '500.01', 'book-late')
  await waits(large)
  await admin`alter table finance.invoices rename column total to gross`
  expect(await invoiceState()).toBeNull()
  await later(DAY)
  await until('the look of the next day', async () => (await invoiceState()) === 'outdated', 10_000)

  // a second program of the Runtime, which has looked at nothing, refuses it too
  const next = await start('inv-1011', '10.00', 'book-again')
  await waits(next)
  const other = await t.start({ clock, env: {}, parts: () => [] })
  const [scope] = (await t.owner`select r.area_id as "areaId", r.id as "runId", r.case_id as "caseId", l.digest as "releaseDigest" from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id where r.id = ${next}`) as RunScope[]
  const byHand: ActionRequest = { scope: scope!, requestKey: 'by-hand', tool: { kind: 'action', id: 'book-refund' }, input: { invoiceId: 'inv-1011', amount: '10.00', reason: 'broken' }, agentId: null, forPerson: null, observationIds: [] }
  expect(await other.runtime.gateway.act(byHand)).toMatchObject({ kind: 'refused', code: 'outdated' })
  await other.stop()

  // the yes of a person comes too late for the other one
  const approval = (await inbox(lead)).find(({ kind }) => kind === 'approval')!
  expect(approval).toMatchObject({ run: large, caseKey: 'inv-1012' })
  expect((await call(program, lead, 'POST', `/api/v1/areas/finance/approvals/${approval.id}/decide`, { answer: 'yes' })).body.outcome).toBe('taken')
  const questions = await until('two questions', async () => { const all = (await inbox(lead)).filter(({ kind }) => kind === 'question'); return all.length === 2 && all }, 10_000)
  expect(questions.map(({ title, caseKey }) => [title, caseKey]).toSorted()).toEqual([['Ask finance what happens now', 'inv-1011'], ['Ask finance what happens now', 'inv-1012']])
  const reason = 'The column "total" of the table "finance.invoices" is gone. Perhaps it is "gross" now: that is new, and also "decimal".'
  for (const id of [large, next]) expect((await refusals(id)).at(-1)).toMatchObject({ code: 'outdated', message: '"object/invoice" is outdated. Its owner has to confirm it first.', details: { reason } })
  expect(booked()).toEqual(['inv-1001'])

  // the owner has one email that names the column, the entry and the workflows
  const mail = await until('the email to the owner', async () => (await mails()).find((text) => text.startsWith(`To: ${head.id}@`)), 10_000)
  expect(mail).toContain('Subject: Test: Finance: entries of the business map need you\n')
  expect(mail).toContain(`- "Invoice" (object/invoice): ${reason} Used by the workflows "Book a refund again", "Book a late refund", "Book a refund now".`)
  expect(mail).toContain('https://tools.example.com/agents/areas/finance/sources\n')
  const known = { package: 'refund', entry: { kind: 'object', id: 'invoice' }, title: 'Invoice', owner: 'finance-head' }
  expect(await changes()).toEqual({ changes: [{ ...known, source: { kind: 'database', name: 'erp' }, state: 'stopped', why: reason, foundAt: expect.any(String), until: null, mayConfirm: true }], more: false, unseen: [] })
  const usedBy = { workflows: [['book-again', 'Book a refund again'], ['book-late', 'Book a late refund'], ['book-now', 'Book a refund now']].map(([id, title]) => ({ id, title })), agents: [] }
  expect((await call(program, lead, 'GET', INVOICE)).body).toMatchObject({ ...known, usedBy, sources: [{ changes: [{ effect: 'broken', place: 'finance.invoices.total', text: reason }], mayConfirm: false }] })

  // the column has its name again: after half an hour the refunds go on, without a word from anybody
  await admin`alter table finance.invoices rename column gross to total`
  await later(30 * 60_000)
  await until('the entry is used again', async () => (await invoiceState()) === 'approved', 10_000)
  await stateOf(await start('inv-1006', '0.01'), 'done')
  expect(booked()).toEqual(['inv-1001', 'inv-1006'])
}, 60_000)

test('other words about a column stop nothing; the owner is asked, and their word is in the record', async () => {
  await admin`comment on column finance.invoices.total is 'With tax'`
  await later(DAY)
  const { changes: [asked] } = await until('the question', async () => { const now = await changes(); return now.changes.length === 1 && now })
  expect(asked).toMatchObject({ state: 'asked', mayConfirm: true, why: 'The description of the column "total" of the table "finance.invoices" is another one. Now: "With tax".' })
  await stateOf(await start('inv-1002', '5.00'), 'done')

  const { seen } = (await call(program, head, 'GET', INVOICE)).body.sources[0]
  const confirm = (who: TestCaller, what = seen) => call(program, who, 'POST', `${INVOICE}/confirm`, { source: { kind: 'database', name: 'erp' }, seen: what })
  expect((await confirm(lead)).status).toBe(403)
  expect(await confirm(head, 'something else')).toMatchObject({ status: 409, body: { error: { code: 'conflict', message: 'The source has changed again. Read what is different now first.' } } })
  expect((await confirm(head)).status).toBe(204)
  expect(await changes()).toEqual({ changes: [], more: false, unseen: [] })
  await later(DAY)
  await until('a look after it', async () => (await t.owner`select 1 from source_looks where source = 'erp' and started_at > ${new Date(clock.now().getTime() - 60_000)}`).length === 1, 10_000)
  expect(await changes()).toEqual({ changes: [], more: false, unseen: [] })
  const events = await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['map.stopped', 'map.freed', 'map.asked', 'map.confirmed'] }))
  expect(events.map(({ type, actor }) => [type, actor.kind]).toSorted()).toEqual([['map.asked', 'system'], ['map.confirmed', 'person'], ['map.freed', 'system'], ['map.stopped', 'system']])
  expect(events.find(({ type }) => type === 'map.confirmed')).toMatchObject({ actor: { id: head.id }, details: { entry: 'object/invoice', source: 'erp' } })
}, 60_000)

test('a source that cannot be read is named in the list, and nothing is stopped', async () => {
  // not another password: a server that trusts its own machine does not ask for one
  await admin.unsafe(`alter role ${reader} nologin`)
  await admin`select pg_terminate_backend(pid) from pg_stat_activity where usename = ${reader}`
  await later(DAY)
  const { unseen } = await until('the failure', async () => { const now = await changes(); return now.unseen.length === 1 && now }, 10_000)
  const of = { kind: 'database', name: 'erp', since: expect.any(String), tries: 1, isNotSetUp: false }
  expect(unseen).toEqual([{ ...of, why: null }])
  // whoever looks after the area reads why too, and no password
  const [seen] = (await changes(clerk)).unseen
  expect(seen).toEqual({ ...of, why: expect.stringMatching(/\w{3}/) })
  expect(seen.why).not.toContain(password)
  expect(await invoiceState()).toBe('approved')
  expect(JSON.stringify([t.lines, await mails()])).not.toContain(password)
}, 60_000)
