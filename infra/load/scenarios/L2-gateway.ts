/**
 * L2, the gateway (OPS-08 step 3): at beta scale 2,000 WebSockets through the gateway to 100 runners (20 each, PLT-08's
 * per-workspace limit) from 200 people (10 each, the per-person limit) in 10 organisations, one RPC a second on each.
 *
 * Each connection is opened as a browser tab opens it (driver/gateway.ts), ramped up over a few seconds, then calls
 * `server:getStatus` (the channel PLT-08's probe prefers: a read every runner answers without asking anyone) once a
 * second from its own random phase. The round trip the driver measures includes the gateway's added latency, so a
 * round trip p95 within 50 ms bounds the added latency p95 within 50 ms from above; the gateway's own
 * `gateway_relay_latency_seconds` p95 comes from OPS-04's store (driver/store.ts), and so does the memory per
 * connection: the API instances' resident memory with every connection open, less what it was before the first. A
 * close the driver did not ask for is an unexpected disconnect.
 */
import { defaultChannel } from '../../../apps/platform-api/scripts/gateway-probe.ts'
import type { Session } from '../../tests/isolation/helpers/http.ts'
import { describeGatewayClose, GatewayRpc } from '../driver/gateway.ts'
import { ensureLoadPeople, ensureRunningWorkspaces, localOrgs, localStack, shareWorkspace, signInAll, stopWorkspaces, type LoadWorkspace } from '../driver/local.ts'
import { metric, Samples, Tally } from '../driver/stats.ts'
import { QUERIES, type ServerMetrics, type Window } from '../driver/store.ts'
import type { Scenario, ScenarioContext, ScenarioRun } from './types.ts'

/** L2's server side: the gateway's added latency over the calls, and the memory each open connection costs. */
export async function readGatewayServerMetrics(server: ServerMetrics, calls: Window, before: Date, connections: number): Promise<void> {
  await server.read('gateway.added_latency.p95_ms', QUERIES.gatewayAdded(calls), calls.end, (s) => s * 1000)
  if (connections > 0) await server.read('gateway.memory_per_connection_kib', QUERIES.memoryPerConnection(calls, before, connections), calls.end, (b) => b / 1024)
  else server.skip('gateway.memory_per_connection_kib', 'no connection opened')
  await server.read('gateway.connections.server_max', QUERIES.gatewayConnectionsMax(calls), calls.end)
}

export function planL2(scale: number) {
  const runners = Math.max(1, Math.round(100 * scale))
  const people = Math.max(runners, Math.round(200 * scale))
  const connections = Math.max(people, Math.round(2000 * scale))
  return { runners, people, connections, organisations: Math.max(1, Math.round(10 * scale)), rpcPerSecondEach: 1 }
}

/**
 * Which workspace each person connects to and how many connections each opens, within the per-person and
 * per-workspace limits: every workspace gets an even share of the connections (the first ones one more), split evenly
 * between the people of that workspace.
 */
export function assignConnections(plan: ReturnType<typeof planL2>, limits: { perUser: number; perWorkspace: number }): Array<{ person: number; workspace: number; connections: number }> {
  const perPerson = Math.ceil(plan.connections / plan.people)
  const perWorkspace = Math.ceil(plan.connections / plan.runners)
  if (perPerson > limits.perUser) throw new Error(`${perPerson} connections per person exceed the gateway's ${limits.perUser} (GATEWAY_MAX_CONNECTIONS_PER_USER)`)
  if (perWorkspace > limits.perWorkspace) throw new Error(`${perWorkspace} connections per workspace exceed the gateway's ${limits.perWorkspace} (GATEWAY_MAX_CONNECTIONS_PER_WORKSPACE)`)
  const out: Array<{ person: number; workspace: number; connections: number }> = []
  for (let w = 0; w < plan.runners; w++) {
    let left = Math.floor(plan.connections / plan.runners) + (w < plan.connections % plan.runners ? 1 : 0)
    const to = Math.floor(((w + 1) * plan.people) / plan.runners)
    for (let p = Math.floor((w * plan.people) / plan.runners); p < to && left > 0; p++) {
      const n = Math.min(limits.perUser, Math.ceil(left / (to - p)))
      out.push({ person: p, workspace: w, connections: n })
      left -= n
    }
    if (left > 0) throw new Error(`workspace ${w + 1}'s people cannot open its ${left} last connections within the gateway's ${limits.perUser} each`)
  }
  return out
}

const num = (v: string | undefined, fallback: number) => (v && Number.isFinite(Number(v)) ? Number(v) : fallback)

export const L2: Scenario = {
  id: 'L2',
  title: 'Gateway connections',
  defaultDurationSeconds: { local: 120, staging: 1800 },
  plan: planL2,
  run: (ctx) => gatewayLoad(ctx, planL2(ctx.scale)),
}

