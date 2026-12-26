/**
 * The relay of developers' workspaces on Fly.io (docs/cloud/local-stack.md, "Workspaces on Fly.io"). A developer's
 * platform-api runs on their own machine, outside Fly.io's private network, and its runners are Fly Machines inside
 * it. Two connections have to cross: a runner dials platform-api's internal listener, and platform-api dials the
 * runner's RPC and health ports. Both cross here, over HTTPS that the developer's machine opens, so that machine needs
 * nothing installed and no port open.
 *
 * It is a pipe. TLS runs through it end to end in both directions (the runner checks platform-api's certificate and
 * platform-api the runner's, each against that developer's own CA), so what passes here is ciphertext and the relay
 * holds no TLS key of anybody. It reaches two things and nothing else:
 *
 * - towards a developer: the machine that holds the control connection of the scope a runner asked for. The runner
 *   names it in its TLS hello: `p-<scope>.<suffix>` (RELAY_PLATFORM_SUFFIX), which the runner's Machine resolves to
 *   this relay (the provider writes the host entry, RUNNER_FLY_PLATFORM_ADDRESSES);
 * - towards a runner: the RPC and health ports (RELAY_RUNNER_PORTS) of a Machine of the runners' app, by its
 *   metadata name `<sandbox>.nexgile_sandbox.kv._metadata.<app>.internal` or by an address of this relay's own
 *   private network. No other host, no other port.
 *
 *   GET /healthz                                  200 "ok"
 *   GET /v1/info                                  200 {"address", "platformPort", "platformSuffix", "runnersApp"}
 *   GET /v1/listen?scope=<scope>      (Upgrade)   the scope's control connection: a text message {"stream":"<id>"}
 *                                                 for each connection a runner opens to that scope's platform-api
 *   GET /v1/accept?stream=<id>        (Upgrade)   that connection: binary messages in both directions
 *   GET /v1/dial?host=<h>&port=<p>    (Upgrade)   a connection to a runner: binary messages in both directions
 *
 * Every request but /healthz needs `Authorization: Bearer <RELAY_TOKEN>`. The token is in the repository
 * (infra/dev/fly-workspaces.env, the owner's decision of 2026-12-26), so it keeps strangers out, not developers apart:
 * the scopes are a convenience between people who trust each other.
 *
 * Machines nobody watches. A runner goes on running, and costing, when the developer's machine that made it is gone
 * without `bun run local:dev stop`. So the relay, which knows who is connected, stops the started Machines of the
 * two apps whose scope has held no control connection for RELAY_IDLE_STOP_MINUTES (30): every five minutes, with the
 * two apps' tokens (RELAY_FLY_RUNNERS_TOKEN, RELAY_FLY_EGRESS_TOKEN). It stops and never removes: the workspace's
 * Machine, its files and its volume stay, and the workspace starts again when its developer is back. A Machine
 * without a scope is not touched. Without the tokens this is off.
 *
 * It logs one JSON line when a stream opens and one when it ends, with the scope and byte counts, never the bytes.
 */
import type { Server, ServerWebSocket } from 'bun'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import net from 'node:net'

export interface WorkspacesRelayOptions {
  /** The developers' side (HTTP; Fly.io's proxy adds TLS). 0 picks a free port (tests). */
  port: number
  hostname?: string
  /** The runners' side: the port a runner's Machine dials as platform-api's internal listener. 0 picks a free port. */
  platformPort: number
  platformHostname?: string
  token: string
  /** A runner asks for `p-<scope>.<platformSuffix>`. */
  platformSuffix: string
  /** The app of the developers' runner Machines. */
  runnersApp: string
  /** The ports of a runner a developer's platform-api may dial. */
  runnerPorts: readonly number[]
  /** This Machine's private address (FLY_PRIVATE_IP), which the runners' host entries point at; null outside Fly.io. */
  address: string | null
  maxStreams?: number
  maxStreamsPerScope?: number
  /** How long a runner's connection waits for its developer's machine to take it. */
  acceptWaitMs?: number
  /** How long a runner's connection may take to say whom it wants. */
  helloWaitMs?: number
  /** Where a dial goes (tests give their own). */
  connect?: (host: string, port: number) => net.Socket
  /** Stops the Machines of scopes nobody listens for; absent: off. */
  idleStop?: IdleStopOptions
  log?: (event: Record<string, unknown>) => void
}

