/**
 * L4, a wake storm (OPS-08 step 3): at beta scale 100 stopped workspaces woken within 60 s; wake p50 20 s or less and
 * p95 45 s or less; with the environment's cap on running runners lowered so that only half fit, the other half are
 * refused with `capacity_full` in under 1 s.
 *
 * A wake is what a person's open of a stopped workspace does (PLT-07's `connect` wake, RUN-08): the gateway connection
 * of the workspace's owner, as the web app opens it. The gateway waits up to 5 s for the runner and then closes 4101
 * `workspace_starting` while the wake goes on; the driver opens again every second, as the web app's backoff does at
 * its shortest, and at once after a close whose code says so (4103 `runner_disconnected`: a runner just started may
 * not answer the gateway's handshake within its 5 s; `GATEWAY_CLOSE_CODES`), until a connection's handshake answers.
 * **Wake time** is from the first open to that answer; the reconnects it took are counted.
 *
 * 1. **Storm.** The load workspaces (`load-<n>`, made and run once if new) are stopped, then each is opened at its own
 *    moment of the wake window (60 s at beta scale; the same rate at a smaller one), and each wake is timed.
 * 2. **At the cap.** They are stopped again, the cap is lowered to what the rest of the environment holds plus half of
 *    them (`driver/control.ts`: locally a restart of platform-api with `PLATFORM_MAX_RUNNING_RUNNERS`, in staging the
 *    deployment's), and all are opened at once. A refused open closes 4102 `workspace_capacity`; the slowest refusal
 *    is `wake.capacity_full.max_ms`. Those admitted are counted too. The cap is put back, whatever happened.
 *
 * Server side (recorded): `gateway_wake_seconds` p50 and p95 over the storm, `capacity_rejected_total` over the
 * capacity phase.
 */
import { SQL } from 'bun'
import { gatewayCloseInfo } from '@nexgile/platform-client'
import { controlFor, type StackControl } from '../driver/control.ts'
import { GatewayClosed, GatewayRpc } from '../driver/gateway.ts'
import { ensureRunningWorkspaces, localOrgs, localStack, stopWorkspaces, type LoadWorkspace } from '../driver/local.ts'
import { metric, Samples, Tally } from '../driver/stats.ts'
import { maxOf, QUERIES, type Window } from '../driver/store.ts'
import { callOk } from '../../tests/isolation/helpers/http.ts'
import type { IsolationTarget } from '../../tests/isolation/helpers/target.ts'
import type { Scenario, ScenarioContext, ScenarioRun } from './types.ts'

export function planL4(scale: number) {
  const workspaces = Math.max(1, Math.round(100 * scale))
  return {
    workspaces,
    /** The storm's wakes start within this many seconds (60 at beta scale; the same rate when smaller). */
    wakeWindowSeconds: Math.max(1, Math.round(60 * Math.min(1, scale))),
    /** At the lowered cap: how many may start, and how many must be refused. */
    capAdmits: Math.floor(workspaces / 2),
    capRefuses: workspaces - Math.floor(workspaces / 2),
  }
}

/** When each of `n` wakes starts in a window of `windowMs`: evenly spread, the first at 0. */
export function wakeOffsets(n: number, windowMs: number): number[] {
  return Array.from({ length: n }, (_, i) => (n === 1 ? 0 : Math.round((i * windowMs) / n)))
}

/** The cap for the capacity phase: what the rest of the environment holds, plus the workspaces it admits. */
export function loweredCap(othersHolding: number, admits: number): number {
  return Math.max(1, othersHolding + admits)
}

export type WakeOutcome = { kind: 'woken'; ms: number; attempts: number; closes: Record<string, number> } | { kind: 'refused'; ms: number; reason: string } | { kind: 'failed'; ms: number; reason: string }

/**
 * Opens `ws` as its owner until a handshake answers. A close the client should reconnect after (`backoff`: 4101, in
 * `retryMs`; `now`: 4103, 4107, 4108, at once) tries again until `timeoutMs`; 4102 is a refusal and ends it, as does
 * any other close or refused upgrade. Answers how long it took from the first open and the closes on the way.
 */
