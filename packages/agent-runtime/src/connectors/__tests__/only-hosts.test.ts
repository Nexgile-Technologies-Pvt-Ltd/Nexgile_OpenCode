/**
 * `network.only` in the settings of the Runtime names the only hosts that it calls at all. That holds for each kind of connection, also for those
 * that open a line of their own beside `fetch`: databases, servers for files, and the indexes that lie in a database. A host that is not named
 * hears nothing, and whoever reads the failure learns that it was this setting. A write that was held back here has changed nothing.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createServer, type Server } from 'node:net'
import { HostNotNamed, networkSettings, openNetwork } from '../../http/index.ts'
import { whyBroken } from '../../http/broken.ts'
import type { Json, ToolConnector } from '../../contracts/index.ts'
import { SiteLines } from '../../box/sites.ts'
import { DatabaseLines } from '../company-index/databases.ts'
import type { CompanyIndexSettings } from '../company-index/index.ts'
import { createHttpConnector } from '../http/index.ts'
import { createMcpConnector } from '../mcp/index.ts'
import { createSftpConnector } from '../sftp/index.ts'
import { createSqlConnector } from '../sql/index.ts'

/** Takes every line, says nothing, and counts. */
let server: Server
let port = 0
let lines = 0
beforeAll(async () => {
  server = createServer((socket) => {
    lines++
    socket.on('error', () => {})
    socket.end()
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  port = (server.address() as { port: number }).port
})
afterAll(() => void server.close())

const networkWith = (...only: string[]) => openNetwork({ settings: networkSettings.parse({ only }), secret: async () => '', readFile: async () => '', env: {} })
/** How many lines came while this was done. */
async function counted<T>(work: () => Promise<T>): Promise<[T, number]> {
  const before = lines
  const result = await work()
  return [result, lines - before]
}

const login = { user: 'reader', tls: 'off' }
const DATABASES: Record<string, () => Record<string, Json>> = {
  postgresql: () => ({ system: 'postgresql', host: '127.0.0.1', port, database: 'shop', ...login }),
  mysql: () => ({ system: 'mysql', host: '127.0.0.1', port, database: 'shop', ...login }),
  sqlserver: () => ({ system: 'sqlserver', host: '127.0.0.1', port, database: 'shop', ...login }),
  oracle: () => ({ system: 'oracle', host: '127.0.0.1', port, database: 'SHOP', ...login }),
  mongodb: () => ({ system: 'mongodb', host: '127.0.0.1', port, database: 'shop', ...login }),
}
const INDEXES: Record<string, () => Record<string, Json>> = {
  pgvector: () => ({ store: 'pgvector', host: '127.0.0.1', port, database: 'shop', user: 'reader', tls: 'off', sign_in: 'password' }),
  singlestore: () => ({ store: 'singlestore', host: '127.0.0.1', port, database: 'shop', user: 'reader', tls: 'off', sign_in: 'password' }),
  'mongodb-atlas': () => ({ store: 'mongodb-atlas', host: '127.0.0.1', port, database: 'shop', user: 'reader', tls: 'off', sign_in: 'password' }),
  neo4j: () => ({ store: 'neo4j', host: '127.0.0.1', port, database: 'shop', user: 'reader', tls: 'off', sign_in: 'password' }),
}
const asked = { areaId: 'finance', connection: 'erp', forPerson: null }
const WHY = '127.0.0.1 is no host that this Runtime may call. Whoever looks after the Runtime can add it to "network.only" in its settings.'

describe('a host that the settings do not name hears nothing', () => {
  test('from a connection over HTTP, and a write that was held back has changed nothing', async () => {
    const { fetch } = await networkWith('crm.example.test')
    const http = createHttpConnector({ connectionOf: async () => ({ settings: { url: `http://127.0.0.1:${port}/api`, sign_in: 'none' }, secret: null }), fetch })
    const at = (way: 'read' | 'write') => http[way]({ ...asked, operation: { method: way === 'read' ? 'GET' : 'POST', path: '/orders' }, input: {}, outputSchema: null, timeoutMs: 5_000, ...(way === 'write' && { key: 'one' }) } as unknown as Parameters<ToolConnector['write']>[0])
    for (const way of ['read', 'write'] as const) {
      const [outcome, came] = await counted(() => at(way))
      expect([outcome, came]).toEqual([{ kind: 'not_sent', code: 'host_refused', message: `The system "erp" was not called, because ${WHY.replace('127.0.0.1', `127.0.0.1:${port}`)}` }, 0])
    }
    const mcp = createMcpConnector({ connectionOf: async () => ({ settings: { url: `http://127.0.0.1:${port}/mcp`, sign_in: 'none' }, secret: null }), confirmed: async () => [], fetch })
    for (const connector of [http, mcp]) {
      const [found, came] = await counted(() => connector.test({ ...asked }))
      expect([found.ok, found.code, found.message?.includes('"network.only"'), came]).toEqual([false, 'host_refused', true, 0])
    }
  })

  test.each(Object.keys(DATABASES))('from a connection to a database: %s', async (system) => {
    const connectorFor = async (...only: string[]) => createSqlConnector({ connectionOf: async () => ({ settings: DATABASES[system]!(), password: 'not-a-secret' }), ...(await networkWith(...only)) })
    const [found, came] = await counted(async () => (await connectorFor('db.example.test', `127.0.0.1:${port + 1}`)).test(asked))
    expect([found.ok, found.code, found.message, came]).toEqual([false, 'host_refused', `The database of the connection "erp" was not called, because ${WHY}`, 0])
    const [named, lineCame] = await counted(async () => (await connectorFor(`127.0.0.1:${port}`)).test(asked))
    expect([named.code === 'host_refused', lineCame > 0]).toEqual([false, true])
  })

  test('from a connection to a server for files', async () => {
    const connectorFor = async (...only: string[]) =>
      createSftpConnector({ connectionOf: async () => ({ settings: { host: '127.0.0.1', port, user: 'reader', folder: '/out', sign_in: 'password', host_key: `SHA256:${'A'.repeat(43)}` }, secret: 'not-a-secret' }), ...(await networkWith(...only)) })
    const [found, came] = await counted(async () => (await connectorFor('files.example.test')).test(asked))
    expect([found.ok, found.code, found.message, came]).toEqual([false, 'host_refused', `The system "erp" was not called, because ${WHY}`, 0])
    const [named, lineCame] = await counted(async () => (await connectorFor('127.0.0.1')).test(asked))
    expect([named.code === 'host_refused', lineCame > 0]).toEqual([false, true])
  })

  test.each(Object.keys(INDEXES))('from an index that lies in a database: %s', async (store) => {
    const linesFor = async (...only: string[]) => new DatabaseLines({ connectionOf: async () => ({ settings: INDEXES[store]!() as unknown as CompanyIndexSettings, secret: 'not-a-secret', secrets: [] }), ...(await networkWith(...only)) } as unknown as ConstructorParameters<typeof DatabaseLines>[0])
    const failed = async (open: DatabaseLines) => open.with({ areaId: 'finance', connection: 'docs', timeoutMs: 2_000 }, 'the index', (_line, signal) => new Promise((_, fail) => signal.addEventListener('abort', () => fail(new Error('over'))))).catch((error: unknown) => error as { code?: string; message: string })
    const [found, came] = await counted(async () => failed(await linesFor('db.example.test')) as Promise<{ code?: string; message: string }>)
    expect([found.code, found.message, came]).toEqual(['host_refused', `The index was not called, because ${WHY}`, 0])
  })

  test('from a program in a box, also when its call names the site', async () => {
    const { mayCall } = await networkWith('docs.example.test', '.shop.example.test')
    const said: object[] = []
    const site = (only: boolean) => new SiteLines(['*.example.test'], { inside: [], resolve: async () => [], ...(only && { mayCall }) }, async (head) => void said.push(head))
    await site(true).open(1, 'pay.example.test', 443)
    await site(true).open(2, 'www.shop.example.test', 443)
    await site(false).open(3, 'pay.example.test', 443)
    expect(said).toEqual([
      { do: 'site', line: 1, open: false, why: 'The settings name the only hosts that may be called (network.only), and this site is none of them.' },
      { do: 'site', line: 2, open: false, why: 'There is no such site.' },
      { do: 'site', line: 3, open: false, why: 'There is no such site.' },
    ])
  })
})

test('whoever wraps the failure of the network does not hide that the call never left', () => {
  const inside = new Error('fetch failed', { cause: new Error('again', { cause: new HostNotNamed('erp.example.test') }) })
  expect(whyBroken(inside, 'the system "erp"')).toEqual({ kind: 'not_sent', code: 'host_refused', message: `the system "erp" was not called, because ${WHY.replace('127.0.0.1', 'erp.example.test')}`, mayPass: false })
  const round = new Error('round') as Error & { cause?: unknown }
  round.cause = round
  expect(whyBroken(round, 'the system').code).toBe('connection_lost')
})
