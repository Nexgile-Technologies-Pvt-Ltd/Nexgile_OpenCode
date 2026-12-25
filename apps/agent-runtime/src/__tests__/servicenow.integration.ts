/**
 * A workflow that opens a ticket in a service desk and changes it, with the real program: the package is checked and installed as a release, a
 * person starts the run, and the connector writes into Servicely over HTTP. The package is what docs/agents/servicenow.md shows.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { DEV_SERVICELY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
const ENTRY = `state: approved
source: { kind: service, ref: servicely, place: incidents }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`
const ACTION = `key_sent_as: none
limit: { max: none, reason: It moves no money. }
approval: { when: never, reason: The desk looks at each ticket. }
`
const COLUMNS = '{ id: sys_id, invoiceNo: u_invoice_no, state: state, priority: priority }'
const TICKET = `type: object
  properties: { id: { type: string }, invoiceNo: { type: string }, state: { type: integer }, priority: { type: integer } }
  required: [id]`
/** A person hears of a failure. */
const ASKS = (step: string) => `on_failure: { steps: [{ id: tell-${step}, title: Tell finance, kind: ask, to: role:finance-head, question: It was not done. What happens now?, form: [{ id: note, label: What happens now?, kind: text, required: true, max_length: 1000 }], deadline: 48h, stand_in: role:finance-lead }], then: stop }`
const DESK = {
  'ontology/objects/ticket.yaml': `id: ticket
title: Ticket
description: A question to the service desk.
key: [id]
fields:
  id: { type: string, title: Id }
  invoiceNo: { type: string, title: Number of the invoice }
  state: { type: integer, title: State }
  priority: { type: integer, title: Priority }
${ENTRY}`,
  'ontology/reads/tickets-of-invoice.yaml': `id: tickets-of-invoice
title: Find the tickets of an invoice
object: ticket
connection: desk
call: { table: incident, columns: ${COLUMNS}, where: [{ column: u_invoice_no, is: equals, value: "\${input.invoiceNo}" }], order: [{ column: opened_at, direction: up }], limit: 10 }
input: { type: object, properties: { invoiceNo: { type: string } }, required: [invoiceNo] }
output:
  type: array
  items: { type: object, properties: { id: { type: string }, invoiceNo: { type: string }, state: { type: integer }, priority: { type: integer } }, required: [id] }
${ENTRY}`,
  'ontology/reads/get-ticket.yaml': `id: get-ticket
title: Read a ticket
object: ticket
connection: desk
call: { table: incident, columns: ${COLUMNS}, where: [{ column: sys_id, is: equals, value: "\${input.id}" }], limit: 1 }
input: { type: object, properties: { id: { type: string } }, required: [id] }
output:
  ${TICKET}
${ENTRY}`,
  'ontology/actions/open-ticket.yaml': `id: open-ticket
title: Open a ticket
object: ticket
connection: desk
call:
  table: incident
  change: create
  values: { u_invoice_no: "\${input.invoiceNo}", short_description: "\${input.title}", impact: 2, urgency: 2, priority: 1 }
input: { type: object, properties: { invoiceNo: { type: string }, title: { type: string, maxLength: 160 } }, required: [invoiceNo, title] }
output: { type: object, properties: { sys_id: { type: string }, number: { type: string } }, required: [sys_id] }
key: ["\${input.invoiceNo}"]
check: { read: tickets-of-invoice, expect: "len(\${output}) > 0", times: "len(\${output})" }
effect: compensated
undo: cancel-ticket
${ACTION}${ENTRY}`,
  'ontology/actions/cancel-ticket.yaml': `id: cancel-ticket
title: Cancel a ticket
object: ticket
connection: desk
call: { table: incident, change: update, record: "\${input.sys_id}", values: { state: 8 } }
input: { type: object, properties: { sys_id: { type: string } }, required: [sys_id] }
key: ["\${input.sys_id}"]
check: { read: get-ticket, with: { id: "\${input.sys_id}" }, expect: "\${output.state} == 8" }
effect: final
undo: null
${ACTION}${ENTRY}`,
  'ontology/actions/answer-ticket.yaml': `id: answer-ticket
title: Answer a ticket
object: ticket
connection: desk
call: { table: incident, change: update, record: "\${input.id}", values: { state: 2, comments: "\${input.answer}" } }
input: { type: object, properties: { id: { type: string }, answer: { type: string } }, required: [id, answer] }
key: ["\${input.id}", "\${input.answer}"]
check: { read: get-ticket, expect: "\${output.state} == 2" }
effect: final
undo: null
${ACTION}${ENTRY}`,
  'policies/desk.cedar': ['tickets-of-invoice', 'get-ticket', 'open-ticket', 'answer-ticket'].map((action) => `permit (principal == Workflow::"desk", action == Action::"${action}", resource);\n`).join('') + 'permit (principal in Role::"operator", action == Action::"cancel-ticket", resource);\n',
  'workflows/desk.yaml': `id: desk
title: Ask the service desk about an invoice
time_zone: Europe/Berlin
case: { key: "\${input.invoiceNo}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { invoiceNo: { type: string }, title: { type: string, maxLength: 160 } }, required: [invoiceNo, title] }
steps:
  - { id: open, title: Open the ticket, kind: action, action: open-ticket, with: { invoiceNo: "\${input.invoiceNo}", title: "\${input.title}" }, ${ASKS('open')} }
  - { id: look, title: Look at the ticket, kind: read, read: get-ticket, with: { id: "\${steps.open.output.sys_id}" } }
  - { id: answer, title: Say what we do, kind: action, action: answer-ticket, with: { id: "\${steps.look.output.id}", answer: We look at it. }, ${ASKS('answer')} }
deadline: 1d
`,
}
const MODELS = `models:
  connections:
    unused: { kind: anthropic, address: "https://models.example.com", key: { env: MODEL_KEY } }
  areas:
    finance:
      main: { connection: unused, model: made-up, prices: { input: "3.00", output: "15.00" } }
`

