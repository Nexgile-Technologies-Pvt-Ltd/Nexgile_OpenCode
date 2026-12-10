/**
 * HND-01's non-functional targets for the Specs MCP endpoint, through the whole HTTP stack in process on the local
 * database, with 5,000 work items in one project:
 * - 50 clients at once make 2,000 calls: `list_work_items` p95 under 200 ms and `get_work_item` p95 under 150 ms;
 * - 10,000 more calls: the process's memory grows by at most 50 MB (each request's server and transport are released).
 *
 *   cd apps/platform-api && TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun bench/mcp.ts
 *
 * It makes a throwaway migrated database (as the integration tests do) with SPC-01's fixture, and 50 OAuth clients
 * of one person, each with its own grant. Rate limits are off: the bench measures the endpoint, not its limits. Every
 * call writes its `mcp.tool_called` audit row, as in production. It prints p50, p95 and p99 of each tool and the memory
 * before and after, and exits 1 when a figure is over its budget. `--calls <n>` and `--memory-calls <n>` change the
 * number of calls (2,000 and 10,000), `--clients <n>` the clients at once (50).
 */
import { parseArgs } from 'node:util'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { SQL } from 'bun'
import type { RateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { createSpecsFixture } from '../src/specs/__tests__/fixtures.ts'
import { registerSpecsResolvers } from '../src/specs/authz.ts'
import { registerWorkItemResolver } from '../src/specs/work-items/records.ts'
import { issueTestGrant } from '../test/helpers/oauth.ts'
import { buildTestApp } from '../test/helpers/test-app.ts'

const LIST_P95_BUDGET_MS = 200
const GET_P95_BUDGET_MS = 150
const MEMORY_BUDGET_MB = 50
const ITEMS = 5000
const PUBLIC_URL = 'http://localhost:8080'

const { values } = parseArgs({
  options: { calls: { type: 'string', default: '2000' }, 'memory-calls': { type: 'string', default: '10000' }, clients: { type: 'string', default: '50' } },
})
const calls = Number(values.calls)
const memoryCalls = Number(values['memory-calls'])
const clients = Number(values.clients)

function percentiles(samples: number[]): { p50: number; p95: number; p99: number } {
  const sorted = [...samples].sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99) }
}

const ms = (v: number) => `${v.toFixed(1)} ms`
const mb = (bytes: number) => bytes / (1024 * 1024)

// as main.ts: projects, documents and work items resolve to the person's project role
registerSpecsResolvers()
registerWorkItemResolver()

