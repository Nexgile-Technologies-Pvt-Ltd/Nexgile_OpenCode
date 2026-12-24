/**
 * An answer over plain HTTP that breaks off in the middle (a model server that goes away while it writes) reaches the
 * client as a broken connection, not as silence until the idle limit; and a client that leaves ends the server's work.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { createServer, type Server, type ServerResponse } from 'node:http'
import net from 'node:net'
import { startEgressProxy, type EgressProxy } from '../egress-proxy.ts'

let server: Server | undefined
let proxy: EgressProxy | undefined
afterEach(async () => {
  await proxy?.close()
  server?.closeAllConnections()
  server?.close()
  proxy = server = undefined
})

/** A server that writes the first words of an answer and hands the rest to `then`; the proxy in front of it. */
async function start(then: (res: ServerResponse) => void): Promise<{ port: number; closed: string[] }> {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write('data: first words\n\n')
    then(res)
  })
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))
  const closed: string[] = []
  proxy = await startEgressProxy({ port: 0 }, { isAllowed: () => true, upstream: null, onClosed: c => closed.push(c.kind) })
  return { port: (server.address() as net.AddressInfo).port, closed }
}

function ask(port: number): { socket: net.Socket; text: () => string; ended: Promise<void> } {
  const socket = net.connect(proxy!.port!, '127.0.0.1')
  let text = ''
  socket.on('data', chunk => { text += chunk })
  const ended = new Promise<void>(resolve => { socket.on('close', () => resolve()); socket.on('error', () => resolve()) })
  socket.write(`GET http://127.0.0.1:${port}/v1 HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`)
  return { socket, text: () => text, ended }
}

async function until(done: () => boolean, ms = 3000): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end;) {
    if (done()) return true
    await Bun.sleep(10)
  }
  return done()
}

describe('an answer that breaks off', () => {
  test('the server goes away in the middle: the client\'s connection ends too, without a proper end of the answer', async () => {
    const { port, closed } = await start(res => { setTimeout(() => res.destroy(), 50) })
    const client = ask(port)
    const result = await Promise.race([client.ended.then(() => 'ended'), Bun.sleep(3000).then(() => 'still waiting')])
    expect(result).toBe('ended')
    expect(client.text()).toContain('first words')
    // The last chunk of a whole answer is `0`: a client must be able to tell that this one is cut
    expect(client.text().endsWith('0\r\n\r\n')).toBe(false)
    expect(closed).toEqual(['http'])
  })

  test('the client goes away: the server\'s request ends, so it does not write an answer nobody reads', async () => {
    let gone = false
    const { port } = await start(res => { res.on('close', () => { gone = true }) })
    const client = ask(port)
    expect(await until(() => client.text().includes('first words'))).toBe(true)
    client.socket.destroy()
    expect(await until(() => gone)).toBe(true)
  })

  test('a whole answer still arrives whole, and the connection stays for the next one', async () => {
    const { port } = await start(res => { setTimeout(() => res.end('data: last words\n\n'), 20) })
    const client = ask(port)
    expect(await until(() => client.text().endsWith('0\r\n\r\n'))).toBe(true)
    expect(client.text()).toContain('last words')
    expect(client.socket.destroyed).toBe(false)
    client.socket.destroy()
  })
})
