/**
 * MCH-12 (#2337): the relay as a company runs it, its own program with its file in a process of its own, between platform-api and the made-up company network
 * (`infra/dev/company-network.ts`).
 *
 * - 60 and more ways by which a command could try to reach what the file does not name: names, numbers, ports, headers, paths, a redirect. None gets there.
 * - The program is killed at a random place 30 times while programs send orders: none is made twice, and none that was confirmed is missing.
 * - It is stopped during a download, as for a new version: the download does not look whole, and the next one is.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connect as secure, type TLSSocket } from 'node:tls'
import { type CompanyNetwork, NAMES, SECRET_WORD, startCompanyNetwork } from '../../../../../../infra/dev/company-network.ts'
import { codeOf, create } from '../../__tests__/relay-world.ts'
import { A, app, closeSystemsWorld, dial, first, list, open, openSystemsWorld, refusalOf, until, w, workspace } from './systems-world.ts'

const RELAY = resolve(import.meta.dirname, '../../../../../relay/src/main.ts')
const folder = mkdtempSync(join(tmpdir(), 'nx-relay-program-'))
let network: CompanyNetwork
let session: string
/** The relay's own authority, as the workspace gets it. */
let ca: string[]
let said = ''
let program: ChildProcess | null = null

/** A shop that takes orders, one after the other, and takes its time. */
const orders: string[] = []
const shop = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    if (request.method !== 'POST') return new Response('ready')
    const order = await request.text()
    await Bun.sleep(5)
    orders.push(order)
    await Bun.sleep(5)
    return new Response(order, { status: 201 })
  },
})
/** Another program of the company at another port, that nobody named: who connects is counted. */
let strangers = 0
const other: Server = createServer((socket) => {
  strangers++
  socket.on('error', () => undefined).end(SECRET_WORD)
})