const t = await createTestDatabase({ report: false })
const admin = new SQL(t.url, { max: 1 })
let failed = false
try {
  const f = await createSpecsFixture(t.db)
  const dana = f.people.editor
  const statuses = ['backlog', 'ready', 'in_progress', 'in_review', 'done'] as const
  // 5,000 items as the create route writes them; every 25th is Dana's (200 items, 160 of them open)
  await admin`
    insert into work_items (id, org_id, project_id, number, title, status, created_by, order_key, assignee_user_id)
    select gen_random_uuid(), ${f.orgA.id}::uuid, ${f.project.id}::uuid, n, 'Item ' || n, (${`{${statuses.join(',')}}`}::text[])[1 + (n % 5)],
           ${f.people.owner.userId}::uuid, lpad(n::text, 8, '0'), case when n % 25 = 0 then ${dana.userId}::uuid end
    from generate_series(1, ${ITEMS}) as n`
  await admin`update spec_projects set next_item_number = ${ITEMS + 1} where id = ${f.project.id}`
  await admin`analyze work_items`

  // 50 clients of Dana's, each with its own grant (as 50 agents on 50 machines)
  const tokens: string[] = []
  for (let i = 0; i < clients; i++) {
    const clientId = `ngc_bench${String(i).padStart(17, '0')}`
    await admin`
      insert into oauth_clients (id, kind, client_name, redirect_uris, allowed_resources)
      values (${clientId}, 'registered', ${`Bench agent ${i}`}, array['http://127.0.0.1:7000/callback'], array['/mcp'])`
    tokens.push((await issueTestGrant({ db: t.db, userId: dana.userId, scopes: ['specs:read', 'specs:write'], resources: ['/mcp'], clientId })).accessToken)
  }

  const unlimited: RateLimitStore = { hit: async () => ({ allowed: true, remaining: 1, resetAt: 0 }), peek: async () => ({ allowed: true, remaining: 1, resetAt: 0 }) }
  const app = buildTestApp({ config: { publicUrl: PUBLIC_URL }, deps: { db: t.db, rateLimitStore: unlimited } })
  const key = f.project.key
  let id = 0
  const post = async (token: string, body: unknown) => {
    const res = await app.request('/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify(body),
    })
    const answer = (await res.json()) as { result?: { isError?: boolean; structuredContent?: { code?: string } }; error?: unknown }
    if (res.status !== 200 || answer.error || answer.result?.isError) throw new Error(`/mcp answered ${res.status} ${JSON.stringify(answer).slice(0, 300)}`)
    // the test app keeps its log lines in memory: drop them, so they do not count as the endpoint's
    if (app.lines.length > 1000) app.lines.length = 0
    return answer
  }
  for (const token of tokens) {
    await post(token, { jsonrpc: '2.0', id: ++id, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcp-bench', version: '1.0.0' } } })
  }

  type Call = { tool: 'list_work_items' | 'get_work_item'; args: Record<string, unknown> }
  const nthCall = (n: number): Call => {
    if (n % 2 === 1) return { tool: 'get_work_item', args: { item: `${key}-${1 + ((n * 7919) % ITEMS)}` } }
    // half Dana's own open items (the default), half a page of anyone's in one status
    return n % 4 === 0 ? { tool: 'list_work_items', args: {} } : { tool: 'list_work_items', args: { project: key, assignee: 'anyone', status: ['in_progress'] } }
  }
  /** `total` calls by every client at once; each call's time by tool. */
  async function run(total: number): Promise<Record<Call['tool'], number[]>> {
    const times: Record<Call['tool'], number[]> = { list_work_items: [], get_work_item: [] }
    let next = 0
    await Promise.all(
      tokens.map(async (token) => {
        for (let n = next++; n < total; n = next++) {
          const c = nthCall(n)
          const started = performance.now()
          await post(token, { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name: c.tool, arguments: c.args } })
          times[c.tool].push(performance.now() - started)
        }
      }),
    )
    return times
  }

  await run(200) // warm-up
  const timed = await run(calls)
  for (const [tool, budget] of [
    ['list_work_items', LIST_P95_BUDGET_MS],
    ['get_work_item', GET_P95_BUDGET_MS],
  ] as const) {
    const p = percentiles(timed[tool])
    console.log(`${tool} x${timed[tool].length} (${clients} clients at once, ${ITEMS} items): p50 ${ms(p.p50)}, p95 ${ms(p.p95)}, p99 ${ms(p.p99)} (budget p95 < ${budget} ms)`)
    if (p.p95 >= budget) failed = true
  }

  Bun.gc(true)
  const before = process.memoryUsage()
  await run(memoryCalls)
  Bun.gc(true)
  const after = process.memoryUsage()
  const grown = mb(after.rss - before.rss)
  console.log(
    `memory over ${memoryCalls} more calls: rss ${mb(before.rss).toFixed(1)} -> ${mb(after.rss).toFixed(1)} MB (+${grown.toFixed(1)} MB), ` +
      `heap used ${mb(before.heapUsed).toFixed(1)} -> ${mb(after.heapUsed).toFixed(1)} MB (budget +${MEMORY_BUDGET_MB} MB)`,
  )
  if (grown > MEMORY_BUDGET_MB) failed = true
  const [audited] = (await admin`select count(*)::int as n from audit_events where action = 'mcp.tool_called'`) as Array<{ n: number }>
  console.log(`mcp.tool_called audit rows written: ${audited!.n}`)
} finally {
  await admin.close()
  await t.drop()
}
if (failed) {
  console.error('over budget')
  process.exit(1)
}
