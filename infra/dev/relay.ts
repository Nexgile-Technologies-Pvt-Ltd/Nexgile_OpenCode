#!/usr/bin/env bun
/**
 * The `container-gateway` service of the local stack (OPS-01 step 3): in
 * `NEXGILE_DEV_RUNNERS=provider` mode on Docker Engine for Linux, a runner container reaches the
 * host at `host.docker.internal`, which `host-gateway` resolves to the host's address on Docker's
 * bridge network (for example 172.17.0.1), and a listener bound only to `127.0.0.1` cannot be
 * reached there. This relays the ports the runners need (platform-api's two listeners, the fake
 * GitHub's HTTP and HTTPS listeners, the fake model, and the later fakes' ports) from that address
 * to the same port on `127.0.0.1`, byte for byte, so every service keeps one listener, one request
 * log, and `127.0.0.1` keeps working for the web app and the health checks. Never `0.0.0.0`: the
 * stack stays off the local network. Docker Desktop (macOS, Windows, WSL 2 with Docker Desktop)
 * forwards `host.docker.internal` to the host's `127.0.0.1` itself and does not need it.
 *
 * Usage: bun infra/dev/relay.ts --host <address> --ports 4100,4101,4110,4112,4120
 * Development and test only.
 */
import { connect, createServer, type Server } from 'node:net'
import { refuseOutsideDevelopment } from './guard.ts'

export interface Relay { host: string; port: number; targetPort: number; close(): Promise<void> }

/** Accepts on `host:port` (0 picks a free port) and forwards each connection to `127.0.0.1:targetPort`. */
export function startRelay(host: string, port: number, targetPort: number): Promise<Relay> {
  if (!isRelayHost(host)) return Promise.reject(new Error(`${host} is not an address the relay may listen on: give the bridge gateway address (never 0.0.0.0, :: or 127.x)`))
  return listenRelay(host, port, targetPort)
}

/** The relay itself, without the address rule (the tests run it on 127.0.0.1). */
export function listenRelay(host: string, port: number, targetPort: number): Promise<Relay> {
  const open = new Set<{ destroy(): void }>()
  const server: Server = createServer((socket) => {
    const upstream = connect(targetPort, '127.0.0.1')
    open.add(socket)
    open.add(upstream)
    socket.pipe(upstream)
    upstream.pipe(socket)
    const end = () => { socket.destroy(); upstream.destroy(); open.delete(socket); open.delete(upstream) }
    socket.on('error', end)
    upstream.on('error', end)
    socket.on('close', end)
    upstream.on('close', end)
  })
  return new Promise((resolvePromise, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => reject(new Error(`cannot listen on ${host}:${port}: ${error.code ?? error.message}`)))
    server.listen(port, host, () => {
      const address = server.address()
      resolvePromise({
        host,
        port: typeof address === 'object' && address ? address.port : port,
        targetPort,
        close: () => new Promise<void>((r) => {
          server.close(() => r())
          for (const s of open) s.destroy()
        }),
      })
    })
  })
}

/** An IP address literal that is neither a wildcard nor loopback. */
export function isRelayHost(host: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (v4) {
    const parts = v4.slice(1).map(Number)
    if (parts.some(p => p > 255)) return false
    return parts[0] !== 0 && parts[0] !== 127
  }
  if (host.includes(':')) return host !== '::' && host !== '::1' && /^[0-9a-f:]+$/i.test(host)
  return false
}

export function parsePorts(value: string | undefined): number[] {
  const ports = (value ?? '').split(',').map(s => s.trim()).filter(Boolean).map(Number)
  if (!ports.length || ports.some(p => !Number.isInteger(p) || p < 1 || p > 65535)) throw new Error(`--ports ${value ?? ''} is not a comma-separated list of ports`)
  return [...new Set(ports)]
}

if (import.meta.main) {
  refuseOutsideDevelopment('container-gateway')
  const args = process.argv.slice(2)
  const flag = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
  const host = flag('host') ?? ''
  let relays: Relay[] = []
  try {
    const ports = parsePorts(flag('ports'))
    relays = await Promise.all(ports.map(p => startRelay(host, p, p)))
  } catch (error) {
    console.error(`[gateway] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
  console.log(`[gateway] runner containers reach ${relays.map(r => `${host}:${r.port}`).join(', ')} (host.docker.internal), relayed to 127.0.0.1`)
  const stop = async () => { await Promise.all(relays.map(r => r.close())); process.exit(0) }
  process.on('SIGTERM', () => { void stop() })
  process.on('SIGINT', () => { void stop() })
}