/** L2's run with `plan`'s connections: L2's own plan, or GA's, which leaves each runner one connection for L3. */
export async function gatewayLoad(ctx: ScenarioContext, plan: ReturnType<typeof planL2>): Promise<ScenarioRun> {
  if (ctx.env !== 'local') throw new Error('L2 in staging arrives with OPS-08 M2')
  const stack = localStack()
  const limits = {
    perUser: num(stack.env.GATEWAY_MAX_CONNECTIONS_PER_USER, 10),
    perWorkspace: num(stack.env.GATEWAY_MAX_CONNECTIONS_PER_WORKSPACE, 20),
    perOrg: num(stack.env.GATEWAY_MAX_CONNECTIONS_PER_ORG, 200),
    perOrgRunning: num(stack.env.PLATFORM_DEFAULT_MAX_RUNNING, 3),
    runningCap: num(stack.env.PLATFORM_MAX_RUNNING_RUNNERS, 10),
  }
  const assignment = assignConnections(plan, limits)
  const emails = await ensureLoadPeople(stack, plan.people, ctx.log)
  const people = await signInAll(stack.target, emails)
  const orgs = await localOrgs(stack.target)
  const workspaces = await ensureRunningWorkspaces(stack.target, orgs, plan.runners, limits.perOrgRunning, ctx.log)
  for (const [w, ws] of workspaces.entries()) await shareWorkspace(stack.target, ws, assignment.filter((a) => a.workspace === w).map((a) => people[a.person]!))
  ctx.log(`L2: ${plan.connections} connections to ${workspaces.length} runners from ${people.length} people, 1 RPC/s each, for ${ctx.durationMs / 1000} s`)

  const rtt = new Samples()
  const connect = new Samples()
  const problems = new Tally()
  let unexpected = 0
  let calls = 0
  let failed = 0
  const open: GatewayRpc[] = []
  const tabs: Array<{ rpc: GatewayRpc; channel: string }> = []
  const before = new Date()
  let calling: Window = { start: before, end: before }
  try {
    // Ramp: one connection every 50 ms, so the upgrade rate is not what is measured
    for (const a of assignment) {
      const ws: LoadWorkspace = workspaces[a.workspace]!
      const who: Session = people[a.person]!
      for (let c = 0; c < a.connections; c++) {
        const t0 = performance.now()
        try {
          const rpc = await GatewayRpc.open({
            base: stack.target.web,
            orgId: ws.org.id,
            workspaceId: ws.id,
            cookie: who.cookie,
            onUnexpectedClose: (close) => {
              unexpected++
              problems.add('unexpected close', `${ws.org.slug}/${ws.name}: ${describeGatewayClose(close)}`)
            },
          })
          connect.add(performance.now() - t0)
          open.push(rpc)
          const channel = defaultChannel(rpc.registered)
          if (!channel) throw new Error('the runner registered no channel a viewer may call')
          tabs.push({ rpc, channel })
        } catch (error) {
          problems.add('connect failed', error instanceof Error ? error.message : String(error))
        }
        await Bun.sleep(50)
      }
    }
    const end = performance.now() + ctx.durationMs
    calling = { start: new Date(), end: new Date(Date.now() + ctx.durationMs) }
    await Promise.all(
      tabs.map(async ({ rpc, channel }) => {
        await Bun.sleep(Math.random() * 1000)
        for (let next = performance.now(); next < end; next += 1000) {
          const wait = next - performance.now()
          if (wait > 0) await Bun.sleep(wait)
          if (rpc.closed) return
          calls++
          const t0 = performance.now()
          try {
            await rpc.invoke(channel)
            rtt.add(performance.now() - t0)
          } catch (error) {
            failed++
            problems.add('call failed', error instanceof Error ? error.message : String(error))
          }
        }
      }),
    )
    calling = { start: calling.start, end: new Date() }
  } finally {
    for (const rpc of open) await rpc.close()
    if (!process.env.NEXGILE_LOAD_KEEP_RUNNERS) await stopWorkspaces(stack.target, workspaces)
  }
  const s = rtt.summary()
  const opened = connect.count
  await ctx.settle()
  await readGatewayServerMetrics(ctx.server, calling, before, opened)
  return {
    load: { ...plan, durationSeconds: ctx.durationMs / 1000 },
    limits,
    environment: { web: stack.target.web, runners: workspaces.map((w) => `${w.org.slug}/${w.name}`).join(', ') },
    metrics: {
      'gateway.connections': opened,
      'gateway.connect.p95_ms': metric(connect.summary().p95),
      'gateway.rpc_calls': calls,
      'gateway.rpc_rtt.p50_ms': metric(s.p50),
      'gateway.rpc_rtt.p95_ms': metric(s.p95),
      'gateway.rpc_rtt.p99_ms': metric(s.p99),
      'gateway.rpc_errors.ratio': calls ? failed / calls : null,
      // Connections that never opened count as disconnects too: the scenario needs every one of them
      'gateway.unexpected_disconnects': unexpected + (plan.connections - opened),
    },
    notes: problems.notes(),
  }
}
