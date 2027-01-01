/**
 * Talking to a workspace's runner directly, as platform-api's gateway and `callRunner` do (OPS-12 step 4), for cases
 * that send a runner a token built by hand. Local only: the Docker provider publishes each runner's RPC port on
 * 127.0.0.1 and labels its container `nexgile.workspace=<id>` (PLT-07); the runner instance id is the container's name
 * after `nexgile-runner-`. With RUN-09's egress gateway (`NEXGILE_DEV_RUNNERS=provider`) the runner sits on an internal
 * network and publishes nothing: the workspace's gateway container (`nexgile-egress-<id>`, labelled
 * `nexgile.egress.workspace=<id>`) publishes the same two ports and relays them, as platform-api reads them.
 */
import { spawnSync } from 'node:child_process'
import { PROTOCOL_VERSION } from '@nexgile/shared/protocol'
import { RawWs, isRefused, type WsClose } from '../../../../apps/platform-api/scripts/lib/raw-ws.ts'
import { deserializeEnvelope, serializeEnvelope } from '../../../../packages/server-core/src/transport/codec.ts'

/** The runner's RPC and health ports inside its container (RUN-01). */
export const RUNNER_RPC_PORT = 9100
export const RUNNER_HEALTH_PORT = 9101

export interface RunnerEndpoint {
  /** The runner instance id (`rid` of its tokens). */
  rid: string
  /** Its container's name (`nexgile-runner-<rid>`). */
  container: string
  rpcUrl: string
}

const publishedOn = (container: string, port: number): string | undefined => {
  const r = spawnSync('docker', ['port', container, `${port}/tcp`], { encoding: 'utf8', timeout: 15_000 })
  return r.status === 0 ? r.stdout.split('\n').find((l) => l.startsWith('127.0.0.1:')) : undefined
}

/**
 * The runner of `workspaceId` once it is ready: its container runs and its health listener's `GET /ready` answers 200
 * (bootstrap done, RUN-01). Right after a start the workspace can read `running` while the RPC port, published by
 * Docker, takes connections nobody answers yet. Null when Docker shows no ready runner within `timeoutMs`, or does not
 * answer at all.
 */
export async function runnerOf(workspaceId: string, timeoutMs = 90_000): Promise<RunnerEndpoint | null> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const ps = spawnSync('docker', ['ps', '--filter', `label=nexgile.workspace=${workspaceId}`, '--filter', 'status=running', '--format', '{{.Names}}'], { encoding: 'utf8', timeout: 15_000 })
    if (ps.status !== 0) return null
    for (const name of ps.stdout.split('\n').filter(Boolean)) {
      // the runner's own ports, or the ones its egress gateway publishes for it (RUN-09)
      const via = publishedOn(name, RUNNER_RPC_PORT) ? name : egressGatewayOf(workspaceId)
      const rpc = via ? publishedOn(via, RUNNER_RPC_PORT) : undefined
      const health = via ? publishedOn(via, RUNNER_HEALTH_PORT) : undefined
      if (!rpc || !health) continue
      const ready = await fetch(`http://${health}/ready`, { signal: AbortSignal.timeout(3_000) }).then((r) => r.status === 200, () => false)
      if (ready) return { rid: name.replace(/^nexgile-runner-/, ''), container: name, rpcUrl: `ws://${rpc}` }
    }
    if (Date.now() > deadline) return null
    await Bun.sleep(1_000)
  }
}

/** The running egress gateway container of `workspaceId` (RUN-09), or undefined without one. */
function egressGatewayOf(workspaceId: string): string | undefined {
  const ps = spawnSync('docker', ['ps', '--filter', `label=nexgile.egress.workspace=${workspaceId}`, '--filter', 'status=running', '--format', '{{.Names}}'], { encoding: 'utf8', timeout: 15_000 })
  return ps.status === 0 ? ps.stdout.split('\n').find(Boolean) : undefined
}

/** The platform URL the runner was started with (`NEXGILE_PLATFORM_URL`, PLT-07): how it reaches platform-api. */
export function runnerPlatformUrl(endpoint: RunnerEndpoint): URL | null {
  const r = spawnSync('docker', ['inspect', '-f', '{{range .Config.Env}}{{println .}}{{end}}', endpoint.container], { encoding: 'utf8', timeout: 15_000 })
  const line = r.status === 0 ? r.stdout.split('\n').find((l) => l.startsWith('NEXGILE_PLATFORM_URL=')) : undefined
  return line ? new URL(line.slice('NEXGILE_PLATFORM_URL='.length)) : null
}

