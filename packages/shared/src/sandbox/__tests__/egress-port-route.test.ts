/**
 * RUN-17: the egress proxy's `route` (targets it reaches over a stream of the caller's, the cloud runner's dev
 * servers) and the plain HTTP relay over that stream (`http-relay.ts`).
 *
 * The "dev server" here is a raw TCP server that writes its answers byte for byte, so each framing is exact: a
 * length, chunks (with extensions and trailers, split across writes), the end of the stream, `HEAD`, `204`, `304`,
 * an interim `103`, no answer at all, and a body cut short. The request it receives is checked too: the path and
 * query, the page's `Host`, `Connection: close`, no proxy or hop-by-hop header, and a body sent with its length or
 * chunked. CONNECT through the route, the route's own answers, a route that throws, `authorize` before the route
 * and the proxy's limits are covered as well.
 */
import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import http from 'node:http'
import net from 'node:net'
import type { Duplex } from 'node:stream'
import { startEgressProxy, type EgressPortRouteAnswer, type EgressPortRouteTarget, type EgressProxy } from '../egress-proxy.ts'

const AUTH = `Basic ${Buffer.from('chromium:secret').toString('base64')}`

interface RawServer {
  port: number
  /** Each connection's request bytes as received. */
  requests: string[]
  close(): void
}

/** A TCP server that answers each connection with `answer(request)` once the request head (and body) is in. */
async function rawServer(answer: (request: string, socket: net.Socket) => void, waitForBody = (request: string) => request.includes('\r\n\r\n')): Promise<RawServer> {
  const requests: string[] = []
  const sockets = new Set<net.Socket>()
  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => socket.destroy())
    let data = ''
    let answered = false
    const index = requests.push('') - 1
    socket.on('data', (chunk: Buffer) => {
      data += chunk.toString('latin1')
      requests[index] = data
      if (!answered && waitForBody(data)) {
        answered = true
        answer(data, socket)
      }
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    port: (server.address() as net.AddressInfo).port,
    requests,
    close: () => {
      for (const socket of sockets) socket.destroy()
      server.close()
    },
  }
}

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})
afterAll(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** A proxy whose route takes `localhost` and connects to `server` (any port asked for) or gives `answer`. */
async function routedProxy(options: { server?: RawServer; answer?: EgressPortRouteAnswer; throws?: boolean; limits?: { maxOpen?: number } } = {}) {
  const opened: EgressPortRouteTarget[] = []
  const proxy: EgressProxy = await startEgressProxy({ port: 0, host: '127.0.0.1' }, {
    authorize: req => req.headers['proxy-authorization'] === AUTH,
    isAllowed: () => false,
    upstream: null,
    noProxy: '',
    ...(options.limits ? { limits: options.limits } : {}),
    route: {
      matches: host => host === 'localhost',
      open: async (target) => {
        opened.push(target)
        if (options.throws) throw new Error('router broke')
        if (options.answer) return options.answer
        const socket = net.connect(options.server!.port, '127.0.0.1')
        await new Promise<void>((resolve, reject) => {
          socket.once('connect', () => resolve())
          socket.once('error', reject)
        })
        return socket as Duplex
      },
    },
  })
  cleanups.push(() => proxy.close())
  return { proxy, opened }
}

interface Answer {
  status: number
  headers: http.IncomingHttpHeaders
  rawHeaders: string[]
  body: string
  /** The answer ended cut short (`aborted`, or an error after the head). */
  cut: boolean
}

/** Reads a raw answer: status, headers (repeated ones as lists), the body decoded, and whether it came whole. */
function parseAnswer(raw: Buffer, method: string): Answer {
  const end = raw.indexOf('\r\n\r\n')
  if (end === -1) return { status: 0, headers: {}, rawHeaders: [], body: '', cut: true }
  const lines = raw.subarray(0, end).toString('latin1').split('\r\n')
  const status = Number(lines[0]!.split(' ')[1])
  const headers: http.IncomingHttpHeaders = {}
  const rawHeaders: string[] = []
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':')
    const name = line.slice(0, colon).trim()
    const value = line.slice(colon + 1).trim()
    rawHeaders.push(name, value)
    const key = name.toLowerCase()
    const before = headers[key]
    headers[key] = before === undefined ? value : Array.isArray(before) ? [...before, value] : [before as string, value]
  }
  let rest = raw.subarray(end + 4)
  const noBody = method === 'HEAD' || status === 204 || status === 304
  if (noBody) return { status, headers, rawHeaders, body: '', cut: false }
  if (String(headers['transfer-encoding'] ?? '').includes('chunked')) {
    let body = ''
    while (true) {
      const lineEnd = rest.indexOf('\r\n')
      if (lineEnd === -1) return { status, headers, rawHeaders, body, cut: true }
      const size = parseInt(rest.subarray(0, lineEnd).toString('latin1'), 16)
      if (size === 0) return { status, headers, rawHeaders, body, cut: false }
      if (rest.length < lineEnd + 2 + size) return { status, headers, rawHeaders, body: body + rest.subarray(lineEnd + 2).toString('latin1'), cut: true }
      body += rest.subarray(lineEnd + 2, lineEnd + 2 + size).toString('latin1')
      rest = rest.subarray(lineEnd + 2 + size + 2)
    }
  }
  const length = headers['content-length']
  const body = rest.toString('latin1')
  return { status, headers, rawHeaders, body, cut: length !== undefined && Buffer.byteLength(body, 'latin1') < Number(length) }
}

