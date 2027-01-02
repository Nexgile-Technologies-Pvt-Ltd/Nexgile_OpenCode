/** The example `refund` whose refunds can be taken back: `cancel-refund` cancels one in Ledgerly. For the tests of the program and of the Console. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActionResult, RunScope } from '@nexgile/agent-runtime/contracts'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { DEV_LEDGERLY, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { openRun } from './inbox-things.ts'
import { installedRelease } from './installed-release.ts'
import { scopeOf } from './recorded-run.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')

/** From 1,000 euros on, the head of finance has to approve it. */
const CANCEL = `id: cancel-refund
title: Cancel a refund
object: invoice
connection: ledgerly
call: { method: POST, path: "/refunds/{id}/cancel" }
input: { type: object, properties: { id: { type: string }, invoiceId: { type: string }, amount: { type: string, format: decimal, currency: EUR } }, required: [id, invoiceId, amount] }
output: { type: object, properties: { id: { type: string } }, required: [id] }
effect: final
undo: null
key: ["\${input.id}"]
key_sent_as: none
check: { read: get-invoice, with: { invoiceId: "\${input.invoiceId}" }, expect: "decimal(\${output.refunded}) == 0" }
limit: { max: none, reason: It only takes back. }
approval: { when: "\${input.amount} >= 1000", by: role:finance-head, deadline: 48h, stand_in: role:finance-lead }
state: approved
source: { kind: service, ref: ledgerly, place: refunds }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`

/** As it stands in the example. */
const FINAL = 'effect: final            # money that is gone does not come back by itself\nundo: null'

const MODELS = `models:
  connections:
    unused: { kind: anthropic, address: "https://models.example.com", key: { env: MODEL_KEY } }
  areas:
    finance:
      main: { connection: unused, model: made-up, prices: { input: "3.00", output: "15.00" } }
`

/** The settings with the connection and the model that the example needs, and what they take from the environment. */
export const withLedgerly = (text: string, business: FakeBusiness): string =>
  text
    .replace(/^areas:$/m, `${MODELS}areas:`)
    .replace('  sales:\n', `    connections:\n      ledgerly: { kind: http, settings: { url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY } }\n  sales:\n`)
export const LEDGERLY_ENV = { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk, MODEL_KEY: 'none' }

const asClerk = () => ({ 'content-type': 'application/json', 'x-api-key': DEV_LEDGERLY.apiKeys.clerk, 'idempotency-key': crypto.randomUUID() })

/** A paid invoice in Ledgerly. */
export async function newInvoice(business: FakeBusiness, total = '1500.00'): Promise<string> {
  const answer = await fetch(`${business.urls.ledgerly}/invoices`, { method: 'POST', headers: asClerk(), body: JSON.stringify({ customerId: 'cus-1001', total, currency: 'EUR', status: 'paid' }) })
  return ((await answer.json()) as { id: string }).id
}

/** What somebody does by hand in Ledgerly. */
export async function cancelByHand(business: FakeBusiness, refund: string): Promise<void> {
  await fetch(`${business.urls.ledgerly}/refunds/${refund}/cancel`, { method: 'POST', headers: asClerk(), body: '{}' })
}

/** How the refunds of an invoice stand in Ledgerly: `booked` or `cancelled`. */
export const refundsOf = (business: FakeBusiness, invoiceId: string): string[] =>
  (business.state() as unknown as { ledgerly: { refunds: Array<{ invoiceId: string; status: string }> } }).ledgerly.refunds.filter((one) => one.invoiceId === invoiceId).map(({ status }) => status)

export interface Refunds {
  scope: RunScope
  /** Asks for a refund of an invoice as the workflow does, once. */
  ask(invoiceId: string, amount: string, approvalId?: string): Promise<ActionResult>
  /** Books it, with the yes of a finance lead when it needs one, and gives its receipt. */
  book(invoiceId: string, amount: string): Promise<string>
}

/** What the package says when small refunds of one customer are added up: with those that went out before without a yes, nothing above 500 euros goes out. */
const addedUp = (text: string): string =>
  text
    .replace('stand_in: role:finance-head', 'stand_in: role:finance-head, in_parts: { sum_of: "${input.amount}", currency: EUR, over: "500.00", within: 30d, same: ["${input.customerId}"] }')
    .replace('    reason: { type: string,', '    customerId: { type: string, minLength: 1, maxLength: 80 }\n    reason: { type: string,')
    .replace('required: [invoiceId, amount, reason]', 'required: [invoiceId, amount, reason, customerId]')

