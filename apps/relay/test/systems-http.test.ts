/** MCH-12 (#2337): requests of programs in a workspace to an `https` or `http` system, from the line of Nexgile to a made-up company server. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server as NetServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { certificateFor, newAuthority } from '../../../infra/dev/authority.ts'
import { hostEntryOf } from '../src/hosts.ts'
import { type Lines, linesOf, systemsOf, textOf } from './lines.ts'

const company = newAuthority('Acme company')
const folder = mkdtempSync(join(tmpdir(), 'nexgile-systems-'))
let server: ReturnType<typeof Bun.serve>
let other: ReturnType<typeof Bun.serve>
let raw: NetServer
let rawPort = 0
/** What a server that speaks by hand does with a connection. */
let byHand: (socket: Socket) => void
let lines: Lines
let seen: { method: string; url: string; headers: Record<string, string>; bytes: number }[] = []
const BIG = 300 * 1024 * 1024

beforeAll(async () => {
  const { cert, key } = certificateFor(company, ['localhost'])
  const options = {
    port: 0,
    hostname: '127.0.0.1',
    tls: { cert, key },
    async fetch(req: Request, s: Bun.Server<undefined>) {
      const url = new URL(req.url)
      let bytes = 0
      if (url.pathname === '/npm/socket') return s.upgrade(req) ? undefined : new Response('no', { status: 400 })
      for await (const part of req.body ?? []) bytes += part.byteLength
      seen.push({ method: req.method, url: `${url.pathname}${url.search}`, headers: Object.fromEntries(req.headers), bytes })
      if (url.pathname === '/npm/big') {
        let left = BIG
        return new Response(new ReadableStream({ pull: (c) => (left > 0 ? (c.enqueue(new Uint8Array(1 << 20)), void (left -= 1 << 20)) : c.close()) }), { headers: { 'content-length': String(BIG) } })
      }
      if (url.pathname === '/npm/away') return Response.redirect('https://elsewhere.acme.internal/secret', 302)
      if (url.pathname === '/npm/none') return new Response(null, { status: 204 })
      return new Response(`hello ${url.pathname}`, { headers: { 'x-own': 'yes', 'keep-alive': 'timeout=5', 'alt-svc': 'h3=":443"' } })
    },
    websocket: { message: (ws: Bun.ServerWebSocket, m: string | Buffer) => void ws.send(`back:${m}`) },
  }
  server = Bun.serve(options)
  other = Bun.serve(options)
  raw = createServer((socket) => byHand(socket.on('error', () => undefined)))
  await new Promise<void>((resolve) => raw.listen(0, '127.0.0.1', resolve))
  rawPort = (raw.address() as { port: number }).port
  process.env.SYSTEMS_TEST_PASSWORD = 'pa:ss wörd'
  const systems = systemsOf(
    { ref: 'packages', address: `https://localhost:${server.port}/npm`, names: ['npm.acme.internal'], signIn: { user: 'reader', password: { env: 'SYSTEMS_TEST_PASSWORD' } } },
    { ref: 'by-hand', address: `http://localhost:${rawPort}`, connections: 2 },
    { ref: 'narrow', address: `https://localhost:${other.port}`, names: ['orders.acme.internal'], allow: [{ path: '/orders/*', methods: ['GET', 'HEAD'] }, { path: '/orders/new', methods: ['POST'] }], signIn: { header: 'X-Api-Key', value: 'k-1' } },
    { ref: 'gone', address: 'http://localhost:1' },
    { ref: 'unlisted', address: 'http://unlisted.acme.internal' },
  )
  lines = linesOf(systems, { hosts: [`localhost:${server.port}`, `localhost:${other.port}`, `localhost:${rawPort}`, 'localhost:1'].map((h) => hostEntryOf(h)!), ca: [company.certificate], connectMs: 3000 }, folder)
})
afterAll(() => {
  lines.stop()
  void server.stop(true)
  void other.stop(true)
  raw.close()
  rmSync(folder, { recursive: true, force: true })
})
beforeEach(() => {
  seen = []
})

