/** The shared tests of every connector, against the made-up Microsoft. */
import { createHash } from 'node:crypto'
import { afterAll, describe } from 'bun:test'
import type { ToolCall } from '../../../contracts/index.ts'
import { connectorTests, type ConnectorRig } from '../../../testing/index.ts'
import { closedPort } from '../../http/__tests__/world.ts'
import { callOf, closeDocuments, settingsFor, World } from './world.ts'

afterAll(closeDocuments)

/** A search has no ids. Each document has a word that is made from its id, and only a search for the whole id gives this word. */
const wordOf = (id: string): string => (id === '' ? '' : `w${createHash('sha256').update(id).digest('hex').slice(0, 20)}`)
const text = { type: 'string' }
const outputSchema = { type: 'array', items: { type: 'object', properties: { title: text, text }, required: ['title', 'text'] } }

describe('the shared tests of connectors', () => {
  connectorTests(async (): Promise<ConnectorRig> => {
    const world = await World.open()
    world.library.addFile('r-1.txt', `Ada ✓ 你好 ${wordOf('r-1')}`)
    const { server } = world.docs
    server.forget()
    let restore = () => {}
    return {
      connector: world.connector(),
      read: (id): ToolCall => callOf(wordOf(id), { outputSchema }),
      recordOf(output) {
        const [part] = output as Array<{ title: string; text: string }>
        return part ? { ...part, title: undefined!, text: undefined!, id: part.title.replace(/\.txt$/, ''), name: part.text.replace(/ w\w+$/, '') } : null
      },
      write: null,
      knowsKeys: false,
      foreignOperation: { method: 'GET', path: '/invoices/{id}' },
      records: async () => world.library.fileIds().map((id) => (id === world.library.idOf('r-1.txt') ? 'r-1' : id)),
      calls: async () => server.requests,
      async fault(kind) {
        restore()
        world.settings = settingsFor([world.site.address], kind === 'not_reachable' ? { url: `http://127.0.0.1:${await closedPort()}/v1.0` } : {})
        const orders = { lost_answer: { kind: 'cut', afterBytes: 0 }, server_error: { kind: 'status', status: 500 }, slow: { kind: 'slow', ms: 60_000 } } as const
        restore = kind === 'none' || kind === 'not_reachable' ? () => {} : server.fail({ host: 'graph.microsoft.com', times: Infinity }, orders[kind])
      },
      secret: world.tokens.get('mia')!,
      close: async () => {},
    }
  })
})
