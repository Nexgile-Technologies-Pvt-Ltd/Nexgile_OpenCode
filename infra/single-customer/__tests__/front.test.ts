/** The front door of an installation on one machine (CTL-10, ../front.ts), with the made-up platform and storage behind it and the company's certificate in front. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { request } from 'node:https'
import { connect as connectTls } from 'node:tls'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { certificateFor, newAuthority } from '../../dev/authority.ts'
import { startFront, type Front } from '../front.ts'
import { BUILT } from '../names.ts'

const NAMES = { app: 'cowork.acme.test', frames: 'cowork.acme-frames.test', storage: 'files.acme.test', previews: 'acme-previews.test' }
const PREVIEW = `brave-otter-41.${NAMES.previews}`
const CERTIFIED = [...Object.values(NAMES), PREVIEW] as [string, ...string[]]
const authority = newAuthority('Example company')
const versions = mkdtempSync(join(tmpdir(), 'front-'))
const folder = join(versions, '2027.1.1', 'web')
const before = join(versions, '2027.1.0', 'web')
const LONG = `const app = "https://${BUILT.app}"; ${'// long enough to be packed\n'.repeat(80)}`
const COMMON = { 'X-Content-Type-Options': 'nosniff' }

let front: Front
let platform: Server
let storage: Server
let isReady = true
/** What came to the platform. */
const came: { method: string; url: string; headers: Record<string, unknown>; body: string }[] = []

const listening = (server: Server) => new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)))

interface Answer { status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }
function ask(host: string, path: string, o: { method?: string; headers?: Record<string, string>; body?: string | Buffer; part?(text: string): void } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: front.port, servername: host, ca: authority.certificate, method: o.method ?? 'GET', path, headers: { host, ...o.headers }, agent: false }, (res) => {
      const parts: Buffer[] = []
      res.on('data', (part: Buffer) => { parts.push(part); o.part?.(part.toString()) }).on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts) })).on('error', reject)
    })
    req.on('error', reject)
    req.end(o.body)
  })
}

beforeAll(async () => {
  for (const [name, text] of Object.entries({
    'app/_headers.json': JSON.stringify({ '/*': COMMON }), 'app/index.html': `<html>${BUILT.frames}</html>`, 'app/assets/long.js': LONG, 'app/bundle-report.json': '{}',
    'frames/_headers.json': JSON.stringify({ '/*': COMMON }), 'frames/frame.html': `for ${BUILT.app}`,
  })) {
    mkdirSync(join(folder, name, '..'), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
  for (const [name, text] of Object.entries({
    'app/_headers.json': JSON.stringify({ '/*': { ...COMMON, 'X-Version': 'before' } }), 'app/index.html': 'before', 'app/only-before.txt': 'before', 'app/assets/long.js': 'never', 'app/assets/long-before.js': LONG,
    'app/assets/plain-before.css': 'a{}', 'app/assets/code.js.map': '{}', 'frames/_headers.json': JSON.stringify({ '/*': COMMON }), 'frames/assets/frame-before.js': `for ${BUILT.app}`,
  })) {
    mkdirSync(join(before, name, '..'), { recursive: true })
    writeFileSync(join(before, name), text)
  }
  // one that is being unpacked, and what lies beside them
  mkdirSync(join(versions, '2027.1.2', 'web'), { recursive: true })
  writeFileSync(join(versions, 'notes.txt'), 'x')
  platform = createServer((req, res) => {
    if (req.url === '/readyz') return void res.writeHead(isReady ? 200 : 503).end()
    const parts: Buffer[] = []
    req.on('data', (part: Buffer) => parts.push(part)).on('end', () => {
      came.push({ method: req.method!, url: req.url!, headers: req.headers, body: Buffer.concat(parts).toString() })
      if (req.url === '/api/v1/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream' }).write('data: one\n\n')
        setTimeout(() => res.end('data: two\n\n'), 300)
      } else if (req.url === '/api/v1/cookies') res.writeHead(204, { 'set-cookie': ['a=1; Secure', 'b=2; Secure'] }).end()
      else if (req.url === '/api/v1/cut') res.writeHead(200, { 'content-length': '100' }).write('half', () => req.socket.destroy())
      else res.writeHead(418, { 'x-from': 'platform', connection: 'keep-alive' }).end('tea')
    })
  })
  platform.on('upgrade', (req, socket) => {
    if (req.headers.origin !== `https://${NAMES.app}`) return void socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n')
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
    socket.on('data', (bytes: Buffer) => void socket.write(Buffer.from(bytes.toString('latin1').toUpperCase(), 'latin1')))
    socket.on('error', () => {})
  })
  storage = createServer((req, res) => {
    if (req.url === '/healthz') return void res.end()
    let size = 0
    req.on('data', (part: Buffer) => { size += part.length }).on('end', () => void res.end(`${req.headers.host} ${req.method} ${req.url} ${size}`))
  })
  front = await startFront({
    web: folder, versions, names: NAMES, tls: certificateFor(authority, CERTIFIED), platform: `localhost:${await listening(platform)}`, storage: `localhost:${await listening(storage)}`,
    hostname: '127.0.0.1', port: 0, plainPort: 0,
  })
  for (let i = 0; i < 50 && (await ask(NAMES.app, '/api/v1/x')).status !== 418; i++) await Bun.sleep(50)
  came.length = 0
})
afterAll(async () => {
  await front.stop()
  platform.closeAllConnections()
  platform.close()
  storage.close()
  rmSync(versions, { recursive: true, force: true })
})