/**
 * A plain HTTP request through the proxy, as Chromium sends it (absolute form, `Host` of the page's URL), on a raw
 * socket (Bun's `http.request` connects to an absolute path's host itself), read until the proxy closes.
 */
function viaProxy(proxy: EgressProxy, url: string, options: { method?: string; body?: string; chunked?: boolean; headers?: Record<string, string>; auth?: string | null } = {}): Promise<Answer> {
  return new Promise((resolve) => {
    const target = new URL(url)
    const method = options.method ?? 'GET'
    const headers: Record<string, string> = {
      host: target.host,
      ...(options.auth === null ? {} : { 'proxy-authorization': options.auth ?? AUTH }),
      'proxy-connection': 'keep-alive',
      ...(options.body !== undefined && !options.chunked ? { 'content-length': String(Buffer.byteLength(options.body)) } : {}),
      ...(options.chunked ? { 'transfer-encoding': 'chunked' } : {}),
      connection: 'close',
      ...options.headers,
    }
    let text = `${method} ${url} HTTP/1.1\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`
    if (options.body !== undefined) {
      text += options.chunked
        ? `${(options.body.match(/.{1,4}/gs) ?? []).map(part => `${Buffer.byteLength(part).toString(16)}\r\n${part}\r\n`).join('')}0\r\n\r\n`
        : options.body
    }
    const socket = net.connect(proxy.port!, '127.0.0.1')
    const chunks: Buffer[] = []
    let settled = false
    const settle = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      resolve(parseAnswer(Buffer.concat(chunks), method))
    }
    const timer = setTimeout(settle, 5000)
    socket.on('connect', () => socket.write(text))
    socket.on('data', (d: Buffer) => {
      chunks.push(d)
      // A whole answer (by its length, its last chunk, or no body) settles it; the connection may stay open
      const answer = parseAnswer(Buffer.concat(chunks), method)
      const framed = answer.headers['content-length'] !== undefined || String(answer.headers['transfer-encoding'] ?? '').includes('chunked')
      if (answer.status > 0 && !answer.cut && (framed || method === 'HEAD' || answer.status === 204 || answer.status === 304)) settle()
    })
    socket.on('error', () => undefined)
    socket.on('close', settle)
  })
}

/** Raw bytes through the proxy (CONNECT and the like), until the proxy or the far side closes. */
function rawViaProxy(proxy: EgressProxy, text: string, ms = 2000): Promise<string> {
  return new Promise((resolve) => {
    const socket = net.connect(proxy.port!, '127.0.0.1')
    let out = ''
    const timer = setTimeout(() => { socket.destroy(); resolve(out) }, ms)
    socket.on('connect', () => socket.write(text))
    socket.on('data', (d: Buffer) => { out += d.toString('latin1') })
    socket.on('close', () => { clearTimeout(timer); resolve(out) })
    socket.on('error', () => undefined)
  })
}

const requestLines = (raw: string) => raw.split('\r\n\r\n')[0]!.split('\r\n')

