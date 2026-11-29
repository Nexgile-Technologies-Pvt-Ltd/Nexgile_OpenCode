/**
 * The runner stub (PLT-07 step 14): what the Docker provider needs from a runner, and nothing else.
 *
 * - `GET /health` and `GET /ready` on 0.0.0.0:9101 answer 200 `{"status":"ok"}`.
 * - `GET /bootstrap` answers whether the bootstrap file named by NEXGILE_RUNNER_CREDENTIAL_FILE could be read and how
 *   many bytes it held, never its content (the tests check uid 10001 can read it through the read-only mount).
 * - TCP connections on 0.0.0.0:9100 are accepted (and closed when the peer closes).
 * - SIGTERM and SIGINT exit 0 at once.
 */
import { readFileSync } from 'node:fs'

const startedAt = Date.now()

function bootstrap(): { readable: boolean; bytes: number } {
  const file = process.env.NEXGILE_RUNNER_CREDENTIAL_FILE
  if (!file) return { readable: false, bytes: 0 }
  try {
    return { readable: true, bytes: readFileSync(file).length }
  } catch {
    return { readable: false, bytes: 0 }
  }
}

// Read once at start, as a runner does before the provider deletes the host folder.
const atStart = bootstrap()

const health = Bun.serve({
  hostname: '0.0.0.0',
  port: Number(process.env.NEXGILE_HEALTH_PORT ?? 9101),
  fetch(req) {
    const { pathname } = new URL(req.url)
    if (req.method !== 'GET') return new Response(null, { status: 405 })
    if (pathname === '/health' || pathname === '/ready') return Response.json({ status: 'ok' })
    if (pathname === '/bootstrap') return Response.json({ ...atStart, uptimeMs: Date.now() - startedAt })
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

function exit(): void {
  health.stop(true)
  rpc.stop(true)
  process.exit(0)
}
// As in src/main.ts: Bun's types for `process.on` do not list the signals.
const signals = process as unknown as { on(event: 'SIGTERM' | 'SIGINT', listener: () => void): void }
signals.on('SIGTERM', exit)
signals.on('SIGINT', exit)
console.log(JSON.stringify({ event: 'runner_stub_started', health: health.port, rpc: rpc.port }))