describe('the web app', () => {
  test('has the names of this installation, its headers, and the same page for every address of the app', async () => {
    const page = await ask(NAMES.app, '/o/acme/agents/w/1?route=x')
    expect([page.status, page.body.toString(), page.headers['x-content-type-options']]).toEqual([200, `<html>${NAMES.frames}</html>`, 'nosniff'])
    expect((await ask(NAMES.frames, '/frame.html')).body.toString()).toBe(`for ${NAMES.app}`)
    expect((await ask(NAMES.frames, '/o/acme')).status).toBe(404)
    for (const path of ['/_headers.json', '/bundle-report.json', '/assets/none.js', '/%2e%2e%2f%2e%2e%2fetc/passwd.txt']) expect((await ask(NAMES.app, path)).status, path).toBe(404)
    // a way out of the folder is an address of the app like any other
    expect((await ask(NAMES.app, '/../../etc/passwd')).body.toString()).toBe(page.body.toString())
  })

  test('a long file goes packed to who can unpack it, each time the same', async () => {
    const real = LONG.replace(BUILT.app, NAMES.app)
    for (let i = 0; i < 2; i++) {
      const packed = await ask(NAMES.app, '/assets/long.js', { headers: { 'accept-encoding': 'gzip, br' } })
      expect(packed.headers['content-encoding']).toBe('gzip')
      expect(packed.headers.vary).toContain('Accept-Encoding')
      expect(Number(packed.headers['content-length'])).toBe(packed.body.length)
      expect(Buffer.from(Bun.gunzipSync(new Uint8Array(packed.body))).toString()).toBe(real)
    }
    const plain = await ask(NAMES.app, '/assets/long.js')
    expect(plain.headers['content-encoding']).toBeUndefined()
    expect(plain.headers.vary).toContain('Accept-Encoding')
    expect(plain.body.toString()).toBe(real)
    const head = await ask(NAMES.app, '/assets/long.js', { method: 'HEAD' })
    expect([head.status, head.body.length]).toEqual([200, 0])
  })

  test('a page that was opened before the update still gets the code of its version, and nothing else of that version', async () => {
    const code = await ask(NAMES.app, '/assets/long-before.js', { headers: { 'accept-encoding': 'gzip' } })
    expect([code.status, code.headers['x-version'], code.headers['content-type']]).toEqual([200, 'before', expect.stringContaining('javascript')])
    expect(Buffer.from(Bun.gunzipSync(new Uint8Array(code.body))).toString()).toBe(LONG.replace(BUILT.app, NAMES.app))
    expect((await ask(NAMES.app, '/assets/plain-before.css')).body.toString()).toBe('a{}')
    expect((await ask(NAMES.frames, '/assets/frame-before.js')).body.toString()).toBe(`for ${NAMES.app}`)
    expect((await ask(NAMES.app, '/assets/long-before.js', { method: 'HEAD' })).status).toBe(200)
    // what both have is that of the version which runs
    expect((await ask(NAMES.app, '/assets/long.js')).body.toString()).not.toBe('never')
    expect((await ask(NAMES.app, '/')).body.toString()).not.toBe('before')
    for (const path of ['/only-before.txt', '/assets/code.js.map', '/assets/../only-before.txt', '/assets/%2e%2e/only-before.txt', '/assets/%2e%2e%2fonly-before.txt', '/assets/frame-before.js', '/assets/']) {
      expect((await ask(NAMES.app, path)).status, path).toBe(404)
    }
    expect((await ask(NAMES.app, '/assets/long-before.js', { method: 'POST', body: 'x' })).status).toBe(405)
  })

  test('another name is not answered for, and writing to a file is refused', async () => {
    expect((await ask('other.acme.test', '/').catch(() => ({ status: 421 }))).status).toBe(421)
    expect((await ask(NAMES.app, '/index.html', { method: 'POST', body: 'x' })).status).toBe(405)
  })
})

