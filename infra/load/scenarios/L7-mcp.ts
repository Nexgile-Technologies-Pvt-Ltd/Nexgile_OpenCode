/**
 * L7, MCP (OPS-08 step 3, HND-01): 100 coding agents each making 2 requests a second to the Specs MCP endpoint for 30
 * minutes, listing, reading and moving their work items. p95 300 ms or less, under 0.1 percent errors.
 *
 * Each client is one load person with a personal API token of its own (driver/mcp.ts), its own work items in the
 * `LOADM` project, and its calls paced open-loop at 2 a second in `MCP_MIX` (a status change in one call of five).
 * Driver latency is the whole HTTP request; the server's `mcp_tool_duration_ms` p95 is read from OPS-04's store.
 *
 * HND-01's limits are per grant or token: 600 tool calls and 60 changes an hour, 1,200 requests an hour per person,
 * and 600 requests a minute per address. 2 requests a second is 7,200 an hour, so L7 measures the endpoint's capacity
 * with those limits raised: locally by PLATFORM_RATE_LIMIT_FACTOR (100), in staging by the MCP_* settings for the
 * run and generators spread over enough addresses (#580 A). `limits` in the result names the ones in force.
 */
import { ensureLoadPeople, localOrgs, localStack, signInAll } from '../driver/local.ts'
import { cleanMcpTarget, ensureMcpTarget, ITEMS_PER_CLIENT, MCP_MIX, mcpInitialize, mcpToolCall, type McpTarget } from '../driver/mcp.ts'
import { paced, type PaceOutcome } from '../driver/pace.ts'
import { metric, Samples, Tally } from '../driver/stats.ts'
import { QUERIES, type Window } from '../driver/store.ts'
import { loopLag } from './L6-coediting.ts'
import type { Scenario, ScenarioContext, ScenarioRun } from './types.ts'

export function planL7(scale: number) {
  return { clients: Math.max(1, Math.round(100 * scale)), requestsPerClientPerSecond: 2 }
}

/** HND-01's limits (apps/platform-api/src/config.ts and mcp/gate.ts), times the rate factor in force. */
export function mcpLimits(env: Record<string, string | undefined>) {
  const factor = Number(env.PLATFORM_RATE_LIMIT_FACTOR || 1)
  const n = (key: string, fallback: number) => Number(env[key] || fallback) * factor
  return {
    rateLimitFactor: factor,
    callsPerHourPerGrant: n('MCP_CALLS_PER_HOUR_PER_GRANT', 600),
    writesPerHourPerGrant: n('MCP_WRITES_PER_HOUR_PER_GRANT', 60),
    callsPerHourPerUser: n('MCP_CALLS_PER_HOUR_PER_USER', 1200),
    requestsPerMinutePerAddress: 600 * factor,
  }
}

/** Why the planned load would hit HND-01's limits instead of measuring the endpoint, or null when it fits. */
export function overLimits(plan: { clients: number; requestsPerClientPerSecond: number }, limits: ReturnType<typeof mcpLimits>, addresses = 1): string | null {
  const perHour = plan.requestsPerClientPerSecond * 3600
  const writesPerHour = perHour * (MCP_MIX.filter((t) => t === 'update_work_item_status').length / MCP_MIX.length)
  const problems: string[] = []
  if (perHour > limits.callsPerHourPerGrant) problems.push(`${perHour} tool calls an hour per client is over ${limits.callsPerHourPerGrant} per token`)
  if (writesPerHour > limits.writesPerHourPerGrant) problems.push(`${writesPerHour} changes an hour per client is over ${limits.writesPerHourPerGrant} per token`)
  if (perHour > limits.callsPerHourPerUser) problems.push(`${perHour} requests an hour per person is over ${limits.callsPerHourPerUser}`)
  const perMinutePerAddress = (plan.clients * plan.requestsPerClientPerSecond * 60) / Math.max(1, addresses)
  if (perMinutePerAddress > limits.requestsPerMinutePerAddress) problems.push(`${perMinutePerAddress} requests a minute per address is over ${limits.requestsPerMinutePerAddress}`)
  return problems.length ? problems.join('; ') : null
}

