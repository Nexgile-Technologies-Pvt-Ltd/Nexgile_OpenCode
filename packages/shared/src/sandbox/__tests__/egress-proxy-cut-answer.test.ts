/**
 * The ways a plain HTTP answer can end early on its way through the egress proxy, beside what
 * `egress-proxy-broken-answer.test.ts` covers: a reset (a model server that is killed) arrives at another place than a
 * closed connection, and stayed open; an answer with a length can be cut as one in chunks can; and an answer that has
 * neither ends with its connection and is whole.
 *
 * The "model server" is a raw TCP server, so where each answer ends is exact.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import http from 'node:http'
import net from 'node:net'
import { startEgressProxy, type EgressProxy } from '../egress-proxy.ts'

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function listening(onConnection: (socket: net.Socket) => void): Promise<number> {
  const sockets = new Set<net.Socket>()
  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on('error', () => socket.destroy())
    onConnection(socket)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => {
    for (const socket of sockets) socket.destroy()
    server.close()
  })
  return (server.address() as net.AddressInfo).port
}

/** Sends a plain request for `/answer` of the server on `port` through the proxy; gives what came and when it ended. */
async function askThroughProxy(port: number) {
  const closed: string[] = []
  const proxy: EgressProxy = await startEgressProxy({ port: 0, host: '127.0.0.1' }, {
    isAllowed: () => true,
    upstream: null,
    noProxy: '',
    onClosed: (event) => { closed.push(event.kind) },
  })
  cleanups.push(() => proxy.close())
  const client = net.connect(proxy.port!, '127.0.0.1')
  cleanups.push(() => client.destroy())
  let received = ''
  client.on('data', (chunk: Buffer) => { received += chunk.toString('latin1') })
  client.on('error', () => {})
  const ended = new Promise<'ended'>(resolve => client.once('close', () => resolve('ended')))
  client.write(`GET http://localhost:${port}/answer HTTP/1.1\r\nHost: localhost:${port}\r\n\r\n`)
  return { client, closed, received: () => received, ended }
}

const later = (ms: number) => new Promise<'still open'>(resolve => setTimeout(() => resolve('still open'), ms))

describe('a plain HTTP answer that breaks off', () => {
  for (const [how, head] of [
    ['a stream of chunks', 'Transfer-Encoding: chunked\r\n\r\n12\r\nThe late rule is a\r\n'],
    ['an answer shorter than its length', 'Content-Length: 500\r\n\r\nThe late rule is a'],
  ] as const) {
    for (const end of ['closes', 'resets'] as const) {
      it(`${how}, when the server ${end} the connection`, async () => {
        const port = await listening(socket => socket.once('data', () => {
          socket.write(`HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n${head}`)
          setTimeout(() => end === 'closes' ? socket.end() : socket.resetAndDestroy(), 50)
        }))
        const asked = await askThroughProxy(port)
        expect(await Promise.race([asked.ended, later(3_000)])).toBe('ended')
        expect(asked.received()).toContain('The late rule is a')
        // Nothing of the proxy's own is written into the answer, and it does not look whole
        expect(asked.received()).not.toContain('Upstream error')
        expect(asked.received()).not.toContain('0\r\n\r\n')
        expect(asked.closed).toEqual(['http'])
      })
    }
  }
})

describe('an answer that ends with its connection', () => {
  it('is whole when the server gave neither a length nor chunks', async () => {
    const body = 'a line of the answer\n'.repeat(5_000)
    const port = await listening(socket => socket.once('data', () => {
      socket.end(`HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n${body}`)
    }))
    const proxy = await startEgressProxy({ port: 0, host: '127.0.0.1' }, { isAllowed: () => true, upstream: null, noProxy: '' })
    cleanups.push(() => proxy.close())
    const answer = await new Promise<{ text: string; complete: boolean }>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: proxy.port!, path: `http://localhost:${port}/answer`, headers: { host: `localhost:${port}` } }, (res) => {
        let text = ''
        res.on('data', (chunk: Buffer) => { text += chunk.toString() })
        res.on('end', () => resolve({ text, complete: res.complete }))
        res.on('error', reject)
      }).on('error', reject)
    })
    expect(answer.text.length).toBe(body.length)
    expect(answer.complete).toBe(true)
  })
})

describe('a client that leaves before the answer', () => {
  it('ends its request at the server, and is no refusal of the upstream proxy', async () => {
    let atServer: () => void
    let serverSawEnd: () => void
    const reached = new Promise<void>(resolve => { atServer = resolve })
    const ended = new Promise<'ended'>(resolve => { serverSawEnd = () => resolve('ended') })
    // The upstream proxy: it takes the request and never answers
    const upstreamPort = await listening((socket) => {
      socket.once('data', () => atServer())
      socket.once('close', () => serverSawEnd())
    })
    const refusals: unknown[] = []
    let closed: () => void
    const done = new Promise<void>(resolve => { closed = resolve })
    const proxy = await startEgressProxy({ port: 0, host: '127.0.0.1' }, {
      isAllowed: () => true,
      upstream: `http://127.0.0.1:${upstreamPort}`,
      noProxy: '',
      onUpstreamRefused: refusal => refusals.push(refusal),
      onClosed: () => closed(),
    })
    cleanups.push(() => proxy.close())
    const client = net.connect(proxy.port!, '127.0.0.1')
    client.on('error', () => {})
    client.write('GET http://slow.test/answer HTTP/1.1\r\nHost: slow.test\r\n\r\n')
    await reached
    client.destroy()
    expect(await Promise.race([ended, later(3_000)])).toBe('ended')
    await done
    await later(50)
    expect(refusals).toEqual([])
  })
})
