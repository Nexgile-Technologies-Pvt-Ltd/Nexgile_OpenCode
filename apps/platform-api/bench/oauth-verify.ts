/**
 * HND-06's latency budget on the local database: `verifyAccessToken` p95 under 5 ms over 10,000 calls (one indexed
 * lookup with the grant, client and person), and the token endpoint p95 under 50 ms (a refresh: lookup, rotation and a
 * new pair, through the whole HTTP stack in process).
 *
 *   cd apps/platform-api && TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun bench/oauth-verify.ts
 *
 * It makes a throwaway migrated database (as the integration tests do), prints p50, p95 and p99 of each, and exits 1
 * when a p95 is over its budget. `--verify <n>` and `--token <n>` change the number of calls (10,000 and 500).
 */
import { parseArgs } from 'node:util'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { FIRST_PARTY_CLIENT_ID } from '@nexgile/platform-client'
import { SQL } from 'bun'
import type { RateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { createOAuthMetrics } from '../src/modules/oauth/metrics.ts'
import { createOAuthVerifier } from '../src/modules/oauth/verify.ts'
import { createLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { issueTestGrant } from '../test/helpers/oauth.ts'
import { buildTestApp } from '../test/helpers/test-app.ts'

const VERIFY_P95_BUDGET_MS = 5
const TOKEN_P95_BUDGET_MS = 50
const PUBLIC_URL = 'http://localhost:8080'

const { values } = parseArgs({ options: { verify: { type: 'string', default: '10000' }, token: { type: 'string', default: '500' } } })
const verifyCalls = Number(values.verify)
const tokenCalls = Number(values.token)

function percentiles(samples: number[]): { p50: number; p95: number; p99: number } {
  const sorted = [...samples].sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99) }
}

const ms = (v: number) => `${v.toFixed(2)} ms`

const t = await createTestDatabase({ report: false })
const admin = new SQL(t.url, { max: 1 })
let failed = false
try {
  const userId = crypto.randomUUID()
  await admin`insert into users (id, primary_email, email_verified, display_name) values (${userId}, ${`bench-${userId.slice(0, 8)}@acme.test`}, true, 'Bench')`
  // Other people's tokens, so the lookup runs on an index of some size.
  for (let i = 0; i < 200; i++) {
    const other = crypto.randomUUID()
    await admin`insert into users (id, primary_email, email_verified, display_name) values (${other}, ${`bench-${other.slice(0, 8)}@acme.test`}, true, 'Bench')`
    await issueTestGrant({ db: t.db, userId: other, scopes: ['specs:read'], resources: ['/mcp'] })
  }
  const grant = await issueTestGrant({ db: t.db, userId, scopes: ['specs:read', 'specs:write'], resources: ['/mcp', '/api'] })
  const log = createLogger({ env: 'test', version: 'bench', level: 'error', format: 'json', write: () => {} })
  const verifier = createOAuthVerifier({ db: t.db, now: Date.now, publicUrl: PUBLIC_URL, metrics: createOAuthMetrics(new MetricsRegistry()), log })

  for (let i = 0; i < 200; i++) await verifier.verifyAccessToken(grant.accessToken, '/mcp') // warm-up
  const verifySamples: number[] = []
  for (let i = 0; i < verifyCalls; i++) {
    const started = performance.now()
    const p = await verifier.verifyAccessToken(grant.accessToken, '/mcp')
    verifySamples.push(performance.now() - started)
    if (!p) throw new Error('the token stopped verifying')
  }
  const v = percentiles(verifySamples)
  console.log(`verifyAccessToken x${verifyCalls}: p50 ${ms(v.p50)}, p95 ${ms(v.p95)}, p99 ${ms(v.p99)} (budget p95 < ${VERIFY_P95_BUDGET_MS} ms)`)
  if (v.p95 >= VERIFY_P95_BUDGET_MS) failed = true

  // No rate limits: the bench measures the endpoint, not its 120 a minute per client id.
  const unlimited: RateLimitStore = { hit: async () => ({ allowed: true, remaining: 1, resetAt: 0 }), peek: async () => ({ allowed: true, remaining: 1, resetAt: 0 }) }
  const app = buildTestApp({ config: { publicUrl: PUBLIC_URL }, deps: { db: t.db, rateLimitStore: unlimited } })
  let refresh = grant.refreshToken
  const tokenSamples: number[] = []
  for (let i = 0; i < tokenCalls + 20; i++) {
    const started = performance.now()
    const res = await app.request('/api/v1/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: FIRST_PARTY_CLIENT_ID }).toString(),
    })
    const elapsed = performance.now() - started
    const body = (await res.json()) as { refresh_token?: string; error?: string }
    if (res.status !== 200 || !body.refresh_token) throw new Error(`the token endpoint answered ${res.status} ${body.error ?? ''}`)
    refresh = body.refresh_token
    if (i >= 20) tokenSamples.push(elapsed) // the first 20 warm up
  }
  const k = percentiles(tokenSamples)
  console.log(`POST /api/v1/oauth/token (refresh) x${tokenCalls}: p50 ${ms(k.p50)}, p95 ${ms(k.p95)}, p99 ${ms(k.p99)} (budget p95 < ${TOKEN_P95_BUDGET_MS} ms)`)
  if (k.p95 >= TOKEN_P95_BUDGET_MS) failed = true
} finally {
  await admin.close()
  await t.drop()
}
if (failed) {
  console.error('over budget')
  process.exit(1)
}