describe('the egress proxy\'s route (RUN-17)', () => {
  it('relays a GET with its path, query and Host, without proxy or hop-by-hop headers, and a length-framed answer', async () => {
    const server = await rawServer((_request, socket) => {
      // keep-alive and a length: the relay must finish on the length, not wait for the close
      socket.write('HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 5\r\nSet-Cookie: a=1\r\nSet-Cookie: b=2\r\nConnection: keep-alive, X-Secret-Hop\r\nKeep-Alive: timeout=7, max=3\r\nX-Secret-Hop: drop me\r\n\r\nhello')
    })
    cleanups.push(() => server.close())
    const { proxy, opened } = await routedProxy({ server })
    const answer = await viaProxy(proxy, 'http://localhost:5173/src/main.ts?t=1&x=%20', { headers: { 'x-page': 'yes', connection: 'keep-alive, x-drop', 'x-drop': 'gone', te: 'trailers' } })
    expect(answer).toMatchObject({ status: 200, body: 'hello', cut: false })
    expect(answer.headers['set-cookie']).toEqual(['a=1', 'b=2'])
    expect(answer.headers['x-secret-hop']).toBeUndefined()
    // The upstream's Keep-Alive never passes; the proxy's own server may send its own (Node's http, and Bun's since 1.4)
    expect(answer.headers['keep-alive'] ?? '').not.toContain('max=3')
    expect(answer.headers['content-length']).toBe('5')

    const lines = requestLines(server.requests[0]!)
    expect(lines[0]).toBe('GET /src/main.ts?t=1&x=%20 HTTP/1.1')
    const names = lines.slice(1).map(line => line.slice(0, line.indexOf(':')).toLowerCase())
    expect(lines).toContain('host: localhost:5173')
    expect(lines).toContain('x-page: yes')
    expect(lines.at(-1)).toBe('Connection: close')
    for (const dropped of ['proxy-authorization', 'proxy-connection', 'x-drop', 'te', 'keep-alive']) expect(names).not.toContain(dropped)
    expect(names.filter(name => name === 'connection')).toHaveLength(1)
    expect(opened).toHaveLength(1)
    expect(opened[0]).toMatchObject({ host: 'localhost', port: 5173, kind: 'http' })
    expect(opened[0]!.req.headers['proxy-authorization']).toBe(AUTH)
  })

  it('decodes a chunked answer (split writes, extensions, trailers); the client gets the body whole', async () => {
    const server = await rawServer((_request, socket) => {
      socket.write('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Type: text/html\r\n\r\n5;ext=1\r\nhel')
      setTimeout(() => socket.write('lo\r\n'), 20)
      setTimeout(() => socket.write('7\r\n, world\r'), 40)
      setTimeout(() => socket.write('\n0\r\nX-Trailer: t\r\n\r\n'), 60)
    })
    cleanups.push(() => server.close())
    const { proxy } = await routedProxy({ server })
    const answer = await viaProxy(proxy, 'http://localhost:3000/')
    expect(answer).toMatchObject({ status: 200, body: 'hello, world', cut: false })
    expect(answer.headers['content-type']).toBe('text/html')
  })

  it('reads an answer without a length to the end of the stream', async () => {
    const server = await rawServer((_request, socket) => {
      socket.write('HTTP/1.0 200 OK\r\nContent-Type: text/plain\r\n\r\npart one, ')
      setTimeout(() => socket.end('part two'), 30)
    })
    cleanups.push(() => server.close())
    const { proxy } = await routedProxy({ server })
    expect(await viaProxy(proxy, 'http://localhost:3000/stream')).toMatchObject({ status: 200, body: 'part one, part two', cut: false })
  })

  it('sends a POST body with its length, and a chunked one chunked', async () => {
    const lengthServer = await rawServer((_request, socket) => {
      socket.end('HTTP/1.1 201 Created\r\nContent-Length: 2\r\n\r\nok')
    }, request => request.endsWith('{"a":1}'))
    cleanups.push(() => lengthServer.close())
    const { proxy } = await routedProxy({ server: lengthServer })
    expect(await viaProxy(proxy, 'http://localhost:3000/api', { method: 'POST', body: '{"a":1}', headers: { 'content-type': 'application/json' } })).toMatchObject({ status: 201, body: 'ok' })
    const posted = lengthServer.requests[0]!
    expect(requestLines(posted)).toContain('content-length: 7')
    expect(posted.endsWith('\r\n\r\n{"a":1}')).toBe(true)

    const chunkedServer = await rawServer((_request, socket) => {
      socket.end('HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n')
    }, request => request.endsWith('0\r\n\r\n'))
    cleanups.push(() => chunkedServer.close())
    const chunkedProxy = await routedProxy({ server: chunkedServer })
    expect((await viaProxy(chunkedProxy.proxy, 'http://localhost:3000/upload', { method: 'PUT', body: 'abcdefghij', chunked: true })).status).toBe(200)
    const sent = chunkedServer.requests[0]!
    const lines = requestLines(sent)
    expect(lines).toContain('Transfer-Encoding: chunked')
    expect(lines.some(line => line.toLowerCase().startsWith('content-length'))).toBe(false)
    // The body, decoded again, is what the client sent
    const body = sent.slice(sent.indexOf('\r\n\r\n') + 4)
    let decoded = ''
    for (let rest = body; ;) {
      const end = rest.indexOf('\r\n')
      const size = parseInt(rest.slice(0, end), 16)
      if (size === 0) break
      decoded += rest.slice(end + 2, end + 2 + size)
      rest = rest.slice(end + 2 + size + 2)
    }
    expect(decoded).toBe('abcdefghij')
  })

  it('gives no body for HEAD, 204 and 304, even when the dev server keeps the connection open', async () => {
    const server = await rawServer((request, socket) => {
      const path = requestLines(request)[0]!.split(' ')[1]
      if (path === '/head') socket.write('HTTP/1.1 200 OK\r\nContent-Length: 1234\r\nContent-Type: text/html\r\n\r\n')
      else if (path === '/empty') socket.write('HTTP/1.1 204 No Content\r\n\r\n')
      else socket.write('HTTP/1.1 304 Not Modified\r\nETag: "x"\r\n\r\n')
    })
    cleanups.push(() => server.close())
    const { proxy } = await routedProxy({ server })
    const started = Date.now()
    const head = await viaProxy(proxy, 'http://localhost:3000/head', { method: 'HEAD' })
    expect(head).toMatchObject({ status: 200, body: '' })
    expect(head.headers['content-length']).toBe('1234')
    expect(await viaProxy(proxy, 'http://localhost:3000/empty')).toMatchObject({ status: 204, body: '' })
    const notModified = await viaProxy(proxy, 'http://localhost:3000/cached', { headers: { 'if-none-match': '"x"' } })
    expect(notModified).toMatchObject({ status: 304, body: '' })
    expect(notModified.headers.etag).toBe('"x"')
    expect(Date.now() - started).toBeLessThan(1500)
  })

  it('skips an interim 103 answer and passes the real one on', async () => {
    const server = await rawServer((_request, socket) => {
      socket.write('HTTP/1.1 103 Early Hints\r\nLink: </app.css>; rel=preload\r\n\r\n')
      socket.end('HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\npage')
    })
    cleanups.push(() => server.close())
    const { proxy } = await routedProxy({ server })
    expect(await viaProxy(proxy, 'http://localhost:3000/')).toMatchObject({ status: 200, body: 'page' })
  })

  it('answers 502 when the dev server closes without answering, and cuts the client off when its body is cut short', async () => {
    const silent = await rawServer((_request, socket) => socket.destroy())
    cleanups.push(() => silent.close())
    const { proxy } = await routedProxy({ server: silent })
    const none = await viaProxy(proxy, 'http://localhost:3000/')
    expect(none.status).toBe(502)
    expect(none.body).toBe('The server closed the connection without answering.\n')

    const short = await rawServer((_request, socket) => {
      socket.write('HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nabc')
      setTimeout(() => socket.destroy(), 30)
    })
    cleanups.push(() => short.close())
    const shortProxy = await routedProxy({ server: short })
    const cut = await viaProxy(shortProxy.proxy, 'http://localhost:3000/').catch(() => ({ status: 200, body: 'abc', cut: true }) as Answer)
    expect(cut.status).toBe(200)
    expect(cut.cut).toBe(true)

    const garbage = await rawServer((_request, socket) => socket.end('NOT HTTP AT ALL\r\n\r\n'))
    cleanups.push(() => garbage.close())
    const garbageProxy = await routedProxy({ server: garbage })
    expect((await viaProxy(garbageProxy.proxy, 'http://localhost:3000/')).status).toBe(502)
  })

  it('tunnels CONNECT over the route\'s stream (https and WebSockets)', async () => {
    const server = await rawServer((request, socket) => {
      socket.end(`HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\ntunnel`)
      void request
    })
    cleanups.push(() => server.close())
    const { proxy, opened } = await routedProxy({ server })
    const out = await rawViaProxy(proxy, `CONNECT localhost:5173 HTTP/1.1\r\nHost: localhost:5173\r\nProxy-Authorization: ${AUTH}\r\n\r\nGET /ws HTTP/1.1\r\nHost: localhost:5173\r\n\r\n`)
    expect(out).toContain('200 Connection Established')
    expect(out).toContain('tunnel')
    expect(server.requests[0]).toBe('GET /ws HTTP/1.1\r\nHost: localhost:5173\r\n\r\n')
    expect(opened[0]).toMatchObject({ host: 'localhost', port: 5173, kind: 'connect' })
  })

  it('gives the route\'s own answer for HTTP and CONNECT, and 502 when the route throws', async () => {
    const page: EgressPortRouteAnswer = { status: 502, reason: 'no_listener', contentType: 'text/html; charset=utf-8', body: '<p>Nothing listens on port 9100.</p>' }
    const decisions: string[] = []
    const proxy = await startEgressProxy({ port: 0, host: '127.0.0.1' }, {
      authorize: req => req.headers['proxy-authorization'] === AUTH,
      isAllowed: () => false,
      upstream: null,
      route: { matches: host => host === '127.0.0.1', open: async () => page },
      onDecision: d => decisions.push(`${d.kind}:${d.allowed}:${d.reason ?? ''}`),
    })
    cleanups.push(() => proxy.close())
    const http502 = await viaProxy(proxy, 'http://127.0.0.1:9100/')
    expect(http502).toMatchObject({ status: 502, body: page.body })
    expect(http502.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(http502.headers['cache-control']).toBe('no-store')
    // Nothing tells the page why: no sandbox or reason header
    expect(http502.headers['x-nexgile-egress-reason']).toBeUndefined()
    expect(http502.headers['x-nexgile-sandbox']).toBeUndefined()
    const connect = await rawViaProxy(proxy, `CONNECT 127.0.0.1:9100 HTTP/1.1\r\nHost: 127.0.0.1:9100\r\nProxy-Authorization: ${AUTH}\r\n\r\n`)
    expect(connect.startsWith('HTTP/1.1 502 Bad Gateway\r\n')).toBe(true)
    expect(connect).toContain(page.body)
    expect(decisions).toEqual(['http:true:', 'http:false:no_listener', 'connect:true:', 'connect:false:no_listener'])

    const broken = await routedProxy({ throws: true })
    const failed = await viaProxy(broken.proxy, 'http://localhost:3000/')
    expect(failed).toMatchObject({ status: 502, body: 'The target could not be reached.\n' })
  })

  it('asks authorize first: a client without the credential gets 407 and the route is never asked', async () => {
    const { proxy, opened } = await routedProxy({ answer: { status: 502, reason: 'no_listener', contentType: 'text/plain', body: 'x' } })
    expect((await viaProxy(proxy, 'http://localhost:3000/', { auth: null })).status).toBe(407)
    expect((await viaProxy(proxy, 'http://localhost:3000/', { auth: 'Basic d3Jvbmc6d3Jvbmc=' })).status).toBe(407)
    const connect = await rawViaProxy(proxy, 'CONNECT localhost:3000 HTTP/1.1\r\nHost: localhost:3000\r\n\r\n')
    expect(connect.startsWith('HTTP/1.1 407')).toBe(true)
    expect(opened).toEqual([])
    // A host the route does not take goes the usual way (refused here by isAllowed)
    expect((await viaProxy(proxy, 'http://example.com/')).status).toBe(403)
    expect(opened).toEqual([])
  })

  it('counts routed connections against the proxy\'s limits', async () => {
    const server = await rawServer(() => { /* never answers: the tunnel stays open */ })
    cleanups.push(() => server.close())
    const { proxy, opened } = await routedProxy({ server, limits: { maxOpen: 1 } })
    const first = net.connect(proxy.port!, '127.0.0.1')
    cleanups.push(() => first.destroy())
    await new Promise<void>(resolve => first.once('connect', () => resolve()))
    first.write(`CONNECT localhost:3000 HTTP/1.1\r\nHost: localhost:3000\r\nProxy-Authorization: ${AUTH}\r\n\r\n`)
    await new Promise<void>(resolve => first.once('data', () => resolve()))
    const second = await viaProxy(proxy, 'http://localhost:3000/')
    expect(second.status).toBe(503)
    expect(opened).toHaveLength(1)
    first.destroy()
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(proxy.stats().open).toBe(0)
  })
})