let business: FakeBusiness
let t: TestInstallation
let program: Program
let operator: TestCaller

beforeAll(async () => {
  ;[business, t] = await Promise.all([startFakeBusiness({ port: 0 }), createInstallation()])
  const settings = t.settings((text) => text.replace('  sales:\n', `    connections:\n      desk: { kind: servicenow, settings: { url: "${business.urls.servicely}", sign_in: { basic: { user: svc.agents } } }, secret: { env: DESK_PASSWORD } }\n      ledgerly: { kind: http, settings: { url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: DESK_PASSWORD } }\n  sales:\n`) + MODELS)
  program = await t.start({ env: { DESK_PASSWORD: DEV_SERVICELY.users['svc.agents'].password, MODEL_KEY: 'none' } }, settings)
  operator = await addPerson(program, 'otto', { finance: ['operator'] })
  const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
  const releaseId = await installedRelease(program, { files, add: DESK, change: { 'connections.yaml': ['connections:\n', 'connections:\n  desk: { kind: servicenow, access: itself }\n'] } })
  const [{ digest }] = (await t.owner`select digest from releases where id = ${releaseId}`) as [{ digest: string }]
  await openConnections(program.runtime.store, 'finance', (await program.runtime.releases.load('finance', digest))!)
  const active = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: operator.id }, reason: 'For a test' })
  if (active.kind === 'refused') throw new Error(active.message)
}, 60_000)
afterAll(async () => {
  await t.drop()
  await business.stop()
})

interface Shown { type: string; step?: string; notes?: string[]; result?: string; problem?: { code: string; message: string } }
const api = (method: 'GET' | 'POST', path: string, body?: object) => call(program, operator, method, `/api/v1/areas/finance${path}`, body)
const ticketsOf = (invoiceNo: string) => (business.state() as unknown as { servicely: { tables: { incident: Array<Record<string, string>> } } }).servicely.tables.incident.filter((row) => row['u_invoice_no'] === invoiceNo)

async function ran(invoiceNo: string): Promise<{ state: string; events: Shown[] }> {
  const { status, body } = await api('POST', '/workflows/desk/runs', { input: { invoiceNo, title: 'A refund is missing' } })
  expect({ status, body }).toMatchObject({ status: 201 })
  const run = async () => (await api('GET', `/runs/${body.runId}`)).body as { state: string }
  await until('the run ends', async () => ['done', 'failed', 'waiting'].includes((await run()).state))
  const events = ((await api('GET', `/runs/${body.runId}/events?limit=500`)).body.events as Array<{ event: Shown }>).map(({ event }) => event)
  return { state: (await run()).state, events }
}
const problemsIn = (events: Shown[]) => events.flatMap(({ problem }) => (problem ? [problem] : []))

test('a run opens a ticket and answers it, and its record says what a rule of the desk changed back', async () => {
  const { state, events } = await ran('inv-program')
  expect({ state, problems: problemsIn(events) }).toEqual({ state: 'done', problems: [] })
  expect(ticketsOf('inv-program')).toMatchObject([{ short_description: 'A refund is missing', state: '2', priority: '3', sys_mod_count: '1', correlation_id: expect.stringMatching(/^[0-9a-f-]{36}$/) }])
  expect(events.filter(({ type }) => type === 'action.done').map(({ notes }) => notes ?? [])).toEqual([['"priority" has another value now than the one that was sent. A rule of the system or a missing right of the account can be the reason.'], [], []])

  // an operator takes it back: with the id that the desk gave
  const attemptId = ticketsOf('inv-program')[0]!['correlation_id']!
  expect(await program.runtime.gateway.undo({ areaId: 'finance', attemptId, person: operator.id })).toMatchObject({ kind: 'done' })
  expect(ticketsOf('inv-program')).toMatchObject([{ state: '8', active: 'false' }])
})

test('the desk makes the ticket and its answer is lost: the run goes on with this ticket, and there is one', async () => {
  const order = await fetch(new URL('/_dev/faults', business.urls.servicely), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ system: 'servicely', fault: 'lost_answer', times: 1, method: 'POST', path: '/incident' }) })
  expect(order.ok).toBe(true)
  const { state, events } = await ran('inv-program-lost')
  expect({ state, problems: problemsIn(events) }).toEqual({ state: 'done', problems: [] })
  expect(ticketsOf('inv-program-lost')).toMatchObject([{ state: '2' }])
})
