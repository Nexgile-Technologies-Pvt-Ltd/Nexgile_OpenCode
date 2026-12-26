/**
 * The developer's side of the workspaces relay (infra/fly/dev/relay/server.ts; docs/cloud/local-stack.md,
 * "Workspaces on Fly.io"). `bun run local:dev --workspaces` runs it beside platform-api:
 *
 * - it holds the control connection of this machine's scope and pipes each connection a runner opens to this
 *   machine's platform-api to the internal listener on 127.0.0.1;
 * - it is the HTTP proxy platform-api opens its connections to a runner through (RUNNER_DIAL_PROXY): CONNECT for the
 *   RPC WebSocket, a plain GET for the health request. It passes them to the relay and to nothing else.
 *
 * Everything leaves this machine as HTTPS to the relay (through the machine's own proxy when HTTPS_PROXY is set), so
 * nothing is installed and no port is opened. TLS between platform-api and a runner runs through it end to end.
 *
 *   bun scripts/local-dev-workspaces.ts serve --relay <url> --token-file <file> --scope <scope> --internal-port <n> --port <n>
 *   GET http://127.0.0.1:<port>/healthz     200 {"relay": "connected" | "connecting", "scope": "..."}
 *
 * It logs JSON lines, with byte counts and never the bytes or the token.
 */
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import { createRunnerCa, issueLeaf, loadRunnerCa } from '../apps/platform-api/src/modules/runners/providers/runner-ca.ts'
import { parseEnvFile } from './cloud-dev/env.ts'

export const SCOPE_PATTERN = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/
const HEAD_MAX = 16 * 1024
const HIGH_WATER = 4 * 1024 * 1024
/** A proxy on the way may close what is silent: a text message, which the relay drops, keeps a connection in use. */
const KEEP_ALIVE_MS = 25_000

export interface WorkspacesTunnelOptions {
  /** The relay, such as https://nexgile-dev-relay.fly.dev. */
  relayUrl: string
  token: string
  scope: string
  /** platform-api's internal listener on this machine. */
  internal: { host: string; port: number }
  /** The proxy's port on 127.0.0.1; 0 picks a free one. */
  port: number
  /** The machine's own HTTP proxy for the way out, or null. */
  outboundProxy?: string | null
  /** The pause before the control connection is opened again. */
  reconnectMs?: number
  log?: (event: Record<string, unknown>) => void
}

export interface WorkspacesTunnel {
  port: number
  /** Whether the relay holds this machine's control connection now. */
  connected(): boolean
  stop(): Promise<void>
}

export interface RelayInfo {
  /** The relay's private address, which a runner's host entry for this machine's platform-api points at. */
  address: string
  platformPort: number
  platformSuffix: string
  runnersApp: string
}

/** The machine's proxy for an https address, from the environment; null when there is none. */
export function outboundProxyOf(env: Record<string, string | undefined>): string | null {
  return env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy || null
}

/** What the relay says about itself (`GET /v1/info`); throws with a sentence a developer can act on. */
export async function relayInfo(relayUrl: string, token: string, outboundProxy: string | null = null, timeoutMs = 20_000): Promise<RelayInfo> {
  let res: Response
  try {
    // (`proxy` is Bun's own option of fetch, not in the DOM type)
    res = await fetch(new URL('/v1/info', relayUrl), { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(timeoutMs), ...(outboundProxy ? { proxy: outboundProxy } : {}) } as RequestInit)
  } catch (e) {
    throw new Error(`the workspaces relay did not answer (${new URL(relayUrl).host}): ${e instanceof Error ? e.message : String(e)}`)
  }
  if (res.status === 401) throw new Error('the workspaces relay refused the token of infra/dev/fly-workspaces.env')
  if (res.status !== 200) throw new Error(`the workspaces relay answered ${res.status}`)
  const body = (await res.json()) as Partial<RelayInfo>
  if (typeof body.address !== 'string' || net.isIP(body.address) === 0 || typeof body.platformPort !== 'number' || typeof body.platformSuffix !== 'string' || typeof body.runnersApp !== 'string') {
    throw new Error('the workspaces relay did not say where it is (it has no private address)')
  }
  return { address: body.address, platformPort: body.platformPort, platformSuffix: body.platformSuffix, runnersApp: body.runnersApp }
}

/** The name a runner asks the relay for when it wants the platform-api of `scope`. */
export function platformHostOf(scope: string, suffix: string): string {
  return `p-${scope}.${suffix}`
}

interface Bridge {
  bytes: { up: number; down: number }
}

