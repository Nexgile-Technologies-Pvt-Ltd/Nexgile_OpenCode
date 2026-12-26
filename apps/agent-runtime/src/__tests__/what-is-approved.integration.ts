/**
 * What an approver has on the page is what the system gets, sign for sign (#1612). The program, its gateway, its ledger and the connector are
 * the real ones, the page is asked for over HTTP, and the system keeps each body as it came in.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { openRun } from './inbox-things.ts'
import { installedRelease } from './installed-release.ts'
import { scopeOf } from './recorded-run.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { LEDGERLY_ENV, withLedgerly } from './undo-things.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')

const PAY = `id: pay-invoice
title: Pay an invoice
object: invoice
connection: ledgerly
call:
  method: POST
  path: /payments
  body: { invoiceId: "\${input.invoiceId}", amount: "\${input.amount}", weight: "\${input.weight}", at: "\${input.at}", from: "\${input.from}", to: "\${input.to}", note: "\${input.note}", tags: "\${input.tags}", lines: "\${input.lines}" }
input:
  type: object
  properties:
    invoiceId: { type: string, title: Invoice, minLength: 1, maxLength: 80 }
    amount: { type: string, format: decimal, currency: EUR }
    weight: { type: string, format: decimal, title: Weight }
    at: { type: string, format: date-time }
    from: { type: string, title: Account }
    to: { type: string, title: Account }
    note: { type: string }
    tags: { type: array, items: { type: string } }
    lines: { type: array, items: { type: object, properties: { price: { type: string, format: decimal, currency_field: in }, in: { type: string }, text: { type: string } }, required: [price, in, text] } }
  required: [invoiceId, amount, weight, at, from, to, tags, lines]
output: { type: object, properties: { id: { type: string } }, required: [id] }
effect: final
undo: null
key: ["\${input.invoiceId}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-invoice, expect: "\${output.status} == 'paid'" }
limit: { max: none, reason: Only a test. }
approval: { when: "\${input.amount} > 500", by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }
state: approved
source: { kind: service, ref: ledgerly, place: payments }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`

/** It names the action. The test asks for it as a step of this workflow does. */
const WORKFLOW = `id: refund
title: Pay an invoice
time_zone: Europe/Berlin
case: { key: "\${run.id}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { invoiceId: { type: string } }, required: [invoiceId] }
steps:
  - id: pay
    title: Pay
    kind: action
    action: pay-invoice
    with: { invoiceId: "\${input.invoiceId}", amount: "501", weight: "1", at: "2026-12-25T23:30:00Z", from: a, to: b, tags: [], lines: [] }
    on_failure: stop
deadline: 1d
`

const got: JsonObject[] = []
const system = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    if (request.method === 'POST') {
      got.push((await request.json()) as JsonObject)
      return Response.json({ id: `pay-${got.length}` })
    }
    return Response.json({ id: 'any', customerId: 'cus-1', total: '1.00', currency: 'EUR', status: 'paid', refunded: '0.00' })
  },
})

let t: TestInstallation
let program: Program
let lead: TestCaller
let scope: Awaited<ReturnType<typeof scopeOf>>

beforeAll(async () => {
  t = await createInstallation()
  program = await t.start({ env: LEDGERLY_ENV }, t.settings((text) => withLedgerly(text, { urls: { ledgerly: `http://127.0.0.1:${system.port}` } } as Parameters<typeof withLedgerly>[1])))
  lead = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  const files = new Map(['agent-package.yaml', 'connections.yaml', 'ontology/objects/invoice.yaml', 'ontology/reads/get-invoice.yaml'].map((path) => [path, new Uint8Array(readFileSync(join(EXAMPLE, path)))]))
  const id = await installedRelease(program, { files, add: { 'ontology/actions/pay-invoice.yaml': PAY, 'workflows/refund.yaml': WORKFLOW, 'policies/pay.cedar': 'permit (principal == Workflow::"refund", action == Action::"pay-invoice", resource);\n' } })
  scope = await scopeOf(program, await openRun(program, { release: { id, package: 'refund' } }))
  await openConnections(program.runtime.store, 'finance', (await program.runtime.releases.load('finance', scope.releaseDigest))!)
}, 60_000)
afterAll(async () => {
  await t.drop()
  await system.stop(true)
})