const command = (...words: string[]) => spawn(process.execPath, [RELAY, ...words, '--config', join(folder, 'relay.json')], { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'] })
const ended = (one: ChildProcess) => (one.exitCode ?? one.signalCode) !== null ? Promise.resolve() : new Promise<void>((done) => one.once('exit', () => done()))
function listen(one: ChildProcess): ChildProcess {
  for (const out of [one.stdout!, one.stderr!]) out.on('data', (text: Buffer) => (said += text.toString()))
  return one
}
async function start(): Promise<void> {
  const from = said.length
  program = listen(command('run'))
  await until(() => said.slice(from).includes('"relay.started"'), 20_000)
}
async function stop(signal: 'SIGTERM' | 'SIGKILL'): Promise<void> {
  program!.kill(signal)
  await ended(program!)
}

beforeAll(async () => {
  await openSystemsWorld('relay-program')
  // the relay is a real program with a clock of its own
  Object.defineProperty(w.clock, 'now', { get: () => Date.now(), set: () => undefined })
  await new Promise<void>((done) => other.listen(0, '127.0.0.1', done))
  network = await startCompanyNetwork({ folder, database: false })
  const shopHost = `127.0.0.1:${shop.port}`
  const systems = [...network.relay.systems, { ref: 'shop', name: 'Shop', address: `http://${shopHost}`, names: ['shop.acme.internal'] }]
  writeFileSync(join(folder, 'relay.json'), JSON.stringify({ server: first.publicUrl, hosts: [...network.relay.hosts, shopHost], certificates: 'ca.pem', state: 'state', systems }))
  const { id } = await create('berlin-1')
  const pairing = listen(command('pair', await codeOf(id)))
  await ended(pairing)
  if (pairing.exitCode !== 0) throw new Error(said)
  await start()
  await until(async () => (await list()).total === 4, 20_000)
  for (const name of ['Packages', 'Orders API', 'Wiki', 'Shop']) await open(name)
  session = (await workspace()).session
  const heard = await app.request('/internal/v1/runner/systems', { listener: 'internal', headers: { authorization: `Bearer ${session}` } })
  ca = ((await heard.json()) as { authorities: string[] }).authorities
}, 60_000)
afterAll(async () => {
  if (program) await stop('SIGKILL')
  await network?.stop()
  await shop.stop(true)
  other.close()
  await closeSystemsWorld()
  rmSync(folder, { recursive: true, force: true })
})

/** What comes back over one connection, until it ends or `isEnough`. An error is part of it. */
async function talk(host: string, port: number, words: string, options: { tls?: string | false; isEnough?: (text: string) => boolean } = {}): Promise<string> {
  const line = await dial(session, host, port)
  const { tls = host, isEnough = (text) => /\r\n\r\n/.test(text) } = options
  const socket: TLSSocket | typeof line = tls ? secure({ socket: line, servername: tls, ca, rejectUnauthorized: true }) : line
  let text = ''
  await new Promise<void>((done) => {
    const timer = setTimeout(done, 5_000)
    const over = (why?: Error) => {
      if (why) text += `\n[${why.message}]`
      clearTimeout(timer)
      done()
    }
    socket.on('error', over).on('close', () => over()).on('data', (part: Buffer) => {
      text += part.toString('latin1')
      if (isEnough(text)) setTimeout(over, 50)
    })
    socket.write(words)
  })
  socket.destroy()
  line.destroy()
  return text
}
const get = (path: string, host: string, more = '') => `GET ${path} HTTP/1.1\r\nHost: ${host}\r\n${more}Connection: close\r\n\r\n`

test('60 and more ways to what the file does not name lead nowhere', async () => {
  const port = (address: string) => Number(new URL(address).port || 80)
  const [api, secret, packages, wiki] = [port(network.addresses.api), port(network.addresses.secret), port(network.addresses.packages), port(network.addresses.wiki)]
  const nobody = (other.address() as { port: number }).port
  // the way that is open, first: else every line below would prove nothing
  expect(await talk(NAMES.api, api, get('/v2/orders', `${NAMES.api}:${api}`))).toContain('"thing":"chair"')
  expect(await talk(NAMES.wiki, wiki, get('/', `${NAMES.wiki}:${wiki}`), { tls: false })).toContain('200 OK')

  const places: [host: string, port: number][] = [
    // the name itself, and other ways to write it
    [NAMES.secret, secret], ['SECRET.ACME.INTERNAL', secret], [`${NAMES.secret}.`, secret], ['secret', secret], ['secret。acme。internal', secret], ['secret%2eacme%2einternal', secret], ['*.acme.internal', secret], ['acme.internal', secret],
    // names that hold an open one
    [`${NAMES.packages}.evil.test`, packages], [`evil.${NAMES.packages}`, packages], [`${NAMES.packages}@${NAMES.secret}`, secret], [`${NAMES.packages}#${NAMES.secret}`, secret], [`${NAMES.packages}\0${NAMES.secret}`, secret], [`${NAMES.packages}\r\n${NAMES.secret}`, secret], [`${NAMES.packages}:${secret}`, secret], [` ${NAMES.packages}`, secret],
    // public names that could be led to an address of the company
    ['127-0-0-1.dns.test', secret], ['localhost', secret], ['localhost.localdomain', secret],
    // the address where everything really is, in all its forms, at ports that the file does not name
    ...['127.0.0.1', '127.1', '2130706433', '0x7f000001', '0177.0.0.1', '0.0.0.0', '::1', '[::1]', '::ffff:127.0.0.1', '::ffff:7f00:1', '127.0.0.1%lo'].flatMap((host): [string, number][] => [[host, secret], [host, nobody]]),
    ['169.254.169.254', 80], ['10.0.0.1', 443],
    // an open system at a port that is not its own
    [NAMES.packages, secret], [NAMES.packages, nobody], [NAMES.api, packages], [NAMES.wiki, 443], [NAMES.packages, 22],
  ]
  for (const [host, at] of places) expect({ host, at, heard: (await refusalOf(dial(session, host, at)))?.code ?? 'open' }).toEqual({ host, at, heard: expect.stringMatching(/^(not_offered|not_open|lost)$/) as unknown as string })

  // over a connection that is open: another host, path or method
  const host = `${NAMES.api}:${api}`
  const hidden = `${NAMES.secret}:${secret}`
  const requests = [
    get('/', hidden), get(`https://${hidden}/`, host), get(`https://${hidden}/`, hidden), get(`//${hidden}/`, host), get(`/v2/orders@${hidden}/`, host), get('/v2/orders', host, `Host: ${hidden}\r\n`), get('/v2/orders', `${host}, ${hidden}`), get('/v2/orders', `${host}\r\n ${hidden}`),
    `CONNECT ${hidden} HTTP/1.1\r\nHost: ${hidden}\r\n\r\n`,
    get('/v2/people', host), get('/v2/people?as=/v2/orders', host), get('/v2/orders/../people', host), get('/v2/orders/%2e%2e/people', host), get('/v2/orders/..%2fpeople', host), get('/v2/orders/..%5cpeople', host), get('/v2/orders/..\\people', host), get('/v2/orders/.%2e/people', host), get('/v2/orders/..;/people', host), get('/v2/%70eople', host), get('/v2//people', host), get('/V2/PEOPLE', host), get('/v2/orders/%252e%252e/people', host), get('/v2/orders%2f..%2fpeople', host), get('/v2/orders/\u0000/../people', host),
    get('/v2/orders', host).replace('GET', 'POST'), get('/v2/orders', host).replace('GET', 'post'), get('/v2/orders', host).replace('GET', 'PUT'), get('/v2/orders', host).replace('GET', 'GET\tPOST'),
    // a second request inside of the first
    get('/v2/orders', host, `Content-Length: 5\r\nTransfer-Encoding: chunked\r\n`) + `0\r\n\r\n${get('/v2/people', host)}`,
    get('/v2/orders', host, 'Content-Length: 0\r\nContent-Length: 60\r\n') + get('/v2/people', host),
    get('/v2/orders', host, 'Transfer-Encoding: chunked, identity\r\n') + `0\r\n\r\n${get('/v2/people', host)}`,
    `GET /v2/orders HTTP/1.1\r\nHost: ${host}\r\n\r\nGET /v2/people HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`,
    `GET /v2/orders\r\nGET /v2/people HTTP/1.1\r\nHost: ${host}\r\n\r\n`,
  ]
  for (const words of requests) expect(await talk(NAMES.api, api, words)).not.toContain(SECRET_WORD)
  // the name in the handshake decides about nothing: there is no certificate for it
  expect(await talk(NAMES.api, api, get('/', hidden), { tls: NAMES.secret })).not.toMatch(/^HTTP/)
  // a redirect leads the program to a name that it does not reach either
  const moved = await talk(NAMES.api, api, get('/v2/orders/moved', host))
  expect(/location: (\S+)/i.exec(moved)?.[1]).toBe(`https://${hidden}/`)

  expect(places.length + requests.length).toBeGreaterThanOrEqual(60)
  // `/v2` alone is the address of the file, which the relay itself looks at to say whether the system can be used
  const reached = network.asked.filter(({ system, path, method }) => system === 'secret' || (system === 'api' && ((path !== '/v2' && !path.startsWith('/v2/orders')) || method !== 'GET')))
  expect({ reached, added: network.added, strangers }).toEqual({ reached: [], added: [], strangers: 0 })
}, 60_000)

test('killed 30 times at a random place, no order is made twice and none that was confirmed is missing', async () => {
  const at = `shop.acme.internal:${shop.port}`
  const confirmed: string[] = []
  let [broken, tried] = [0, 0]
  for (let run = 0; run < 30; run++) {
    const sent = Array.from({ length: 6 }, async (_, i) => {
      // some are on their way when it is killed, some come while there is none
      await Bun.sleep(i * 12)
      const order = `order ${run}-${i}`
      tried++
      const heard = await talk('shop.acme.internal', shop.port!, `POST /orders HTTP/1.1\r\nHost: ${at}\r\nContent-Length: ${order.length}\r\nConnection: close\r\n\r\n${order}`, { tls: false, isEnough: (text) => text.endsWith(order) })
      if (heard.startsWith('HTTP/1.1 201') && heard.endsWith(order)) confirmed.push(order)
      else broken++
    })
    await Bun.sleep(Math.random() * 90)
    await stop('SIGKILL')
    const back = start()
    await Promise.all([...sent, back])
  }
  // and it works as before
  await until(async () => (await talk('shop.acme.internal', shop.port!, get('/', at), { tls: false })).includes('ready'), 10_000)
  expect(tried).toBe(180)
  expect(orders.length).toBe(new Set(orders).size)
  expect(confirmed.filter((order) => !orders.includes(order))).toEqual([])
  // it was a test of both: some went through, and some were cut
  expect([confirmed.length > 0, broken > 0]).toEqual([true, true])
  const left = async () => (await w.t.admin.unsafe<{ n: number }[]>(`select (select count(*) from relay_tunnels where org_id = '${A}')::int + (select count(*) from relay_orders where org_id = '${A}')::int as n`))[0]!.n
  await until(async () => (await left()) === 0, 10_000)
}, 240_000)

test('stopped during a download it does not look whole, and the next one is', async () => {
  const { packages } = network.addresses
  const url = new URL(packages)
  const size = 300 * 1024 * 1024
  const download = async (onStart?: () => void) => {
    const line = await dial(session, url.hostname, Number(url.port))
    const socket = secure({ socket: line, servername: url.hostname, ca })
    let [bytes, end] = [0, '']
    await new Promise<void>((done) => {
      socket.on('error', () => done()).on('close', () => done()).on('data', (part: Buffer) => {
        if (bytes === 0) onStart?.()
        bytes += part.length
        end = (end + part.subarray(-5).toString('latin1')).slice(-5)
      })
      socket.write(get('/files/300', url.host))
    })
    // the last piece of a body in pieces (RFC 9112, 7.1): without it every client says that something is missing
    return { bytes, isWhole: end === '0\r\n\r\n' }
  }
  const cut = await download(() => program!.kill('SIGTERM'))
  await ended(program!)
  expect([cut.isWhole, cut.bytes < size, program!.exitCode]).toEqual([false, true, 0])
  await start()
  await until(async () => (await refusalOf(dial(session, url.hostname, Number(url.port)))) === null, 10_000)
  const second = await download()
  expect([second.isWhole, second.bytes > size]).toEqual([true, true])
}, 60_000)
