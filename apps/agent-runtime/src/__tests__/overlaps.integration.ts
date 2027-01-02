/**
 * 100 planned overlaps: somebody else changes a record in Ledgerly between the moment when the Runtime read it and the moment when it writes.
 * The program, its gateway, the observations and the connector are the real ones, and Ledgerly answers over HTTP. A door in front of it counts
 * the calls and lets the other person in at the planned moment. At the end whole runs meet such overlaps, and go back to the step that read.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActionResult, JsonObject, RunScope, ToolRef } from '@nexgile/agent-runtime/contracts'
import { addTestRun, openConnections } from '@nexgile/agent-runtime/store/testing'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import type { Runtime } from '../runtime.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
const ENTRY = `state: approved
source: { kind: service, ref: ledgerly, place: suppliers }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`
const ofItsOwn = (id: string, steps: string, more = ''): Record<string, string> => ({
  [`workflows/${id}.yaml`]: `id: ${id}
title: ${id}
time_zone: Europe/Berlin
case: { key: "\${input.supplierId}", keep: 30d }
triggers: [{ id: start-${id}, kind: manual }]
input: { type: object, properties: { supplierId: { type: string }, days: { type: integer } }, required: [supplierId, days] }
steps:
  - ${steps}
deadline: 1d
${more}
`,
})
const LOOK_FIRST = '{ id: first, title: Look at the supplier, kind: read, read: get-supplier, with: { supplierId: "${input.supplierId}" } }'
const changeWhen = (when: string | null) => `{ id: change, title: Change the days, kind: action, action: change-terms, on_failure: stop${when === null ? '' : `, when: "${when}"`}, with: { supplierId: "\${input.supplierId}", days: "\${input.days}" } }`
/** What the example has beside its refunds here: suppliers, of which Ledgerly tells the version. */
const SUPPLIERS = {
  'ontology/objects/supplier.yaml': `id: supplier
title: Supplier
description: Who sends us invoices.
key: [id]
fields:
  id: { type: string, title: Id of the supplier }
  name: { type: string, title: Name }
  paymentTermsDays: { type: integer, title: Days until an invoice is paid }
  status: { type: string, enum: [active, blocked] }
${ENTRY}`,
  'ontology/reads/get-supplier.yaml': `id: get-supplier
title: Read a supplier
object: supplier
connection: ledgerly
call: { method: GET, path: "/suppliers/{supplierId}" }
input: { type: object, properties: { supplierId: { type: string } }, required: [supplierId] }
output:
  type: object
  properties:
    id: { type: string }
    name: { type: string }
    paymentTermsDays: { type: integer }
    status: { type: string, enum: [active, blocked] }
  required: [id, name, paymentTermsDays, status]
${ENTRY}`,
  'ontology/actions/change-terms.yaml': `id: change-terms
title: Change when a supplier is paid
object: supplier
connection: ledgerly
call: { method: PATCH, path: "/suppliers/{supplierId}", body: { paymentTermsDays: "\${input.days}" } }
input: { type: object, properties: { supplierId: { type: string }, days: { type: integer } }, required: [supplierId, days] }
output: { type: object, properties: { id: { type: string } }, required: [id] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.supplierId}", "\${input.days}"]
key_sent_as: none
check: { read: get-supplier, expect: "\${output.paymentTermsDays} == \${input.days}" }
limit: { max: none, reason: It moves no money. }
approval: { when: never, reason: Purchasing changes it back in Ledgerly. }
depends_on: [paymentTermsDays, status]
${ENTRY}`,
  'policies/suppliers.cedar': ['terms', 'terms-if-active', 'terms-twice', 'look-at-supplier', 'terms-by-others', 'change-it', 'reads-twice', 'reads-on', 'reads-if-active', 'ends-if-blocked', 'asks-first', 'gives-up-looking'].flatMap((workflow) => ['change-terms', 'get-supplier'].map((action) => `permit (principal == Workflow::"${workflow}", action == Action::"${action}", resource);\n`)).join(''),
  'workflows/terms-twice.yaml': `id: terms-twice
title: Change twice when a supplier is paid
time_zone: Europe/Berlin
case: { key: "\${input.supplierId}", keep: 30d }
triggers: [{ id: twice, kind: manual }]
input: { type: object, properties: { supplierId: { type: string }, days: { type: integer } }, required: [supplierId, days] }
steps:
  - { id: supplier, title: Look at the supplier, kind: read, read: get-supplier, with: { supplierId: "\${input.supplierId}" } }
  - { id: first, title: Change the days, kind: action, action: change-terms, when: "\${steps.supplier.output.status} == 'active'", with: { supplierId: "\${input.supplierId}", days: 45 }, on_failure: { steps: [{ id: tell-first, title: Tell purchasing, kind: ask, to: role:finance-head, question: The days were not changed. What happens now?, form: [{ id: note, label: What happens now?, kind: text, required: true, max_length: 1000 }], deadline: 48h, stand_in: role:finance-lead }], then: stop } }
  - { id: sure, title: Ask whether to go on, kind: ask, to: role:finance-head, question: Again?, form: [{ id: note, label: Why?, kind: text, required: true, max_length: 1000 }], deadline: 48h, stand_in: role:finance-lead }
  - { id: second, title: Change the days again, kind: action, action: change-terms, when: "\${steps.supplier.output.status} == 'active'", with: { supplierId: "\${input.supplierId}", days: "\${input.days}" }, on_failure: { steps: [{ id: tell-second, title: Tell purchasing, kind: ask, to: role:finance-head, question: The days were not changed. What happens now?, form: [{ id: note, label: What happens now?, kind: text, required: true, max_length: 1000 }], deadline: 48h, stand_in: role:finance-lead }], then: stop } }
deadline: 1d
`,
  // what was read first decides about the change on another way than through its own "when" and "with"
  ...ofItsOwn('reads-twice', `${LOOK_FIRST}
  - { id: again, title: Look once more, kind: read, read: get-supplier, with: { supplierId: "\${input.supplierId}" } }
  - ${changeWhen("${steps.first.output.status} == 'active' and ${steps.again.output.name} != ''")}`),
  ...ofItsOwn('reads-on', `${LOOK_FIRST}
  - { id: like, title: Look at the one that it names, kind: read, read: get-supplier, with: { supplierId: "\${steps.first.output.name}" } }
  - ${changeWhen('${steps.like.output.paymentTermsDays} > 50')}`),
  ...ofItsOwn('reads-if-active', `${LOOK_FIRST}
  - { id: again, title: Look once more, kind: read, read: get-supplier, when: "\${steps.first.output.status} == 'active'", with: { supplierId: "\${input.supplierId}" } }
  - ${changeWhen('not is_missing(${steps.again.output})')}`),
  ...ofItsOwn('ends-if-blocked', `${LOOK_FIRST}
  - { id: guard, title: Stop when it is blocked, kind: choose, branches: [{ id: blocked, title: Blocked, when: "\${steps.first.output.status} == 'blocked'", steps: [{ id: over, title: Over, kind: end, state: done, result: blocked }] }], otherwise: { steps: [] } }
  - ${changeWhen(null)}`),
  ...ofItsOwn('asks-first', `${LOOK_FIRST}
  - { id: person, title: Ask about it, kind: ask, to: role:finance-head, question: "It is \${steps.first.output.status}. Change it?", form: [{ id: note, label: Why?, kind: text, required: true, max_length: 1000 }], deadline: 48h, stand_in: role:finance-lead }
  - ${changeWhen("${steps.person.output.note} == 'So.'")}`),
  // the step that read has failed, and the others are there for that
  ...ofItsOwn('gives-up-looking', `{ id: look, title: Look until somebody has done it, kind: repeat, max: 1, until: "\${steps.first.output.paymentTermsDays} == \${input.days}", steps: [${LOOK_FIRST}], output: { isDone: true }, on_failure: continue }
  - { id: person, title: Nobody has done it, kind: ask, when: "is_missing(\${steps.look.output.isDone})", to: role:finance-head, question: "Nobody has done it. Shall we?", form: [{ id: note, label: Why?, kind: text, required: true, max_length: 1000 }], deadline: 48h, stand_in: role:finance-lead }
  - ${changeWhen('is_missing(${steps.look.output.isDone})')}`),
  // runs that belong together, two deep in each direction: the one that reads is not the one that writes
  ...ofItsOwn('look-at-supplier', '{ id: supplier, title: Look at the supplier, kind: read, read: get-supplier, with: { supplierId: "${input.supplierId}" } }', 'output: { status: "${steps.supplier.output.status}" }'),
  ...ofItsOwn('look-deeper', '{ id: deeper, title: Look, kind: workflow, workflow: look-at-supplier, with: { supplierId: "${input.supplierId}", days: "${input.days}" } }', 'output: { status: "${steps.deeper.output.status}" }'),
  ...ofItsOwn('terms-by-others', `{ id: look, title: Look, kind: workflow, workflow: look-deeper, with: { supplierId: "\${input.supplierId}", days: "\${input.days}" } }
  - { id: change, title: Change the days, kind: action, action: change-terms, on_failure: stop, when: "\${steps.look.output.status} == 'active'", with: { supplierId: "\${input.supplierId}", days: "\${input.days}" } }`),
  ...ofItsOwn('change-it', '{ id: change, title: Change the days, kind: action, action: change-terms, on_failure: stop, with: { supplierId: "${input.supplierId}", days: "${input.days}" } }'),
  ...ofItsOwn('change-deeper', '{ id: deeper, title: Change, kind: workflow, workflow: change-it, with: { supplierId: "${input.supplierId}", days: "${input.days}" } }'),
  ...ofItsOwn('terms-for-others', `{ id: look, title: Look, kind: workflow, workflow: look-at-supplier, with: { supplierId: "\${input.supplierId}", days: "\${input.days}" } }
  - { id: change, title: Change, kind: workflow, workflow: change-deeper, when: "\${steps.look.output.status} == 'active'", with: { supplierId: "\${input.supplierId}", days: "\${input.days}" } }`),
  'workflows/terms-if-active.yaml': `id: terms-if-active
title: Change when an active supplier is paid
time_zone: Europe/Berlin
case: { key: "\${input.supplierId}", keep: 30d }
triggers: [{ id: if-active, kind: manual }]
input: { type: object, properties: { supplierId: { type: string }, days: { type: integer } }, required: [supplierId, days] }
steps:
  - { id: supplier, title: Look at the supplier, kind: read, read: get-supplier, with: { supplierId: "\${input.supplierId}" } }
  - { id: change, title: Change the days, kind: action, action: change-terms, when: "\${steps.supplier.output.status} == 'active'", with: { supplierId: "\${input.supplierId}", days: "\${input.days}" }, on_failure: { steps: [{ id: tell, title: Tell purchasing, kind: ask, to: role:finance-head, question: The days were not changed. What happens now?, form: [{ id: note, label: What happens now?, kind: text, required: true, max_length: 1000 }], deadline: 48h, stand_in: role:finance-lead }], then: stop } }
deadline: 1d
`,
  'workflows/terms.yaml': `id: terms
title: Change when a supplier is paid
time_zone: Europe/Berlin
case: { key: "\${input.supplierId}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { supplierId: { type: string }, days: { type: integer } }, required: [supplierId, days] }
steps:
  - { id: supplier, title: Look at the supplier, kind: read, read: get-supplier, with: { supplierId: "\${input.supplierId}" } }
  - { id: change, title: Change the days, kind: action, action: change-terms, with: { supplierId: "\${input.supplierId}", days: "\${input.days}" }, on_failure: { steps: [{ id: tell, title: Tell purchasing, kind: ask, to: role:finance-head, question: The days were not changed. What happens now?, form: [{ id: note, label: What happens now?, kind: text, required: true, max_length: 1000 }], deadline: 48h, stand_in: role:finance-lead }], then: stop } }
deadline: 1d
`,
}