/**
 * Pipes a WebSocket (binary messages) and a TCP socket into each other. What one side sends before the other is open
 * waits; when either ends, the other is closed.
 */
function bridge(ws: WebSocket, socket: net.Socket, o: { onOpen?: () => void; onRefused?: () => void; onEnd?: (b: Bridge['bytes']) => void } = {}): Bridge {
  const bytes = { up: 0, down: 0 }
  let wsOpen = false
  let socketOpen = !socket.connecting
  let ended = false
  const toWs: Uint8Array[] = []
  const toSocket: Uint8Array[] = []
  let keepAlive: ReturnType<typeof setInterval> | null = null
  const end = (): void => {
    if (ended) return
    ended = true
    if (keepAlive) clearInterval(keepAlive)
    socket.destroy()
    try {
      ws.close()
    } catch {
      // closed already
    }
    o.onEnd?.(bytes)
  }
  const relieve = (): void => {
    if (ended) return
    if (ws.bufferedAmount > HIGH_WATER) setTimeout(relieve, 20)
    else socket.resume()
  }
  ws.binaryType = 'arraybuffer'
  ws.onopen = () => {
    wsOpen = true
    keepAlive = setInterval(() => ws.send('k'), KEEP_ALIVE_MS)
    o.onOpen?.()
    for (const chunk of toWs) ws.send(chunk)
    toWs.length = 0
  }
  ws.onmessage = (event) => {
    if (typeof event.data === 'string') return
    const chunk = new Uint8Array(event.data as ArrayBuffer)
    bytes.down += chunk.length
    if (socketOpen) socket.write(chunk)
    else toSocket.push(chunk)
  }
  ws.onclose = () => {
    if (!wsOpen) o.onRefused?.()
    end()
  }
  ws.onerror = () => {
    // `onclose` follows
  }
  socket.once('connect', () => {
    socketOpen = true
    for (const chunk of toSocket) socket.write(chunk)
    toSocket.length = 0
  })
  socket.on('data', (chunk: Buffer) => {
    bytes.up += chunk.length
    if (!wsOpen) {
      toWs.push(chunk)
      return
    }
    ws.send(chunk)
    if (ws.bufferedAmount > HIGH_WATER) {
      socket.pause()
      setTimeout(relieve, 20)
    }
  })
  socket.once('error', () => end())
  socket.once('close', () => end())
  return { bytes }
}

/** A proxy request's first line and headers: where it goes and what is sent on. Null: not a request this proxy takes. */
export function proxyTarget(head: string): { kind: 'connect'; host: string; port: number } | { kind: 'http'; host: string; port: number; head: string } | { kind: 'health' } | null {
  const lines = head.split('\r\n')
  const [method = '', target = '', version = ''] = (lines[0] ?? '').split(' ')
  if (!/^HTTP\/1\.[01]$/.test(version)) return null
  if (method === 'CONNECT') {
    const m = /^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9._-]+):([0-9]{1,5})$/.exec(target)
    if (!m) return null
    return { kind: 'connect', host: (m[1] as string).replace(/^\[|\]$/g, ''), port: Number(m[2]) }
  }
  if (method !== 'GET') return null
  if (target === '/healthz') return { kind: 'health' }
  let url: URL
  try {
    url = new URL(target)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' || url.username || url.password) return null
  // The request goes on in origin form and asks the runner to close after its answer, so that no second request
  // follows on this connection in the proxy's form.
  const headers = lines.slice(1).filter((line) => line !== '' && !/^(proxy-connection|proxy-authorization|connection):/i.test(line))
  const sent = [`GET ${url.pathname}${url.search} HTTP/1.1`, ...headers, 'Connection: close', '', ''].join('\r\n')
  return { kind: 'http', host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 80), head: sent }
}

