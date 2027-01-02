/**
 * What SHW-1's preview door adds to the plain HTTP relay (`http-relay.ts`): headers of its own for the request, a say in
 * the answer's headers, and words of its own when there is no answer. The framing itself is tested with the egress proxy
 * (`egress-port-route.test.ts`). Both sides here are real sockets.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import http from 'node:http'
import net from 'node:net'
import { relayHttpOverStream, type RelayOptions, type RelayResult } from '../http-relay.ts'

const closers: Array<() => void> = []
afterEach(() => {
  for (const close of closers.splice(0).reverse()) close()
})

const listening = (server: net.Server): Promise<number> =>
  new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    closers.push(() => server.close())
    resolve((server.address() as net.AddressInfo).port)
  }))

/** An app that answers byte for byte, behind a door that relays with `options`. */
async function doorTo(answer: string, options: Omit<RelayOptions, 'path'>): Promise<{ port: number; asked: string[]; results: RelayResult[] }> {
  const asked: string[] = []
  const results: RelayResult[] = []
  const app = net.createServer(socket => {
    let got = ''
    socket.on('error', () => undefined)
    socket.on('data', d => {
      got += d.toString('latin1')
      if (!got.includes('\r\n\r\n')) return
      asked.push(got)
      socket.end(answer)
    })
  })
  const appPort = await listening(app)
  const door = http.createServer((req, res) => {
    void relayHttpOverStream(req, res, net.connect(appPort, '127.0.0.1'), { path: req.url!, ...options }).then(result => results.push(result))
  })
  return { port: await listening(door as unknown as net.Server), asked, results }
}

describe('the relay with a door of its own', () => {
  it('sends the headers it is given instead of those of the visitor, without the ones for one hop', async () => {
    const { port, asked } = await doorTo('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok', {
      headers: [['Host', 'localhost:5173'], ['X-Forwarded-Proto', 'https'], ['Connection', 'keep-alive'], ['Upgrade', 'h2c'], ['X-Split', 'a\r\nX-Injected: 1']],
    })
    const res = await fetch(`http://127.0.0.1:${port}/a?b=1`, { headers: { cookie: 'ours=secret', authorization: 'Bearer secret' } })
    expect(await res.text()).toBe('ok')
    expect(asked[0]).toBe('GET /a?b=1 HTTP/1.1\r\nHost: localhost:5173\r\nX-Forwarded-Proto: https\r\nX-Split: a  X-Injected: 1\r\nConnection: close\r\n\r\n')
  })

  it('lets the door say which headers the visitor gets, after those of one hop were left out', async () => {
    const seen: Array<Record<string, string | string[]>> = []
    const { port } = await doorTo('HTTP/1.1 201 Made\r\nSet-Cookie: a=1\r\nSet-Cookie: b=2; Domain=.example.test\r\nKeep-Alive: timeout=5\r\nTransfer-Encoding: chunked\r\nX-App: yes\r\n\r\n3\r\nabc\r\n0\r\n\r\n', {
      mapHead: (status, headers) => {
        seen.push(headers)
        return { 'x-status': String(status), 'set-cookie': (headers['set-cookie'] as string[]).slice(0, 1), 'content-length': '999' }
      },
    })
    const res = await fetch(`http://127.0.0.1:${port}/`)
    expect(await res.text()).toBe('abc')
    expect(seen).toEqual([{ 'set-cookie': ['a=1', 'b=2; Domain=.example.test'], 'x-app': 'yes' }])
    expect([res.status, res.headers.get('x-status'), res.headers.getSetCookie(), res.headers.get('x-app')]).toEqual([201, '201', ['a=1'], null])
  })

  it('answers in the words of the door when the app says nothing, and says so in its result', async () => {
    const { port, results } = await doorTo('', {
      failed: res => {
        res.writeHead(503, { 'x-why': 'closed' })
        res.end('the page of the door')
      },
    })
    const res = await fetch(`http://127.0.0.1:${port}/`)
    expect([res.status, res.headers.get('x-why'), await res.text()]).toEqual([503, 'closed', 'the page of the door'])
    expect(results).toEqual([{ status: null, bytesUp: 0, bytesDown: 0, complete: false }])
  })

  it('waits once for a slow client, however many chunks of the answer come in one piece, and loses nothing of it', async () => {
    const piece = Buffer.alloc(4_000, 'x')
    const chunks = Buffer.concat(Array.from({ length: 2_000 }, () => Buffer.concat([Buffer.from('fa0\r\n'), piece, Buffer.from('\r\n')])))
    const app = net.createServer((socket) => {
      socket.on('error', () => undefined)
      socket.once('data', () => socket.end(Buffer.concat([Buffer.from('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n'), chunks, Buffer.from('0\r\n\r\n')])))
    })
    const appPort = await listening(app)
    const waiting: number[] = []
    const door = http.createServer((req, res) => {
      const write = res.write.bind(res) as (chunk: Buffer) => boolean
      res.write = ((chunk: Buffer) => {
        waiting.push(res.listenerCount('drain'))
        return write(chunk)
      }) as typeof res.write
      void relayHttpOverStream(req, res, net.connect(appPort, '127.0.0.1'), { path: req.url! })
    })
    const res = await fetch(`http://127.0.0.1:${await listening(door as unknown as net.Server)}/`)
    expect((await res.arrayBuffer()).byteLength).toBe(2_000 * piece.length)
    expect(Math.max(...waiting)).toBe(1)
  })

  it('a head that never ends, or an answer that is not HTTP, is no answer', async () => {
    for (const answer of [`HTTP/1.1 200 OK\r\nX-Long: ${'x'.repeat(70 * 1024)}\r\n\r\n`, 'SSH-2.0-OpenSSH_9.6\r\n\r\n']) {
      const { port, results } = await doorTo(answer, {})
      const res = await fetch(`http://127.0.0.1:${port}/`)
      expect([res.status, await res.text()]).toEqual([502, 'The server closed the connection without answering.\n'])
      expect(results[0]!.status).toBeNull()
    }
  })
})
