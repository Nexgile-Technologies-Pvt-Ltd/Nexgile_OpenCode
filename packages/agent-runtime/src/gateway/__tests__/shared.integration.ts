/** The tests that every gateway has to pass (`gatewayTests`), on the real one with its real ledger, approvals and record. */
import { describe } from 'bun:test'
import type { Action } from '@nexgile/agent-spec/schema'
import type { ActionRequest } from '../../contracts/index.ts'
import { type GatewayRig, gatewayTests } from '../../testing/index.ts'
import { gatewayWorld, STOP } from './world.ts'

const text = { type: 'string', minLength: 1, maxLength: 200 } as const

describe('Gateway', () => {
  gatewayTests(async () => {
    const w = await gatewayWorld()
    // here a refund is known by its number
    const refund = w.package.actions['book-refund']!
    Object.assign(refund, {
      input: { type: 'object', properties: { number: text, amount: { type: 'string', format: 'decimal', currency: 'EUR' } }, required: ['number', 'amount'] },
      key: ['${input.number}'],
      check: { ...refund.check, with: { invoiceId: '${input.number}' } },
    } as Partial<Action>)
    w.policy = ({ input }) => ({ allowed: input.number !== 'not-allowed', decidedBy: [{ id: 'refunds-may', file: 'refund.cedar' }], errors: [] })
    w.finance.invoices.set('R-1', { invoiceId: 'R-1', amount: '100.00' })
    const scope = await w.newRun()
    const request = (kind: 'read' | 'action', id: string, requestKey: string, input: ActionRequest['input']): ActionRequest => ({ scope, requestKey, tool: { kind, id }, input, agentId: 'refund-agent', forPerson: null, observationIds: [] })
    const book = (number: string, amount = '100.00') => request('action', 'book-refund', `book/${number}`, { number, amount })
    const rig: GatewayRig = {
      get gateway() {
        return w.gateway
      },
      book,
      read: (number) => request('read', 'get-invoice', `read/${number}`, { invoiceId: number }),
      notNamed: () => request('action', 'close-month', 'close/1', {}),
      notAllowed: () => book('not-allowed'),
      system: {
        next(answer) {
          w.finance.next.push(({ refused: 'refuses', not_sent: 'not_reached', not_known: 'loses_call', held: 'held' } as const)[answer])
          // nobody can look either, or it would be known soon
          if (answer === 'not_known') w.finance.readsFail = { kind: 'not_known', code: 'timeout', message: 'No answer.' }
        },
        release: () => w.finance.release(),
        booked: async () => [...w.finance.refunds.keys()],
        calls: async () => w.finance.writes.length,
      },
      async decide(approvalId, answer) {
        const decided = await w.people.approvals.decide({ areaId: scope.areaId, approvalId, person: 'ben', answer, reason: answer === 'no' ? 'Not this one.' : null })
        if (decided.kind !== 'taken') throw new Error(JSON.stringify(decided))
      },
      async stop(isStopped) {
        w.stop = () => (isStopped ? STOP : null)
      },
      breakLedger: (isBroken) => void (isBroken ? w.broken.add('ledger') : w.broken.delete('ledger')),
      async restart() {
        w.restart()
      },
      close: () => w.drop(),
    }
    return rig
  })
})