export function startWorkspacesTunnel(options: WorkspacesTunnelOptions): Promise<WorkspacesTunnel> {
  if (!SCOPE_PATTERN.test(options.scope)) throw new Error('the scope must be 2 to 40 lower-case letters, digits and -')
  const log = options.log ?? (() => {})
  const reconnectMs = options.reconnectMs ?? 3_000
  const base = new URL(options.relayUrl)
  base.protocol = base.protocol === 'http:' ? 'ws:' : 'wss:'
  const open = (path: string): WebSocket => {
    // Bun's WebSocket takes headers and a proxy as a second argument (not in the DOM type).
    const init = { headers: { authorization: `Bearer ${options.token}` }, ...(options.outboundProxy ? { proxy: options.outboundProxy } : {}) }
    return new (WebSocket as unknown as new (u: string, o: unknown) => WebSocket)(new URL(path, base).href, init)
  }
  const dialPath = (host: string, port: number): string => `/v1/dial?scope=${options.scope}&host=${encodeURIComponent(host)}&port=${port}`

  let stopped = false
  let connected = false
  let control: WebSocket | null = null
  let retry: ReturnType<typeof setTimeout> | null = null
  const sockets = new Set<net.Socket>()
  const track = (socket: net.Socket): net.Socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    return socket
  }

  // ── A runner's connection to this machine's platform-api ───────────────────────────────────────────────────────
  const accept = (id: string): void => {
    const socket = track(net.connect({ host: options.internal.host, port: options.internal.port }))
    socket.setNoDelay(true)
    bridge(open(`/v1/accept?stream=${id}`), socket, { onEnd: (bytes) => log({ event: 'stream_close', direction: 'runner_to_platform', ...bytes }) })
  }
  const listen = (): void => {
    if (stopped) return
    const ws = open(`/v1/listen?scope=${options.scope}`)
    control = ws
    const keepAlive = setInterval(() => {
      if (connected && control === ws) ws.send('k')
    }, KEEP_ALIVE_MS)
    ws.onopen = () => {
      connected = true
      log({ event: 'listening', scope: options.scope })
    }
    ws.onmessage = (event) => {
      if (typeof event.data !== 'string') return
      try {
        const message = JSON.parse(event.data) as { stream?: unknown }
        if (typeof message.stream === 'string' && /^[0-9a-f]{32}$/.test(message.stream)) accept(message.stream)
      } catch {
        // not a message of the relay
      }
    }
    ws.onerror = () => {
      // `onclose` follows
    }
    ws.onclose = (event) => {
      clearInterval(keepAlive)
      const was = connected
      connected = false
      if (stopped) return
      if (was || event.code === 4001) log({ event: 'control_closed', code: event.code, reason: event.reason || undefined })
      retry = setTimeout(listen, event.code === 4001 ? reconnectMs * 5 : reconnectMs)
    }
  }

  // ── platform-api's connections to a runner ────────────────────────────────────────────────────────────────────
  const proxy = net.createServer((client) => {
    track(client)
    client.setNoDelay(true)
    let buffered = Buffer.alloc(0)
    const refuse = (status: string): void => {
      client.end(`HTTP/1.1 ${status}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`)
    }
    const onData = (chunk: Buffer): void => {
      buffered = Buffer.concat([buffered, chunk])
      const at = buffered.indexOf('\r\n\r\n')
      if (at < 0) {
        if (buffered.length > HEAD_MAX) refuse('431 Request Header Fields Too Large')
        return
      }
      client.off('data', onData)
      const target = proxyTarget(buffered.subarray(0, at).toString('latin1'))
      const rest = buffered.subarray(at + 4)
      if (target === null) return refuse('400 Bad Request')
      if (target.kind === 'health') {
        const body = JSON.stringify({ relay: connected ? 'connected' : 'connecting', scope: options.scope })
        client.end(`HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`)
        return
      }
      client.pause()
      const ws = open(dialPath(target.host, target.port))
      let answered = false
      bridge(ws, client, {
        onOpen: () => {
          answered = true
          if (target.kind === 'connect') client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
          else ws.send(Buffer.from(target.head, 'latin1'))
          if (rest.length > 0) ws.send(rest)
          client.resume()
        },
        onRefused: () => {
          if (!answered && !client.destroyed) client.write('HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\nconnection: close\r\n\r\n')
        },
        onEnd: (bytes) => log({ event: 'stream_close', direction: 'platform_to_runner', port: target.port, ...bytes }),
      })
    }
    client.on('data', onData)
    client.once('error', () => {})
  })

  return new Promise<WorkspacesTunnel>((resolve, reject) => {
    proxy.once('error', reject)
    proxy.listen(options.port, '127.0.0.1', () => {
      listen()
      resolve({
        port: (proxy.address() as net.AddressInfo).port,
        connected: () => connected,
        async stop() {
          stopped = true
          if (retry) clearTimeout(retry)
          try {
            control?.close()
          } catch {
            // closed already
          }
          for (const socket of sockets) socket.destroy()
          await new Promise<void>((done) => proxy.close(() => done()))
        },
      })
    })
  })
}

/** Fly.io's Machines API for one app with its token; what `stopMachinesOf` needs and no more. */
export interface FlyAppAccess {
  app: string
  token: string
}