/** The example has an agent, so its release needs a model. Nothing here asks it. */
const MODELS = `models:
  connections:
    unused: { kind: anthropic, address: "https://models.example.com", key: { env: MODEL_KEY } }
  areas:
    finance:
      main: { connection: unused, model: made-up, prices: { input: "3.00", output: "15.00" } }
`

interface Supplier { id: string; name: string; paymentTermsDays: number; status: string }
interface Refund { id: string; invoiceId: string; amount: string; status: string }

let business: FakeBusiness
let door: ReturnType<typeof Bun.serve>
let t: TestInstallation
let runtime: Runtime
let program: Program
let lead: TestCaller & { id: string }
let head: TestCaller
let operator: TestCaller
const scopes = {} as Record<'refund' | 'terms', RunScope>
/** The calls of the program, in their order. */
const calls: { method: string; path: string }[] = []
/** What happens when the write of the program is at the door: the last moment before Ledgerly gets it. */
let beforeWrite: (() => Promise<unknown>) | null = null
/** What happens when a read is at the door, by how many there have been. */
let beforeRead: ((time: number) => Promise<unknown>) | null = null
/** The status that a read gets in place of the answer of Ledgerly. */
let readsGet: number | null = null

beforeAll(async () => {
  ;[business, t] = await Promise.all([startFakeBusiness({ port: 0 }), createInstallation()])
  door = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      calls.push({ method: request.method, path: pathname })
      if (request.method === 'GET' && readsGet) return Response.json({ error: { message: 'No.' } }, { status: readsGet })
      if (request.method === 'GET') await beforeRead?.(calls.filter(({ method }) => method === 'GET').length)
      const body = request.method === 'GET' ? null : await request.arrayBuffer()
      if (request.method !== 'GET') {
        await beforeWrite?.()
        beforeWrite = null
      }
      const headers = new Headers(request.headers)
      headers.delete('host')
      const answer = await fetch(`${business.urls.ledgerly}${pathname}${search}`, { method: request.method, headers, body })
      return new Response(await answer.arrayBuffer(), { status: answer.status, headers: [...answer.headers] })
    },
  })
  const settings = t.settings((text) => text.replace('  sales:\n', `    connections:\n      ledgerly: { kind: http, settings: { url: "http://127.0.0.1:${door.port}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY } }\n  sales:\n`) + MODELS)
  program = await t.start({ env: { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk, MODEL_KEY: 'none' } }, settings)
  runtime = program.runtime
  lead = await addPerson(program, 'lead', { finance: ['finance-lead'] })
  head = await addPerson(program, 'head', { finance: ['finance-head'] })
  operator = await addPerson(program, 'otto', { finance: ['operator'] })
  const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
  const releaseId = await installedRelease(program, { files, add: SUPPLIERS, change: { 'ontology/actions/book-refund.yaml': ['max: "5000.00"', 'max: "900000.00"'] } })
  for (const workflow of ['refund', 'terms'] as const) {
    const runId = await addTestRun(runtime.store, 'finance', { releaseId, workflow })
    const [run] = (await t.owner`select r.case_id as "caseId", l.digest as "releaseDigest" from runs r join releases l on l.id = r.release_id and l.area_id = r.area_id where r.id = ${runId}`) as [Pick<RunScope, 'caseId' | 'releaseDigest'>]
    scopes[workflow] = { areaId: 'finance', runId, ...run }
  }
  await openConnections(runtime.store, 'finance', (await runtime.releases.load('finance', scopes.refund.releaseDigest))!)
  const active = await runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: operator.id }, reason: 'For a test' })
  if (active.kind === 'refused') throw new Error(active.message)
})
afterAll(async () => {
  await t.drop()
  await door.stop(true)
  await business.stop()
})

