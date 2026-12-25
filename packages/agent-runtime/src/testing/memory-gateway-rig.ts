import type { ActionRequest, JsonObject, Stop } from '../contracts/index.ts'
import { gate } from './cases.ts'
import type { GatewayRig, MakeGateway, NextAnswer } from './gateway-tests.ts'
import { ManualClock } from './manual-clock.ts'
import { MemoryGateway, type MemoryGatewayOptions, SystemSays } from './memory-gateway.ts'

const isRefund = ({ input }: ActionRequest): boolean => Object.keys(input).sort().join() === 'amount,number' && typeof input.number === 'string' && input.number !== '' && typeof input.amount === 'string'

/** Puts a memory gateway, or one that is broken on purpose, under the tests of the gateways. */
export const memoryGatewayRig =
  (MadeUp: typeof MemoryGateway = MemoryGateway): MakeGateway =>
  async () => {
    const booked: string[] = []
    let next: NextAnswer | null = null
    let held = gate()
    let stop: Stop | null = null
    const run = async (input: JsonObject) => {
      const answer = next
      next = null
      if (answer === 'refused') throw new SystemSays('refused', 'invoice_closed')
      if (answer === 'not_sent') throw new SystemSays('not_sent', 'no_connection')
      booked.push(input.number as string)
      if (answer === 'not_known') throw new SystemSays('not_known', 'no_answer')
      if (answer === 'held') await held.opened
      return { refund: `rf-${booked.length}` }
    }
    const options: MemoryGatewayOptions = {
      clock: new ManualClock(),
      stops: { covering: async () => stop },
      reads: { 'get-invoice': { run: input => ({ number: input.number!, open: '100.00' }) } },
      actions: {
        'book-refund': {
          key: ['number'],
          run,
          refuses: request => (isRefund(request) ? null : 'bad_input'),
          needsApproval: input => Number(input.amount) >= 500,
          limits: input => [{ counter: 'refunds-per-day', amount: input.amount as string, max: '1000.00', currency: 'EUR', per: 'day', timeZone: 'Europe/Berlin' }],
        },
        'delete-customer': { run, refuses: () => 'not_allowed' },
      },
    }
    const gateway = new MadeUp(options)
    const request = (kind: 'read' | 'action', id: string, requestKey: string, input: JsonObject): ActionRequest => ({
      scope: { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'a'.repeat(64) },
      requestKey,
      tool: { kind, id },
      input,
      agentId: 'refund-agent',
      forPerson: null,
      observationIds: [],
    })
    const rig: GatewayRig = {
      gateway,
      book: (number, amount = '100.00') => request('action', 'book-refund', `book/${number}`, { number, amount }),
      read: number => request('read', 'get-invoice', `read/${number}`, { number }),
      notNamed: () => request('action', 'pay-salary', 'pay', { number: 'R-1' }),
      notAllowed: () => request('action', 'delete-customer', 'delete', { number: 'R-1' }),
      system: {
        next(answer) {
          next = answer
          held = gate()
        },
        release: () => held.open(),
        booked: async () => [...booked],
        calls: async () => gateway.calls.filter(({ kind }) => kind === 'action').length,
      },
      async decide(approvalId, answer) {
        gateway.decide(approvalId, answer === 'yes' ? 'given' : 'refused')
      },
      async stop(isStopped) {
        stop = isStopped ? { stopId: 'stop-1', covers: 'area', id: 'finance', form: 'pause', allowsReserve: false, reason: 'made up', by: 'ivan', at: '2027-01-04T08:00:00.000Z' } : null
      },
      breakLedger(isBroken) {
        gateway.ledger.broken = isBroken ? new Error('the database does not answer') : null
      },
      // The double keeps everything in itself, and stays
      async restart() {},
      async close() {},
    }
    return rig
  }
