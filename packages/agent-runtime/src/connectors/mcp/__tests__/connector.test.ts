import { describe } from 'bun:test'
import { connectorTests, type ConnectorRig } from '../../../testing/index.ts'
import { ADD, BOTH, digestOf, GET, openWorld, TOKEN } from './world.ts'

for (const protocol of BOTH) {
  for (const streams of [false, true]) {
    describe(`the shared tests of connectors, against a server of ${protocol} that answers with ${streams ? 'a stream' : 'JSON'}`, () => {
      connectorTests(async (): Promise<ConnectorRig> => {
        const world = await openWorld({ protocol, streams })
        const read = await world.call(GET, {})
        const write = await world.call(ADD, {}, { attemptId: 'a-1', operation: { tool: ADD.name, digest: await digestOf(ADD), key_sent_as: { field: 'key' } } })
        return {
          connector: world.connector,
          read: (id) => ({ ...read, input: { id } }),
          write: (id) => ({ ...write, input: { id } }),
          knowsKeys: true,
          foreignOperation: { method: 'GET', path: '/records/{id}' },
          records: async () => [...world.records.keys()],
          calls: async () => world.server.callsOf('tools/call').length,
          fault: (kind) => world.server.setFault(kind),
          secret: TOKEN,
          close: () => world.close(),
        }
      })
    })
  }
}
