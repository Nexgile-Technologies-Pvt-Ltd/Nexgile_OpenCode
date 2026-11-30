/**
 * The runner's health listener (RUN-01 step 7), on its own port (`NEXGILE_HEALTH_HOST`:`NEXGILE_HEALTH_PORT`,
 * default 127.0.0.1:9101), started before the engine loads so it answers from process start.
 *
 * - `GET /health`: liveness, 200 `{ "status": "ok", "uptimeMs": n }` while the event loop answers.
 * - `GET /ready`: 200 `{ "status": "ok" }` only when bootstrap has finished, the session manager is
 *   initialized, the config folder is writable, every registered check passes and the runner is not
 *   stopping; otherwise 503 `{ "status": "not_ready", "failing": ["<check>"] }`.
 * - Anything else: 404. No paths, ids or secrets in any body.
 *
 * Later issues add checks with `registerReadinessCheck` (RUN-03 repositories, RUN-04 the volume).
 */
import { accessSync, constants } from 'node:fs'
import { logEvent } from './log.ts'

type Check = () => boolean | Promise<boolean>

const checks = new Map<string, Check>()

/** Adds a readiness check; `/ready` lists `name` in `failing` while it returns false or throws. */
export function registerReadinessCheck(name: string, check: Check): void {
  if (!/^[a-z][a-z0-9_-]{0,40}$/.test(name)) throw new Error(`readiness check name ${JSON.stringify(name)} must be short lower-case words`)
  if (checks.has(name)) throw new Error(`readiness check ${name} is already registered`)
  checks.set(name, check)
}

/** Tests only. */
export function clearReadinessChecks(): void {
  checks.clear()
}

export interface RunnerState {
  bootstrapDone: boolean
  sessionManagerReady: boolean
  stopping: boolean
  /** RUN-08: the platform asked for a stop; new upgrades are refused until it happens. */
  draining?: boolean
}

export const runnerState: RunnerState = { bootstrapDone: false, sessionManagerReady: false, stopping: false, draining: false }

/** A check that takes longer than this counts as failing. */
const CHECK_TIMEOUT_MS = 2_000

export interface ReadinessResult {
  ready: boolean
  failing: string[]
}

export async function evaluateReadiness(configDir: string, state: RunnerState = runnerState): Promise<ReadinessResult> {
  const failing: string[] = []
  if (state.stopping) failing.push('stopping')
  else if (state.draining) failing.push('draining')
  if (!state.bootstrapDone) failing.push('bootstrap')
  if (!state.sessionManagerReady) failing.push('session_manager')
  if (!writable(configDir)) failing.push('config_dir')
  await Promise.all([...checks].map(async ([name, check]) => {
    let ok = false
    try {
      ok = await Promise.race([
        Promise.resolve().then(check),
        new Promise<boolean>(r => setTimeout(() => r(false), CHECK_TIMEOUT_MS).unref?.()),
      ])
    } catch {
      ok = false
    }
    if (!ok) failing.push(name)
  }))
  return { ready: failing.length === 0, failing }
}

/** Sync view for the upgrade check: the built-in conditions plus the last evaluated result. */
let lastReady = false

export function isReadyForUpgrades(state: RunnerState = runnerState): boolean {
  return lastReady && !state.stopping && !state.draining && state.bootstrapDone && state.sessionManagerReady
}

export interface HealthServer {
  hostname: string
  port: number
  stop(): void
  /** Re-evaluates readiness now (also done on every /ready request and every second). */
  refresh(): Promise<ReadinessResult>
}

export function startHealthServer(opts: { hostname: string; port: number; configDir: string; state?: RunnerState; intervalMs?: number }): HealthServer {
  const state = opts.state ?? runnerState
  const startedAt = performance.now()
  let lastFailing: string[] | null = null

  const refresh = async (): Promise<ReadinessResult> => {
    const result = await evaluateReadiness(opts.configDir, state)
    lastReady = result.ready
    const key = result.failing.join(',')
    if (lastFailing === null || key !== lastFailing.join(',')) {
      logEvent('runner.ready_changed', { ready: result.ready, failing: result.failing })
      lastFailing = result.failing
    }
    return result
  }

  const server = Bun.serve({
    hostname: opts.hostname,
    port: opts.port,
    async fetch(req) {
      const { pathname } = new URL(req.url)
      if (req.method !== 'GET' && req.method !== 'HEAD') return new Response(null, { status: pathname === '/health' || pathname === '/ready' ? 405 : 404 })
      if (pathname === '/health') return json(200, { status: 'ok', uptimeMs: Math.round(performance.now() - startedAt) })
      if (pathname === '/ready') {
        const result = await refresh()
        return result.ready ? json(200, { status: 'ok' }) : json(503, { status: 'not_ready', failing: result.failing })
      }
      return json(404, { status: 'not_found' })
    },
  })

  // Keep the upgrade check's view fresh without a request to /ready.
  const timer = setInterval(() => { void refresh() }, opts.intervalMs ?? 1_000)
  timer.unref?.()
  void refresh()

  return {
    hostname: opts.hostname,
    port: server.port ?? opts.port,
    refresh,
    stop: () => {
      clearInterval(timer)
      server.stop(true)
    },
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
}

function writable(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}