export const L7: Scenario = {
  id: 'L7',
  title: 'MCP',
  defaultDurationSeconds: { local: 120, staging: 1800 },
  plan: planL7,
  async run(ctx: ScenarioContext): Promise<ScenarioRun> {
    if (ctx.env !== 'local') throw new Error('L7 in staging needs the load people on the account server, the load generators and the MCP limits raised for the run (#580 A)')
    const plan = planL7(ctx.scale)
    const stack = localStack()
    const limits = mcpLimits(stack.env)
    const over = overLimits(plan, limits)
    if (over) throw new Error(`L7 would measure HND-01's limits, not the endpoint: ${over}. Start the stack with PLATFORM_RATE_LIMIT_FACTOR=100 (bun run cloud:dev sets it).`)
    const orgs = await localOrgs(stack.target)
    const emails = await ensureLoadPeople(stack, plan.clients, ctx.log)
    const people = await signInAll(stack.target, emails)
    const problems = new Tally()
    const runLabel = new Date().toISOString().slice(0, 19)
    const targets: McpTarget[] = []
    try {
      // Clients round robin over the organisations
      for (const [i, org] of orgs.entries()) {
        const mine = people.filter((_, p) => p % orgs.length === i)
        if (mine.length) targets.push(await ensureMcpTarget(stack.target, org, mine, runLabel))
      }
      const clients = targets.flatMap((t) => t.clients)
      const init = new Samples()
      for (const c of clients) {
        const out = await mcpInitialize(stack.target.web, c)
        if (!out.ok) throw new Error(`MCP initialize failed for a load client: ${out.error}`)
        init.add(out.ms)
      }
      ctx.log(`L7: ${clients.length} MCP clients × ${plan.requestsPerClientPerSecond} requests/s for ${Math.round(ctx.durationMs / 1000)} s (${ITEMS_PER_CLIENT} work items each in LOADM)`)

      const latency = new Samples()
      const byTool = new Map<string, Samples>()
      let calls = 0
      let errors = 0
      const lag = loopLag()
      const start = new Date()
      const loads: Array<Promise<PaceOutcome>> = clients.map((c, k) =>
        Bun.sleep(Math.floor((k / clients.length) * (1000 / plan.requestsPerClientPerSecond))).then(() =>
          paced({ ratePerSecond: plan.requestsPerClientPerSecond, durationMs: ctx.durationMs, maxInFlight: 10 }, async (i) => {
            const out = await mcpToolCall(stack.target.web, c, i)
            calls++
            if (out.ok) {
              latency.add(out.ms)
              const s = byTool.get(out.tool) ?? new Samples()
              s.add(out.ms)
              byTool.set(out.tool, s)
            } else {
              errors++
              problems.add(`${out.tool} failed`, out.error)
            }
          }),
        ),
      )
      const paces = await Promise.all(loads)
      const end = new Date()
      const lagSummary = lag.stop().summary()

      await ctx.settle()
      const w: Window = { start, end: new Date(end.getTime() + 15_000) }
      await ctx.server.read('mcp.tool_duration_server.p95_ms', QUERIES.mcpToolDuration(w, 0.95), w.end)
      await ctx.server.read('mcp.tool_calls_server', QUERIES.mcpToolCalls(w), w.end)
      await ctx.server.read('mcp.tool_failures_server', QUERIES.mcpToolFailures(w), w.end)
      await ctx.server.read('api.cpu_cores_max', QUERIES.apiCpuCores(w), w.end)
      await ctx.server.read('api.memory_max_bytes', QUERIES.apiMemoryMax(w), w.end)

      const s = latency.summary()
      const perTool: Record<string, number | null> = {}
      for (const [tool, samples] of byTool) perTool[`mcp.${tool}.p95_ms`] = metric(samples.summary().p95)
      return {
        load: plan,
        limits,
        environment: { web: stack.target.web, endpoint: `${stack.target.web}/mcp`, project: 'LOADM', mix: MCP_MIX.join(', '), auth: 'personal API tokens (specs:read, specs:write), one per client' },
        metrics: {
          'mcp.clients': clients.length,
          'mcp.calls': calls,
          'mcp.errors': errors,
          'mcp.errors.ratio': calls > 0 ? errors / calls : null,
          'mcp.achieved_per_second': Math.round(paces.reduce((sum, p) => sum + p.achievedPerSecond, 0) * 100) / 100,
          'mcp.skipped_starts': paces.reduce((sum, p) => sum + p.skipped, 0),
          'mcp.initialize.p95_ms': metric(init.summary().p95),
          'mcp.latency.p50_ms': metric(s.p50),
          'mcp.latency.p95_ms': metric(s.p95),
          'mcp.latency.p99_ms': metric(s.p99),
          'mcp.latency.max_ms': metric(s.max),
          ...perTool,
          'driver.loop_lag.p95_ms': metric(lagSummary.p95),
        },
        notes: problems.notes(),
      }
    } finally {
      for (const t of targets) for (const p of await cleanMcpTarget(stack.target, t).catch((error) => [String(error)])) ctx.log(`clean-up: ${p}`)
    }
  },
}
