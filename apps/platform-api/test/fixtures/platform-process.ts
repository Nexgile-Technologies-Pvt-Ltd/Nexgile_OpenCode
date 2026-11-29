/**
 * The real platform-api process (`main()`, signals, shutdown) with one extra test route, for test/server.test.ts:
 * `GET /api/v1/test/slow?ms=<n>` answers `{ ok: true }` after n milliseconds. Run it from apps/platform-api.
 */
import { defineRoute } from '@nexgile/platform-client'
import { z } from 'zod'
import type { HandlerDef } from '../../src/http/bind-routes.ts'
import { INTERCEPTOR_FILE, loadedInterceptor } from '../../src/interceptor-guard.ts'
import { main } from '../../src/main.ts'

if (loadedInterceptor()) throw new Error(`${INTERCEPTOR_FILE} is loaded; run this fixture from apps/platform-api`)

const slow = defineRoute({
  id: 'test.slow',
  method: 'GET',
  path: '/api/v1/test/slow',
  query: z.strictObject({ ms: z.coerce.number().int().min(0).max(20_000) }),
  response: z.strictObject({ ok: z.literal(true) }),
  auth: 'public',
})

const slowHandler: HandlerDef = {
  authz: { public: 'test route' },
  rateLimit: { key: 'ip', limit: 1000, windowSeconds: 60 },
  audit: null,
  handle: async (_ctx, input) => {
    await Bun.sleep((input.query as { ms: number }).ms)
    return { ok: true }
  },
}

await main(process.env, { extraRoutes: { 'test.slow': slow }, extraHandlers: () => ({ 'test.slow': slowHandler }) })
