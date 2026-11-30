/**
 * The inspector connection's `createConnection` (RUN-13 step 5): with it the connection speaks WebSocket itself over
 * the stream it is given (the runner hands it the debugged program's inbound socket) and never opens a TCP
 * connection of its own. Bun's `ws` ignores `ws`'s own `createConnection` option, so the client is
 * `stream-websocket.ts`. Checked against a real `node --inspect-brk`, a `ws` server, and a hand-made server for the
 * corner cases (fragments, 64-bit lengths, ping, the closing handshake, bad answers, a stream that is cut).
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import net from 'node:net'
import { WebSocketServer } from 'ws'
import { connectCdp } from '../cdp-connection'
import { acceptFor, encodeClientFrame, MAX_MESSAGE_BYTES, StreamWebSocket } from '../stream-websocket'

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    try { cleanup() } catch { /* gone */ }
  }
})

/** A frame as a server sends it (unmasked), optionally not final. */
function serverFrame(opcode: number, payload: Buffer, fin = true): Buffer {
  const length = payload.length
  const header = length < 126 ? Buffer.alloc(2) : length < 0x10000 ? Buffer.alloc(4) : Buffer.alloc(10)
  header[0] = (fin ? 0x80 : 0) | opcode
  if (length < 126) header[1] = length
  else if (length < 0x10000) {
    header[1] = 126
    header.writeUInt16BE(length, 2)
  } else {
    header[1] = 127
    header.writeBigUInt64BE(BigInt(length), 2)
  }
  return Buffer.concat([header, payload])
}

/** Reads the client's frames off a server-side socket (they must be masked). */
function clientFrames(data: Buffer): Array<{ opcode: number; masked: boolean; payload: Buffer }> {
  const frames: Array<{ opcode: number; masked: boolean; payload: Buffer }> = []
  let offset = 0
  while (offset + 2 <= data.length) {
    const opcode = data[offset]! & 0x0f
    const masked = (data[offset + 1]! & 0x80) !== 0
    let length = data[offset + 1]! & 0x7f
    let at = offset + 2
    if (length === 126) { length = data.readUInt16BE(at); at += 2 } else if (length === 127) { length = Number(data.readBigUInt64BE(at)); at += 8 }
    const mask = masked ? data.subarray(at, at + 4) : null
    if (masked) at += 4
    const payload = Buffer.from(data.subarray(at, at + length))
    if (mask) for (let i = 0; i < payload.length; i++) payload[i] = payload[i]! ^ mask[i % 4]!
    frames.push({ opcode, masked, payload })
    offset = at + length
  }
  return frames
}

/**
 * A server that answers the upgrade with `answer(key)` and then runs `script` on the socket. It records every byte
 * the client sent after its upgrade request.
 */
