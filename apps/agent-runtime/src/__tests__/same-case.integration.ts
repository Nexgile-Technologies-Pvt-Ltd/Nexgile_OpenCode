/**
 * One invoice, whose number somebody writes with a space more, is one case and one refund (#1496). The key of the refund is the one that the
 * guide of the package format recommends: it names the case, so a second case would be paid a second time. The program, its engine, its
 * gateway and its ledger are the real ones, and Ledgerly answers over HTTP.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { LEDGERLY_ENV, newInvoice, refundsOf, withLedgerly } from './undo-things.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
const BY_PHONE = `id: by-phone
title: Refund what a customer asks for on the phone
time_zone: Europe/Berlin
case: { key: "\${input.number}", keep: 30d }
triggers:
  - { id: by-hand, kind: manual }
  - { id: from-desk, kind: api }
input:
  type: object
  properties:
    number: { type: string, title: Number of the invoice, maxLength: 80 }
    invoiceId: { type: string, maxLength: 80 }
  required: [number, invoiceId]
steps:
  - id: book
    title: Book the refund
    kind: action
    action: book-refund
    with: { invoiceId: "\${input.invoiceId}", amount: "40.00", reason: late }
    on_failure: stop
deadline: 1d
`

let business: FakeBusiness
let t: TestInstallation
let program: Program
let mia: TestCaller
let desk: TestCaller

beforeAll(async () => {
  ;[business, t] = await Promise.all([startFakeBusiness({ port: 0 }), createInstallation()])
  program = await t.start({ env: LEDGERLY_ENV }, t.settings((text) => withLedgerly(text, business)))
  mia = await addPerson(program, 'Mia', { finance: ['operator'] })
  desk = await addKey(program, 'finance', 'builder')
  const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
  const releaseId = await installedRelease(program, {
    files,
    add: { 'workflows/by-phone.yaml': BY_PHONE, 'policies/by-phone.cedar': 'permit (principal == Workflow::"by-phone", action == Action::"book-refund", resource);\n' },
    change: { 'ontology/actions/book-refund.yaml': ['key: ["${input.invoiceId}"]', 'key: ["${run.caseId}", "${input.invoiceId}"]'] },
  })
  const active = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (active.kind === 'refused') throw new Error(active.message)
  await openConnections(program.runtime.store, 'finance', (await program.runtime.releases.load('finance', active.release.digest))!)
}, 60_000)
afterAll(async () => {
  await t.drop()
  await business.stop()
})

const start = (caller: TestCaller, number: string, invoiceId: string) => call(program, caller, 'POST', '/api/v1/areas/finance/workflows/by-phone/runs', { input: { number, invoiceId } })
const run = async (runId: string) => (await call(program, mia, 'GET', `/api/v1/areas/finance/runs/${runId}`)).body
const isDone = (runId: string) => until(`the end of ${runId}`, async () => (await run(runId)).state === 'done')

test('an invoice that two people write differently is refunded once', async () => {
  const invoiceId = await newInvoice(business)
  const first = await start(mia, 'INV 2026 17', invoiceId)
  expect(first).toMatchObject({ status: 201, body: { isNew: true } })
  await isDone(first.body.runId)
  expect(refundsOf(business, invoiceId)).toEqual(['booked'])

  const again = []
  for (const number of ['INV 2026 17 ', 'INV  2026 17', 'INV\u00a02026\u00a017', 'INV 2026 17\u200b']) again.push(await start(desk, number, invoiceId))
  expect(again.map(({ status, body }) => [status, body])).toEqual(again.map(() => [200, { runId: first.body.runId, isNew: false }]))
  expect(refundsOf(business, invoiceId)).toEqual(['booked'])
  expect((await run(first.body.runId)).caseKey).toBe('INV 2026 17')
})

test('another invoice has its own refund, also when only a capital letter is different', async () => {
  const [one, other] = [await newInvoice(business), await newInvoice(business)]
  const runs = [await start(mia, 'INV 18', one), await start(mia, 'inv 18', other)]
  for (const { body } of runs) await isDone(body.runId)
  expect(runs.map(({ status }) => status)).toEqual([201, 201])
  expect([refundsOf(business, one), refundsOf(business, other)]).toEqual([['booked'], ['booked']])
})