/**
 * Stops the Machines that carry `scope` in the two apps (a stopped Machine costs its disk only). `bun run local:dev
 * stop` calls it, because a runner goes on running on Fly.io when the platform-api that made it is gone. Answers how
 * many were asked to stop; a Machine that does not run is left alone.
 */
export async function stopMachinesOf(scope: string, apps: readonly FlyAppAccess[], o: { apiUrl?: string; outboundProxy?: string | null; fetch?: typeof fetch } = {}): Promise<{ seen: number; stopped: number; problems: string[] }> {
  if (!SCOPE_PATTERN.test(scope)) throw new Error('the scope must be 2 to 40 lower-case letters, digits and -')
  const api = (o.apiUrl ?? 'https://api.machines.dev').replace(/\/+$/, '')
  const call = o.fetch ?? fetch
  const out = { seen: 0, stopped: 0, problems: [] as string[] }
  for (const { app, token } of apps) {
    // A token of `fly tokens create` carries its own scheme ("FlyV1 ..."), as in fly-machines-host.ts
    const authorization = token.startsWith('FlyV1 ') || token.startsWith('Bearer ') ? token : `Bearer ${token}`
    const init = { headers: { authorization }, signal: AbortSignal.timeout(30_000), ...(o.outboundProxy ? { proxy: o.outboundProxy } : {}) } as RequestInit
    try {
      const res = await call(`${api}/v1/apps/${app}/machines?metadata.nexgile_scope=${encodeURIComponent(scope)}`, init)
      if (res.status !== 200) {
        out.problems.push(`${app}: Fly.io answered ${res.status} for the list`)
        continue
      }
      const machines = (await res.json()) as Array<{ id?: string; state?: string; config?: { metadata?: Record<string, string> } }>
      for (const m of machines) {
        // Fly.io's own filter chose them; the scope is read again so that a wider answer stops nobody else's
        if (!m.id || m.config?.metadata?.nexgile_scope !== scope) continue
        out.seen += 1
        if (m.state !== 'started' && m.state !== 'starting') continue
        const stop = await call(`${api}/v1/apps/${app}/machines/${m.id}/stop`, { ...init, method: 'POST', signal: AbortSignal.timeout(30_000) })
        await stop.body?.cancel().catch(() => {})
        if (stop.status === 200) out.stopped += 1
        else out.problems.push(`${app}: Fly.io answered ${stop.status} for the stop of ${m.id}`)
      }
    } catch (e) {
      out.problems.push(`${app}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return out
}

// ── What `bun run local:dev --workspaces` prepares on this machine ─────────────────────────────────────────────

/** The developers' Fly.io apps, their tokens and the relay: committed on the owner's decision of 2026-12-26. */
export const WORKSPACES_ENV_FILE = 'infra/dev/fly-workspaces.env'
export const WORKSPACES_PROXY_PORT_VARIABLE = 'NEXGILE_DEV_WORKSPACES_PROXY_PORT'
export const WORKSPACES_PROXY_PORT = 4103
/** The listener's certificate is made at every start; the machine's CA is made again this long before it ends. */
const LISTENER_VALID_HOURS = 24 * 90
const CA_RENEW_BEFORE_MS = 30 * 86_400_000
const FLY_APP = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/

export interface WorkspacesSettings {
  relayUrl: string
  relayToken: string
  runnersApp: string
  egressApp: string
  region: string
  runnersToken: string
  egressToken: string
}

/** Reads `infra/dev/fly-workspaces.env`. A problem names the variable, never its value. */
export function workspacesSettings(text: string): WorkspacesSettings {
  const values = new Map(parseEnvFile(text).map((e) => [e.key, e.value]))
  const need = (name: string): string => {
    const value = values.get(name)?.trim()
    if (!value) throw new Error(`${WORKSPACES_ENV_FILE}: ${name} is missing`)
    return value
  }
  let relay: URL
  try {
    relay = new URL(need('WORKSPACES_RELAY_URL'))
  } catch (e) {
    if (e instanceof Error && e.message.startsWith(WORKSPACES_ENV_FILE)) throw e
    throw new Error(`${WORKSPACES_ENV_FILE}: WORKSPACES_RELAY_URL is not a URL`)
  }
  if (relay.protocol !== 'https:' || relay.username || relay.pathname !== '/' || relay.search) throw new Error(`${WORKSPACES_ENV_FILE}: WORKSPACES_RELAY_URL must be https://<host> and nothing more`)
  const app = (name: string): string => {
    const value = need(name)
    if (!FLY_APP.test(value)) throw new Error(`${WORKSPACES_ENV_FILE}: ${name} is not a Fly.io app name`)
    return value
  }
  const runnersApp = app('WORKSPACES_FLY_RUNNERS_APP')
  const egressApp = app('WORKSPACES_FLY_EGRESS_APP')
  // Staging's own apps never: a developer's platform-api removes the runners it does not know (reconciler.ts `sweepOrphans`)
  for (const name of [runnersApp, egressApp]) if (name.includes('staging') || name.includes('prod')) throw new Error(`${WORKSPACES_ENV_FILE}: ${name} is not an app for developers' machines`)
  const region = need('WORKSPACES_FLY_REGION')
  if (!/^[a-z]{3}$/.test(region)) throw new Error(`${WORKSPACES_ENV_FILE}: WORKSPACES_FLY_REGION is not a Fly.io region code`)
  const token = (name: string): string => {
    const value = need(name)
    if (/[\r\n]/.test(value) || value.length < 24) throw new Error(`${WORKSPACES_ENV_FILE}: ${name} holds no token`)
    return value
  }
  return { relayUrl: relay.origin, relayToken: token('WORKSPACES_RELAY_TOKEN'), runnersApp, egressApp, region, runnersToken: token('WORKSPACES_FLY_RUNNERS_TOKEN'), egressToken: token('WORKSPACES_FLY_EGRESS_TOKEN') }
}

/** The runner image staging runs (`RUNNER_IMAGE` of infra/fly/staging/api/fly.toml), which developers' runners run too. */
export function runnerImageOf(flyToml: string): string {
  const m = /^\s*RUNNER_IMAGE\s*=\s*"([^"]+)"\s*$/m.exec(flyToml)
  if (!m || !/^[a-z0-9./-]+@sha256:[0-9a-f]{64}$/.test(m[1] as string)) throw new Error('infra/fly/staging/api/fly.toml names no RUNNER_IMAGE by digest')
  return m[1] as string
}

/** A new scope for a machine: `d` and ten hex digits. */
export function newScope(random: Uint8Array = randomBytes(5)): string {
  return `d${Buffer.from(random).toString('hex').slice(0, 10)}`
}

export interface WorkspacesFiles {
  scope: string
  relayTokenFile: string
  runnersTokenFile: string
  egressTokenFile: string
  caCertFile: string
  caKeyFile: string
  internalCertFile: string
  internalKeyFile: string
}

/** This machine's scope, kept in `dir` (infra/.data/workspaces): made once, the same at every start. */
export function workspacesScope(dir: string): string {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'scope')
  if (existsSync(file)) {
    const kept = readFileSync(file, 'utf8').trim()
    if (SCOPE_PATTERN.test(kept)) return kept
  }
  const scope = newScope()
  writeFileSync(file, `${scope}\n`)
  return scope
}