async function handMadeServer(script: (socket: net.Socket) => void, answer: (key: string) => string | Buffer = key =>
  `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptFor(key)}\r\n\r\n`) {
  const received: Buffer[] = []
  const requests: string[] = []
  const server = net.createServer((socket) => {
    let head = ''
    let upgraded = false
    socket.on('error', () => {})
    socket.on('data', (chunk: Buffer) => {
      if (upgraded) {
        received.push(chunk)
        return
      }
      head += chunk.toString('latin1')
      const end = head.indexOf('\r\n\r\n')
      if (end === -1) return
      upgraded = true
      requests.push(head.slice(0, end))
      const rest = head.slice(end + 4)
      if (rest) received.push(Buffer.from(rest, 'latin1'))
      const key = /Sec-WebSocket-Key: (\S+)/.exec(head)?.[1] ?? ''
      socket.write(answer(key))
      script(socket)
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => server.close())
  const port = (server.address() as net.AddressInfo).port
  return { port, received: () => Buffer.concat(received), requests }
}

const waitFor = async (check: () => boolean, ms = 3000) => {
  const until = Date.now() + ms
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out waiting')
    await Bun.sleep(10)
  }
}

describe('connectCdp with createConnection', () => {
  const node = (() => {
    const found = spawnSync('node', ['--version'], { encoding: 'utf8' })
    return found.status === 0 && /^v(\d+)/.exec(found.stdout)?.[1] ? 'node' : null
  })()

  it.skipIf(!node)('drives a real node --inspect-brk over the stream it is given, and opens nothing of its own', async () => {
    const child: ChildProcess = spawn('node', ['--inspect-brk=127.0.0.1:0', '-e', 'globalThis.answer = 6 * 7'], { stdio: ['ignore', 'pipe', 'pipe'] })
    cleanups.push(() => child.kill('SIGKILL'))
    const url = await new Promise<string>((resolve, reject) => {
      let text = ''
      child.stderr!.on('data', (chunk: Buffer) => {
        text += chunk.toString()
        const match = /Debugger listening on (ws:\/\/\S+)/.exec(text)
        if (match) resolve(match[1]!)
      })
      child.once('exit', () => reject(new Error(`node exited: ${text}`)))
    })
    const { port } = new URL(url)
    let opened = 0
    // The URL's host and port are not used: a TCP connection to them would be the wrong way in
    const elsewhere = url.replace(`:${port}/`, ':1/')
    const cdp = await connectCdp(elsewhere, {
      createConnection: () => {
        opened++
        return net.connect(Number(port), '127.0.0.1')
      },
    })
    await cdp.send('Runtime.enable')
    const evaluated = await cdp.send<{ result: { value: number } }>('Runtime.evaluate', { expression: '6 * 7' })
    expect(evaluated.result.value).toBe(42)
    expect(opened).toBe(1)
    const closed = new Promise<void>(resolve => cdp.onClose(resolve))
    cdp.close()
    await closed
  })

  it('talks to a ws server: requests, events, and replies longer than 64 KiB (64-bit length)', async () => {
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    await new Promise<void>(resolve => wss.once('listening', () => resolve()))
    cleanups.push(() => wss.close())
    const big = 'x'.repeat(70_000)
    wss.on('connection', (socket) => {
      socket.on('message', (raw) => {
        const message = JSON.parse(String(raw)) as { id: number; method: string }
        socket.send(JSON.stringify({ method: 'Debugger.paused', params: { reason: 'other' } }))
        socket.send(JSON.stringify({ id: message.id, result: { method: message.method, big: message.method === 'Big' ? big : '' } }))
      })
    })
    const port = (wss.address() as net.AddressInfo).port
    const events: string[] = []
    const cdp = await connectCdp(`ws://127.0.0.1:${port}/abc`, { createConnection: () => net.connect(port, '127.0.0.1') })
    cdp.onEvent(method => events.push(method))
    expect(await cdp.send<{ method: string }>('Debugger.enable')).toMatchObject({ method: 'Debugger.enable' })
    const reply = await cdp.send<{ big: string }>('Big')
    expect(reply.big.length).toBe(70_000)
    expect(events).toEqual(['Debugger.paused', 'Debugger.paused'])
    cdp.close()
  })

  it('without createConnection it connects with ws, as on the desktop', async () => {
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    await new Promise<void>(resolve => wss.once('listening', () => resolve()))
    cleanups.push(() => wss.close())
    wss.on('connection', socket => socket.on('message', raw => socket.send(JSON.stringify({ id: (JSON.parse(String(raw)) as { id: number }).id, result: { ok: true } }))))
    const port = (wss.address() as net.AddressInfo).port
    const cdp = await connectCdp(`ws://127.0.0.1:${port}/`, 2000)
    expect(await cdp.send<{ ok: boolean }>('Runtime.enable')).toEqual({ ok: true })
    cdp.close()
  })

  it('sends the upgrade with the URL\'s path and host, and masks every frame it sends', async () => {
    const server = await handMadeServer(() => {})
    const cdp = await connectCdp(`ws://127.0.0.1:${server.port}/9f1c-uuid?x=1`, { createConnection: () => net.connect(server.port, '127.0.0.1') })
    void cdp.send('Runtime.enable').catch(() => {})
    await waitFor(() => server.received().length > 0)
    expect(server.requests[0]).toContain('GET /9f1c-uuid?x=1 HTTP/1.1')
    expect(server.requests[0]).toContain(`Host: 127.0.0.1:${server.port}`)
    expect(server.requests[0]).toContain('Sec-WebSocket-Version: 13')
    const [frame] = clientFrames(server.received())
    expect(frame!.masked).toBe(true)
    expect(JSON.parse(frame!.payload.toString())).toEqual({ id: 1, method: 'Runtime.enable', params: {} })
    cdp.close()
  })

  it('puts a fragmented message together, answers a ping with a masked pong, and answers the server\'s close', async () => {
    let serverSocket: net.Socket | null = null
    const server = await handMadeServer((socket) => {
      serverSocket = socket
      const text = JSON.stringify({ method: 'Debugger.scriptParsed', params: { url: 'file:///app.js' } })
      socket.write(serverFrame(0x9, Buffer.from('are you there')))
      socket.write(Buffer.concat([
        serverFrame(0x1, Buffer.from(text.slice(0, 10)), false),
        serverFrame(0x0, Buffer.from(text.slice(10, 20)), false),
      ]))
      // The last fragment in two writes: a frame split across reads
      const last = serverFrame(0x0, Buffer.from(text.slice(20)), true)
      socket.write(last.subarray(0, 3))
      setTimeout(() => socket.write(last.subarray(3)), 20)
    })
    const events: Array<{ method: string; params: unknown }> = []
    const cdp = await connectCdp(`ws://127.0.0.1:${server.port}/`, { createConnection: () => net.connect(server.port, '127.0.0.1') })
    cdp.onEvent((method, params) => events.push({ method, params }))
    await waitFor(() => events.length === 1)
    expect(events[0]).toEqual({ method: 'Debugger.scriptParsed', params: { url: 'file:///app.js' } })
    const pong = clientFrames(server.received()).find(f => f.opcode === 0xa)
    expect(pong).toBeDefined()
    expect(pong!.masked).toBe(true)
    expect(pong!.payload.toString()).toBe('are you there')

    const pending = cdp.send('Debugger.enable')
    const closed = new Promise<void>(resolve => cdp.onClose(resolve))
    const code = Buffer.alloc(2)
    code.writeUInt16BE(1001, 0)
    serverSocket!.write(serverFrame(0x8, code))
    await closed
    await expect(pending).rejects.toThrow('The inspector connection closed')
    await waitFor(() => clientFrames(server.received()).some(f => f.opcode === 0x8))
    const answer = clientFrames(server.received()).find(f => f.opcode === 0x8)!
    expect(answer.payload.readUInt16BE(0)).toBe(1001)
  })

  it('refuses an answer with the wrong Sec-WebSocket-Accept, and one that is not 101', async () => {
    const wrong = await handMadeServer(() => {}, () =>
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update('nope').digest('base64')}\r\n\r\n`)
    await expect(connectCdp(`ws://127.0.0.1:${wrong.port}/`, { createConnection: () => net.connect(wrong.port, '127.0.0.1') }))
      .rejects.toThrow('The WebSocket handshake answer has the wrong Sec-WebSocket-Accept')
    const refused = await handMadeServer(() => {}, () => 'HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n')
    await expect(connectCdp(`ws://127.0.0.1:${refused.port}/`, { createConnection: () => net.connect(refused.port, '127.0.0.1') }))
      .rejects.toThrow('The inspector refused the WebSocket upgrade: HTTP/1.1 400 Bad Request')
  })

  it('a stream cut in the middle of a frame closes the connection and fails what was pending', async () => {
    const server = await handMadeServer((socket) => {
      socket.write(serverFrame(0x1, Buffer.from('{"id":1,"result":{}}')).subarray(0, 6))
      setTimeout(() => socket.destroy(), 30)
    })
    const cdp = await connectCdp(`ws://127.0.0.1:${server.port}/`, { createConnection: () => net.connect(server.port, '127.0.0.1') })
    const closed = new Promise<void>(resolve => cdp.onClose(resolve))
    const pending = cdp.send('Runtime.enable')
    await closed
    await expect(pending).rejects.toThrow('The inspector connection closed')
    await expect(cdp.send('Runtime.enable')).rejects.toThrow('The inspector connection is closed')
  })

  it('closes with 1009 on a frame larger than it takes, and with 1002 on an unknown opcode', async () => {
    for (const [frame, code] of [
      [Buffer.from([0x81, 127, 0, 0, 0, 0, 0x10, 0, 0, 0]), 1009], // 256 MiB announced
      [serverFrame(0x3, Buffer.from('?')), 1002],
    ] as const) {
      const server = await handMadeServer(socket => socket.write(frame))
      const cdp = await connectCdp(`ws://127.0.0.1:${server.port}/`, { createConnection: () => net.connect(server.port, '127.0.0.1') })
      await new Promise<void>(resolve => cdp.onClose(resolve))
      await waitFor(() => clientFrames(server.received()).some(f => f.opcode === 0x8))
      expect(clientFrames(server.received()).find(f => f.opcode === 0x8)!.payload.readUInt16BE(0)).toBe(code)
    }
    expect(MAX_MESSAGE_BYTES).toBe(64 * 1024 * 1024)
  })

  it('a close that comes in the handshake answer\'s own chunk still closes the connection it returns', async () => {
    const code = Buffer.alloc(2)
    code.writeUInt16BE(1001, 0)
    // One write: the 101 answer and the close frame reach the client together
    const server = await handMadeServer(() => {}, key => Buffer.concat([
      Buffer.from(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptFor(key)}\r\n\r\n`, 'latin1'),
      serverFrame(0x8, code),
    ]))
    const cdp = await connectCdp(`ws://127.0.0.1:${server.port}/`, { createConnection: () => net.connect(server.port, '127.0.0.1') })
    let closes = 0
    cdp.onClose(() => closes++)
    expect(closes).toBe(1)
    await expect(cdp.send('Runtime.enable')).rejects.toThrow('The inspector connection is closed')
  })

  it('times out on a stream that never answers, and destroys it; a stream that comes too late is destroyed too', async () => {
    const silent = net.createServer(() => {})
    await new Promise<void>(resolve => silent.listen(0, '127.0.0.1', resolve))
    cleanups.push(() => silent.close())
    const port = (silent.address() as net.AddressInfo).port
    let stream: net.Socket | null = null
    await expect(connectCdp(`ws://127.0.0.1:${port}/`, { timeoutMs: 200, createConnection: () => (stream = net.connect(port, '127.0.0.1')) }))
      .rejects.toThrow('Timed out connecting to the Node.js inspector')
    expect(stream!.destroyed).toBe(true)

    let late: net.Socket | null = null
    await expect(connectCdp(`ws://127.0.0.1:${port}/`, {
      timeoutMs: 100,
      createConnection: async () => {
        await Bun.sleep(250)
        return (late = net.connect(port, '127.0.0.1'))
      },
    })).rejects.toThrow('Timed out connecting to the Node.js inspector')
    await waitFor(() => late !== null)
    expect(late!.destroyed).toBe(true)
  })

  it('a createConnection that throws fails the connect with its error', async () => {
    await expect(connectCdp('ws://127.0.0.1:1/', { createConnection: () => { throw new Error('the program\'s socket is gone') } }))
      .rejects.toThrow('the program\'s socket is gone')
  })
})

describe('StreamWebSocket on its own', () => {
  it('encodes client frames with the three length forms, masked with the given key', () => {
    const mask = Buffer.from([1, 2, 3, 4])
    for (const length of [5, 300, 70_000]) {
      const [frame] = clientFrames(encodeClientFrame(0x1, Buffer.alloc(length, 0x61), mask))
      expect(frame!.masked).toBe(true)
      expect(frame!.payload.length).toBe(length)
      expect(frame!.payload.every(b => b === 0x61)).toBe(true)
    }
  })

  it('refuses to send before it is open', async () => {
    const server = await handMadeServer(() => {}, () => '')
    const socket = new StreamWebSocket(`ws://127.0.0.1:${server.port}/`, net.connect(server.port, '127.0.0.1'))
    expect(() => socket.send('x')).toThrow('The WebSocket is not open')
    socket.terminate()
    await expect(socket.opened).rejects.toThrow('The connection closed before the WebSocket opened')
  })
})