/** What the package says when the refunds of a customer go to the bank account of before. */
const asBefore = (text: string): string =>
  text
    .replace('stand_in: role:finance-head', 'stand_in: role:finance-head, as_before: { to: ["${input.iban}"], for: ["${input.customerId}"], within: 366d }')
    .replace('    reason: { type: string,', '    customerId: { type: string, minLength: 1, maxLength: 80 }\n    iban: { type: string, title: Bank account, minLength: 1, maxLength: 40 }\n    reason: { type: string,')
    .replace('required: [invoiceId, amount, reason]', 'required: [invoiceId, amount, reason, customerId, iban]')

/** What the package says when a refund goes to somebody of the company: this person is not asked about it. */
const keptOut = (text: string): string =>
  text
    .replace('stand_in: role:finance-head', 'stand_in: role:finance-head, never_by: ["${input.employee}"]')
    .replace('    reason: { type: string,', '    employee: { type: string, minLength: 1, maxLength: 254 }\n    reason: { type: string,')
    .replace('required: [invoiceId, amount, reason]', 'required: [invoiceId, amount, reason, employee]')

/**
 * It needs the settings of `withLedgerly`. `isFinal`: as the example is, without a way back. `customer`: small refunds of this one are added up. `employee`: the
 * email address of whom the money goes to, and who is not asked. `to`: the customer and the bank account, which has to be the one of before.
 */
export async function refundsIn(program: Program, { isFinal = false, customer, employee, to }: { isFinal?: boolean; customer?: string; employee?: string; to?: { customerId: string; iban: string } } = {}): Promise<Refunds> {
  const { runtime } = program
  const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
  const BOOK = 'ontology/actions/book-refund.yaml'
  const rewrite = (file: string, change: (text: string) => string) => files.set(file, new TextEncoder().encode(change(new TextDecoder().decode(files.get(file)))))
  if (customer !== undefined) {
    rewrite(BOOK, addedUp)
    rewrite('workflows/refund.yaml', (text) => text.replace('              reason: ${steps.read-letter.output.reason}', (line) => `${line}\n              customerId: \${input.customerId}`))
  }
  if (employee !== undefined) {
    rewrite(BOOK, keptOut)
    rewrite('workflows/refund.yaml', (text) => text.replace('              reason: ${steps.read-letter.output.reason}', (line) => `${line}\n              employee: \${input.customerId}`))
  }
  if (to !== undefined) {
    rewrite(BOOK, asBefore)
    rewrite('workflows/refund.yaml', (text) => text.replace('              reason: ${steps.read-letter.output.reason}', (line) => `${line}\n              customerId: \${input.customerId}\n              iban: \${input.customerId}`))
  }
  const releaseId = await installedRelease(program, {
    files,
    ...(isFinal ? {} : { add: { 'ontology/actions/cancel-refund.yaml': CANCEL, 'policies/operators.cedar': 'permit (principal in Role::"operator", action == Action::"cancel-refund", resource);\n' }, change: { 'ontology/actions/book-refund.yaml': [FINAL, 'effect: reversible\nundo: cancel-refund'] } }),
  })
  const scope = await scopeOf(program, await openRun(program, { release: { id: releaseId, package: 'refund' } }))
  await openConnections(runtime.store, 'finance', (await runtime.releases.load('finance', scope.releaseDigest))!)
  const ask: Refunds['ask'] = (invoiceId, amount, approvalId) =>
    runtime.gateway.act({
      scope, requestKey: `book-${invoiceId}`, tool: { kind: 'action', id: 'book-refund' }, input: { invoiceId, amount, reason: 'late', ...(customer !== undefined && { customerId: customer }), ...to, ...(employee !== undefined && { employee }) }, agentId: null, forPerson: null, observationIds: [],
      ...(approvalId !== undefined && { approvalId }),
    })
  return {
    scope,
    ask,
    async book(invoiceId, amount) {
      let result = await ask(invoiceId, amount)
      if (result.kind === 'waiting') {
        const { approvalId } = result
        const { id: person } = await addPerson(program, 'lead', { finance: ['finance-lead'] })
        const said = await runtime.approvals.decide({ areaId: 'finance', approvalId, person, answer: 'yes', reason: null })
        if (said.kind !== 'taken') throw new Error(JSON.stringify(said))
        result = await ask(invoiceId, amount, approvalId)
      }
      if (result.kind !== 'done') throw new Error(JSON.stringify(result))
      return result.receipt
    },
  }
}