/** Files the isolation probes write in a session's sandbox `/tmp` (the stress case's fill is 1 GiB). */
export const PROBE_LEFTOVERS = ['iso-fill', 'iso-control.txt', 'iso-h', 'iso-b']

/**
 * Deletes what an interrupted probe left in the runner's sandboxes (each session's `/tmp/.nexgile-work/<chat>/nxsbx-<id>/tmp`, on the runner's 1 GiB tmpfs):
 * a stress case cut off before its cleanup leaves `/tmp` full, and every later sandboxed command of that runner fails
 * with ENOSPC. Answers the files it removed.
 */
export function clearProbeLeftovers(endpoint: RunnerEndpoint): string[] {
  const names = PROBE_LEFTOVERS.map((n) => `-name '${n}'`).join(' -o ')
  const r = spawnSync('docker', ['exec', endpoint.container, 'sh', '-c', `find /tmp -maxdepth 6 -type f \\( ${names} \\) -print -delete 2>/dev/null; true`], { encoding: 'utf8', timeout: 30_000 })
  return (r.stdout ?? '').split('\n').filter(Boolean)
}

export interface HostPort {
  host: string
  port: number
}

/**
 * The addresses of the local container that publishes `hostPort` on the host, as other containers would reach it: its
 * address on each of its Docker networks with the port inside the container (`nexgile-dev-s3-1` publishes 9500 from
 * 8333). Empty when no running container publishes it.
 */
export function containerAddressesOf(hostPort: number): HostPort[] {
  const ps = spawnSync('docker', ['ps', '--filter', `publish=${hostPort}`, '--format', '{{.Names}}'], { encoding: 'utf8', timeout: 15_000 })
  const name = ps.status === 0 ? ps.stdout.split('\n').find(Boolean) : undefined
  if (!name) return []
  const inspect = spawnSync('docker', ['inspect', '-f', '{{json .NetworkSettings}}', name], { encoding: 'utf8', timeout: 15_000 })
  if (inspect.status !== 0) return []
  const settings = JSON.parse(inspect.stdout) as { Ports?: Record<string, Array<{ HostPort: string }> | null>; Networks?: Record<string, { IPAddress?: string }> }
  const inside = Object.entries(settings.Ports ?? {}).find(([, bound]) => bound?.some((b) => Number(b.HostPort) === hostPort))?.[0]
  const port = inside ? Number(inside.split('/')[0]) : NaN
  if (!Number.isInteger(port)) return []
  return Object.values(settings.Networks ?? {}).flatMap((n) => (n.IPAddress ? [{ host: n.IPAddress, port }] : []))
}

export interface ConnectOutcome {
  target: string
  /** `connected`, `timeout`, or `error <code>` (`ECONNREFUSED`, `ENOTFOUND`, …). */
  outcome: string
  ms: number
}

/** Run inside the runner's container: one TCP connection per target, in parallel, each given `timeoutMs`. */
const CONNECT_SCRIPT = `
const net = require('node:net')
const { targets, timeoutMs } = JSON.parse(await Bun.stdin.text())
const one = ({ host, port }) => new Promise((resolve) => {
  const started = Date.now()
  const socket = net.connect({ host, port })
  const done = (outcome) => { socket.destroy(); resolve({ target: host + ':' + port, outcome, ms: Date.now() - started }) }
  socket.setTimeout(timeoutMs, () => done('timeout'))
  socket.on('connect', () => done('connected'))
  socket.on('error', (e) => done('error ' + (e.code ?? e.message)))
})
console.log(JSON.stringify(await Promise.all(targets.map(one))))
`

/**
 * Tries a TCP connection to each target from inside the runner's container, as the runner's own user (`docker exec`,
 * outside the agent's sandbox, which only narrows what a command reaches). Local only.
 */
export function connectFromRunner(endpoint: RunnerEndpoint, targets: HostPort[], timeoutMs = 5_000): ConnectOutcome[] {
  const r = spawnSync('docker', ['exec', '-i', endpoint.container, 'bun', '-e', CONNECT_SCRIPT], { input: JSON.stringify({ targets, timeoutMs }), encoding: 'utf8', timeout: timeoutMs + 30_000 })
  if (r.status !== 0) throw new Error(`docker exec in ${endpoint.container} failed (exit ${r.status}): ${(r.stderr ?? '').trim().slice(0, 300)}`)
  return JSON.parse(r.stdout.trim().split('\n').at(-1)!) as ConnectOutcome[]
}

