/**
 * The runner stub (PLT-07 step 14, extended by PLT-15 step 6): what the Docker provider and the control channel need
 * from a runner, and nothing else. It uses only `fetch`, so it runs on the plain Bun image.
 *
 * - `GET /health` and `GET /ready` on 0.0.0.0:9101 answer 200 `{"status":"ok"}`.
 * - `GET /bootstrap` answers whether the bootstrap file named by NEXGILE_RUNNER_CREDENTIAL_FILE could be read and how
 *   many bytes it held, never its content (the tests check uid 10001 can read it through the read-only mount).
 * - TCP connections on 0.0.0.0:9100 are accepted (and closed when the peer closes).
 * - SIGTERM and SIGINT exit 0 at once.
 *
 * Control channel (PLT-15): at start it posts `{ runnerVersion: 'stub', protocolVersion: 1 }` with the bootstrap token
 * to `${NEXGILE_PLATFORM_URL}/internal/v1/runner/register` and prints `registered <runnerInstanceId>`, or
 * `register refused <status>` and exits 75, as a runner does. A network error or a 5xx prints `register failed <status or network>` and
 * tries again with backoff (1 s doubling to 10 s), so a stub pointed at nothing keeps answering health. It then posts
 * an idle `RunnerHeartbeat` every `settings.heartbeatSeconds` and prints `heartbeat <status> <desiredState>` (for
 * example `heartbeat 200 running`); after a 401 it prints `heartbeat refused 401`, stops heartbeating and keeps
 * answering health. It refreshes its session token when less than 2 hours are left (or after
 * NEXGILE_STUB_REFRESH_AFTER_SECONDS, for tests) and prints `refreshed` or `refresh refused <status>`.
 * It never prints a token. Without NEXGILE_PLATFORM_URL or a bootstrap token it prints `register skipped <reason>`.
 *
 * Test controls on the health port: `GET /stub` answers the stub's state (registered, instance id, heartbeat count,
 * last status, the register answer's clone URLs; no token), and `POST /stub` with `{ busy?, activeClients?, nextWakeAt?, diskFull? }` changes what the
 * next heartbeats report.
 */
import { readFileSync } from 'node:fs'

const startedAt = Date.now()
const REFRESH_LEFT_MS = 2 * 60 * 60 * 1000

function readBootstrap(): { readable: boolean; bytes: number; token: string | null } {
  const file = process.env.NEXGILE_RUNNER_CREDENTIAL_FILE
  if (!file) return { readable: false, bytes: 0, token: null }
  try {
    const raw = readFileSync(file)
    return { readable: true, bytes: raw.length, token: raw.toString('utf8').trim() || null }
  } catch {
    return { readable: false, bytes: 0, token: null }
  }
}

// Read once at start, as a runner does before the provider deletes the host folder. The token stays in memory only.
const atStart = readBootstrap()

const state = {
  registered: false,
  runnerInstanceId: null as string | null,
  heartbeats: 0,
  lastHeartbeatStatus: null as number | null,
  lastDesiredState: null as string | null,
  heartbeatStopped: false,
  refreshes: 0,
  /** The register answer's clone URLs (the platform's view of the runner's network; no secret). */
  cloneUrls: [] as string[],
  report: { busy: false, activeClients: 0, nextWakeAt: null as string | null, diskFull: false },
}
let sessionToken: string | null = null
let sessionExpiresAt = 0
let sessionIssuedAt = 0

const health = Bun.serve({
  hostname: '0.0.0.0',
  port: Number(process.env.NEXGILE_HEALTH_PORT ?? 9101),
  async fetch(req) {
    const { pathname } = new URL(req.url)
    if (pathname === '/stub' && req.method === 'POST') {
      try {
        const body = (await req.json()) as Partial<typeof state.report>
        if (typeof body.busy === 'boolean') state.report.busy = body.busy
        if (typeof body.activeClients === 'number' && Number.isInteger(body.activeClients) && body.activeClients >= 0) state.report.activeClients = body.activeClients
        if (body.nextWakeAt === null || typeof body.nextWakeAt === 'string') state.report.nextWakeAt = body.nextWakeAt
        if (typeof body.diskFull === 'boolean') state.report.diskFull = body.diskFull
        return Response.json(state)
      } catch {
        return new Response(null, { status: 400 })
      }
    }
    if (req.method !== 'GET') return new Response(null, { status: 405 })
    if (pathname === '/health' || pathname === '/ready') return Response.json({ status: 'ok' })
    if (pathname === '/bootstrap') return Response.json({ readable: atStart.readable, bytes: atStart.bytes, uptimeMs: Date.now() - startedAt })
    if (pathname === '/stub') return Response.json(state)
    return new Response(null, { status: 404 })
  },
})