const ask = (ref: string, host: string, text: string) => said(lines.openTls(ref, host), text)
/** The server that speaks by hand, as another file of a relay names it. */
const byHandAs = (more: object, path = ''): Lines => linesOf(systemsOf({ ref: 'by-hand', address: `http://localhost:${rawPort}${path}`, ...more }), { hosts: [hostEntryOf(`localhost:${rawPort}`)!] }, folder)
const said = async (opening: ReturnType<Lines['open']>, text: string): Promise<string> => {
  const line = await opening
  line.program.write(text)
  const answer = await textOf(line.program)
  line.program.destroy()
  await line.over
  return answer
}
const get = (path: string, host: string, more = '') => `GET ${path} HTTP/1.1\r\nHost: ${host}:${server.port}\r\n${more}Connection: close\r\n\r\n`

test('a request arrives with the user of the file, under the name of the address, and the answer comes back', async () => {
  const answer = await ask('packages', 'npm.acme.internal', get('/npm/@acme%2fprices?a=1', 'npm.acme.internal', 'Authorization: Bearer of-the-program\r\nX-Kept: 1\r\nTE: trailers\r\n'))
  expect(answer).toStartWith('HTTP/1.1 200 OK\r\n')
  expect(answer).toEndWith('hello /npm/@acme%2fprices')
  expect(answer).toContain('x-own: yes')
  expect(answer.toLowerCase()).not.toMatch(/alt-svc|keep-alive: timeout/)
  expect(seen).toHaveLength(1)
  expect(seen[0]!.url).toBe('/npm/@acme%2fprices?a=1')
  expect(seen[0]!.headers).toMatchObject({ host: `localhost:${server.port}`, 'x-kept': '1', authorization: `Basic ${Buffer.from('reader:pa:ss wörd').toString('base64')}` })
  expect(seen[0]!.headers.te).toBeUndefined()
})

test('several requests go over one connection, with bodies of a length and in pieces, and each is counted', async () => {
  const line = await lines.openTls('packages', 'localhost')
  const text = textOf(line.program)
  const head = (path: string) => `POST ${path} HTTP/1.1\r\nHost: localhost:${server.port}\r\n`
  line.program.write(`${head('/npm/one')}Content-Length: 5\r\n\r\nhello${head('/npm/two')}Transfer-Encoding: chunked\r\nExpect: 100-continue\r\n\r\n3\r\nabc\r\n4;x=y\r\ndefg\r\n0\r\nX-Last: 1\r\n\r\n${get('/npm/none', 'localhost')}`)
  const answers = await text
  await line.over
  expect(seen.map((s) => [s.method, s.url, s.bytes])).toEqual([['POST', '/npm/one', 5], ['POST', '/npm/two', 7], ['GET', '/npm/none', 0]])
  expect([...answers.matchAll(/HTTP\/1\.1 (\d{3})/g)].map((m) => m[1])).toEqual(['200', '100', '200', '204'])
  expect(line.words.filter((w) => w.t === 'count').at(-1)).toEqual({ t: 'count', requests: 3 })
  expect(lines.log.findLast((l) => l.event === 'system.used')!.fields).toMatchObject({ system: 'packages', workspace: 'Payments', person: 'editor@acme.test', requests: 3, failed: null })
})

test('a redirect is handed to the program and not followed', async () => {
  const answer = await ask('packages', 'localhost', get('/npm/away', 'localhost'))
  expect(answer).toStartWith('HTTP/1.1 302')
  expect(answer.toLowerCase()).toContain('location: https://elsewhere.acme.internal/secret')
  expect(seen.map((s) => s.url)).toEqual(['/npm/away'])
})

