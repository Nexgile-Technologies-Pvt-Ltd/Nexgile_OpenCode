/**
 * OPS-01 step 3: `container-gateway` (infra/dev/relay.ts), which relays the runner ports from
 * Docker's bridge gateway address to 127.0.0.1 in provider mode on Docker Engine for Linux. The
 * address rule (never a wildcard or loopback), the port list, a byte-for-byte relay of a large
 * payload in both directions, a target that is down, closing with connections open, and the
 * command's refusals (here on 127.0.0.1, which every machine has; the bridge address itself was
 * checked by hand with a container, docs/cloud/local-stack.md "Runner containers").
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { join, resolve } from 'node:path'
import { isRelayHost, listenRelay, parsePorts, startRelay, type Relay } from '../relay.ts'

const RELAY = join(resolve(import.meta.dir, '..'), 'relay.ts')
const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c() })

/** A server on 127.0.0.1 that echoes every byte back. */
function echoServer(): Promise<{ port: number; server: Server }> {
  return new Promise((r) => {
    const server = createServer(socket => socket.pipe(socket))
    server.listen(0, '127.0.0.1', () => r({ port: (server.address() as { port: number }).port, server }))
  })
}

function roundTrip(port: number, payload: Buffer): Promise<Buffer> {
  return new Promise((resolvePromise, reject) => {
    const socket = connect(port, '127.0.0.1')
    const chunks: Buffer[] = []
    let received = 0
    socket.on('data', (d: Buffer) => {
      chunks.push(d)
      received += d.length
      if (received >= payload.length) { socket.end(); resolvePromise(Buffer.concat(chunks)) }
    })
    socket.on('error', reject)
    socket.write(payload)
  })
}

describe('address rule', () => {
  it('takes a bridge gateway address and never a wildcard or loopback address', () => {
    for (const ok of ['172.17.0.1', '172.18.0.1', '192.168.65.254', '10.0.0.1', 'fd00::1']) expect(`${ok} ${isRelayHost(ok)}`).toBe(`${ok} true`)
    for (const bad of ['0.0.0.0', '::', '::1', '127.0.0.1', '127.1.2.3', 'localhost', 'host.docker.internal', '', '256.1.1.1', '172.17.0.1 ', '1.2.3']) expect(`${bad} ${isRelayHost(bad)}`).toBe(`${bad} false`)
  })

  it('parses the port list, refusing anything that is not a port', () => {
    expect(parsePorts('4100,4101, 4110,4110')).toEqual([4100, 4101, 4110])
    for (const bad of [undefined, '', '0', '65536', '41a0', '4100,,x']) expect(() => parsePorts(bad)).toThrow('is not a comma-separated list of ports')
  })

  it('refuses to listen on a wildcard address', async () => {
    await expect(startRelay('0.0.0.0', 0, 1)).rejects.toThrow('0.0.0.0 is not an address the relay may listen on')
  })
})

describe('relay', () => {
  it('relays bytes both ways unchanged, for several connections at once', async () => {
    const echo = await echoServer()
    cleanups.push(() => new Promise<void>(r => echo.server.close(() => r())))
    const relay = await listenRelay('127.0.0.1', 0, echo.port)
    cleanups.push(() => relay.close())
    expect(relay.port).toBeGreaterThan(0)
    expect(relay.targetPort).toBe(echo.port)
    const payloads = [randomBytes(1), randomBytes(64 * 1024), randomBytes(4 * 1024 * 1024)]
    const answers = await Promise.all(payloads.map(p => roundTrip(relay.port, p)))
    answers.forEach((a, i) => expect(a.equals(payloads[i]!)).toBe(true))
  })

  it('closes the client connection when nothing listens on the target port', async () => {
    const free = await echoServer()
    const deadPort = free.port
    await new Promise<void>(r => free.server.close(() => r()))
    const relay = await listenRelay('127.0.0.1', 0, deadPort)
    cleanups.push(() => relay.close())
    const closed = await new Promise<string>((r) => {
      const socket = connect(relay.port, '127.0.0.1')
      socket.on('close', () => r('closed'))
      socket.on('error', () => { /* reset is fine too */ })
      setTimeout(() => r('still open'), 3000)
    })
    expect(closed).toBe('closed')
  })

  it('close() ends open connections and frees the port', async () => {
    const echo = await echoServer()
    cleanups.push(() => new Promise<void>(r => echo.server.close(() => r())))
    const relay: Relay = await listenRelay('127.0.0.1', 0, echo.port)
    const socket: Socket = connect(relay.port, '127.0.0.1')
    await new Promise(r => socket.once('connect', r))
    const ended = new Promise<string>(r => socket.on('close', () => r('ended')))
    socket.on('error', () => {})
    await Promise.race([relay.close(), new Promise((_, reject) => setTimeout(() => reject(new Error('close() hung with a connection open')), 3000))])
    expect(await ended).toBe('ended')
    const again = await listenRelay('127.0.0.1', relay.port, echo.port)
    await again.close()
  })

  it('the command refuses loopback and wildcard addresses, bad ports, and staging', () => {
    const run = (args: string[], env: Record<string, string> = {}) => spawnSync('bun', [RELAY, ...args], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 20_000 })
    const loopback = run(['--host', '127.0.0.1', '--ports', '4100'])
    expect(loopback.status).toBe(1)
    expect(loopback.stderr).toContain('[gateway] 127.0.0.1 is not an address the relay may listen on')
    expect(run(['--host', '0.0.0.0', '--ports', '4100']).status).toBe(1)
    const ports = run(['--host', '172.17.0.1', '--ports', 'x'])
    expect(ports.status).toBe(1)
    expect(ports.stderr).toContain('--ports x is not a comma-separated list of ports')
    const staging = run(['--host', '172.17.0.1', '--ports', '4100'], { NEXGILE_ENV: 'staging' })
    expect(staging.status).toBe(1)
    expect(staging.stderr).toContain('development and test only')
  })
})
