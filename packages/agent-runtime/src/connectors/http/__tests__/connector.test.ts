/** The tests of every connector, against the made-up finance system of the development stack and all that can go wrong with it. */
import { afterAll, describe } from 'bun:test'
import type { JsonObject, ToolCall } from '../../../contracts/index.ts'
import { connectorTests, type ConnectorRig, type SystemFault } from '../../../testing/index.ts'
import { callOf, closedPort, closeLedgerly, connected, object, openLedgerly, orderFault, SIGN_INS, text } from './world.ts'

afterAll(closeLedgerly)

/** A record is here an invoice that was paid back. The one of `r-1` was, the others wait for it. */
const START: JsonObject = {
  customers: [{ id: 'internal-1' }],
  invoices: ['r-1', 'r-2', 'r-3', 'r-4'].map((id) => ({ id, customerId: 'internal-1', total: '10.00', description: id === 'r-1' ? 'Ada ✓ 你好' : 'nothing' })),
  refunds: [{ id: 'ref-1', invoiceId: 'r-1', amount: '10.00' }],
}
const FAULTS: Record<Exclude<SystemFault, 'none' | 'not_reachable'>, JsonObject> = {
  lost_answer: { fault: 'lost_answer', times: 1000 },
  server_error: { fault: 'late', after_ms: 0, times: 1000 },
  slow: { fault: 'slow', ms: 60_000, times: 1000 },
}
const amount = text({ format: 'decimal', currency: 'EUR' })

const READ = { operation: { method: 'GET', path: '/invoices/{id}' }, outputSchema: object({ id: text(), description: text() }, ['id', 'description']) }
/** The two routes of Ledgerly that pay back. */
const WRITES = {
  'the route that takes a key': {
    knowsKeys: true,
    operation: { method: 'POST', path: '/refunds', body: { invoiceId: '${input.id}', amount: '10.00', currency: 'EUR' }, key_sent_as: { header: 'Idempotency-Key' } },
    outputSchema: object({ invoiceId: text(), amount }, ['invoiceId', 'amount']),
  },
  'the old route, which says no with a 200': {
    knowsKeys: false,
    operation: { method: 'POST', path: '/invoices/{id}/refund', body: { amount: '10.00' }, is_error: '${output.ok} == false' },
    outputSchema: object({ ok: { type: 'boolean' }, refund: object({ invoiceId: text(), amount }, ['invoiceId', 'amount']) }, ['ok', 'refund']),
  },
}

for (const [signIn, route] of [['header', 'the route that takes a key'], ['oauth', 'the old route, which says no with a 200'], ['basic', 'the route that takes a key']] as const) {
  describe(`the shared tests of connectors, against ${route}, signed in with ${signIn}`, () => {
    connectorTests(async (): Promise<ConnectorRig> => {
      const world = await openLedgerly(START)
      const { sign_in, secret } = SIGN_INS[signIn]
      const there = world.urls.ledgerly
      const { connection, connector } = connected({ url: there, sign_in: sign_in(there) }, secret)
      const { knowsKeys, ...write } = WRITES[route]
      return {
        connector,
        read: (id): ToolCall => callOf(READ.operation, { id }, { outputSchema: READ.outputSchema }),
        write: (id): ToolCall => callOf(write.operation, { id }, { outputSchema: write.outputSchema, attemptId: `a-${id}`, key: `key-${id}` }),
        recordOf: (output) => {
          const { id, description, refund, ...more } = output as Record<string, never>
          return id === undefined ? { id: (refund ?? more)['invoiceId']! } : { id, name: description!, ...more }
        },
        knowsKeys,
        foreignOperation: { tool: 'get_invoice', digest: `sha256:${'0'.repeat(64)}` },
        async records() {
          // a refund that is booked after its answer is booked now
          await fetch(`${world.url}/_dev/settle`, { method: 'POST' })
          return (world.state() as unknown as { ledgerly: { refunds: { invoiceId: string }[] } }).ledgerly.refunds.map(({ invoiceId }) => invoiceId)
        },
        calls: async () => world.calls.filter(({ path }) => !path.endsWith('/oauth/token')).length,
        async fault(kind) {
          connection.settings.url = kind === 'not_reachable' ? `http://127.0.0.1:${await closedPort()}/ledgerly` : there
          await orderFault(world, null)
          if (kind !== 'none' && kind !== 'not_reachable') await orderFault(world, { ...FAULTS[kind], path: '/invoices' })
          if (kind !== 'none' && kind !== 'not_reachable') await orderFault(world, { ...FAULTS[kind], path: '/refunds' })
        },
        secret,
        close: async () => world.close(),
      }
    })
  })
}