/** Another person in Ledgerly, who does not come through the door. */
async function byHand<T>(method: 'POST' | 'PATCH', path: string, body: object): Promise<T> {
  const answer = await fetch(`${business.urls.ledgerly}${path}`, { method, headers: { 'content-type': 'application/json', 'x-api-key': DEV_LEDGERLY.apiKeys.clerk, 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(await answer.text())
  return (await answer.json()) as T
}
const state = () => (business.state() as unknown as { ledgerly: { suppliers: Supplier[]; refunds: Refund[] } }).ledgerly
let count = 0
const act = (workflow: 'refund' | 'terms', tool: ToolRef, input: JsonObject, rest: { requestKey?: string; approvalId?: string; observationIds?: string[] } = {}): Promise<ActionResult> =>
  runtime.gateway.act({ scope: scopes[workflow], requestKey: `call-${count++}`, tool, input, agentId: null, forPerson: null, observationIds: [], ...rest })
async function seen(result: Promise<ActionResult>): Promise<string> {
  const one = await result
  if (one.kind !== 'done') throw new Error(JSON.stringify(one))
  return one.receipt
}

/** One second read for a write, and the write once. After one that was done, the check of the action looks at it (GTW-3). */
const callsOf = (path: string, sent: { write: (typeof calls)[number]; looks: boolean } | null): typeof calls => [{ method: 'GET', path }, ...(sent === null ? [] : [sent.write, ...(sent.looks ? [{ method: 'GET', path }] : [])])]

/** Between the read and the write: before the Runtime looks a second time, or after that and before Ledgerly gets the write. */
type When = 'before the second read' | 'after the second read'
interface Overlap {
  /** `refused`: what counts has changed. `done`: nothing has that counts. */
  end: 'refused' | 'done'
  when: When
  /** What the other person does. */
  change(id: string): Promise<unknown>
  /** What the refusal says about it. */
  names?: string
  /** The rest of the record after the write, in place of what it was. */
  leaves?: Partial<Supplier>
}
const supplier = (id: string, body: Partial<Supplier>) => byHand('PATCH', `/suppliers/${id}`, body)

/** With the version of the record: nothing can come between the second read and the write. */
const ON_SUPPLIERS: Record<string, Overlap> = {
  'somebody changes the same field': { end: 'refused', when: 'before the second read', change: (id) => supplier(id, { paymentTermsDays: 14 }), names: 'paymentTermsDays', leaves: { paymentTermsDays: 14 } },
  'somebody changes another field that counts': { end: 'refused', when: 'before the second read', change: (id) => supplier(id, { status: 'blocked' }), names: 'status', leaves: { status: 'blocked' } },
  'somebody changes a field that does not count': { end: 'done', when: 'before the second read', change: (id) => supplier(id, { name: 'New name' }), leaves: { name: 'New name' } },
  'somebody changes it and changes it back': { end: 'done', when: 'before the second read', change: async (id) => (await supplier(id, { status: 'blocked' }), supplier(id, { status: 'active' })) },
  'somebody changes the same field in the last moment': { end: 'refused', when: 'after the second read', change: (id) => supplier(id, { paymentTermsDays: 14 }), names: 'HTTP 412', leaves: { paymentTermsDays: 14 } },
  'somebody changes another field that counts in the last moment': { end: 'refused', when: 'after the second read', change: (id) => supplier(id, { status: 'blocked' }), names: 'HTTP 412', leaves: { status: 'blocked' } },
}
/** Ledgerly tells no version of an invoice, so these all come before the second read. */
const ON_INVOICES: Record<string, Overlap> = {
  'somebody pays a part back while the lead decides': { end: 'refused', when: 'before the second read', change: (invoiceId) => byHand('POST', '/refunds', { invoiceId, amount: '5.00', currency: 'EUR', reason: 'other' }), names: 'refunded' },
  'somebody pays all of it back while the lead decides': { end: 'refused', when: 'before the second read', change: (invoiceId) => byHand('POST', '/refunds', { invoiceId, amount: '900.00', currency: 'EUR', reason: 'other' }), names: 'refunded' },
  'somebody pays a part back and takes it back while the lead decides': {
    end: 'done',
    when: 'before the second read',
    change: async (invoiceId) => byHand('POST', `/refunds/${(await byHand<Refund>('POST', '/refunds', { invoiceId, amount: '5.00', currency: 'EUR', reason: 'other' })).id}/cancel`, {}),
  },
  'somebody pays another invoice of the same customer back': {
    end: 'done',
    when: 'before the second read',
    change: async () => byHand('POST', '/refunds', { invoiceId: (await invoice()).id, amount: '5.00', currency: 'EUR', reason: 'other' }),
  },
}
const invoice = () => byHand<{ id: string }>('POST', '/invoices', { customerId: 'cus-1001', total: '900.00', currency: 'EUR', status: 'paid' })
const names = [...Object.keys(ON_SUPPLIERS), ...Object.keys(ON_INVOICES)]
const TIMES = 100 / names.length

let done = 0
let wrong = 0
describe('100 planned overlaps', () => {
  test.each(Object.entries(ON_SUPPLIERS))(`a supplier, ${TIMES} times: %s`, async (_, { end, when, change, names, leaves = {} }) => {
    for (let time = 0; time < TIMES; time++) {
      const made = await byHand<Supplier>('POST', '/suppliers', { name: 'Beispiel GmbH', iban: 'DE89370400440532013000', email: 'supplier@example.test' })
      const { id: supplierId } = made
      const look = () => seen(act('terms', { kind: 'read', id: 'get-supplier' }, { supplierId }))
      const receipt = await look()
      if (when === 'before the second read') await change(supplierId)
      else beforeWrite = () => change(supplierId)

      calls.length = 0
      const book = (observationIds: string[]) => act('terms', { kind: 'action', id: 'change-terms' }, { supplierId, days: 60 }, { observationIds })
      const result = await book([receipt])
      const [now] = state().suppliers.filter(({ id }) => id === supplierId)
      const expected = { id: supplierId, name: made.name, status: made.status, ...leaves, paymentTermsDays: end === 'done' ? 60 : (leaves.paymentTermsDays ?? made.paymentTermsDays) }
      if (!Bun.deepEquals({ ...now, ...expected }, now)) wrong++
      expect(now).toMatchObject(expected)
      if (end === 'done') expect(result).toMatchObject({ kind: 'done', output: { id: supplierId } })
      // in the last moment it is the system that refuses, and its words are marked as such
      else expect(result).toEqual({ kind: 'refused', code: 'data_changed', message: expect.stringContaining(names!), changed: [receipt], ...(when === 'after the second read' && { said: { by: 'system', words: expect.stringContaining(names!) } }) })
      const path = `/suppliers/${supplierId}`
      expect(calls).toEqual(callsOf(path, end === 'done' || when === 'after the second read' ? { write: { method: 'PATCH', path }, looks: end === 'done' } : null))

      // whoever reads again can decide again, and is not held up by the version of before
      if (end === 'refused') {
        expect(await book([await look()])).toMatchObject({ kind: 'done' })
        expect(state().suppliers.find(({ id }) => id === supplierId)).toMatchObject({ ...expected, paymentTermsDays: 60 })
      }
      done++
    }
  }, 60_000)

  test.each(Object.entries(ON_INVOICES))(`an invoice with an approval, ${TIMES} times: %s`, async (_, { end, change, names }) => {
    for (let time = 0; time < TIMES; time++) {
      const { id: invoiceId } = await invoice()
      const receipt = await seen(act('refund', { kind: 'read', id: 'get-invoice' }, { invoiceId }))
      const input = { invoiceId, amount: '600.00', reason: 'late' }
      const requestKey = `book-${invoiceId}`
      const book = (approvalId?: string) => act('refund', { kind: 'action', id: 'book-refund' }, input, { requestKey, observationIds: [receipt], ...(approvalId === undefined ? {} : { approvalId }) })
      const waiting = await book()
      if (waiting.kind !== 'waiting') throw new Error(JSON.stringify(waiting))
      await change(invoiceId)
      expect((await runtime.approvals.decide({ areaId: 'finance', approvalId: waiting.approvalId, person: lead.id, answer: 'yes', reason: null })).kind).toBe('taken')

      calls.length = 0
      const result = await book(waiting.approvalId)
      const ours = state().refunds.filter((refund) => refund.invoiceId === invoiceId && refund.amount === '600.00')
      if (ours.length !== (end === 'done' ? 1 : 0)) wrong++
      expect(ours).toHaveLength(end === 'done' ? 1 : 0)
      if (end === 'done') expect(result).toMatchObject({ kind: 'done' })
      else expect(result).toEqual({ kind: 'refused', code: 'data_changed', message: `This has changed since it was read: ${invoiceId} ${names}. Read it again and decide again.`, changed: [receipt] })
      expect(calls).toEqual(callsOf(`/invoices/${invoiceId}`, end === 'done' ? { write: { method: 'POST', path: '/refunds' }, looks: true } : null))
      done++
    }
  }, 60_000)

  test('all 100 were there, and none was written wrong', () => {
    expect({ done, wrong }).toEqual({ done: 100, wrong: 0 })
  })
})

describe('an approval says what is different now in the system, before anybody decides', () => {
  /** A refund that waits for the lead, and rests on the invoice as it was read. */
  async function waits(): Promise<{ id: string; invoiceId: string; receipt: string }> {
    const { id: invoiceId } = await invoice()
    const receipt = await seen(act('refund', { kind: 'read', id: 'get-invoice' }, { invoiceId }))
    const waiting = await act('refund', { kind: 'action', id: 'book-refund' }, { invoiceId, amount: '600.00', reason: 'late' }, { requestKey: `book-${invoiceId}`, observationIds: [receipt] })
    if (waiting.kind !== 'waiting') throw new Error(JSON.stringify(waiting))
    calls.length = 0
    return { id: waiting.approvalId, invoiceId, receipt }
  }
  const now = (id: string, caller: TestCaller = lead) => call(program, caller, 'GET', `/api/v1/areas/finance/approvals/${id}/now`)
  const at = expect.any(String)

  test('nothing is, and ten people who look at the same time are one question to the system', async () => {
    const { id, invoiceId } = await waits()
    const answers = await Promise.all(Array.from({ length: 10 }, () => now(id)))
    for (const { status, body } of answers) expect({ status, body }).toEqual({ status: 200, body: { kind: 'same', why: null, at, changes: [], isCut: false, answered: [] } })
    expect(calls).toEqual([{ method: 'GET', path: `/invoices/${invoiceId}` }])
  })

  test('somebody paid a part back: which field, what it was and what it is. The data of the request stays as it was, also after the end', async () => {
    const { id, invoiceId, receipt } = await waits()
    await byHand('POST', '/refunds', { invoiceId, amount: '5.00', currency: 'EUR', reason: 'other' })
    expect((await now(id)).body).toEqual({ kind: 'changed', why: null, at, isCut: false, answered: [], changes: [{ receipt, record: invoiceId, field: 'refunded', isGone: false, values: 'shown', before: '0.00', now: '5.00' }] })
    const asItWas = async () => (await call(program, lead, 'GET', `/api/v1/areas/finance/approvals/${id}`)).body.seen
    expect(await asItWas()).toMatchObject([{ receipt, values: 'shown', data: { refunded: '0.00' } }])
    expect((await runtime.approvals.decide({ areaId: 'finance', approvalId: id, person: lead.id, answer: 'no', reason: 'It was paid.' })).kind).toBe('taken')
    // decided: nobody asks the system any more, and what they decided on is there as it was
    expect((await now(id)).status).toBe(409)
    expect(await asItWas()).toMatchObject([{ receipt, values: 'shown', data: { refunded: '0.00' } }])
  })

  test('the system does not answer, or says no to the read', async () => {
    const [away, gone] = [await waits(), await waits()]
    readsGet = 503
    expect((await now(away.id)).body).toEqual({ kind: 'cannot_tell', why: 'unavailable', at, changes: [], isCut: false, answered: null })
    readsGet = 404
    expect((await now(gone.id)).body).toEqual({ kind: 'changed', why: null, at, isCut: false, answered: [], changes: [{ receipt: gone.receipt, record: gone.invoiceId, field: null, isGone: true, values: 'shown' }] })
    readsGet = null
  })

  test('a stop of the system holds the question back too', async () => {
    const { id } = await waits()
    const { body } = await call(program, operator, 'POST', '/api/v1/areas/finance/stops', { covers: 'connection', id: 'ledgerly', form: 'pause', reason: 'Odd amounts.' })
    expect((await now(id)).body).toEqual({ kind: 'cannot_tell', why: 'stopped', at, changes: [], isCut: false, answered: null })
    expect(calls).toEqual([])
    expect((await call(program, operator, 'DELETE', `/api/v1/areas/finance/stops/${body.stop.stopId}`, { reason: 'They are right.' })).status).toBeLessThan(300)
  })

  test('who has nothing to do with it is not told that it exists', async () => {
    const { id } = await waits()
    const other = await addPerson(program, 'Bea', { finance: ['approver'] })
    expect([(await now(id, other)).status, (await now('nothing')).status, (await now(id, operator)).status]).toEqual([404, 404, 200])
    expect(calls).toHaveLength(1)
  })
})

test('it was deleted, or the right to read it was taken away: nothing is written', async () => {
  const { id: supplierId } = await byHand<Supplier>('POST', '/suppliers', { name: 'Beispiel GmbH', iban: 'DE89370400440532013000', email: 'supplier@example.test' })
  const receipt = await seen(act('terms', { kind: 'read', id: 'get-supplier' }, { supplierId }))
  for (const status of [404, 403]) {
    readsGet = status
    calls.length = 0
    const result = await act('terms', { kind: 'action', id: 'change-terms' }, { supplierId, days: 60 }, { observationIds: [receipt] })
    readsGet = null
    expect(result).toEqual({ kind: 'refused', code: 'data_changed', message: `This is not there any more, or cannot be read any more: ${supplierId}. Read it again and decide again.`, changed: [receipt] })
    expect(calls.map(({ method }) => method)).toEqual(['GET'])
  }
  expect(state().suppliers.find(({ id }) => id === supplierId)).toMatchObject({ paymentTermsDays: 30 })
})

describe('a whole run that meets an overlap goes back to the step that read', () => {
  const api = (caller: TestCaller, method: 'GET' | 'POST', path: string, body?: object) => call(program, caller, method, `/api/v1/areas/finance${path}`, body)
  const newSupplier = () => byHand<Supplier>('POST', '/suppliers', { name: 'Beispiel GmbH', iban: 'DE89370400440532013000', email: 'supplier@example.test' })
  async function start(supplierId: string, workflow = 'terms-if-active'): Promise<string> {
    calls.length = 0
    const { status, body } = await api(operator, 'POST', `/workflows/${workflow}/runs`, { input: { supplierId, days: 60 } })
    if (status !== 201) throw new Error(JSON.stringify(body))
    return body.runId
  }
  const stateOf = async (runId: string): Promise<string> => (await api(operator, 'GET', `/runs/${runId}`)).body.state
  const comesTo = (runId: string, wanted: string) => until(`${runId} is ${wanted}`, async () => (await stateOf(runId)) === wanted)
  type Shown = { event: { type: string; step?: string; result?: string; problem?: { code: string; message: string } | null } }
  const eventsOf = async (runId: string): Promise<Array<Shown['event']>> => ((await api(operator, 'GET', `/runs/${runId}/events?limit=500`)).body.events as Shown[]).map(({ event }) => event)
  const endsOf = async (runId: string) => (await eventsOf(runId)).filter(({ type }) => type === 'step.finished').map(({ step, result, problem }) => `${step} ${result}${problem ? ` ${problem.code}` : ''}`)
  const recordIsWhole = async (runId: string) => expect((await api(operator, 'GET', `/runs/${runId}/check`)).body).toMatchObject({ problem: null })
  /** Gives what was asked. */
  async function headAnswers(title: string): Promise<string> {
    const open = async () => ((await api(head, 'GET', '/inbox')).body.entries as Array<{ id: string; kind: string; title: string }>).filter((entry) => entry.kind === 'question' && entry.title === title)
    await until(`the question "${title}"`, async () => (await open()).length > 0)
    const { id } = (await open())[0]!
    const { text } = (await api(head, 'GET', `/questions/${id}`)).body
    expect((await api(head, 'POST', `/questions/${id}/answer`, { answer: { note: 'So.' } })).body).toMatchObject({ outcome: 'taken' })
    return text
  }
  afterEach(() => {
    beforeRead = beforeWrite = null
  })

  test('somebody changes the days before the second read, or in the last moment: it reads again and writes', async () => {
    for (const moment of ['second read', 'last moment'] as const) {
      const { id } = await newSupplier()
      const change = () => supplier(id, { paymentTermsDays: 14 })
      if (moment === 'last moment') beforeWrite = change
      else beforeRead = async (time) => time === 2 && change()
      const runId = await start(id)
      await comesTo(runId, 'done')
      expect({ moment, ends: await endsOf(runId) }).toEqual({ moment, ends: ['supplier done', 'change canceled data_changed', 'supplier/back-1 done', 'change/back-1 done'] })
      expect(state().suppliers.find((one) => one.id === id)).toMatchObject({ paymentTermsDays: 60 })
      await recordIsWhole(runId)
      beforeRead = null
    }
  })

  /** The runs that a run started, and those that they started. */
  const insideOf = async (runId: string): Promise<string[]> => {
    const inside = ((await t.owner`select id from runs where parent_run_id = ${runId} order by created_at, id`) as Array<{ id: string }>).map(({ id }) => id)
    return (await Promise.all(inside.map(async (id) => [id, ...(await insideOf(id))]))).flat()
  }

  test('a run of its own has read it, two runs deep: it is looked at again before the write, and these runs are done once more', async () => {
    const { id } = await newSupplier()
    beforeRead = async (time) => time === 2 && supplier(id, { paymentTermsDays: 14 })
    const runId = await start(id, 'terms-by-others')
    await comesTo(runId, 'done')
    expect(await endsOf(runId)).toEqual(['look done', 'change canceled data_changed', 'look/back-1 done', 'change/back-1 done'])
    expect(calls.map(({ method }) => method)).toEqual(['GET', 'GET', 'GET', 'GET', 'PATCH', 'GET'])
    expect(state().suppliers.find((one) => one.id === id)).toMatchObject({ paymentTermsDays: 60 })
    const inside = await insideOf(runId)
    expect(inside).toHaveLength(4)
    for (const one of [runId, ...inside]) await recordIsWhole(one)
  })

  test('the run that acts stands two runs deep, and was started for something that has changed since: nothing is written, and the record says why', async () => {
    const { id } = await newSupplier()
    beforeRead = async (time) => time === 2 && supplier(id, { status: 'blocked' })
    const runId = await start(id, 'terms-for-others')
    await comesTo(runId, 'failed')
    expect(await endsOf(runId)).toEqual(['look done', 'change failed run_failed'])
    expect(calls.map(({ method }) => method)).toEqual(['GET', 'GET'])
    expect(state().suppliers.find((one) => one.id === id)).toMatchObject({ paymentTermsDays: 30 })
    const inside = await insideOf(runId)
    expect(await Promise.all(inside.map(endsOf))).toEqual([['supplier done'], ['deeper failed run_failed'], ['change failed data_changed']])
    for (const one of [runId, ...inside]) await recordIsWhole(one)
  })

  test('somebody blocks the supplier: with what is there now the run decides otherwise, and writes nothing', async () => {
    const { id } = await newSupplier()
    beforeRead = async (time) => time === 2 && supplier(id, { status: 'blocked' })
    const runId = await start(id)
    await comesTo(runId, 'done')
    expect(await endsOf(runId)).toEqual(['supplier done', 'change canceled data_changed', 'supplier/back-1 done', 'change/back-1 skipped'])
    expect(calls.map(({ method }) => method)).toEqual(['GET', 'GET', 'GET'])
    expect(state().suppliers.find((one) => one.id === id)).toMatchObject({ paymentTermsDays: 30, status: 'blocked' })
  })

  test('somebody blocks the supplier, and only the first of several steps has seen that it was not blocked: nothing is written because of that', async () => {
    /** Before which read it is blocked. */
    const cases: Array<[workflow: string, time: number, ends: string[], reads: number]> = [
      ['reads-twice', 2, ['first done', 'again done', 'change canceled data_changed', 'first/back-1 done', 'change/back-1 skipped'], 4],
      ['reads-if-active', 2, ['first done', 'again done', 'change canceled data_changed', 'first/back-1 done', 'again/back-1 skipped', 'change/back-1 skipped'], 4],
      ['ends-if-blocked', 2, ['first done', 'guard done', 'change canceled data_changed', 'first/back-1 done', 'over done', 'guard/back-1 done'], 3],
    ]
    for (const [workflow, blockedBefore, ends, reads] of cases) {
      const { id } = await newSupplier()
      beforeRead = async (time) => time === blockedBefore && supplier(id, { status: 'blocked' })
      const runId = await start(id, workflow)
      await comesTo(runId, 'done')
      expect({ workflow, ends: await endsOf(runId) }).toEqual({ workflow, ends })
      // the same question of two steps is one question before the write
      expect(calls.map(({ method }) => method)).toEqual(Array(reads).fill('GET'))
      expect(state().suppliers.find((one) => one.id === id)).toMatchObject({ paymentTermsDays: 30, status: 'blocked' })
      await recordIsWhole(runId)
    }
  })

  test('the supplier names another one by then, and the change was decided by what that one says', async () => {
    const [slow, quick, asks] = [await newSupplier(), await newSupplier(), await newSupplier()]
    await supplier(slow.id, { paymentTermsDays: 90 })
    await supplier(asks.id, { name: slow.id })
    beforeRead = async (time) => time === 3 && supplier(asks.id, { name: quick.id, paymentTermsDays: 31 })
    const runId = await start(asks.id, 'reads-on')
    await comesTo(runId, 'done')
    expect(await endsOf(runId)).toEqual(['first done', 'like done', 'change canceled data_changed', 'first/back-1 done', 'like/back-1 done', 'change/back-1 skipped'])
    expect(state().suppliers.find((one) => one.id === asks.id)).toMatchObject({ paymentTermsDays: 31 })
  })

  test('a person said yes to something that has changed since: that person is asked again, with what is there now', async () => {
    const { id } = await newSupplier()
    const runId = await start(id, 'asks-first')
    await comesTo(runId, 'waiting')
    await supplier(id, { status: 'blocked' })
    expect(await headAnswers('Ask about it')).toBe('It is active. Change it?')
    await until('the second question', async () => (await endsOf(runId)).includes('first/back-1 done') && (await stateOf(runId)) === 'waiting')
    expect(calls.map(({ method }) => method)).toEqual(['GET', 'GET', 'GET'])
    expect(await headAnswers('Ask about it')).toBe('It is blocked. Change it?')
    await comesTo(runId, 'done')
    expect(await endsOf(runId)).toEqual(['first done', 'person done', 'change canceled data_changed', 'first/back-1 done', 'person/back-1 done', 'change/back-1 done'])
    expect(state().suppliers.find((one) => one.id === id)).toMatchObject({ paymentTermsDays: 60 })
    await recordIsWhole(runId)
  })

  test('a loop had looked and given up, and while a person thinks about that, somebody does it: the loop looks again, nobody is asked twice, and nothing is written', async () => {
    const { id } = await newSupplier()
    beforeRead = async (time) => time === 2 && supplier(id, { paymentTermsDays: 60, status: 'blocked' })
    const runId = await start(id, 'gives-up-looking')
    await headAnswers('Nobody has done it')
    await comesTo(runId, 'done')
    expect(await endsOf(runId)).toEqual([
      'first/1 done', 'look failed max_reached', 'person done', 'change canceled data_changed',
      'first/1/back-1 done', 'look/back-1 done', 'person/back-1 skipped', 'change/back-1 skipped',
    ])
    expect(calls.map(({ method }) => method)).toEqual(['GET', 'GET', 'GET'])
    expect(state().suppliers.find((one) => one.id === id)).toMatchObject({ paymentTermsDays: 60, status: 'blocked' })
    await recordIsWhole(runId)
  })

  test('it changes each time: after two times a person is asked, nothing is written, and an operator lets the run read again', async () => {
    const { id } = await newSupplier()
    // the second read of each time
    beforeRead = async (time) => time % 2 === 0 && supplier(id, { paymentTermsDays: 100 + time })
    const runId = await start(id)
    await comesTo(runId, 'waiting')
    const went = ['supplier done', 'change canceled data_changed', 'supplier/back-1 done', 'change/back-1 canceled data_changed', 'supplier/back-2 done', 'change/back-2 failed data_changed']
    expect(await endsOf(runId)).toEqual(went)
    expect(calls.map(({ method }) => method)).toEqual(Array(6).fill('GET'))
    await headAnswers('Tell purchasing')
    await comesTo(runId, 'failed')
    expect((await api(operator, 'GET', `/runs/${runId}`)).body.error).toEqual({ code: 'data_changed', step: 'change/back-2' })
    expect((await eventsOf(runId)).find(({ type, step }) => type === 'step.finished' && step === 'change/back-2')!.problem!.message).toBe(`This has changed since it was read: ${id} paymentTermsDays. Read it again and decide again. The run has read it again 2 times already.`)

    beforeRead = null
    expect((await api(operator, 'POST', `/runs/${runId}/retry-step`, { step: 'change/back-2', reason: 'Nobody touches it now' })).status).toBe(204)
    await comesTo(runId, 'done')
    expect((await endsOf(runId)).slice(went.length)).toEqual(['tell done', 'change/back-2 canceled data_changed', 'supplier/back-3 done', 'change/back-3 done'])
    expect(state().suppliers.find((one) => one.id === id)).toMatchObject({ paymentTermsDays: 60 })
    await recordIsWhole(runId)
  })

  test('the run has changed the record itself: it does not go back over that alone, and with the yes of an operator it does the first change once', async () => {
    const { id } = await newSupplier()
    const runId = await start(id, 'terms-twice')
    await headAnswers('Ask whether to go on')
    await headAnswers('Tell purchasing')
    await comesTo(runId, 'failed')
    const went = ['supplier done', 'first done', 'sure done', 'second failed data_changed', 'tell-second done']
    expect(await endsOf(runId)).toEqual(went)
    expect(state().suppliers.find((one) => one.id === id)).toMatchObject({ paymentTermsDays: 45 })
    expect((await api(operator, 'POST', `/runs/${runId}/retry-step`, { step: 'second', reason: 'That was us' })).status).toBe(204)
    await comesTo(runId, 'done')
    // "first" and the answer of the person stay what they were
    expect((await endsOf(runId)).slice(went.length)).toEqual(['second canceled data_changed', 'supplier/back-1 done', 'second/back-1 done'])
    expect(state().suppliers.find((one) => one.id === id)).toMatchObject({ paymentTermsDays: 60 })
    expect(calls.filter(({ method }) => method === 'PATCH')).toHaveLength(2)
    await recordIsWhole(runId)
  })
})
