/**
 * 100 planned overlaps: somebody else changes a record in Ledgerly between the moment when the Runtime read it and the moment when it writes.
 * The program, its gateway, the observations and the connector are the real ones, and Ledgerly answers over HTTP. A door in front of it counts
 * the calls and lets the other person in at the planned moment.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActionResult, JsonObject, RunScope, ToolRef } from '@nexgile/agent-runtime/contracts'
import { addTestRun, openConnections } from '@nexgile/agent-runtime/store/testing'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { Runtime } from '../runtime.ts'
import { addPerson } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
const ENTRY = `state: approved
source: { kind: service, ref: ledgerly, place: suppliers }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`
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
  'policies/suppliers.cedar': `permit (principal == Workflow::"terms", action == Action::"change-terms", resource);
permit (principal == Workflow::"terms", action == Action::"get-supplier", resource);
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

interface Supplier { id: string; name: string; paymentTermsDays: number; status: string }
interface Refund { id: string; invoiceId: string; amount: string; status: string }

let business: FakeBusiness
let door: ReturnType<typeof Bun.serve>
let t: TestInstallation
let runtime: Runtime
let lead: string
const scopes = {} as Record<'refund' | 'terms', RunScope>
/** The calls of the program, in their order. */
const calls: { method: string; path: string }[] = []
/** What happens when the write of the program is at the door: the last moment before Ledgerly gets it. */
let beforeWrite: (() => Promise<unknown>) | null = null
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
  const settings = t.settings((text) => text.replace('  sales:\n', `    connections:\n      ledgerly: { kind: http, settings: { url: "http://127.0.0.1:${door.port}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY } }\n  sales:\n`))
  const program = await t.start({ parts: ({ actions }) => [actions], env: { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk } }, settings)
  runtime = program.runtime
  lead = (await addPerson(program, 'lead', { finance: ['finance-lead'] })).id
  const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
  const releaseId = await installedRelease(program, { files, add: SUPPLIERS, change: { 'ontology/actions/book-refund.yaml': ['max: "5000.00"', 'max: "900000.00"'] } })
  for (const workflow of ['refund', 'terms'] as const) {
    const runId = await addTestRun(runtime.store, 'finance', { releaseId, workflow })
    const [run] = (await t.owner`select r.case_id as "caseId", l.digest as "releaseDigest" from runs r join releases l on l.id = r.release_id and l.area_id = r.area_id where r.id = ${runId}`) as [Pick<RunScope, 'caseId' | 'releaseDigest'>]
    scopes[workflow] = { areaId: 'finance', runId, ...run }
  }
  await openConnections(runtime.store, 'finance', (await runtime.releases.load('finance', scopes.refund.releaseDigest))!)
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
      else expect(result).toEqual({ kind: 'refused', code: 'data_changed', message: expect.stringContaining(names!), changed: [receipt] })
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
      expect((await runtime.approvals.decide({ areaId: 'finance', approvalId: waiting.approvalId, person: lead, answer: 'yes', reason: null })).kind).toBe('taken')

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