export interface IdleStopOptions {
  /** The two apps with their tokens. */
  apps: ReadonlyArray<{ app: string; token: string }>
  /** How long a scope may be without its control connection before its started Machines are stopped. */
  idleMs: number
  /** How often to look; 0: only when `sweepIdle` is called (tests). */
  everyMs: number
  apiUrl?: string
  fetch?: typeof fetch
  now?: () => number
}

export interface WorkspacesRelay {
  port: number
  platformPort: number
  /** Streams open now, of both directions. */
  streams(): number
  /** One look for Machines of scopes nobody listens for; answers how many it asked Fly.io to stop. */
  sweepIdle(): Promise<number>
  stop(): Promise<void>
}

const SCOPE = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
const STREAM_ID = /^[0-9a-f]{32}$/
const CONNECT_TIMEOUT_MS = 10_000
/** A TLS hello is one record of at most 16 KiB and a 5-byte header. */
const HELLO_MAX = 16 * 1024 + 5
/** Bytes waiting in one direction before the relay stops reading the other side. */
const HIGH_WATER = 4 * 1024 * 1024

/**
 * The server name of a TLS ClientHello: the name; `null` when these bytes are no ClientHello or name none; `undefined`
 * when more bytes are needed. Only the first record is read: a ClientHello fits one.
 */
export function serverNameOf(data: Uint8Array): string | null | undefined {
  if (data.length < 5) return undefined
  if (data[0] !== 0x16 || data[1] !== 0x03) return null
  const recordLength = (data[3]! << 8) | data[4]!
  if (recordLength > HELLO_MAX - 5) return null
  if (data.length < 5 + recordLength) return undefined
  const end = 5 + recordLength
  let at = 5
  if (data[at] !== 0x01) return null
  at += 4 // the handshake's type and length
  at += 2 + 32 // the client's version and random
  if (at + 1 > end) return null
  at += 1 + data[at]! // the session id
  if (at + 2 > end) return null
  at += 2 + ((data[at]! << 8) | data[at + 1]!) // the cipher suites
  if (at + 1 > end) return null
  at += 1 + data[at]! // the compression methods
  if (at + 2 > end) return null
  const extensionsEnd = Math.min(end, at + 2 + ((data[at]! << 8) | data[at + 1]!))
  at += 2
  while (at + 4 <= extensionsEnd) {
    const type = (data[at]! << 8) | data[at + 1]!
    const length = (data[at + 2]! << 8) | data[at + 3]!
    at += 4
    if (at + length > extensionsEnd) return null
    if (type === 0) {
      // server_name: a list of (type, length, name); type 0 is a host name
      let p = at + 2
      while (p + 3 <= at + length) {
        const nameLength = (data[p + 1]! << 8) | data[p + 2]!
        if (p + 3 + nameLength > at + length) return null
        if (data[p] === 0) return new TextDecoder('ascii').decode(data.subarray(p + 3, p + 3 + nameLength)).toLowerCase()
        p += 3 + nameLength
      }
      return null
    }
    at += length
  }
  return null
}

/** The first 48 bits of an IPv6 address as three groups (`fdaa:0:18`), or null for anything else. */
export function network48(address: string): string | null {
  const text = address.replace(/^\[|\]$/g, '').toLowerCase()
  if (net.isIP(text) !== 6 || text.includes('.')) return null
  const [head = '', tail] = text.split('::')
  const left = head === '' ? [] : head.split(':')
  const right = tail === undefined || tail === '' ? [] : tail.split(':')
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
  if (groups.length !== 8) return null
  return groups.slice(0, 3).map((g) => (Number.parseInt(g, 16) || 0).toString(16)).join(':')
}

type WsData =
  | { kind: 'listen'; scope: string; client: string }
  | { kind: 'accept'; id: string; scope: string; socket: net.Socket; first: Buffer[]; up: number; down: number; openedAt: number }
  | { kind: 'dial'; scope: string; host: string; port: number; socket: net.Socket | null; pending: Uint8Array[]; connected: boolean; up: number; down: number; openedAt: number }

interface Waiting {
  scope: string
  socket: net.Socket
  first: Buffer[]
  timer: ReturnType<typeof setTimeout>
}

