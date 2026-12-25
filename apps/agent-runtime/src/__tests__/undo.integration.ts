/**
 * An operator takes a refund back over HTTP (GTW-1). The program, its gateway, its ledger and the connector are the real ones, and Ledgerly
 * answers over HTTP, so what counts is what stands in Ledgerly at the end.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import { moveRun } from '@nexgile/agent-runtime/store'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { refundsIn, type Refunds } from './undo-things.ts'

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
let refunds: Refunds
let otto: TestCaller
let rita: TestCaller

beforeAll(async () => {
  ;[business, t] = await Promise.all([startFakeBusiness({ port: 0 }), createInstallation()])
  const settings = t.settings((text) => text.replace('  sales:\n', `    connections:\n      ledgerly: { kind: http, settings: { url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY } }\n  sales:\n`) + MODELS)
  program = await t.start({ env: { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk, MODEL_KEY: 'none' } }, settings)
  refunds = await refundsIn(program)
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  rita = await addPerson(program, 'Rita', { finance: ['auditor'] })
})
afterAll(async () => {
  await t.drop()
  await business.stop()
})

async function invoice(total = '1500.00'): Promise<string> {
  const answer = await fetch(`${business.urls.ledgerly}/invoices`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': DEV_LEDGERLY.apiKeys.clerk, 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ customerId: 'cus-1001', total, currency: 'EUR', status: 'paid' }) })
  return ((await answer.json()) as { id: string }).id
}
const inLedgerly = (invoiceId: string): string[] => (business.state() as unknown as { ledgerly: { refunds: Array<{ invoiceId: string; status: string }> } }).ledgerly.refunds.filter((one) => one.invoiceId === invoiceId).map(({ status }) => status)
const path = (receipt: string) => `/api/v1/areas/finance/actions/${receipt}`
const look = (receipt: string, who = otto) => call(program, who, 'GET', path(receipt))
const undo = (receipt: string, who = otto) => call(program, who, 'POST', `${path(receipt)}/undo`)

describe('an action', () => {
  test('is shown with what was sent and answered, and with what would take it back. Looking changes nothing', async () => {
    const invoiceId = await invoice()
    const receipt = await refunds.book(invoiceId, '40.00')
    const { status, body } = await look(receipt)
    expect(status).toBe(200)
    expect(body).toMatchObject({
      id: receipt, state: 'done', action: 'book-refund', values: 'shown', input: { invoiceId, amount: '40.00', reason: 'late' }, output: { id: expect.any(String) },
      undo: { action: 'cancel-refund', input: { id: body.output.id, invoiceId, amount: '40.00' } }, why: null, undone: null, approval: null,
      run: { id: refunds.scope.runId, workflow: 'refund' }, you: { mayUndo: true }, names: { tools: { 'action:book-refund': 'Book a refund', 'action:cancel-refund': 'Cancel a refund' } },
    })
    // who only reads sees the same, and cannot do it
    expect((await look(receipt, rita)).body).toEqual({ ...body, you: { mayUndo: false } })
    expect(inLedgerly(invoiceId)).toEqual(['booked'])
  })

  test('is taken back once, in the name of the operator, and the record of the run says so', async () => {
    const invoiceId = await invoice()
    const receipt = await refunds.book(invoiceId, '40.00')
    const first = await undo(receipt)
    expect(first).toMatchObject({ status: 200, body: { outcome: 'done', problem: null, action: { state: 'done', undone: { state: 'done', person: 'Otto' }, you: { mayUndo: false } } } })
    expect(inLedgerly(invoiceId)).toEqual(['cancelled'])
    expect((await undo(receipt)).body).toMatchObject({ outcome: 'done_before', action: { undone: first.body.action.undone } })
    expect((await look(receipt)).body.undone).toEqual(first.body.action.undone)

    const { events } = (await call(program, rita, 'GET', `/api/v1/areas/finance/runs/${refunds.scope.runId}/events`)).body as { events: Array<{ actor: object; event: JsonObject }> }
    const about = events.filter(({ event }) => event.requestKey === `undo:${receipt}`)
    expect(about).toMatchObject([
      { actor: { kind: 'person', id: otto.id }, event: { type: 'action.asked', undoes: receipt, forPerson: otto.id } },
      { actor: { kind: 'person', id: otto.id }, event: { type: 'action.done', receipt: first.body.action.undone.id } },
    ])
    // what took it back is an action too, and cannot be taken back
    expect((await look(first.body.action.undone.id)).body).toMatchObject({ undo: null, why: { reason: 'is_undo' }, you: { mayUndo: false } })
    expect((await undo(first.body.action.undone.id)).body).toMatchObject({ outcome: 'refused', problem: { code: 'cannot_undo' } })
  })

  test('a double click takes it back once', async () => {
    const invoiceId = await invoice()
    const receipt = await refunds.book(invoiceId, '40.00')
    const answers = await Promise.all(Array.from({ length: 5 }, () => undo(receipt)))
    for (const { body } of answers) expect(['done', 'done_before']).toContain(body.outcome)
    expect(new Set(answers.map(({ body }) => body.action.undone.id)).size).toBe(1)
    const { id } = answers[0]!.body.action.output
    expect(business.calls.filter((one) => one.method === 'POST' && one.path === `/refunds/${id}/cancel`)).toHaveLength(1)
    expect(inLedgerly(invoiceId)).toEqual(['cancelled'])
  })

  test('over the limit of the package another person says yes first, and then the operator asks again', async () => {
    const invoiceId = await invoice()
    const receipt = await refunds.book(invoiceId, '1200.00')
    const waiting = (await undo(receipt)).body
    expect(waiting).toMatchObject({ outcome: 'waiting', action: { undone: null, approval: { state: 'open' }, you: { mayUndo: false } } })
    expect(inLedgerly(invoiceId)).toEqual(['booked'])
    // asked again meanwhile, it is the same approval
    expect((await undo(receipt)).body).toEqual(waiting)

    const head = await addPerson(program, 'Hana', { finance: ['finance-head', 'operator'] })
    const { id } = waiting.action.approval
    expect((await call(program, head, 'POST', `/api/v1/areas/finance/approvals/${id}/decide`, { answer: 'yes' })).body).toMatchObject({ outcome: 'taken' })
    // the yes alone does nothing
    expect((await look(receipt)).body).toMatchObject({ undone: null, approval: { id, state: 'given' }, you: { mayUndo: true } })
    expect(inLedgerly(invoiceId)).toEqual(['booked'])
    expect((await undo(receipt)).body).toMatchObject({ outcome: 'done', action: { approval: { id, state: 'used' }, undone: { person: 'Otto' } } })
    expect(inLedgerly(invoiceId)).toEqual(['cancelled'])
  })

  test('that somebody has canceled by hand in Ledgerly: the check shows that the money is not paid back any more, and that counts', async () => {
    const invoiceId = await invoice()
    const receipt = await refunds.book(invoiceId, '40.00')
    const { id } = (await look(receipt)).body.output
    await fetch(`${business.urls.ledgerly}/refunds/${id}/cancel`, { method: 'POST', headers: { 'x-api-key': DEV_LEDGERLY.apiKeys.clerk, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() }, body: '{}' })
    expect((await undo(receipt)).body.outcome).toBe('done')
    expect(inLedgerly(invoiceId)).toEqual(['cancelled'])
  })

  test('that is final says so, and nothing happens', async () => {
    const final = await refundsIn(program, { isFinal: true })
    const invoiceId = await invoice()
    const receipt = await final.book(invoiceId, '40.00')
    expect((await look(receipt)).body).toMatchObject({ undo: null, why: { reason: 'final' }, you: { mayUndo: false } })
    expect((await undo(receipt)).body).toMatchObject({ outcome: 'refused', problem: { code: 'cannot_undo', message: 'This action is final. It cannot be taken back.' } })
    expect(inLedgerly(invoiceId)).toEqual(['booked'])
  })
})

describe('who may', () => {
  test('an operator takes it back, an auditor looks, and nobody else hears that it is there', async () => {
    const receipt = await refunds.book(await invoice(), '40.00')
    const others = await Promise.all(['builder', 'approver', 'administrator', 'finance-lead'].map((role) => addPerson(program, role, { finance: [role] })))
    for (const who of others) for (const ask of [look, undo]) expect((await ask(receipt, who)).status).toBe(403)
    expect((await undo(receipt, rita)).status).toBe(403)
    for (const ask of [look, undo]) {
      expect((await ask(receipt, NOBODY)).status).toBe(401)
      expect((await ask(receipt, await addKey(program, 'finance', 'operator'))).status).toBe(403)
      // who has nothing to do in the area does not hear that it is there
      expect((await ask(receipt, await addPerson(program, 'Sam', { sales: ['operator'] }))).status).toBe(404)
    }
    // the receipt of one area says nothing in another one
    const sam = await addPerson(program, 'Sam', { sales: ['operator'], finance: ['operator'] })
    for (const [method, end] of [['GET', ''], ['POST', '/undo']] as const) expect((await call(program, sam, method, `/api/v1/areas/sales/actions/${receipt}${end}`)).status).toBe(404)
  })

  test('a receipt that is none is not found: of a read, made up, or odd', async () => {
    for (const receipt of ['nothing', crypto.randomUUID(), '%00', '..%2F..', "'%20or%201=1", 'ü'.repeat(100)]) for (const ask of [look, undo]) expect([400, 404]).toContain((await ask(receipt)).status)
  })
})

test('when the personal data of the case is deleted, the values are gone and it cannot be taken back', async () => {
  const own = await refundsIn(program)
  const invoiceId = await invoice()
  const receipt = await own.book(invoiceId, '40.00')
  const { runtime } = program
  await runtime.store.inArea('finance', (tx) => moveRun(tx, own.scope.runId, { from: ['running'], to: 'done', at: new Date(), output: { inline: null } }))
  await deletePersonalData({ store: runtime.store, clock: runtime.clock }, 'finance', own.scope.caseId, { actor: { kind: 'person', id: otto.id }, reason: 'Asked for' })
  const { status, body } = await look(receipt)
  expect({ status, values: body.values, text: JSON.stringify(body).includes(invoiceId) }).toEqual({ status: 200, values: 'deleted', text: false })
})
