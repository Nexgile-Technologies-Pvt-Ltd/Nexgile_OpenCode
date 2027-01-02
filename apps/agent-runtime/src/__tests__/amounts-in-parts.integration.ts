/**
 * A yes is needed from 500 euros on, and an agent or a person pays 499 five times (#2215). The program, its gateway, its ledger and the connector are the real ones,
 * and Ledgerly answers over HTTP, so what counts is what stands in Ledgerly at the end, and what whoever is asked reads over HTTP.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { LEDGERLY_ENV, newInvoice, refundsIn, refundsOf, withLedgerly } from './undo-things.ts'

let business: FakeBusiness
let t: TestInstallation
let program: Program
let lena: TestCaller

beforeAll(async () => {
  ;[business, t] = await Promise.all([startFakeBusiness({ port: 0 }), createInstallation()])
  program = await t.start({ env: LEDGERLY_ENV }, t.settings((text) => withLedgerly(text, business)))
  lena = await addPerson(program, 'Lena', { finance: ['finance-lead'] })
})
afterAll(async () => {
  await t.drop()
  await business.stop()
})

const approval = (id: string) => `/api/v1/areas/finance/approvals/${id}`
const booked = (invoices: readonly string[]): number => invoices.flatMap((id) => refundsOf(business, id)).length

test('five refunds of 499 euros for one customer, at the same moment and in five cases: one goes out, and whoever is asked for the others reads why', async () => {
  const cases = await Promise.all(Array.from({ length: 5 }, async () => ({ refunds: await refundsIn(program, { customer: 'cus-1001' }), invoiceId: await newInvoice(business) })))
  const results = await Promise.all(cases.map(({ refunds, invoiceId }) => refunds.ask(invoiceId, '499.00')))
  expect(results.map(({ kind }) => kind).toSorted()).toEqual(['done', 'waiting', 'waiting', 'waiting', 'waiting'])
  const invoices = cases.map(({ invoiceId }) => invoiceId)
  expect(booked(invoices)).toBe(1)

  const at = results.findIndex(({ kind }) => kind === 'waiting')
  const [{ refunds, invoiceId }, waiting] = [cases[at]!, results[at]!]
  if (waiting.kind !== 'waiting') throw new Error(JSON.stringify(waiting))
  const { status, body } = await call(program, lena, 'GET', approval(waiting.approvalId))
  expect(status).toBe(200)
  expect(body).toMatchObject({
    askedBy: 'action:book-refund', because: null, together: null, role: 'finance-lead', input: { invoiceId, amount: '499.00', customerId: 'cus-1001' }, you: { may: true },
    inParts: { before: { sum: '499', count: 1, since: expect.any(String) }, over: '500.00', currency: 'EUR', same: ['cus-1001'] },
  })
  expect((await call(program, lena, 'POST', `${approval(waiting.approvalId)}/decide`, { answer: 'yes' })).body).toMatchObject({ outcome: 'taken' })
  expect((await refunds.ask(invoiceId, '499.00', waiting.approvalId)).kind).toBe('done')
  expect(booked(invoices)).toBe(2)
  // what she has seen is kept with her yes
  const [{ saw }] = (await call(program, lena, 'GET', approval(waiting.approvalId))).body.decisions
  expect(saw).toMatch(/^Small ones are added up: 499 EUR for cus-1001 went out without a yes since 20\S+Z, in 1 action\. With this one it is more than 500\.00 EUR\.$/m)
})

test('another customer waits for nobody, and a large one is asked for as before', async () => {
  const refunds = await refundsIn(program, { customer: 'cus-1002' })
  expect((await refunds.ask(await newInvoice(business), '499.00')).kind).toBe('done')
  const large = await (await refundsIn(program, { customer: 'cus-1003' })).ask(await newInvoice(business), '700.00')
  if (large.kind !== 'waiting') throw new Error(JSON.stringify(large))
  expect((await call(program, lena, 'GET', approval(large.approvalId))).body).toMatchObject({ because: '${input.amount} > 500', inParts: null })
})