const json = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export function startWorkspacesRelay(options: WorkspacesRelayOptions): Promise<WorkspacesRelay> {
  if (options.token.length < 24) throw new Error('the relay token must be at least 24 characters')
  if (!/^[a-z0-9]([a-z0-9.-]{0,200}[a-z0-9])?$/.test(options.platformSuffix)) throw new Error('the platform suffix must be a host name')
  if (!/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(options.runnersApp)) throw new Error("the runners' app must be a Fly.io app name")
  const maxStreams = options.maxStreams ?? 400
  const maxPerScope = options.maxStreamsPerScope ?? 80
  const acceptWaitMs = options.acceptWaitMs ?? 10_000
  const helloWaitMs = options.helloWaitMs ?? 5_000
  const log = options.log ?? (() => {})
  const connect = options.connect ?? ((host: string, port: number) => net.connect({ host, port }))
  const own48 = options.address ? network48(options.address) : null
  const runnerDomain = `.nexgile_sandbox.kv._metadata.${options.runnersApp}.internal`
  const platformName = new RegExp(`^p-([a-z0-9-]{2,40})\\.${options.platformSuffix.replaceAll('.', '\\.')}$`)
  const tokenDigest = createHash('sha256').update(options.token).digest()

  const listeners = new Map<string, ServerWebSocket<WsData>>()
  // ── Machines of scopes nobody listens for ────────────────────────────────────────────────────────────────────
  const idle = options.idleStop ?? null
  const clock = idle?.now ?? Date.now
  const startedAt = clock()
  /** When a scope's control connection ended; a scope never seen counts from this relay's own start. */
  const lastListened = new Map<string, number>()
  let sweeping = false
  const proven = new Set<string>()
  const sweepIdle = async (): Promise<number> => {
    if (idle === null || sweeping) return 0
    sweeping = true
    let stopped = 0
    try {
      const api = (idle.apiUrl ?? 'https://api.machines.dev').replace(/\/+$/, '')
      const call = idle.fetch ?? fetch
      for (const { app, token } of idle.apps) {
        // A token of `fly tokens create` carries its own scheme ("FlyV1 ..."), as in fly-machines-host.ts
        const headers = { authorization: token.startsWith('FlyV1 ') || token.startsWith('Bearer ') ? token : `Bearer ${token}` }
        try {
          const res = await call(`${api}/v1/apps/${app}/machines`, { headers, signal: AbortSignal.timeout(30_000) })
          if (res.status !== 200) {
            log({ event: 'idle_stop_problem', app, status: res.status })
            continue
          }
          const machines = (await res.json()) as Array<{ id?: string; state?: string; config?: { metadata?: Record<string, string> } }>
          // Once for each app: that its token reads the app, which nothing else here would show before a Machine is forgotten
          if (!proven.has(app)) {
            proven.add(app)
            log({ event: 'idle_stop_ready', app, machines: machines.length })
          }
          for (const m of machines) {
            const scope = m.config?.metadata?.nexgile_scope
            if (!m.id || typeof scope !== 'string' || !SCOPE.test(scope) || m.state !== 'started') continue
            if (listeners.has(scope)) continue
            const since = lastListened.get(scope) ?? startedAt
            if (clock() - since < idle.idleMs) continue
            const stop = await call(`${api}/v1/apps/${app}/machines/${m.id}/stop`, { method: 'POST', headers, signal: AbortSignal.timeout(30_000) })
            await stop.body?.cancel().catch(() => {})
            if (stop.status === 200) stopped += 1
            log({ event: 'idle_stop', app, machine: m.id, scope, status: stop.status, idle_minutes: Math.floor((clock() - since) / 60_000) })
          }
        } catch (e) {
          log({ event: 'idle_stop_problem', app, problem: e instanceof Error ? e.message : String(e) })
        }
      }
    } finally {
      sweeping = false
    }
    return stopped
  }
  const sweepTimer = idle !== null && idle.everyMs > 0 ? setInterval(() => void sweepIdle(), idle.everyMs) : null
  // The first look at once (it stops nothing before the idle time has passed since this start)
  if (sweepTimer) void sweepIdle()
  const waiting = new Map<string, Waiting>()
  const perScope = new Map<string, number>()
  let open = 0

  const admit = (scope: string): string | null => {
    if (open >= maxStreams) return 'the relay is full'
    if ((perScope.get(scope) ?? 0) >= maxPerScope) return 'too many streams of this scope'
    open += 1
    perScope.set(scope, (perScope.get(scope) ?? 0) + 1)
    return null
  }
  const release = (scope: string): void => {
    open -= 1
    const left = (perScope.get(scope) ?? 1) - 1
    if (left <= 0) perScope.delete(scope)
    else perScope.set(scope, left)
  }
  const authorized = (req: Request): boolean => {
    const header = req.headers.get('authorization') ?? ''
    if (!header.startsWith('Bearer ')) return false
    return timingSafeEqual(createHash('sha256').update(header.slice(7)).digest(), tokenDigest)
  }
  /** Whether a developer's platform-api may be passed to this host and port: a runner's RPC or health port only. */
  const runnerTarget = (host: string, port: number): boolean => {
    if (!options.runnerPorts.includes(port)) return false
    const name = host.replace(/^\[|\]$/g, '').toLowerCase()
    if (net.isIP(name) !== 0) return own48 !== null && network48(name) === own48 && name !== options.address?.toLowerCase()
    return name.endsWith(runnerDomain) && LABEL.test(name.slice(0, -runnerDomain.length))
  }

  // ── The runners' side: a TCP port; the TLS hello says which developer's platform-api is wanted ──────────────────

  const platform = net.createServer((socket) => {
    socket.setNoDelay(true)
    const chunks: Buffer[] = []
    let size = 0
    const refuse = (why: string): void => {
      log({ event: 'runner_refused', why, from: socket.remoteAddress })
      socket.destroy()
    }
    const helloTimer = setTimeout(() => refuse('no TLS hello in time'), helloWaitMs)
    const onData = (chunk: Buffer): void => {
      chunks.push(chunk)
      size += chunk.length
      const name = serverNameOf(chunks.length === 1 ? chunk : Buffer.concat(chunks))
      if (name === undefined) {
        if (size > HELLO_MAX) {
          clearTimeout(helloTimer)
          refuse('no TLS hello')
        }
        return
      }
      clearTimeout(helloTimer)
      socket.off('data', onData)
      socket.pause()
      const scope = name === null ? null : (platformName.exec(name)?.[1] ?? null)
      if (scope === null || !SCOPE.test(scope)) return refuse('not a name of a developer here')
      const control = listeners.get(scope)
      if (!control) return refuse(`nobody listens for ${scope}`)
      const full = admit(scope)
      if (full) return refuse(full)
      const id = randomBytes(16).toString('hex')
      const timer = setTimeout(() => {
        if (waiting.delete(id)) {
          release(scope)
          refuse(`${scope} did not take the connection in time`)
        }
      }, acceptWaitMs)
      waiting.set(id, { scope, socket, first: chunks, timer })
      const gone = (): void => {
        const w = waiting.get(id)
        if (w) {
          clearTimeout(w.timer)
          waiting.delete(id)
          release(scope)
        }
      }
      socket.once('close', gone)
      socket.once('error', () => {})
      control.send(JSON.stringify({ stream: id }))
    }
    socket.on('data', onData)
    socket.once('error', () => clearTimeout(helloTimer))
    socket.once('close', () => clearTimeout(helloTimer))
  })

  // ── The developers' side ─────────────────────────────────────────────────────────────────────────────────────

  const wire = (ws: ServerWebSocket<WsData>, socket: net.Socket, counts: { up: number; down: number }): void => {
    socket.on('data', (chunk: Buffer) => {
      counts.down += chunk.length
      ws.send(chunk)
      if (ws.getBufferedAmount() > HIGH_WATER) socket.pause()
    })
    socket.once('end', () => ws.close(1000, 'the other side ended'))
    socket.once('error', () => ws.close(1011, 'the other side failed'))
    socket.once('close', () => ws.close(1000, 'the other side closed'))
  }

  let server: Server<WsData>
  try {
    server = Bun.serve<WsData>({
      port: options.port,
      hostname: options.hostname ?? '0.0.0.0',
      idleTimeout: 120,
      fetch(req, srv) {
        const url = new URL(req.url)
        if (url.pathname === '/healthz') return new Response('ok', { headers: { 'cache-control': 'no-store' } })
        if (!url.pathname.startsWith('/v1/')) return json(404, { error: 'not_found' })
        if (!authorized(req)) return json(401, { error: 'unauthorized' })
        if (req.method !== 'GET') return json(405, { error: 'method_not_allowed' })
        const client = req.headers.get('fly-client-ip') ?? srv.requestIP(req)?.address ?? 'unknown'
        if (url.pathname === '/v1/info') {
          return json(200, { address: options.address, platformPort: platformPortNow(), platformSuffix: options.platformSuffix, runnersApp: options.runnersApp, runnerPorts: options.runnerPorts })
        }
        if (url.pathname === '/v1/listen') {
          const scope = url.searchParams.get('scope') ?? ''
          if (!SCOPE.test(scope)) return json(400, { error: 'invalid_scope' })
          return srv.upgrade(req, { data: { kind: 'listen', scope, client } }) ? undefined : json(426, { error: 'upgrade_required' })
        }
        if (url.pathname === '/v1/accept') {
          const id = url.searchParams.get('stream') ?? ''
          const w = STREAM_ID.test(id) ? waiting.get(id) : undefined
          if (!w) return json(404, { error: 'no_such_stream' })
          clearTimeout(w.timer)
          waiting.delete(id)
          const data: WsData = { kind: 'accept', id, scope: w.scope, socket: w.socket, first: w.first, up: 0, down: 0, openedAt: Date.now() }
          if (srv.upgrade(req, { data })) return undefined
          release(w.scope)
          w.socket.destroy()
          return json(426, { error: 'upgrade_required' })
        }
        if (url.pathname === '/v1/dial') {
          const host = url.searchParams.get('host') ?? ''
          const port = Number(url.searchParams.get('port'))
          const scope = url.searchParams.get('scope') ?? ''
          if (!SCOPE.test(scope)) return json(400, { error: 'invalid_scope' })
          if (!Number.isInteger(port) || !runnerTarget(host, port)) return json(403, { error: 'target_refused', message: "only a runner's RPC and health ports" })
          const full = admit(scope)
          if (full) return json(503, { error: 'full', message: full })
          const data: WsData = { kind: 'dial', scope, host: host.replace(/^\[|\]$/g, ''), port, socket: null, pending: [], connected: false, up: 0, down: 0, openedAt: Date.now() }
          if (srv.upgrade(req, { data })) return undefined
          release(scope)
          return json(426, { error: 'upgrade_required' })
        }
        return json(404, { error: 'not_found' })
      },
      websocket: {
        idleTimeout: 120,
        sendPings: true,
        maxPayloadLength: 8 * 1024 * 1024,
        open(ws) {
          const d = ws.data
          if (d.kind === 'listen') {
            const old = listeners.get(d.scope)
            listeners.set(d.scope, ws)
            if (old && old !== ws) old.close(4001, 'another machine listens for this scope now')
            log({ event: 'listen', scope: d.scope, client: d.client })
            ws.send(JSON.stringify({ listening: d.scope }))
            return
          }
          if (d.kind === 'accept') {
            log({ event: 'stream_open', direction: 'runner_to_platform', scope: d.scope })
            for (const chunk of d.first) {
              d.down += chunk.length
              ws.send(chunk)
            }
            d.first = []
            wire(ws, d.socket, d)
            d.socket.resume()
            return
          }
          const socket = connect(d.host, d.port)
          d.socket = socket
          socket.setNoDelay(true)
          socket.setTimeout(CONNECT_TIMEOUT_MS, () => {
            if (socket.connecting) socket.destroy(new Error('the runner did not answer in time'))
          })
          socket.once('connect', () => {
            socket.setTimeout(0)
            d.connected = true
            log({ event: 'stream_open', direction: 'platform_to_runner', scope: d.scope, port: d.port })
            for (const chunk of d.pending) socket.write(chunk)
            d.pending = []
          })
          wire(ws, socket, d)
        },
        message(ws, message) {
          const d = ws.data
          if (d.kind === 'listen' || typeof message === 'string') return
          d.up += message.length
          if (d.kind === 'dial' && !d.connected) {
            d.pending.push(new Uint8Array(message))
            return
          }
          d.socket?.write(message)
        },
        drain(ws) {
          const d = ws.data
          if (d.kind !== 'listen') d.socket?.resume()
        },
        close(ws) {
          const d = ws.data
          if (d.kind === 'listen') {
            if (listeners.get(d.scope) === ws) {
              listeners.delete(d.scope)
              lastListened.set(d.scope, clock())
            }
            log({ event: 'listen_end', scope: d.scope })
            return
          }
          d.socket?.destroy()
          release(d.scope)
          log({ event: 'stream_close', direction: d.kind === 'accept' ? 'runner_to_platform' : 'platform_to_runner', scope: d.scope, up: d.up, down: d.down, ms: Date.now() - d.openedAt })
        },
      },
    })
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new Error(String(e)))
  }
  const platformPortNow = (): number => (platform.address() as net.AddressInfo | null)?.port ?? options.platformPort

  return new Promise<WorkspacesRelay>((resolve, reject) => {
    platform.once('error', (e) => {
      void server.stop(true)
      reject(e)
    })
    platform.listen(options.platformPort, options.platformHostname ?? '::', () => {
      resolve({
        port: server.port ?? options.port,
        platformPort: platformPortNow(),
        streams: () => open,
        sweepIdle,
        async stop() {
          if (sweepTimer) clearInterval(sweepTimer)
          for (const w of waiting.values()) {
            clearTimeout(w.timer)
            w.socket.destroy()
          }
          waiting.clear()
          await new Promise<void>((done) => platform.close(() => done()))
          await server.stop(true)
        },
      })
    })
  })
}