test('a long answer passes at over 50 MB in a second and is kept nowhere', async () => {
  const line = await lines.openTls('packages', 'localhost')
  // The server of this test and its reader make waste of their own, more on a busy machine: what is kept is what stays after a collection
  const inUse = () => (Bun.gc(true), process.memoryUsage().rss)
  const before = inUse()
  let most = 0
  let got = 0
  let next = 0
  const began = performance.now()
  line.program.write(get('/npm/big', 'localhost'))
  await new Promise<void>((resolve) => line.program.on('data', (part: Buffer) => {
    got += part.length
    if (got < next) return
    next = got + BIG / 10
    most = Math.max(most, inUse())
  }).once('close', resolve).once('end', resolve))
  const perSecond = got / 1048576 / ((performance.now() - began) / 1000)
  expect(got).toBeGreaterThanOrEqual(BIG)
  expect(perSecond).toBeGreaterThan(50)
  expect(most - before).toBeLessThan(150 * 1048576)
  await line.over
}, 60_000)

test('a program that does not read makes the system wait', async () => {
  const line = await lines.openTls('packages', 'localhost')
  line.program.once('data', () => line.program.pause())
  line.program.write(get('/npm/big', 'localhost'))
  await Bun.sleep(700)
  line.program.destroy()
  await line.over
  const { bytesDown } = lines.log.findLast((l) => l.event === 'system.used')!.fields as { bytesDown: number }
  expect(bytesDown).toBeGreaterThan(1048576)
  expect(bytesDown).toBeLessThan(12 * 1048576)
})

test('an open connection of another kind goes on as bytes', async () => {
  const line = await lines.openTls('packages', 'localhost')
  let got = Buffer.alloc(0)
  line.program.on('data', (part: Buffer) => (got = Buffer.concat([got, part])))
  line.program.write(`GET /npm/socket HTTP/1.1\r\nHost: localhost:${server.port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${Buffer.alloc(16).toString('base64')}\r\n\r\n`)
  while (!got.includes('\r\n\r\n')) await Bun.sleep(5)
  expect(got.toString('latin1')).toStartWith('HTTP/1.1 101')
  const masked = [0x81, 0x82, 0, 0, 0, 0, 0x68, 0x69]
  line.program.write(Buffer.from(masked))
  while (!got.includes('back:hi')) await Bun.sleep(5)
  line.program.destroy()
  await line.over
})

test('a relay that is told to end while a line is made begins nothing over it', async () => {
  let came = 0
  byHand = (socket) => (came++, socket.destroy())
  const ending = linesOf(systemsOf({ ref: 'by-hand', address: `http://localhost:${rawPort}` }), { hosts: [hostEntryOf(`localhost:${rawPort}`)!] }, folder, { isToldToEnd: true })
  const line = await ending.open('by-hand', 'localhost')
  expect(await textOf(line.program)).toBe('')
  await line.over
  await Bun.sleep(50)
  expect(came).toBe(0)
  ending.stop()
})

test('only the paths and methods of the file are let through', async () => {
  const from = (method: string, path: string) => ask('narrow', 'orders.acme.internal', `${method} ${path} HTTP/1.1\r\nHost: orders.acme.internal:${other.port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n`)
  expect(await from('GET', '/orders/7')).toEndWith('hello /orders/7')
  expect(seen[0]!.headers['x-api-key']).toBe('k-1')
  expect(await from('POST', '/orders/new')).toStartWith('HTTP/1.1 200')
  expect(await from('POST', '/orders/7')).toMatch(/^HTTP\/1\.1 405 [^]*\{"error":"orders\.acme\.internal is not open for POST here\. The relay's file says what is let through\."\}$/)
  seen = []
  const refused = ['/', '/order', '/orders', '/ordersx/1', '/secret', '/orders/../secret', '/orders/%2e%2e/secret', '/orders/%2E%2E%2Fsecret', '/orders/..%2fsecret', '/orders/%252e%252e/secret', '/orders/%25252e%25252e/secret', '/orders/%252e%252e/secret%25zz', '/orders/..%20/secret', '//orders/secret', '///orders//secret', '/%2Forders/secret', '//orders', '/orders/..;/secret', '/orders/..;a=b/secret', '/orders\\..\\secret', '/orders/%5c..%5csecret', '/orders/./x', '/orders/%00', '/orders/%zz', '/%6frders%2f..%2fsecret', '//secret', '/ORDERS/7', `https://orders.acme.internal:${other.port}/secret`, 'https://elsewhere.acme.internal/orders/1', '*', '/orders/7#/../x']
  for (const path of refused) expect([path, (await from('GET', path)).slice(0, 12)]).toEqual([path, expect.stringMatching(/^HTTP\/1\.1 4/)])
  expect(await from('CONNECT', 'secret.acme.internal:443')).toStartWith('HTTP/1.1 4')
  expect(seen).toEqual([])
}, 30_000)