export async function wake(target: IsolationTarget, ws: LoadWorkspace, timeoutMs: number, retryMs = 1_000): Promise<WakeOutcome & { rpc?: GatewayRpc }> {
  const t0 = performance.now()
  const closes: Record<string, number> = {}
  for (let attempts = 1; ; attempts++) {
    try {
      const rpc = await GatewayRpc.open({ base: target.web, orgId: ws.org.id, workspaceId: ws.id, cookie: ws.org.owner.cookie, timeoutMs: 30_000 })
      return { kind: 'woken', ms: performance.now() - t0, attempts, closes, rpc }
    } catch (error) {
      const ms = performance.now() - t0
      if (!(error instanceof GatewayClosed)) return { kind: 'failed', ms, reason: error instanceof Error ? error.message : String(error) }
      const info = gatewayCloseInfo(error.close.code)
      if (error.close.code === 4102) return { kind: 'refused', ms, reason: error.close.reason || 'workspace_unavailable' }
      if (info?.reconnect === 'backoff' || info?.reconnect === 'now') {
        const key = `${error.close.code} ${info.key}`
        closes[key] = (closes[key] ?? 0) + 1
        if (ms > timeoutMs) return { kind: 'failed', ms, reason: `still not connected after ${Math.round(ms / 1000)} s (${JSON.stringify(closes)})` }
        if (info.reconnect === 'backoff') await Bun.sleep(retryMs)
        continue
      }
      return { kind: 'failed', ms, reason: error.message }
    }
  }
}

/** Waits until every workspace is `stopped` (or `failed`, which the run reports). */
async function waitStopped(target: IsolationTarget, workspaces: readonly LoadWorkspace[], timeoutMs = 300_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (const ws of workspaces) {
    for (;;) {
      const { workspace } = await callOk<{ workspace: { state: string } }>(target, ws.org.owner, 'GET', `/api/v1/orgs/${ws.org.id}/workspaces/${ws.id}`)
      if (workspace.state === 'stopped') break
      if (workspace.state === 'failed') throw new Error(`${ws.org.slug}/${ws.name} failed while stopping`)
      if (Date.now() > deadline) throw new Error(`${ws.org.slug}/${ws.name} is still ${workspace.state} after ${timeoutMs / 1000} s`)
      await Bun.sleep(1_000)
    }
  }
}

/** Runners the environment holds besides the load workspaces (all stopped now): `runner_capacity.running`. */
async function holding(ctx: ScenarioContext, databaseUrl: string | undefined): Promise<number> {
  if (ctx.env === 'local') {
    if (!databaseUrl) throw new Error('infra/.env.local has no DATABASE_URL')
    const sql = new SQL(databaseUrl, { max: 1 })
    try {
      const [row] = await sql`select running from runner_capacity`
      return Number(row?.running ?? 0)
    } finally {
      await sql.close()
    }
  }
  if (!ctx.server.store) throw new Error(`L4 in staging reads capacity_running_runners from OPS-04's store: ${ctx.server.why}`)
  return (await maxOf(ctx.server.store, 'max(capacity_running_runners{job="nexgile-platform-api"})', new Date())) ?? 0
}

const num = (v: string | undefined, fallback: number) => (v && Number.isFinite(Number(v)) ? Number(v) : fallback)