describe('the platform behind it', () => {
  test('gets what was asked, who asked, and nothing that belongs to the line', async () => {
    came.length = 0
    const answer = await ask(NAMES.app, '/api/v1/orgs?a=%2F&b', { method: 'PUT', body: 'the body', headers: { cookie: 's=1', origin: `https://${NAMES.app}`, 'x-forwarded-for': '203.0.113.9', connection: 'x-mine', 'x-mine': '1', 'x-other': '2' } })
    expect([answer.status, answer.body.toString(), answer.headers['x-from']]).toEqual([418, 'tea', 'platform'])
    expect(came).toHaveLength(1)
    expect(came[0]).toMatchObject({ method: 'PUT', url: '/api/v1/orgs?a=%2F&b', body: 'the body', headers: { host: NAMES.app, cookie: 's=1', origin: `https://${NAMES.app}`, 'x-other': '2', 'x-forwarded-proto': 'https' } })
    // the last one is the address that this door saw: what somebody writes there themselves stands before it
    expect(came[0]!.headers['x-forwarded-for']).toBe('203.0.113.9, 127.0.0.1')
    expect(came[0]!.headers['x-mine']).toBeUndefined()
  })

  test('its events come one by one, and both of its cookies', async () => {
    const at: number[] = []
    const events = await ask(NAMES.app, '/api/v1/events', { part: () => void at.push(Date.now()) })
    expect(events.body.toString()).toBe('data: one\n\ndata: two\n\n')
    expect(at.at(-1)! - at[0]!).toBeGreaterThan(200)
    expect((await ask(NAMES.app, '/api/v1/cookies')).headers['set-cookie']).toEqual(['a=1; Secure', 'b=2; Secure'])
  })

  test('the frames and the files have no way to it', async () => {
    came.length = 0
    expect((await ask(NAMES.frames, '/api/v1/orgs')).status).toBe(404)
    await ask(NAMES.storage, '/api/v1/orgs')
    expect(came).toEqual([])
  })

  test('an answer that breaks off is broken off here too, and not a whole one', async () => {
    const outcome = await ask(NAMES.app, '/api/v1/cut').then(() => 'whole', () => 'broken')
    expect(outcome).toBe('broken')
  })

  test('gets everything that is asked of a preview, at every path, with the name that the visitor asked for', async () => {
    for (const path of ['/', '/assets/long.js', '/api/v1/orgs', '/.nexgile/enter?code=1', '/readyz-of-the-app']) {
      came.length = 0
      expect((await ask(PREVIEW, path)).headers['x-from'], path).toBe('platform')
      expect(came).toMatchObject([{ url: path, headers: { host: PREVIEW, 'x-forwarded-proto': 'https' } }])
    }
    came.length = 0
    // the domain itself is nobody, and a name that only ends like it is another one
    for (const other of [NAMES.previews, `x${NAMES.previews}`]) expect((await ask(other, '/').catch(() => ({ status: 421 }))).status, other).toBe(421)
    expect(came).toEqual([])
  })

  const handshake = (host: string, origin: string) => new Promise<{ head: string; line: ReturnType<typeof connectTls> }>((resolve, reject) => {
    const line = connectTls({ host: '127.0.0.1', port: front.port, servername: host, ca: authority.certificate }, () => void line.write(`GET /api/v1/ws HTTP/1.1\r\nHost: ${host}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nOrigin: ${origin}\r\n\r\n`))
    line.once('data', (bytes: Buffer) => resolve({ head: bytes.toString(), line })).on('error', reject)
  })

  test('a WebSocket passes both ways, and one that the platform refuses is refused', async () => {
    const { head, line } = await handshake(NAMES.app, `https://${NAMES.app}`)
    expect(head).toStartWith('HTTP/1.1 101')
    const back = new Promise<string>((resolve) => line.once('data', (bytes: Buffer) => resolve(bytes.toString())))
    line.write('hello')
    expect(await back).toBe('HELLO')
    line.destroy()
    const refused = await handshake(NAMES.app, 'https://elsewhere.test')
    expect(refused.head).toStartWith('HTTP/1.1 403')
    refused.line.destroy()
    // an app's own line, which the platform looks at: the path says nothing
    const app = await handshake(PREVIEW, `https://${NAMES.app}`)
    expect(app.head).toStartWith('HTTP/1.1 101')
    app.line.destroy()
    const frames = await handshake(NAMES.frames, `https://${NAMES.app}`)
    expect(frames.head).toStartWith('HTTP/1.1 404')
    frames.line.destroy()
  })
})