test('a header that asks a server for another method or path is held to the file too', async () => {
  const from = (method: string, path: string, more: string) => ask('narrow', 'orders.acme.internal', `${method} ${path} HTTP/1.1\r\nHost: orders.acme.internal:${other.port}\r\n${more}\r\nConnection: close\r\n\r\n`)
  for (const name of ['X-HTTP-Method-Override', 'X-HTTP-Method', 'x-method-override', 'X_HTTP_METHOD_OVERRIDE']) {
    expect(await from('POST', '/orders/new', `${name}: delete`)).toMatch(/^HTTP\/1\.1 405 [^]*is not open for DELETE here/)
  }
  for (const name of ['X-Original-URL', 'X-Rewrite-URL', 'x_original_url']) {
    for (const to of ['/secret', '/orders/../secret', 'https://orders.acme.internal/secret', '']) expect([name, to, await from('GET', '/orders/7', `${name}: ${to}`)]).toEqual([name, to, expect.stringMatching(/^HTTP\/1\.1 403/)])
  }
  expect(seen).toEqual([])
  expect(await from('GET', '/orders/7', 'X-Original-URL: /orders/7?a=1\r\nX-HTTP-Method-Override: HEAD')).toStartWith('HTTP/1.1 200')
  // where the file names no path and no method there is nothing to hold it to
  byHand = (socket) => socket.once('data', (d) => (expect(d.toString()).toContain('X-Original-URL: /secret'), socket.end('HTTP/1.1 204 No Content\r\n\r\n')))
  expect(await said(lines.open('by-hand', 'localhost'), `POST / HTTP/1.1\r\nHost: localhost:${rawPort}\r\nX-Original-URL: /secret\r\nConnection: close\r\n\r\n`)).toStartWith('HTTP/1.1 204')
}, 30_000)

