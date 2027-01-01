/**
 * A name with an address of each kind, of which only one leads anywhere: a plain HTTP request reaches the server as a
 * tunnel does. On a Mac `localhost` is `::1` first, and a development server listens on 127.0.0.1 alone.
 */
import { afterEach, expect, test } from 'bun:test'
import { createServer, type Server } from 'node:http'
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

let connections = 0

/** A server on 127.0.0.1 alone, and the proxy that finds `addresses` for every name; answers the server's port. */
async function start(addresses: string[], checkAddress: (address: string) => string | null = () => null): Promise<number> {
  connections = 0
  server = createServer((req, res) => {
    let body = ''
    req.on('data', chunk => { body += chunk })
    req.on('end', () => res.end(`${req.method} ${req.headers.host} ${body}`))
  })
  server.on('connection', () => { connections++ })
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))
  proxy = await startEgressProxy({ port: 0 }, {
    isAllowed: () => true,
    upstream: null,
    checkAddress,
    lookup: async () => addresses.map(address => ({ address, family: net.isIP(address) })),
  })
  return (server.address() as net.AddressInfo).port
}

function ask(text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(proxy!.port!, '127.0.0.1', () => socket.write(text))
    let got = ''
    socket.on('data', chunk => { got += chunk })
    socket.on('close', () => resolve(got))
    socket.on('error', reject)
  })
}
const post = (port: number, body: string) => ask(`POST http://shop.test:${port}/ HTTP/1.1\r\nHost: shop.test:${port}\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`)

test('the request goes to the address that answers, whole, whichever is named first', async () => {
  const big = 'x'.repeat(300_000)
  for (const addresses of [['::1', '127.0.0.1'], ['127.0.0.1', '::1']]) {
    const port = await start(addresses)
    const got = await post(port, big)
    expect(got).toStartWith('HTTP/1.1 200')
    expect(got).toContain(`POST shop.test:${port} ${big}`)
    await proxy!.close()
    server!.close()
  }
})

test('addresses of one kind: the first, and nothing is tried before the request', async () => {
  const port = await start(['127.0.0.1', '127.0.0.2'])
  expect(await post(port, 'a=1')).toContain(`POST shop.test:${port} a=1`)
  expect(connections).toBe(1)
})

test('none answers: the client hears it; and one address that may not be reached closes the name as before', async () => {
  const port = await start(['::1', '127.0.0.1'])
  server!.closeAllConnections()
  await new Promise(resolve => server!.close(resolve))
  const got = await post(port, 'a=1')
  expect(got).toStartWith('HTTP/1.1 502')
  expect(got).toContain('Upstream error')
  await proxy!.close()
  const other = await start(['::1', '127.0.0.1'], address => (address === '127.0.0.1' ? 'private_address' : null))
  expect(await post(other, 'a=1')).toStartWith('HTTP/1.1 403')
  expect(connections).toBe(0)
})