if (import.meta.main) {
  const fatal = (problem: string): never => {
    console.error(JSON.stringify({ level: 'fatal', event: 'config', problem }))
    process.exit(1)
  }
  const number = (name: string, fallback: number): number => {
    const value = Number(process.env[name] ?? fallback)
    return Number.isInteger(value) && value > 0 ? value : fallback
  }
  const token = process.env.RELAY_TOKEN ?? ''
  if (token.length < 24) fatal('RELAY_TOKEN must be set (24 characters or more)')
  const runnersApp = process.env.RELAY_RUNNERS_APP ?? ''
  const platformSuffix = process.env.RELAY_PLATFORM_SUFFIX ?? ''
  if (!runnersApp || !platformSuffix) fatal('RELAY_RUNNERS_APP and RELAY_PLATFORM_SUFFIX must be set')
  const runnerPorts = (process.env.RELAY_RUNNER_PORTS ?? '9100,9101').split(',').map((p) => Number(p.trim()))
  if (runnerPorts.length === 0 || !runnerPorts.every((p) => Number.isInteger(p) && p > 0 && p < 65536)) fatal('RELAY_RUNNER_PORTS must be port numbers separated by commas')
  const log = (event: Record<string, unknown>): void => console.log(JSON.stringify({ ts: new Date().toISOString(), ...event }))
  const runnersToken = (process.env.RELAY_FLY_RUNNERS_TOKEN ?? '').trim()
  const egressToken = (process.env.RELAY_FLY_EGRESS_TOKEN ?? '').trim()
  const egressApp = process.env.RELAY_EGRESS_APP ?? ''
  const idleStop: IdleStopOptions | undefined =
    runnersToken && egressToken && egressApp
      ? { apps: [{ app: runnersApp, token: runnersToken }, { app: egressApp, token: egressToken }], idleMs: number('RELAY_IDLE_STOP_MINUTES', 30) * 60_000, everyMs: 5 * 60_000 }
      : undefined
  if (!idleStop) log({ level: 'warn', event: 'idle_stop_off', problem: 'RELAY_FLY_RUNNERS_TOKEN, RELAY_FLY_EGRESS_TOKEN and RELAY_EGRESS_APP are not all set: forgotten Machines are not stopped' })
  const relay = await startWorkspacesRelay({
    port: number('RELAY_PORT', 8080),
    platformPort: number('RELAY_PLATFORM_PORT', 8081),
    token,
    platformSuffix,
    runnersApp,
    runnerPorts,
    address: process.env.FLY_PRIVATE_IP ?? null,
    maxStreams: number('RELAY_MAX_STREAMS', 400),
    maxStreamsPerScope: number('RELAY_MAX_STREAMS_PER_SCOPE', 80),
    ...(idleStop ? { idleStop } : {}),
    log,
  }).catch((e: unknown) => fatal(e instanceof Error ? e.message : String(e)))
  log({ event: 'listening', port: relay.port, platformPort: relay.platformPort, runnersApp, platformSuffix, address: process.env.FLY_PRIVATE_IP ?? null })
  const stop = (): void => {
    void relay.stop().then(() => process.exit(0))
  }
  // (the cast: the type settings this file is checked with know no signal names)
  const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
  signals.on('SIGTERM', stop)
  signals.on('SIGINT', stop)
}