test('no connection is changed to one whose requests nobody reads, unless everything is open', async () => {
  // a server that speaks HTTP/2 on the same port: what comes after its answer is read by nobody on the way
  const heads: string[] = []
  byHand = (socket) =>
    socket.once('data', (d) => {
      heads.push(d.toString('latin1'))
      socket.write(/^upgrade: h2c\r$/im.test(heads.at(-1)!) ? 'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: h2c\r\n\r\n' : 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok')
      socket.once('data', (more) => (heads.push(more.toString('latin1')), socket.end()))
    })
  const narrow = byHandAs({}, '/open')
  const through = async (relay: Lines, wish: string) => {
    heads.length = 0
    const line = await relay.open('by-hand', 'localhost')
    line.program.write(`GET /open/x HTTP/1.1\r\nHost: localhost:${rawPort}\r\nConnection: Upgrade\r\nHTTP2-Settings: AAMAAABkAAQAAP__\r\n${wish}\r\n\r\n`)
    let got = ''
    line.program.on('data', (part: Buffer) => (got += part.toString('latin1')))
    while (!got.includes('\r\n\r\n')) await Bun.sleep(5)
    line.program.write('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\nGET /secret')
    await textOf(line.program)
    await line.over
    return [got.slice(9, 12), heads.length]
  }
  for (const wish of ['Upgrade: h2c', 'Upgrade: websocket, h2c', 'Upgrade: websocket\r\nUpgrade: h2c', 'Upgrade: TLS/1.2', 'Upgrade:  H2C']) {
    expect([wish, await through(narrow, wish)]).toEqual([wish, ['200', 1]])
    expect(heads[0]).not.toMatch(/h2c|tls/i)
  }
  expect(await through(lines, 'Upgrade: h2c')).toEqual(['101', 2])
  narrow.stop()
}, 30_000)

test('a program never gets back what the relay signed in with', async () => {
  // a server that answers TRACE as RFC 9110 says: with the request as it came
  let came = 0
  const signed = byHandAs({ signIn: { header: 'X-Api-Key', value: 'k-2' } })
  byHand = (socket) => socket.once('data', (d) => (came++, socket.end(`HTTP/1.1 200 OK\r\nContent-Type: message/http\r\nContent-Length: ${d.length}\r\n\r\n${d.toString('latin1')}`)))
  for (const line of ['TRACE / HTTP/1.1', 'trace / HTTP/1.1', 'TRACK / HTTP/1.1', 'CONNECT / HTTP/1.1', 'POST / HTTP/1.1\r\nX-HTTP-Method-Override: TRACE']) {
    const answer = await said(signed.open('by-hand', 'localhost'), `${line}\r\nHost: localhost:${rawPort}\r\nConnection: close\r\n\r\n`)
    expect([line, answer]).toEqual([line, expect.stringMatching(/^HTTP\/1\.1 405 [^]*The relay does not pass on (?:TRACE|trace|TRACK|CONNECT)\.\n$/)])
    expect(answer).not.toContain('k-2')
  }
  expect(came).toBe(0)
  signed.stop()

  // one that shows the request in a page for finding errors, or in a header, however it cuts it
  const secret = 'a long p:assword'
  const ways: [object, string][] = [
    [{ user: 'reader', password: secret }, Buffer.from(`reader:${secret}`).toString('base64')],
    [{ user: 'reader', password: secret }, secret],
    [{ token: 'token-of-20-letters!' }, 'token-of-20-letters!'],
    [{ header: 'X-Api-Key', value: 'key/of+20=letters' }, encodeURIComponent('key/of+20=letters')],
  ]
  for (const [signIn, shown] of ways) {
    const relay = byHandAs({ signIn })
    const from = (more = '') => said(relay.open('by-hand', 'localhost'), `GET / HTTP/1.1\r\nHost: localhost:${rawPort}\r\nAccept-Encoding: gzip\r\n${more}Connection: close\r\n\r\n`)
    const half = Math.floor(shown.length / 2)
    let asked = ''
    byHand = (socket) => socket.once('data', async (d) => {
      asked = d.toString('latin1')
      socket.write(`HTTP/1.1 200 OK\r\nContent-Length: ${shown.length + 13}\r\n\r\nbefore ${shown.slice(0, half)}`)
      await Bun.sleep(20)
      socket.end(`${shown.slice(half)} after`)
    })
    const cut = await from()
    expect(cut).toEndWith('\r\n\r\nbefore ')
    expect(asked).toContain('Accept-Encoding: identity\r\n')
    expect(asked).not.toContain('gzip')
    expect(relay.log.at(-1)).toMatchObject({ event: 'system.used', fields: { failed: 'wrong_answer' } })
    byHand = (socket) => socket.once('data', () => socket.end(`HTTP/1.1 200 OK\r\nX-Seen: ${shown}\r\nContent-Length: 2\r\n\r\nok`))
    expect(await from()).toMatch(/^HTTP\/1\.1 502 [^]*localhost answered with what the relay signs in to it with, so the answer was not passed on\.\n$/)
    // what only begins like it comes whole
    byHand = (socket) => socket.once('data', () => socket.end(`HTTP/1.1 200 OK\r\nContent-Length: ${half}\r\n\r\n${shown.slice(0, half)}`))
    expect(await from()).toEndWith(`\r\n\r\n${shown.slice(0, half)}`)
    relay.stop()
  }
}, 30_000)

test('a request that could be read in two ways is not sent on', async () => {
  const host = `Host: localhost:${server.port}\r\n`
  const wrong = [
    `POST /npm/x HTTP/1.1\r\n${host}Content-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\nGET /npm/y HTTP/1.1\r\n${host}\r\n`,
    `POST /npm/x HTTP/1.1\r\n${host}Content-Length: 5\r\nContent-Length: 6\r\n\r\nhelloo`,
    `POST /npm/x HTTP/1.1\r\n${host}Content-Length: +5\r\n\r\nhello`,
    `POST /npm/x HTTP/1.1\r\n${host}Content-Length: 5, 5\r\n\r\nhello`,
    `POST /npm/x HTTP/1.1\r\n${host}Transfer-Encoding: chunked, identity\r\n\r\n0\r\n\r\n`,
    `POST /npm/x HTTP/1.1\r\n${host}Transfer-Encoding: xchunked\r\n\r\n0\r\n\r\n`,
    `GET /npm/x HTTP/1.1\r\n${host}X-A : 1\r\n\r\n`,
    `GET /npm/x HTTP/1.1\r\n${host}X-A: 1\r\n folded: 2\r\n\r\n`,
    `GET /npm/x HTTP/1.1\r\n${host}X-A: 1\nX-B: 2\r\n\r\n`,
    `GET /npm/x HTTP/1.1\r\n${host}Host: elsewhere.acme.internal\r\n\r\n`,
    `GET /npm/x HTTP/1.1\r\nHost: elsewhere.acme.internal\r\n\r\n`,
    `GET /npm/x HTTP/1.1\r\nHost: localhost\r\n\r\n`,
    `GET /npm/x HTTP/1.1\r\n\r\n`,
    `GET  /npm/x HTTP/1.1\r\n${host}\r\n`,
    `GET /npm/x HTTP/2.0\r\n${host}\r\n`,
    `GET /npm/x\r\n${host}\r\n`,
    `GET /npm/x HTTP/1.1\r\n${host}X: ${'a'.repeat(140_000)}\r\n\r\n`,
  ]
  for (const text of wrong) expect([text.slice(0, 90), (await ask('packages', 'localhost', text)).match(/^HTTP\/1\.1 (?:400|421|431)|/)![0]]).toEqual([text.slice(0, 90), expect.stringMatching(/^HTTP\/1\.1 4/)])
  expect(seen).toEqual([])
}, 30_000)

test('a body in pieces that is wrong ends the connection, and no second request comes of it', async () => {
  const answer = await ask('packages', 'localhost', `POST /npm/x HTTP/1.1\r\nHost: localhost:${server.port}\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhelloGET /npm/hidden HTTP/1.1\r\n\r\n`)
  expect(answer).toStartWith('HTTP/1.1 400')
  expect(seen.map((s) => s.url)).not.toContain('/npm/hidden')
})

test('an answer that broke off does not look whole, and one that cannot be read is told', async () => {
  const open = async () => {
    const line = await lines.open('by-hand', 'localhost')
    line.program.write(`GET / HTTP/1.1\r\nHost: localhost:${rawPort}\r\nConnection: close\r\n\r\n`)
    const text = await textOf(line.program)
    await line.over
    return text
  }
  byHand = (socket) => socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhel'))
  const cut = await open()
  expect(cut).toStartWith('HTTP/1.1 200 OK')
  expect(cut).not.toContain('0\r\n\r\n')
  byHand = (socket) => socket.once('data', () => socket.end('SSH-2.0-x\r\n\r\n'))
  expect(await open()).toStartWith('HTTP/1.1 502')
  byHand = (socket) => socket.once('data', () => socket.destroy())
  expect(await open()).toMatch(/^HTTP\/1\.1 502 [^]*localhost closed the connection before it answered\.\n$/)
  byHand = (socket) => socket.once('data', () => socket.end('HTTP/1.0 200 OK\r\n\r\nto the end'))
  expect(await open()).toContain('a\r\nto the end\r\n0\r\n\r\n')
  byHand = (socket) => socket.once('data', () => socket.end('HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 2\r\nContent-Length: 3\r\n\r\nabc'))
  expect(await open()).toStartWith('HTTP/1.1 502')
})

test('a connection that the system closed meanwhile is made again for a request that only reads', async () => {
  let connections = 0
  byHand = (socket) => {
    connections++
    socket.once('data', () => {
      socket.write('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok')
      // it takes the next request and hangs up, as a server does whose time for idle connections is over
      socket.once('data', () => socket.destroy())
    })
  }
  const line = await lines.open('by-hand', 'localhost')
  let got = ''
  line.program.on('data', (part: Buffer) => (got += part.toString('latin1')))
  const request = `GET / HTTP/1.1\r\nHost: localhost:${rawPort}\r\n\r\n`
  line.program.write(request)
  while (!got.endsWith('ok')) await Bun.sleep(5)
  line.program.write(request)
  while (got.split('HTTP/1.1 200 OK').length < 3) await Bun.sleep(5)
  expect(connections).toBe(2)
  line.program.destroy()
  await line.over
})

test('no way to a system is told in words, and why', async () => {
  const refused = async (ref: string, host: string) => {
    const line = await lines.open(ref, host)
    const why = await (line.program as unknown as { opened: Promise<void> }).opened.then(() => 'opened', (err: { code: string; note: string }) => [err.code, err.note])
    await line.over
    return why
  }
  expect(await refused('gone', 'localhost')).toEqual(['unreachable', 'localhost does not answer the relay.'])
  expect(await refused('unlisted', 'unlisted.acme.internal')).toEqual(['host_not_listed', "The relay may not call unlisted.acme.internal: its host is not in the list of the relay's file."])
  // whatever Nexgile asks for
  expect(await refused('packages', 'secret.acme.internal')).toEqual(['system_not_listed', 'The relay does not offer secret.acme.internal.'])
  expect(await refused('narrow', 'npm.acme.internal')).toEqual(['system_not_listed', 'The relay does not offer npm.acme.internal.'])
  expect(await refused('nothing', 'nothing.acme.internal')).toEqual(['system_not_listed', 'The relay does not offer nothing.acme.internal any more.'])
  expect(seen).toEqual([])
})

test('no more connections to a system than its file allows', async () => {
  byHand = (socket) => void socket.resume()
  const open = await Promise.all([lines.open('by-hand', 'localhost'), lines.open('by-hand', 'localhost')])
  await Promise.all(open.map((l) => (l.program as unknown as { opened: Promise<void> }).opened))
  const third = await lines.open('by-hand', 'localhost')
  await expect((third.program as unknown as { opened: Promise<void> }).opened).rejects.toMatchObject({ code: 'system_busy', note: "Too many connections to localhost are open at the same time. The relay's file allows 2." })
  for (const one of open) one.program.destroy()
  await Promise.all(open.map((l) => l.over))
})

test('a line that came to a process of Nexgile without the other end is made again', async () => {
  const again = linesOf(systemsOf({ ref: 'packages', address: `https://localhost:${server.port}` }), { hosts: [hostEntryOf(`localhost:${server.port}`)!], ca: [company.certificate] }, folder, { elsewhere: 2 })
  const line = await again.openTls('packages', 'localhost')
  line.program.write(get('/npm/x', 'localhost'))
  expect(await textOf(line.program)).toEndWith('hello /npm/x')
  await line.over
  again.stop()
})

test('the log of the relay has no path, no header and no word of what was said', () => {
  expect(lines.log.length).toBeGreaterThan(10)
  expect(JSON.stringify(lines.log)).not.toMatch(/npm\/|prices|Bearer|Basic|pa:ss|k-1|hello/)
})
