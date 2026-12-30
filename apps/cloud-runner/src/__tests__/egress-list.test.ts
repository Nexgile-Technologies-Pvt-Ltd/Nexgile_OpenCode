/** RDY-6: the list of a hosted Runtime changes while its gateway runs (egress-list.ts), on real sockets with a made-up platform. */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createServer, type Server } from 'node:net'
import net from 'node:net'
import { type EgressGateway, readGatewayConfig, startEgressGateway } from '../egress-gateway.ts'
import { entriesOf, readListAddress } from '../egress-list.ts'
import { setLogWriters } from '../log.ts'

const KEY = 'k'.repeat(43)
const lines: string[] = []
let restore: () => void
let answer: () => Response | Promise<Response>
let asked: Array<string | null>
let platform: ReturnType<typeof Bun.serve>
let system: Server
let gateway: EgressGateway | null = null

beforeEach(async () => {
  lines.length = 0
  asked = []
  answer = () => Response.json({ allow: [] })
  restore = setLogWriters({ info: (line) => lines.push(line), warn: (line) => lines.push(line), error: (line) => lines.push(line) })
  platform = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => (asked.push(request.headers.get('authorization')), answer()) })
  // says back what it hears, for as long as somebody listens
  system = createServer((socket) => socket.on('error', () => {}).pipe(socket))
  await new Promise<void>((done) => system.listen(0, '127.0.0.1', done))
})
afterEach(async () => {
  await gateway?.close()
  gateway = null
  restore()
  await platform.stop(true)
  system.close()
})

const portOf = () => (system.address() as net.AddressInfo).port
const env = (more: Record<string, string> = {}) => ({
  NEXGILE_ENV: 'staging', NEXGILE_EGRESS_HOST: '127.0.0.1', NEXGILE_EGRESS_PORT: '0', NEXGILE_EGRESS_WORKSPACE_ID: 'hosted-1', NEXGILE_EGRESS_ONLY_LISTED: '1', NEXGILE_EGRESS_LIST_URL: `http://127.0.0.1:${platform.port}/list`, NEXGILE_EGRESS_LIST_KEY: KEY,
  NEXGILE_EGRESS_PRIVATE_ALLOW: `erp.acme.test:${portOf()},crm.acme.test:${portOf()}`, ...more,
})
async function start(more: Record<string, string> = {}): Promise<EgressGateway> {
  const { config, problems } = readGatewayConfig(env(more))
  if (!config) throw new Error(problems.join('\n'))
  return (gateway = await startEgressGateway(config, { listEveryMs: 20, lookup: async () => [{ address: '127.0.0.1', family: 4 }] }))
}
/** The first line of the answer to CONNECT, and the open connection. */
async function connect(name: string, port = portOf()): Promise<{ said: string; socket: net.Socket; closed: Promise<void> }> {
  const socket = net.connect(gateway!.port, '127.0.0.1')
  const closed = new Promise<void>((done) => socket.on('close', () => done()))
  const said = await new Promise<string>((done) => {
    socket.once('data', (data) => done(data.toString().split('\r\n')[0]!))
    socket.write(`CONNECT ${name}:${port} HTTP/1.1\r\nHost: ${name}:${port}\r\n\r\n`)
  })
  return { said, socket, closed }
}
async function until(what: () => boolean): Promise<void> {
  for (const end = Date.now() + 5_000; !what(); await Bun.sleep(10)) if (Date.now() > end) throw new Error('it did not come to that')
}
const events = (name: string) => lines.filter((line) => line.includes(` ${name} `)).map((line) => JSON.parse(line.slice(line.indexOf('{'))) as Record<string, unknown>)

