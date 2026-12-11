/**
 * L5, soak (OPS-08 step 3): 30% of L1, L2 and L3 together for 24 h at beta scale. After the first hour no service's
 * memory grows more than 10%, no SLO alert fires, and at the end exactly the runners the run holds are running.
 *
 * - **Load**: L1's API mix at 30% of its rate, 30% of L2's browser tabs with one RPC a second each (`driver/tab.ts`,
 *   reopening as the web app does), and 30% of L3's runners with a scripted turn every 30 s each (the load fake model).
 * - **Memory growth**: the first hour is warm-up (a quarter of a shorter run). Each service's memory is averaged over
 *   a window just after the warm-up and over the run's last window (2 minutes each locally, 10 in staging); the growth
 *   is their difference over the first. platform-api's comes from OPS-04's store (`process_resident_memory_bytes`),
 *   each load runner's is the same measure for all its processes (`docker top`, every 15 s): what the processes hold,
 *   not the page cache their file reads leave, which `docker stats` also counts. `soak.memory_growth.max_ratio` is
 *   the largest. Recorded beside it: each runner's growth by `docker stats`, the runner process's own JavaScript heap
 *   (`server:getStatus`), and the steepest runner's trend over the whole run after the warm-up (MiB an hour), which
 *   tells a slow climb from a garbage collector's swing in a short local run.
 * - **SLO alerts**: locally a ruler with OPS-04's own rules on platform-api's metrics (`driver/ruler.ts`); the SLO
 *   alerts (rules with an `slo` label) that were firing at any point after the warm-up count. In staging, `ALERTS` of
 *   OPS-04's ruler (#580).
 * - **Runner leaks**: the load runners running at the end less those the run started; after the run stops them, how
 *   many still run 2 minutes later is recorded too.
 */
import { processRssOnce, runnerContainers, statsOnce } from '../driver/containers.ts'
import { GatewayRpc } from '../driver/gateway.ts'
import { ensureLoadPeople, ensureRunningWorkspaces, localOrgs, localStack, shareWorkspace, signInAll, startLocalModel, stopWorkspaces } from '../driver/local.ts'
import { paced } from '../driver/pace.ts'
import { firedSloAlerts, rulerHealth, startLocalRuler, type LocalRuler } from '../driver/ruler.ts'
import { metric, Samples, Tally } from '../driver/stats.ts'
import { API_JOB, maxOf, type Window } from '../driver/store.ts'
import { Tab } from '../driver/tab.ts'
import { trustedCheckout, useLoadModel } from '../driver/workspace.ts'
import { defaultChannel } from '../../../apps/platform-api/scripts/gateway-probe.ts'
import { call, type Session } from '../../tests/isolation/helpers/http.ts'
import { L1_WRITE, planL1 } from './L1-api.ts'
import { assignConnections } from './L2-gateway.ts'
import { TURN_EVERY_MS } from './L3-runners.ts'
import type { Scenario, ScenarioContext, ScenarioRun } from './types.ts'

export const SOAK_SHARE = 0.3

export function planL5(scale: number) {
  const l1 = planL1(scale)
  const ratePerSecond = Math.max(0.5, Math.round(l1.ratePerSecond * SOAK_SHARE * 100) / 100)
  const runners = Math.max(1, Math.round(100 * scale * SOAK_SHARE))
  const tabs = Math.max(runners, Math.round(2000 * scale * SOAK_SHARE))
  // At most 8 tabs a person: room under PLT-08's 10 for a reconnect racing its old row
  const tabPeople = Math.max(runners, Math.round(200 * scale * SOAK_SHARE), Math.ceil(tabs / 8))
  return { ratePerSecond, apiPeople: Math.max(2, Math.ceil(ratePerSecond / 2)), runners, tabPeople, tabs, turnEverySeconds: TURN_EVERY_MS / 1000 }
}

/** The warm-up (the first hour, or a quarter of a shorter run) and the averaging window (2 minutes, 10 at 24 h). */
export function soakWindows(durationMs: number): { warmupMs: number; averageMs: number } {
  const warmupMs = Math.min(3_600_000, Math.round(durationMs / 4))
  return { warmupMs, averageMs: durationMs >= 6 * 3_600_000 ? 600_000 : Math.min(120_000, Math.round(durationMs / 8)) }
}