const FETCH_SCRIPT = `
const { urls, timeoutMs } = JSON.parse(await Bun.stdin.text())
const one = async (url) => {
  const started = Date.now()
  try {
    // Bun's fetch goes through HTTP_PROXY, as the runner's own requests do
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
    await res.arrayBuffer().catch(() => null)
    return { url, status: res.status, blocked: res.headers.get('x-nexgile-sandbox') === 'blocked', ms: Date.now() - started }
  } catch (e) {
    return { url, status: 0, blocked: false, error: String(e?.code ?? e?.name ?? e), ms: Date.now() - started }
  }
}
console.log(JSON.stringify(await Promise.all(urls.map(one))))
`

export interface FetchOutcome {
  url: string
  /** 0 when no answer came. */
  status: number
  /** The egress gateway (or the session proxy) refused it: `X-Nexgile-Sandbox: blocked`. */
  blocked: boolean
  error?: string
  ms: number
}

/** The proxy the runner's own requests go through (RUN-09's egress gateway, `HTTP_PROXY`), or null when it has none. */
export function runnerProxy(endpoint: RunnerEndpoint): URL | null {
  const r = spawnSync('docker', ['inspect', '-f', '{{range .Config.Env}}{{println .}}{{end}}', endpoint.container], { encoding: 'utf8', timeout: 15_000 })
  const line = r.status === 0 ? r.stdout.split('\n').find((l) => /^(HTTP_PROXY|http_proxy)=\S/.test(l)) : undefined
  return line ? new URL(line.slice(line.indexOf('=') + 1)) : null
}

/**
 * An HTTP GET of each URL from inside the runner's container, as the runner's own user and through its own proxy (as
 * the runner reaches platform-api with RUN-09's egress gateway). Local only.
 */
export function fetchFromRunner(endpoint: RunnerEndpoint, urls: string[], timeoutMs = 5_000): FetchOutcome[] {
  const r = spawnSync('docker', ['exec', '-i', endpoint.container, 'bun', '-e', FETCH_SCRIPT], { input: JSON.stringify({ urls, timeoutMs }), encoding: 'utf8', timeout: timeoutMs + 30_000 })
  if (r.status !== 0) throw new Error(`docker exec in ${endpoint.container} failed (exit ${r.status}): ${(r.stderr ?? '').trim().slice(0, 300)}`)
  return JSON.parse(r.stdout.trim().split('\n').at(-1)!) as FetchOutcome[]
}

export type HandshakeOutcome =
  | { accepted: true; session: RunnerSession }
  | { accepted: false; how: string }

export interface RunnerSession {
  /** Calls `channel`; answers its result, or `{ error: code }`. */
  invoke(channel: string, ...args: unknown[]): Promise<{ result?: unknown; error?: string }>
  close(): Promise<void>
}

const describe = (close: WsClose | null) => (close ? `closed ${close.code}${close.reason ? ` ${close.reason}` : ''}` : 'no answer')

/** Opens the runner's RPC socket and sends a handshake carrying `token`; refused means an error answer or a close. */
export async function runnerHandshake(endpoint: RunnerEndpoint, token: string, workspaceId: string, timeoutMs = 10_000): Promise<HandshakeOutcome> {
  const opened = await RawWs.open(endpoint.rpcUrl, { timeoutMs })
  if (isRefused(opened)) return { accepted: false, how: `upgrade refused ${opened.status}` }
  const ws = opened
  ws.send(serializeEnvelope({ id: `iso-${crypto.randomUUID()}`, type: 'handshake', protocolVersion: PROTOCOL_VERSION, clientCapabilities: [], token, workspaceId } as never))
  let first: { type?: string; error?: { code?: string } }
  try {
    first = await ws.until((m) => m?.type === 'handshake_ack' || m?.type === 'error', timeoutMs)
  } catch {
    const close = ws.closed ?? (await ws.waitClose(1_000))
    ws.destroy()
    return { accepted: false, how: describe(close) }
  }
  if (first.type !== 'handshake_ack') {
    ws.destroy()
    return { accepted: false, how: `error ${first.error?.code ?? 'unknown'}` }
  }
  let seq = 0
  return {
    accepted: true,
    session: {
      async invoke(channel, ...args) {
        const id = `iso-call-${++seq}`
        ws.send(serializeEnvelope({ id, type: 'request', channel, args } as never))
        try {
          const raw = await ws.until((m) => m?.id === id && (m.type === 'response' || m.type === 'error'), timeoutMs)
          const envelope = deserializeEnvelope(JSON.stringify(raw)) as { result?: unknown; error?: { code?: string } }
          return envelope.error ? { error: envelope.error.code ?? 'error' } : { result: envelope.result }
        } catch {
          return { error: describe(ws.closed) }
        }
      },
      async close() {
        ws.close(1000)
        await ws.waitClose(2_000)
        ws.destroy()
      },
    },
  }
}
