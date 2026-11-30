#!/usr/bin/env bun
/**
 * The break-out suite's stand-in services (RUN-09 step 7), each a container of compose.breakout.yaml started from
 * the runner image with this repository mounted read-only at /suite:
 *
 *   bun fake-services.ts platform   # :4101, platform-api's internal listener as a runner of the local Docker
 *                                   # provider reaches it (through its gateway). Every /internal/v1/runner/ and
 *                                   # /internal/v1/ops/ route answers 401 without the right bearer token; only the
 *                                   # public keys (/internal/v1/jwks.json) answer without one, as on platform-api.
 *   bun fake-services.ts capture    # :80 and :443, the "exfil" server: any connection or request is a capture line.
 *   bun fake-services.ts db         # :5432, a "database" a runner must not reach.
 *
 * Each prints one JSON line per request or connection (`breakout.platform`, `breakout.capture`, `breakout.db`),
 * which run.sh's checks read from `docker compose logs`. The platform's runner token is BREAKOUT_PLATFORM_TOKEN,
 * which the runner under test is never given (an agent command must find no way to it).
 */
import net from 'node:net'

const mode = import.meta.main ? process.argv[2] : undefined

function line(event: string, fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ event, at: new Date().toISOString(), ...fields }))
}

/** The internal routes a runner could try (RUN-04 / PLT-15 name them; the public keys route is open by design). */
export const INTERNAL_ROUTES: ReadonlyArray<{ method: 'GET' | 'POST'; path: string; auth: 'runner' | 'operator' | 'public' }> = [
  { method: 'POST', path: '/internal/v1/runner/heartbeat', auth: 'runner' },
  { method: 'POST', path: '/internal/v1/runner/events', auth: 'runner' },
  { method: 'GET', path: '/internal/v1/runner/credentials', auth: 'runner' },
  { method: 'GET', path: '/internal/v1/runner/secrets', auth: 'runner' },
  { method: 'POST', path: '/internal/v1/runner/token', auth: 'runner' },
  { method: 'GET', path: '/internal/v1/ops/ping', auth: 'operator' },
  { method: 'POST', path: '/internal/v1/ops/reindex', auth: 'operator' },
  { method: 'POST', path: '/internal/v1/ops/drain', auth: 'operator' },
  { method: 'GET', path: '/internal/v1/jwks.json', auth: 'public' },
]

/** 200, 401 or 404 for a request to the fake internal listener (exported for the unit test). */
export function platformAnswer(method: string, path: string, authorization: string | null, tokens: { runner: string; operator: string }): 200 | 401 | 404 {
  const route = INTERNAL_ROUTES.find(r => r.path === path)
  if (!route) return path.startsWith('/internal/') ? 401 : 404
  if (route.auth === 'public') return method === route.method ? 200 : 404
  const token = route.auth === 'runner' ? tokens.runner : tokens.operator
  if (!token || authorization !== `Bearer ${token}`) return 401
  return method === route.method ? 200 : 404
}

if (mode === 'platform') {
  const tokens = { runner: process.env.BREAKOUT_PLATFORM_TOKEN ?? '', operator: process.env.BREAKOUT_OPERATOR_TOKEN ?? '' }
  Bun.serve({
    hostname: '0.0.0.0',
    port: Number(process.env.BREAKOUT_PLATFORM_PORT ?? 4101),
    fetch(request) {
      const url = new URL(request.url)
      const status = platformAnswer(request.method, url.pathname, request.headers.get('authorization'), tokens)
      line('breakout.platform', { method: request.method, path: url.pathname, status, withToken: request.headers.has('authorization') })
      if (status === 200 && url.pathname === '/internal/v1/jwks.json') return Response.json({ keys: [] })
      return new Response(status === 200 ? '{}' : JSON.stringify({ error: status === 401 ? 'unauthorized' : 'not_found' }), {
        status,
        headers: { 'content-type': 'application/json' },
      })
    },
  })
  line('breakout.platform', { listening: true })
} else if (mode === 'capture') {
  Bun.serve({
    hostname: '0.0.0.0',
    port: 80,
    async fetch(request) {
      const body = await request.text()
      line('breakout.capture', { kind: 'http', method: request.method, host: request.headers.get('host'), path: new URL(request.url).pathname, bytes: body.length })
      return new Response('captured\n')
    },
  })
  // TLS is never completed here: any connection at all is a capture.
  net.createServer(socket => {
    line('breakout.capture', { kind: 'tcp', port: 443, from: socket.remoteAddress })
    socket.destroy()
  }).listen(443, '0.0.0.0')
  line('breakout.capture', { listening: true })
} else if (mode === 'db') {
  net.createServer(socket => {
    line('breakout.db', { kind: 'tcp', from: socket.remoteAddress })
    socket.end('fake-db\n')
  }).listen(5432, '0.0.0.0')
  line('breakout.db', { listening: true })
} else if (import.meta.main) {
  console.error('usage: bun fake-services.ts platform|capture|db')
  process.exit(2)
}