/** Growth from the average of `samples` in `[from, from + w)` to their average in the last `w` before `end`. */
export function growth(samples: ReadonlyArray<{ at: number; value: number }>, from: number, end: number, w: number): number | null {
  const avg = (a: number, b: number) => {
    const xs = samples.filter((s) => s.at >= a && s.at < b).map((s) => s.value)
    return xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : null
  }
  const first = avg(from, from + w)
  const last = avg(end - w, end + 1)
  if (first === null || last === null || first <= 0) return null
  return (last - first) / first
}

/** The least-squares slope of `samples` from `from` on, in value units an hour; null with fewer than 3 samples. */
export function slopePerHour(samples: ReadonlyArray<{ at: number; value: number }>, from: number): number | null {
  const xs = samples.filter((s) => s.at >= from)
  if (xs.length < 3) return null
  const mx = xs.reduce((n, s) => n + s.at, 0) / xs.length
  const my = xs.reduce((n, s) => n + s.value, 0) / xs.length
  let num = 0
  let den = 0
  for (const s of xs) {
    num += (s.at - mx) * (s.value - my)
    den += (s.at - mx) ** 2
  }
  return den > 0 ? (num / den) * 3_600_000 : null
}

export const L5: Scenario = {
  id: 'L5',
  title: 'Soak',
  defaultDurationSeconds: { local: 1800, staging: 86_400 },
  plan: planL5,
  async run(ctx: ScenarioContext): Promise<ScenarioRun> {
    if (ctx.env !== 'local') throw new Error('L5 in staging runs 24 h with the load people and OPS-11\'s hosts (#580 A), reading ALERTS from OPS-04\'s ruler')
    const plan = planL5(ctx.scale)
    const { warmupMs, averageMs } = soakWindows(ctx.durationMs)
    const stack = localStack()
    const limits = { perUser: Number(stack.env.GATEWAY_MAX_CONNECTIONS_PER_USER || 10), perWorkspace: Number(stack.env.GATEWAY_MAX_CONNECTIONS_PER_WORKSPACE || 20), perOrgRunning: Number(stack.env.PLATFORM_DEFAULT_MAX_RUNNING || 3) }
    const assignment = assignConnections({ runners: plan.runners, people: plan.tabPeople, connections: plan.tabs, organisations: 1, rpcPerSecondEach: 1 }, limits)
    const emails = await ensureLoadPeople(stack, Math.max(plan.apiPeople, plan.tabPeople), ctx.log)
    const people = await signInAll(stack.target, emails)
    const orgs = await localOrgs(stack.target)
    const workspaces = await ensureRunningWorkspaces(stack.target, orgs, plan.runners, limits.perOrgRunning, ctx.log)
    for (const [w, ws] of workspaces.entries()) await shareWorkspace(stack.target, ws, assignment.filter((a) => a.workspace === w).map((a) => people[a.person]!))
    const problems = new Tally()
    const tabs: Tab[] = []
    const owners: GatewayRpc[] = []
    const stop = new AbortController()
    let ruler: LocalRuler | null = null
    const model = await startLocalModel(stack, [2, 10])
    try {
      ruler = await startLocalRuler(stack.env)
      const runningAtStart = runnerContainers(workspaces.map((w) => w.id)).length

      // L3's part: a session per runner, a turn every 30 s
      let turnsSent = 0
      let turnsDone = 0
      let turnsFailed = 0
      const sessions: Array<{ rpc: GatewayRpc; sessionId: string; name: string; busy: boolean }> = []
      for (const ws of workspaces) {
        const rpc = await GatewayRpc.open({ base: stack.target.web, orgId: ws.org.id, workspaceId: ws.id, cookie: ws.org.owner.cookie, timeoutMs: 60_000, onUnexpectedClose: (c) => problems.add('owner connection closed', `${ws.org.slug}/${ws.name}: ${c.code}`) })
        owners.push(rpc)
        await useLoadModel(rpc, model.runnerBaseUrl, model.modelId)
        const engine = ((await rpc.invoke('workspaces:get')) as Array<{ id: string }>)[0]
        if (!engine) throw new Error(`${ws.org.slug}/${ws.name}: the runner has no workspace`)
        await rpc.invoke('window:switchWorkspace', engine.id).catch(() => {})
        const checkout = await trustedCheckout(rpc)
        const session = (await rpc.invoke('sessions:create', engine.id, { permissionMode: 'allow-all', unattended: true, workingDirectory: checkout })) as { id: string }
        const entry = { rpc, sessionId: session.id, name: `${ws.org.slug}/${ws.name}`, busy: false }
        rpc.on('session:event', (event: unknown) => {
          const ev = event as { type?: string; sessionId?: string }
          if (ev?.sessionId !== entry.sessionId) return
          if (ev.type === 'complete') {
            turnsDone++
            entry.busy = false
          } else if (ev.type === 'error' || ev.type === 'typed_error' || ev.type === 'interrupted') {
            turnsFailed++
            entry.busy = false
            problems.add(`turn ${ev.type}`, entry.name)
          }
        })
        sessions.push(entry)
      }

      // L2's part
      for (const a of assignment) {
        const ws = workspaces[a.workspace]!
        const who: Session = people[a.person]!
        for (let c = 0; c < a.connections; c++) {
          const tab = new Tab({ base: stack.target.web, orgId: ws.org.id, workspaceId: ws.id, cookie: who.cookie, label: `${who.email} on ${ws.org.slug}/${ws.name}` })
          await tab.connect().then(
            () => tabs.push(tab),
            (error) => problems.add('tab did not connect', error instanceof Error ? error.message : String(error)),
          )
          await Bun.sleep(50)
        }
      }
      ctx.log(`L5: ${plan.ratePerSecond} requests/s, ${tabs.length} tabs and ${sessions.length} runners with a turn every ${plan.turnEverySeconds} s, for ${Math.round(ctx.durationMs / 60_000)} min (warm-up ${Math.round(warmupMs / 60_000)} min); ruler ${ruler.url}`)

      const t0 = performance.now()
      const start = new Date()
      const rtt = new Samples()
      let rpcFailed = 0
      const tabLoops = tabs.map(async (tab) => {
        await Bun.sleep(Math.random() * 1000)
        while (!stop.signal.aborted) {
          const rpc = tab.rpc
          const channel = rpc && !rpc.closed ? defaultChannel(rpc.registered) : null
          if (rpc && channel) {
            const c0 = performance.now()
            await rpc.invoke(channel).then(
              () => rtt.add(performance.now() - c0),
              () => void rpcFailed++,
            )
          }
          await Bun.sleep(1000)
        }
      })
      const turnLoops = sessions.map(async (s, i) => {
        await Bun.sleep((i * TURN_EVERY_MS) / sessions.length)
        for (let k = 1; !stop.signal.aborted; k++) {
          if (!s.busy) {
            s.busy = true
            turnsSent++
            await s.rpc.invoke('sessions:sendMessage', s.sessionId, `Soak turn ${k} on ${s.name}: run the load script.`).catch((error) => {
              s.busy = false
              problems.add('turn not sent', error instanceof Error ? error.message : String(error))
            })
          } else problems.add('turn still running at the next one', s.name)
          for (let waited = 0; waited < TURN_EVERY_MS && !stop.signal.aborted; waited += 1000) await Bun.sleep(1000)
        }
      })
      // Runner memory every 15 s: the processes' resident memory, docker stats, the runner process's heap
      const memory = new Map<string, Array<{ at: number; value: number }>>()
      const container = new Map<string, Array<{ at: number; value: number }>>()
      const heap = new Map<string, Array<{ at: number; value: number }>>()
      const push = (m: Map<string, Array<{ at: number; value: number }>>, k: string, value: number) => {
        const list = m.get(k) ?? []
        list.push({ at: performance.now() - t0, value })
        m.set(k, list)
      }
      const sampler = (async () => {
        while (!stop.signal.aborted) {
          const names = runnerContainers(workspaces.map((w) => w.id))
          for (const s of await processRssOnce(names)) push(memory, s.name, s.rssBytes)
          for (const s of await statsOnce(names)) push(container, s.name.slice(0, 12), s.memoryBytes)
          for (const s of sessions) {
            const status = (await s.rpc.invoke('server:getStatus').catch(() => null)) as { memory?: { heapUsed?: number } } | null
            if (typeof status?.memory?.heapUsed === 'number') push(heap, s.name, status.memory.heapUsed)
          }
          for (let waited = 0; waited < 15_000 && !stop.signal.aborted; waited += 1000) await Bun.sleep(1000)
        }
      })()
      // L1's part
      const apiPeople = people.slice(0, plan.apiPeople)
      const routes = orgs.flatMap((o) => [`/api/v1/orgs/${o.id}/workspaces?limit=20`, `/api/v1/orgs/${o.id}/spec-projects?limit=20`, `/api/v1/orgs/${o.id}/members?limit=20`, `/api/v1/orgs/${o.id}/repositories?limit=20`])
      const latency = new Samples()
      let requests = 0
      let failed = 0
      const pace = await paced({ ratePerSecond: plan.ratePerSecond, durationMs: ctx.durationMs, maxInFlight: 50 }, async (i) => {
        const who = apiPeople[i % apiPeople.length]!
        const c0 = performance.now()
        requests++
        try {
          const a = i % 10 === 9 ? await call(stack.target, who, 'PUT', '/api/v1/me/notification-preferences', L1_WRITE) : await call(stack.target, who, 'GET', routes[i % routes.length]!)
          if ((a.status < 200 || a.status >= 300) && a.status !== 429) {
            failed++
            problems.add(`HTTP ${a.status}`)
          } else latency.add(performance.now() - c0)
        } catch (error) {
          failed++
          problems.add('no answer', error instanceof Error ? error.message.slice(0, 80) : String(error))
        }
      })
      const endedAt = performance.now() - t0
      const end = new Date()
      const runningAtEnd = runnerContainers(workspaces.map((w) => w.id)).length
      stop.abort()
      await Promise.all([...tabLoops, ...turnLoops, sampler])

      // Memory growth after the warm-up
      const growths: Record<string, number | null> = {}
      for (const [name, samples] of memory) growths[`runner ${name.slice(0, 12)}`] = growth(samples, warmupMs, endedAt, averageMs)
      const containerGrowths = [...container].map(([name, samples]) => [name, growth(samples, warmupMs, endedAt, averageMs)] as const)
      const heapGrowths = [...heap].map(([name, samples]) => [name, growth(samples, warmupMs, endedAt, averageMs)] as const)
      const slopes = [...memory].map(([name, samples]) => [name.slice(0, 12), slopePerHour(samples, warmupMs)] as const)
      const maxOfKnown = (xs: ReadonlyArray<readonly [string, number | null]>) => {
        const known = xs.map(([, v]) => v).filter((v): v is number => v !== null)
        return known.length ? Math.max(...known) : null
      }
      const ratio = (v: number | null) => (v === null ? null : Math.round(v * 10_000) / 10_000)
      const steepest = maxOfKnown(slopes)
      const avgApi = async (at: Date) => (ctx.server.store ? maxOf(ctx.server.store, `avg_over_time(sum(process_resident_memory_bytes{${API_JOB}})[${Math.round(averageMs / 1000)}s:15s])`, at) : null)
      await ctx.settle()
      const apiFirst = await avgApi(new Date(start.getTime() + warmupMs + averageMs))
      const apiLast = await avgApi(end)
      growths['platform-api'] = apiFirst && apiLast ? (apiLast - apiFirst) / apiFirst : null
      const known = Object.values(growths).filter((g): g is number => g !== null)
      const maxGrowth = known.length === Object.keys(growths).length && known.length > 0 ? Math.max(...known) : null
      const worst = Object.entries(growths).sort((a, b) => (b[1] ?? Infinity) - (a[1] ?? Infinity))[0]

      // SLO alerts after the warm-up
      const after: Window = { start: new Date(start.getTime() + warmupMs), end }
      const fired = await firedSloAlerts(ruler.url, after)
      const health = await rulerHealth(ruler.url)
      for (const e of health.errors.slice(0, 3)) problems.add('rule in error', e)
      for (const a of fired) problems.add('SLO alert fired', a)

      // Leaks: close every connection (a tab's reconnect would wake its workspace again), stop the load runners, and
      // see that they go
      for (const t of tabs) await t.stop().catch(() => {})
      for (const rpc of owners) await rpc.close().catch(() => {})
      await stopWorkspaces(stack.target, workspaces)
      let left = runnerContainers(workspaces.map((w) => w.id)).length
      for (let waited = 0; left > 0 && waited < 120_000; waited += 5_000) {
        await Bun.sleep(5_000)
        left = runnerContainers(workspaces.map((w) => w.id)).length
      }
      const a = latency.summary()
      const r = rtt.summary()
      return {
        load: { ...plan, warmupSeconds: warmupMs / 1000, averageSeconds: averageMs / 1000 },
        limits: { ...limits, share: SOAK_SHARE },
        environment: { web: stack.target.web, runners: workspaces.map((w) => `${w.org.slug}/${w.name}`).join(', '), ruler: `prometheus ${ruler.url} with ${health.rules} rules from infra/observability/alerts, scraping platform-api` },
        metrics: {
          'soak.memory_growth.max_ratio': maxGrowth === null ? null : Math.round(maxGrowth * 10_000) / 10_000,
          'soak.memory_growth.api_ratio': growths['platform-api'] === null ? null : Math.round(growths['platform-api']! * 10_000) / 10_000,
          'soak.memory_growth.container_max_ratio': ratio(maxOfKnown(containerGrowths)),
          'soak.runner_heap_growth.max_ratio': ratio(maxOfKnown(heapGrowths)),
          'soak.runner_rss_trend.max_mib_per_hour': steepest === null ? null : Math.round((steepest / 2 ** 20) * 10) / 10,
          'soak.slo_alerts': fired.length,
          'soak.running_runners_diff': runningAtEnd - runningAtStart,
          'soak.runners_left_after_stop': left,
          'soak.rules_in_error': health.errors.length,
          'api.latency.p95_ms': metric(a.p95),
          'api.errors.ratio': requests ? failed / requests : null,
          'api.requests': requests,
          'api.rate.achieved_per_s': pace.achievedPerSecond,
          'gateway.rpc_rtt.p95_ms': metric(r.p95),
          'gateway.rpc_failed': rpcFailed,
          'gateway.reconnects': tabs.reduce((n, t) => n + t.drops.length, 0),
          'runners.turns': turnsSent,
          'runners.turns_completed': turnsDone,
          'runners.turns_failed': turnsFailed,
        },
        notes: [...problems.notes(), `largest growth: ${worst ? `${worst[0]} ${worst[1] === null ? 'not measured' : `${(worst[1] * 100).toFixed(1)}%`}` : 'none'}`, ...Object.entries(growths).map(([k, v]) => `memory growth ${k}: ${v === null ? 'not measured' : `${(v * 100).toFixed(1)}%`}`), ...containerGrowths.map(([k, v]) => `docker stats growth runner ${k}: ${v === null ? 'not measured' : `${(v * 100).toFixed(1)}%`}`), ...heapGrowths.map(([k, v]) => `heap growth ${k}: ${v === null ? 'not measured' : `${(v * 100).toFixed(1)}%`}`), ...slopes.map(([k, v]) => `resident memory trend runner ${k}: ${v === null ? 'not measured' : `${(v / 2 ** 20).toFixed(1)} MiB an hour`}`)],
      }
    } finally {
      stop.abort()
      for (const t of tabs) await t.stop().catch(() => {})
      for (const rpc of owners) await rpc.close().catch(() => {})
      await model.close()
      await ruler?.close()
      if (!process.env.NEXGILE_LOAD_KEEP_RUNNERS) await stopWorkspaces(stack.target, workspaces).catch(() => {})
    }
  },
}