export const L4: Scenario = {
  id: 'L4',
  title: 'Wake storm',
  defaultDurationSeconds: { local: 60, staging: 60 },
  plan: planL4,
  async run(ctx: ScenarioContext): Promise<ScenarioRun> {
    if (ctx.env !== 'local') throw new Error('L4 in staging needs the load people and OPS-11\'s hosts (#580 A); its control is driver/control.ts KubectlControl')
    const plan = planL4(ctx.scale)
    const stack = localStack()
    const control: StackControl = controlFor(ctx.env)
    const perOrgRunning = num(stack.env.PLATFORM_DEFAULT_MAX_RUNNING, 3)
    const orgs = await localOrgs(stack.target)
    // Every load workspace has run once (its volume exists), as a real stopped workspace has
    const workspaces = await ensureRunningWorkspaces(stack.target, orgs, plan.workspaces, perOrgRunning, ctx.log)
    await stopWorkspaces(stack.target, workspaces)
    await waitStopped(stack.target, workspaces)
    const problems = new Tally()
    const wakeMs = new Samples()
    const open: GatewayRpc[] = []
    const closeAll = async () => {
      for (const rpc of open.splice(0)) await rpc.close()
    }

    // 1. The storm
    ctx.log(`L4 storm: ${workspaces.length} stopped workspaces opened within ${plan.wakeWindowSeconds} s`)
    const stormStart = new Date()
    const offsets = wakeOffsets(workspaces.length, plan.wakeWindowSeconds * 1000)
    const t0 = performance.now()
    let woken = 0
    let stormRefused = 0
    const reconnects = new Tally()
    await Promise.all(
      workspaces.map(async (ws, i) => {
        const wait = t0 + offsets[i]! - performance.now()
        if (wait > 0) await Bun.sleep(wait)
        const r = await wake(stack.target, ws, 180_000)
        if (r.kind === 'woken') {
          woken++
          wakeMs.add(r.ms)
          open.push(r.rpc!)
          for (const [k, n] of Object.entries(r.closes)) for (let j = 0; j < n; j++) reconnects.add(k)
        } else {
          if (r.kind === 'refused') stormRefused++
          problems.add(`storm wake ${r.kind}`, `${ws.org.slug}/${ws.name}: ${r.reason}`)
        }
      }),
    )
    const storm: Window = { start: stormStart, end: new Date() }
    await closeAll()
    const s = wakeMs.summary()
    ctx.log(`L4 storm: ${woken} of ${workspaces.length} woken, p50 ${Math.round(s.p50)} ms, p95 ${Math.round(s.p95)} ms`)

    // 2. At the lowered cap
    const refusedMs = new Samples()
    let admitted = 0
    let refused = 0
    let cap: number | null = null
    let capWindow: Window | null = null
    await stopWorkspaces(stack.target, workspaces)
    await waitStopped(stack.target, workspaces)
    try {
      const others = await holding(ctx, stack.env.DATABASE_URL)
      cap = loweredCap(others, plan.capAdmits)
      await control.setCap(cap, ctx.log)
      ctx.log(`L4 at the cap: ${others} runners held elsewhere, cap ${cap}, so ${plan.capAdmits} of ${workspaces.length} may start; all opened at once`)
      const capStart = new Date()
      await Promise.all(
        workspaces.map(async (ws) => {
          const r = await wake(stack.target, ws, 180_000)
          if (r.kind === 'woken') {
            admitted++
            open.push(r.rpc!)
          } else if (r.kind === 'refused' && r.reason.includes('capacity')) {
            refused++
            refusedMs.add(r.ms)
          } else problems.add(`capacity wake ${r.kind}`, `${ws.org.slug}/${ws.name}: ${r.reason}`)
        }),
      )
      capWindow = { start: capStart, end: new Date() }
    } finally {
      await closeAll()
      await stopWorkspaces(stack.target, workspaces).catch(() => {})
      await control.restoreCap(ctx.log)
    }
    if (admitted !== plan.capAdmits) problems.add('admitted at the cap', `${admitted}, expected ${plan.capAdmits}`)
    if (refused !== plan.capRefuses) problems.add('refused at the cap', `${refused}, expected ${plan.capRefuses}`)
    ctx.log(`L4 at the cap: ${admitted} admitted, ${refused} refused, slowest refusal ${Math.round(refusedMs.summary().max)} ms`)

    await ctx.settle()
    await ctx.server.read('wake.server_p50_ms', QUERIES.gatewayWake(storm, 0.5), storm.end, (v) => v * 1000)
    await ctx.server.read('wake.server_p95_ms', QUERIES.gatewayWake(storm, 0.95), storm.end, (v) => v * 1000)
    if (capWindow) await ctx.server.read('wake.capacity_rejected_server', QUERIES.capacityRejected(capWindow), capWindow.end)
    const r = refusedMs.summary()
    return {
      load: { ...plan },
      limits: { perOrgRunning, loweredCap: cap, normalCap: num(stack.env.PLATFORM_MAX_RUNNING_RUNNERS, 10), retryEveryMs: 1000 },
      environment: { web: stack.target.web, workspaces: workspaces.map((w) => `${w.org.slug}/${w.name}`).join(', '), control: control.label },
      metrics: {
        'wake.count': woken,
        'wake.p50_ms': woken === workspaces.length ? metric(s.p50) : null,
        'wake.p95_ms': woken === workspaces.length ? metric(s.p95) : null,
        'wake.max_ms': metric(s.max),
        'wake.storm_refused': stormRefused,
        'wake.reconnects_runner_disconnected': reconnects.get('4103 runner_disconnected'),
        'wake.reconnects_starting': reconnects.get('4101 workspace_starting'),
        'wake.capacity_admitted': admitted,
        'wake.capacity_refused': refused,
        // Every one of the expected refusals must have been seen and timed
        'wake.capacity_full.max_ms': refused === plan.capRefuses && refused > 0 ? metric(r.max) : null,
        'wake.capacity_full.p50_ms': metric(r.p50),
      },
      notes: [...problems.notes(), ...reconnects.notes().map((n) => `storm reconnects: ${n}`), ...(woken < workspaces.length ? [`only ${woken} of ${workspaces.length} woke: the wake percentiles are not measured`] : [])],
    }
  },
}
