/** The example `refund` whose refunds can be taken back: `cancel-refund` cancels one in Ledgerly. For the tests of the program and of the Console. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { JsonObject, RunScope } from '@nexgile/agent-runtime/contracts'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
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

export interface Refunds {
  scope: RunScope
  /** Books a refund for an invoice as the workflow does, and gives its receipt. */
  book(invoiceId: string, amount: string): Promise<string>
}

/** The settings of the area need a connection `ledgerly`. `isFinal`: as the example is, without a way back. */
export async function refundsIn(program: Program, { isFinal = false }: { isFinal?: boolean } = {}): Promise<Refunds> {
  const { runtime } = program
  const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
  const releaseId = await installedRelease(program, {
    files,
    ...(isFinal ? {} : { add: { 'ontology/actions/cancel-refund.yaml': CANCEL, 'policies/operators.cedar': 'permit (principal in Role::"operator", action == Action::"cancel-refund", resource);\n' }, change: { 'ontology/actions/book-refund.yaml': [FINAL, 'effect: reversible\nundo: cancel-refund'] } }),
  })
  const scope = await scopeOf(program, await openRun(program, { release: { id: releaseId, package: 'refund' } }))
  await openConnections(runtime.store, 'finance', (await runtime.releases.load('finance', scope.releaseDigest))!)
  return {
    scope,
    async book(invoiceId, amount) {
      const input: JsonObject = { invoiceId, amount, reason: 'late' }
      const request = { scope, requestKey: `book-${invoiceId}`, tool: { kind: 'action' as const, id: 'book-refund' }, input, agentId: null, forPerson: null, observationIds: [] }
      let result = await runtime.gateway.act(request)
      if (result.kind === 'waiting') {
        const { approvalId } = result
        const { id: person } = await addPerson(program, 'lead', { finance: ['finance-lead'] })
        const said = await runtime.approvals.decide({ areaId: 'finance', approvalId, person, answer: 'yes', reason: null })
        if (said.kind !== 'taken') throw new Error(JSON.stringify(said))
        result = await runtime.gateway.act({ ...request, approvalId })
      }
      if (result.kind !== 'done') throw new Error(JSON.stringify(result))
      return result.receipt
    },
  }
}