const rpc = Bun.listen({
  hostname: '0.0.0.0',
  port: Number(process.env.NEXGILE_RPC_PORT ?? 9100),
  socket: {
    data() {},
    error() {},
  },
})

const platformUrl = (process.env.NEXGILE_PLATFORM_URL ?? '').replace(/\/+$/, '')
let timer: ReturnType<typeof setTimeout> | undefined

async function post(path: string, token: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> | null } | { status: 'network' }> {
  try {
    const res = await fetch(`${platformUrl}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    })
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
    return { status: res.status, json }
  } catch {
    return { status: 'network' }
  }
}

async function register(token: string, delayMs = 1000): Promise<void> {
  const r = await post('/internal/v1/runner/register', token, { runnerVersion: 'stub', protocolVersion: 1 })
  if (r.status === 'network' || r.status >= 500) {
    console.log(`register failed ${r.status}`)
    timer = setTimeout(() => void register(token, Math.min(delayMs * 2, 10_000)), delayMs)
    return
  }
  if (r.status !== 200 || !r.json || typeof r.json.sessionToken !== 'string') {
    console.log(`register refused ${r.status}`)
    exit(75)
    return
  }
  sessionToken = r.json.sessionToken
  sessionExpiresAt = Date.parse(String(r.json.expiresAt))
  sessionIssuedAt = Date.now()
  state.registered = true
  state.runnerInstanceId = typeof r.json.runnerInstanceId === 'string' ? r.json.runnerInstanceId : null
  const ws = (r.json.workspace ?? {}) as { repositories?: Array<{ cloneUrl?: unknown }> }
  state.cloneUrls = (ws.repositories ?? []).map((repo) => String(repo.cloneUrl))
  const settings = (r.json.settings ?? {}) as { heartbeatSeconds?: number }
  const everyMs = Math.max(1, Number(settings.heartbeatSeconds) || 30) * 1000
  console.log(`registered ${state.runnerInstanceId}`)
  void heartbeat(everyMs)
}

async function refreshIfDue(): Promise<void> {
  const after = Number(process.env.NEXGILE_STUB_REFRESH_AFTER_SECONDS ?? 0)
  const due = sessionExpiresAt - Date.now() < REFRESH_LEFT_MS || (after > 0 && Date.now() - sessionIssuedAt >= after * 1000)
  if (!due || !sessionToken) return
  const r = await post('/internal/v1/runner/refresh', sessionToken, {})
  if (r.status === 200 && r.json && typeof r.json.sessionToken === 'string') {
    sessionToken = r.json.sessionToken
    sessionExpiresAt = Date.parse(String(r.json.expiresAt))
    sessionIssuedAt = Date.now()
    state.refreshes++
    console.log('refreshed')
  } else {
    console.log(`refresh refused ${r.status}`)
  }
}

async function heartbeat(everyMs: number): Promise<void> {
  if (!sessionToken || state.heartbeatStopped) return
  await refreshIfDue()
  const busy = state.report.busy
  const r = await post('/internal/v1/runner/heartbeat', sessionToken, {
    state: busy ? 'busy' : 'ready',
    busy,
    busyReasons: busy ? ['stub'] : [],
    idleSince: busy ? null : new Date(startedAt).toISOString(),
    activeClients: state.report.activeClients,
    busySessions: busy ? 1 : 0,
    lastActivityAt: null,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    nextWakeAt: state.report.nextWakeAt,
    watchedPullRequests: [],
    githubTriggers: [],
    diskFull: state.report.diskFull,
    credentialKeyId: null,
    version: 'stub',
  })
  state.heartbeats++
  if (r.status === 401) {
    state.lastHeartbeatStatus = 401
    state.heartbeatStopped = true
    console.log('heartbeat refused 401')
    return
  }
  if (r.status === 'network') {
    console.log('heartbeat failed network')
  } else {
    state.lastHeartbeatStatus = r.status
    const desired = r.status === 200 && r.json && typeof r.json.desiredState === 'string' ? r.json.desiredState : '-'
    state.lastDesiredState = desired
    console.log(`heartbeat ${r.status} ${desired}`)
  }
  timer = setTimeout(() => void heartbeat(everyMs), everyMs)
}

function exit(code = 0): void {
  if (timer) clearTimeout(timer)
  health.stop(true)
  rpc.stop(true)
  process.exit(code)
}
// As in src/main.ts: Bun's types for `process.on` do not list the signals.
const signals = process as unknown as { on(event: 'SIGTERM' | 'SIGINT', listener: () => void): void }
signals.on('SIGTERM', () => exit(0))
signals.on('SIGINT', () => exit(0))
console.log(JSON.stringify({ event: 'runner_stub_started', health: health.port, rpc: rpc.port }))

if (!platformUrl) console.log('register skipped no NEXGILE_PLATFORM_URL')
else if (!atStart.token) console.log('register skipped no bootstrap token')
else void register(atStart.token)