/**
 * Writes what platform-api reads from files: the three tokens, this machine's own runner CA (kept between starts,
 * made again before it ends) and a certificate of that CA for the internal listener under the name a runner asks
 * for. Nothing of staging is used: a runner here trusts this machine's CA and no other.
 */
export function writeWorkspacesFiles(dir: string, settings: WorkspacesSettings, platformHost: string, now: number = Date.now()): WorkspacesFiles {
  const scope = workspacesScope(dir)
  const secret = (name: string, text: string): string => {
    const file = join(dir, name)
    writeFileSync(file, text, { mode: 0o600 })
    return file
  }
  const files = {
    scope,
    relayTokenFile: secret('relay-token', `${settings.relayToken}\n`),
    runnersTokenFile: secret('fly-runners-token', `${settings.runnersToken}\n`),
    egressTokenFile: secret('fly-egress-token', `${settings.egressToken}\n`),
    caCertFile: join(dir, 'ca.crt'),
    caKeyFile: join(dir, 'ca.key'),
    internalCertFile: join(dir, 'internal.crt'),
    internalKeyFile: join(dir, 'internal.key'),
  }
  let ca: ReturnType<typeof loadRunnerCa> | null = null
  if (existsSync(files.caCertFile) && existsSync(files.caKeyFile)) {
    try {
      const kept = loadRunnerCa(readFileSync(files.caCertFile, 'utf8'), readFileSync(files.caKeyFile, 'utf8'), now)
      if (kept.certificate.notAfter.getTime() - now > CA_RENEW_BEFORE_MS) ca = kept
    } catch {
      ca = null
    }
  }
  if (ca === null) {
    const made = createRunnerCa({ commonName: `Nexgile developer runner CA ${scope}` })
    writeFileSync(files.caCertFile, made.certPem)
    secret('ca.key', made.keyPem)
    ca = loadRunnerCa(made.certPem, made.keyPem, now)
  }
  const leaf = issueLeaf(ca, { dnsName: platformHost, validHours: LISTENER_VALID_HOURS }, now)
  writeFileSync(files.internalCertFile, leaf.certPem)
  secret('internal.key', leaf.keyPem)
  return files
}