test('an address that is allowed later works without a new start, and one that is taken away is closed at once, also what is open', async () => {
  await start()
  await until(() => events('egress.list').length === 1)
  expect((await connect('erp.acme.test')).said).toContain('403')
  answer = () => Response.json({ allow: [`erp.acme.test:${portOf()}`, `crm.acme.test:${portOf()}`] })
  await until(() => events('egress.list').length === 2)
  const [erp, crm] = [await connect('erp.acme.test'), await connect('crm.acme.test')]
  expect([erp.said, crm.said]).toEqual(['HTTP/1.1 200 Connection Established', 'HTTP/1.1 200 Connection Established'])

  answer = () => Response.json({ allow: [`crm.acme.test:${portOf()}`] })
  await erp.closed
  expect((await connect('erp.acme.test')).said).toContain('403')
  // the other one is not touched
  const back = new Promise<string>((done) => crm.socket.once('data', (data) => done(data.toString())))
  crm.socket.write('still here')
  expect(await back).toBe('still here')
  expect(events('egress.list').at(-1)).toEqual({ workspaceId: 'hosted-1', allowListEntries: 1, closed: 1 })
  expect(new Set(asked)).toEqual(new Set([`Bearer ${KEY}`]))
  expect(lines.join('\n')).not.toContain(KEY)
})

test('while the platform is away, or says something else, the list of before holds', async () => {
  answer = () => new Response('gone', { status: 500 })
  await start({ NEXGILE_EGRESS_ALLOWED_DOMAINS: `erp.acme.test:${portOf()}` })
  await until(() => events('egress.list_away').length === 1)
  // until the first answer, the list that the machine was made with
  expect((await connect('erp.acme.test')).said).toContain('200')
  answer = () => Response.json({ allow: [`crm.acme.test:${portOf()}`] })
  await until(() => events('egress.list').length === 1)
  for (const wrong of [() => new Response('<html>'), () => Response.json({}), () => Response.json({ allow: ['http://x'] }), () => Response.json({ allow: [7] }), () => new Response('{"allow":['), () => Response.redirect('http://127.0.0.1:1/')]) {
    answer = wrong
    const before = asked.length
    await until(() => asked.length > before + 1)
    expect((await connect('crm.acme.test')).said).toContain('200')
    expect((await connect('erp.acme.test')).said).toContain('403')
  }
  await platform.stop(true)
  await Bun.sleep(100)
  expect((await connect('crm.acme.test')).said).toContain('200')
  // said once, not every ten seconds
  expect(events('egress.list_away').map(({ reason }) => reason)).toEqual(['status_500', 'no_list'])
})

test('the address of the list is a whole one, with a key, and only where the list is all that is allowed', () => {
  const problemsOf = (more: Record<string, string>) => {
    const problems: string[] = []
    readListAddress({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_ONLY_LISTED: '1', NEXGILE_EGRESS_LIST_URL: 'https://app.example.test/list', NEXGILE_EGRESS_LIST_KEY: KEY, ...more }, problems)
    return problems.map((one) => one.split(' ')[0])
  }
  expect(problemsOf({})).toEqual([])
  for (const url of ['http://app.example.test/list', 'http://127.0.0.1/list', 'nothing', 'https://a:b@app.example.test/', 'https://app.example.test/?key=1', '']) expect(problemsOf({ NEXGILE_EGRESS_LIST_URL: url })).toEqual(['NEXGILE_EGRESS_LIST_URL'])
  for (const key of ['', 'short', `${KEY} `.repeat(2)]) expect(problemsOf({ NEXGILE_EGRESS_LIST_KEY: key })).toEqual(['NEXGILE_EGRESS_LIST_KEY'])
  expect(problemsOf({ NEXGILE_EGRESS_ONLY_LISTED: '0' })).toEqual(['NEXGILE_EGRESS_LIST_URL'])
  expect(readListAddress({}, [])).toBeNull()
  expect([entriesOf(null), entriesOf([]), entriesOf({ allow: Array.from({ length: 1_001 }, () => 'a.test') }), entriesOf({ allow: ['a.test', '1.2.3.4'] })]).toEqual([null, null, null, null])
  expect(entriesOf({ allow: ['a.test', '*.b.test:8443'] })?.map(({ text }) => text)).toEqual(['a.test', '*.b.test:8443'])
})