// a second address on the same computer: macOS has only one unless somebody adds it
test.skipIf(process.platform === 'darwin')('a copy that shuts its door for the next version loses nobody: whoever came to it goes to the other one, with everything they sent', async () => {
  const answers = (who: string) => createServer((req, res) => {
    if (req.url === '/readyz') return void res.end()
    const parts: Buffer[] = []
    req.on('data', (part: Buffer) => parts.push(part)).on('end', () => void res.end(`${who} ${Buffer.concat(parts).length}`))
  })
  const [stays, goes] = [answers('stays'), answers('goes')]
  const port = await listening(stays)
  await new Promise<void>((done) => goes.listen(port, '127.0.0.2', () => done()))
  const door = await startFront({
    web: folder, names: NAMES, tls: certificateFor(authority, CERTIFIED), platform: `both:${port}`, storage: 'localhost:1', hostname: '127.0.0.1', port: 0, plainPort: null,
    addressesOf: async (name) => (name === 'both' ? ['127.0.0.1', '127.0.0.2'] : ['127.0.0.1']),
  })
  const body = 'x'.repeat(200_000)
  const send = () => fetch(`https://127.0.0.1:${door.port}/api/v1/x`, { method: 'POST', body, headers: { host: NAMES.app }, tls: { ca: authority.certificate, serverName: NAMES.app } }).then(async (answer) => `${answer.status} ${await answer.text()}`)
  const seen = new Set<string>()
  for (let i = 0; i < 100 && seen.size < 2; i++) { seen.add((await send()).split(' ')[1]!); await Bun.sleep(20) }
  expect([...seen].sort()).toEqual(['goes', 'stays'])
  goes.closeAllConnections()
  await new Promise<void>((done) => goes.close(() => done()))
  expect(await Promise.all(Array.from({ length: 20 }, send))).toEqual(Array(20).fill(`200 stays ${body.length}`))
  await door.stop()
  stays.close()
})

test('the files go to the storage with the name that their signature was made for', async () => {
  expect((await ask(NAMES.storage, '/cowork-objects/a?X-Amz-Signature=1', { method: 'PUT', body: Buffer.alloc(3_000_000) })).body.toString()).toBe(`${NAMES.storage} PUT /cowork-objects/a?X-Amz-Signature=1 3000000`)
})

test('who comes without TLS is sent to the same address with it, and never to another site', async () => {
  const plain = (host: string, path = '/o/acme?x=1') => fetch(`http://127.0.0.1:${front.plainPort}${path}`, { redirect: 'manual', headers: { host } }).then((answer) => [answer.status, answer.headers.get('location')])
  expect(await plain(NAMES.app)).toEqual([308, `https://${NAMES.app}/o/acme?x=1`])
  expect(await plain(NAMES.storage, '/a')).toEqual([308, `https://${NAMES.storage}/a`])
  expect(await plain(PREVIEW, '/a')).toEqual([308, `https://${PREVIEW}/a`])
  expect(await plain('elsewhere.test', '/')).toEqual([308, `https://${NAMES.app}/`])
})

// last: it takes the platform away
test('while no copy is ready the app is still there and says that the platform is not', async () => {
  isReady = false
  await Bun.sleep(1_200)
  expect((await ask(NAMES.app, '/')).status).toBe(200)
  // one that is known says itself what it cannot do yet
  expect((await ask(NAMES.app, '/api/v1/x')).status).toBe(418)
  platform.close()
  platform.closeAllConnections()
  const away = await ask(NAMES.app, '/api/v1/x')
  expect([away.status, JSON.parse(away.body.toString()).error.code]).toEqual([502, 'platform_unavailable'])
  const line = await new Promise<string>((resolve) => {
    const socket = connectTls({ host: '127.0.0.1', port: front.port, servername: NAMES.app, ca: authority.certificate }, () => void socket.write(`GET /api/v1/ws HTTP/1.1\r\nHost: ${NAMES.app}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`))
    socket.on('close', () => resolve('closed')).on('error', () => resolve('closed'))
    socket.resume()
  })
  expect(line).toBe('closed')
})