const ODD = ['x', 'x ', ' x', 'x\n', '\tx', '', 'null', '1.250', 'a, b', 'x\u200by', 'x\u202ey', 'x\u3164', 'p\u0430ypal.com', '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645', '👨\u200d👩\u200d👧', 'e\u0301', '\u00e9', 'a\u00a0b', '"x"', '\\n', '${input.to}', '<b>x</b>', '\u2028']
const input = (one: number, invoiceId: string): JsonObject => {
  const odd = (more: number): string => ODD[(one + more) % ODD.length]!
  return {
    invoiceId, amount: ['501', '1250.50', '1250.5', '999999999.99'][one % 4]!, weight: ['1.250', '1250', '0.005', '-3.10'][one % 4]!, at: ['2026-12-25T23:30:00Z', '2026-12-25T23:30:00+09:00'][one % 2]!, from: odd(0), to: odd(5),
    ...(one % 3 !== 0 && { note: odd(9) }), tags: one % 4 === 0 ? [] : [odd(1), odd(2)], lines: one % 5 === 0 ? [] : [{ price: '1.250', in: 'KWD', text: odd(3) }, { price: '2', in: 'EUR', text: odd(4) }],
  }
}
const pay = (requestKey: string, what: JsonObject, approvalId?: string) =>
  program.runtime.gateway.act({ scope, requestKey, tool: { kind: 'action', id: 'pay-invoice' }, input: what, agentId: null, forPerson: null, observationIds: [], ...(approvalId !== undefined && { approvalId }) })
const page = async (id: string) => (await call(program, lead, 'GET', `/api/v1/areas/finance/approvals/${id}`)).body
const sayYes = (id: string) => call(program, lead, 'POST', `/api/v1/areas/finance/approvals/${id}/decide`, { answer: 'yes' })

test('what the page has is what the system gets, whatever stands in it', async () => {
  for (let one = 0; one < ODD.length; one++) {
    const what = input(one, `INV-${one}`)
    const asked = await pay(`pay-${one}`, what)
    if (asked.kind !== 'waiting') throw new Error(JSON.stringify(asked))
    const view = await page(asked.approvalId)
    expect(view.input).toEqual(what)
    expect((await sayYes(asked.approvalId)).body).toMatchObject({ outcome: 'taken' })
    expect(got).toHaveLength(one)
    expect(await pay(`pay-${one}`, what, asked.approvalId)).toMatchObject({ kind: 'done' })
    expect(got).toHaveLength(one + 1)
    // the very same signs, not only what looks like them
    expect(JSON.stringify(got[one])).toBe(JSON.stringify(view.input))
  }
}, 60_000)

test('the page knows what the values are: which currency, which are moments, and which of two accounts', async () => {
  const asked = await pay('fields', input(1, 'INV-fields'))
  if (asked.kind !== 'waiting') throw new Error(JSON.stringify(asked))
  expect((await page(asked.approvalId)).inputFields).toEqual({
    titles: { invoiceId: 'Invoice', weight: 'Weight', from: 'Account (from)', to: 'Account (to)' },
    forms: {
      amount: { format: 'decimal', currency: 'EUR', currencyField: null }, weight: { format: 'decimal', currency: null, currencyField: null }, at: { format: 'date-time', currency: null, currencyField: null },
      'lines.price': { format: 'decimal', currency: null, currencyField: 'in' },
    },
  })
})

test('a yes is not one for a request that looks the same and is another', async () => {
  const what: JsonObject = { ...input(1, 'INV-same'), note: 'x' }
  const asked = await pay('same', what)
  if (asked.kind !== 'waiting') throw new Error(JSON.stringify(asked))
  await sayYes(asked.approvalId)
  const before = got.length
  const others: JsonObject[] = [{ note: 'x ' }, { note: 'x\u200b' }, { note: 'х' }, { note: '' }, { tags: [] }, { from: what.to!, to: what.from! }]
  for (const other of others) {
    const result = await pay('same', { ...what, ...other }, asked.approvalId)
    expect(result.kind).not.toBe('done')
  }
  expect(got).toHaveLength(before)
})
