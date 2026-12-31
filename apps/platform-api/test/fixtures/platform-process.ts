/**
 * The real platform-api process (`main()`, signals, shutdown) with extra test routes and a test job kind, for
 * test/server.test.ts and the `*.integration.ts` tests. Run it from apps/platform-api.
 *
 * - `GET /api/v1/test/slow?ms=<n>` writes the line `slow_started` and answers `{ ok: true }` after n milliseconds.
 * - `GET /api/v1/test/db-sleep?s=<n>` runs `select pg_sleep(n)` in a transaction (pool and statement timeouts).
 * - `GET /api/v1/test/limited` is limited to 10 requests per caller address per 60 s (shared rate limits).
 * - `POST /api/v1/test/audited` is audited as `org.updated` (the audit hook writes audit_events through PLT-10's AuditSink).
 * - `GET /api/v1/test/memory` runs a full garbage collection and answers the process's memory, with its open
 *   co-editing rooms and connections (scripts/collab-load.ts), and how many things of each kind it keeps.
 * - Job kinds `test.sleep` and `test.fail` (job-kinds.ts).
 * - NEXGILE_TEST_CHATS=<url>: what Studio sends to chats about findings goes to this address of the test (EVA-8).
 *
 * With NEXGILE_TEST_FAKE_DB=1 (the default of test/helpers/process.ts `baseEnv`) it uses the fake Db and skips the
 * migration check, so the unit tests need no PostgreSQL.
 */
import { defineRoute } from '@nexgile/platform-client'
import { heapStats } from 'bun:jsc'
import { z } from 'zod'
import type { HandlerDef } from '../../src/http/bind-routes.ts'
import type { AppDeps } from '../../src/http/deps.ts'
import { INTERCEPTOR_FILE, loadedInterceptor } from '../../src/interceptor-guard.ts'
import { main } from '../../src/main.ts'
import { setChatRulesForTests } from '../../src/studio/improve/all/chats.ts'
import { fakeDb } from '../helpers/fake-db.ts'
import './job-kinds.ts'

if (loadedInterceptor()) throw new Error(`${INTERCEPTOR_FILE} is loaded; run this fixture from apps/platform-api`)

const slow = defineRoute({
  id: 'test.slow',
  method: 'GET',
  path: '/api/v1/test/slow',
  query: z.strictObject({ ms: z.coerce.number().int().min(0).max(20_000) }),
  response: z.strictObject({ ok: z.literal(true) }),
  auth: 'public',
  scope: 'none',
})

const slowHandler: HandlerDef = {
  authz: { public: 'test route' },
  rateLimit: { key: 'ip', limit: 1000, windowSeconds: 60 },
  audit: null,
  handle: async (_ctx, input) => {
    console.info(JSON.stringify({ event: 'slow_started' }))
    await Bun.sleep((input.query as { ms: number }).ms)
    return { ok: true }
  },
}

const dbSleep = defineRoute({
  id: 'test.db_sleep',
  method: 'GET',
  path: '/api/v1/test/db-sleep',
  query: z.strictObject({ s: z.coerce.number().min(0).max(30) }),
  response: z.strictObject({ ok: z.literal(true) }),
  auth: 'public',
  scope: 'none',
})

const dbSleepHandler: HandlerDef = {
  authz: { public: 'test route' },
  rateLimit: { key: 'ip', limit: 1000, windowSeconds: 60 },
  audit: null,
  handle: async (_ctx, input) => {
    const seconds = (input.query as { s: number }).s
    await deps().db.withUser('00000000-0000-7000-8000-0000000000ff', (tx) => tx.named('test.db_sleep')`select pg_sleep(${seconds})`, { name: 'test.db_sleep' })
    return { ok: true }
  },
}

const limited = defineRoute({
  id: 'test.limited',
  method: 'GET',
  path: '/api/v1/test/limited',
  response: z.strictObject({ ok: z.literal(true) }),
  auth: 'public',
  scope: 'none',
})

const limitedHandler: HandlerDef = {
  authz: { public: 'test route' },
  rateLimit: { key: 'ip', limit: 10, windowSeconds: 60 },
  audit: null,
  handle: async () => ({ ok: true }),
}

const audited = defineRoute({
  id: 'test.audited',
  method: 'POST',
  path: '/api/v1/test/audited',
  body: z.strictObject({ note: z.string().max(100) }),
  response: z.strictObject({ ok: z.literal(true) }),
  auth: 'public',
  scope: 'none',
})

const auditedHandler: HandlerDef = {
  authz: { public: 'test route' },
  rateLimit: { key: 'ip', limit: 1000, windowSeconds: 60 },
  audit: 'org.updated',
  handle: async (ctx, input) => {
    // Details follow the catalogue's schema of the action (PLT-10); the note itself is not recorded.
    void input
    ctx.audit.details = { fields: ['name'] }
    return { ok: true }
  },
}

const memory = defineRoute({
  id: 'test.memory',
  method: 'GET',
  path: '/api/v1/test/memory',
  response: z.strictObject({ rssBytes: z.number(), heapUsedBytes: z.number(), externalBytes: z.number(), roomsOpen: z.number(), connections: z.number(), kinds: z.record(z.string(), z.number()) }),
  auth: 'public',
  scope: 'none',
})

const memoryHandler: HandlerDef = {
  authz: { public: 'test route' },
  rateLimit: { key: 'ip', limit: 1000, windowSeconds: 60 },
  audit: null,
  handle: async () => {
    Bun.gc(true)
    const m = process.memoryUsage()
    const metrics = deps().metrics
    return { rssBytes: m.rss, heapUsedBytes: m.heapUsed, externalBytes: m.external, roomsOpen: metrics.specsCollabRooms.get(), connections: metrics.specsCollabConnections.get(), kinds: heapStats().objectTypeCounts }
  },
}

let appDeps: AppDeps | null = null
const deps = (): AppDeps => {
  if (!appDeps) throw new Error('not started')
  return appDeps
}

const chats = process.env.NEXGILE_TEST_CHATS
if (chats) setChatRulesForTests({ resolve: async () => ['93.184.216.34'], fetch: (_url, init) => fetch(chats, init) })

const fake = process.env.NEXGILE_TEST_FAKE_DB === '1'
await main(process.env, {
  ...(fake ? { deps: { db: fakeDb() }, migrationCheck: false, keyStartup: false } : {}),
  extraRoutes: { 'test.slow': slow, 'test.db_sleep': dbSleep, 'test.limited': limited, 'test.audited': audited, 'test.memory': memory },
  extraHandlers: (d) => {
    appDeps = d
    return { 'test.slow': slowHandler, 'test.db_sleep': dbSleepHandler, 'test.limited': limitedHandler, 'test.audited': auditedHandler, 'test.memory': memoryHandler }
  },
})