/** What platform-api gets for workspaces on Fly.io, on top of `localApiEnv` (which names no runner provider). */
export function workspacesApiEnv(o: { settings: WorkspacesSettings; info: RelayInfo; files: WorkspacesFiles; proxyPort: number; image: string }): Record<string, string> {
  return {
    RUNNER_PROVIDER: 'fly-machines',
    RUNNER_IMAGE: o.image,
    RUNNER_FLY_APP: o.settings.runnersApp,
    RUNNER_FLY_EGRESS_APP: o.settings.egressApp,
    RUNNER_FLY_REGION: o.settings.region,
    RUNNER_FLY_API_TOKEN_FILE: o.files.runnersTokenFile,
    RUNNER_FLY_EGRESS_API_TOKEN_FILE: o.files.egressTokenFile,
    // A runner dials this name; its Machine's host entry points it at the relay, which passes it to this machine
    RUNNER_FLY_PLATFORM_URL: `https://${platformHostOf(o.files.scope, o.info.platformSuffix)}:${o.info.platformPort}`,
    RUNNER_FLY_PLATFORM_ADDRESSES: o.info.address,
    RUNNER_FLY_SCOPE: o.files.scope,
    RUNNER_TLS_CA_FILE: o.files.caCertFile,
    RUNNER_TLS_CA_KEY_FILE: o.files.caKeyFile,
    RUNNER_DIAL_PROXY: `http://127.0.0.1:${o.proxyPort}`,
    PLATFORM_INTERNAL_TLS_CERT: o.files.internalCertFile,
    PLATFORM_INTERNAL_TLS_KEY: o.files.internalKeyFile,
    // Fly.io pulls the runner image (about 1 GB) inside the call that makes a Machine
    RUNNER_START_TIMEOUT_SECONDS: '300',
    PLATFORM_MAX_RUNNING_RUNNERS: '2',
    // A deleted workspace's volume goes at once: nobody restores one here, and a kept volume costs until a platform-api
    // of this machine runs again on the day it is due
    WORKSPACE_VOLUME_RETENTION_DAYS: '0',
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const value = (name: string): string | undefined => {
    const at = args.indexOf(name)
    return at >= 0 ? args[at + 1] : undefined
  }
  const fatal = (problem: string): never => {
    console.error(JSON.stringify({ level: 'fatal', problem }))
    process.exit(1)
  }
  if (args[0] !== 'serve') fatal('usage: bun scripts/local-dev-workspaces.ts serve --relay <url> --token-file <file> --scope <scope> --internal-port <n> --port <n>')
  const relayUrl = value('--relay') ?? fatal('--relay is required')
  const tokenFile = value('--token-file') ?? fatal('--token-file is required')
  const scope = value('--scope') ?? fatal('--scope is required')
  const internalPort = Number(value('--internal-port'))
  const port = Number(value('--port'))
  if (!Number.isInteger(internalPort) || !Number.isInteger(port)) fatal('--internal-port and --port must be numbers')
  let token = ''
  try {
    token = readFileSync(tokenFile, 'utf8').trim()
  } catch {
    fatal(`cannot read ${tokenFile}`)
  }
  const log = (event: Record<string, unknown>): void => console.log(JSON.stringify({ ts: new Date().toISOString(), ...event }))
  const tunnel = await startWorkspacesTunnel({ relayUrl, token, scope, internal: { host: '127.0.0.1', port: internalPort }, port, outboundProxy: outboundProxyOf(process.env), log }).catch((e: unknown) => fatal(e instanceof Error ? e.message : String(e)))
  log({ event: 'proxy', port: tunnel.port, relay: new URL(relayUrl).host, scope })
  const stop = (): void => {
    void tunnel.stop().then(() => process.exit(0))
  }
  // (the cast: the type settings this file is checked with know no signal names)
  const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
  signals.on('SIGTERM', stop)
  signals.on('SIGINT', stop)
}
