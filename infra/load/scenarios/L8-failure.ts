/**
 * L8, failure (OPS-08 step 3): L1's API load and L2's browser tabs run while one API instance is killed, then one
 * runner host. API errors are back to normal within 30 s of the API kill and the tabs are connected again within
 * 30 s of it; the tasks on the killed host resume after their runners come back (RUN-08) and no turn is lost. How long
 * the tabs of the killed host took to come back is recorded: a runner replacing a dead one waits for the dead one's
 * volume lease to go stale (RUN-04: 90 s after its last heartbeat), so it is not held to 30 s.
 *
 * - **Load**: L1's request rate over the organisations' lists and the notification preference write, from the load
 *   people; and browser tabs (`driver/tab.ts`, which reopen after a close as the web app does) on the load runners,
 *   one RPC a second each. Tabs are 80% of L2's (16 per runner at beta scale): the workspace owners need their own
 *   connections within PLT-08's 20 a workspace.
 * - **The API kill** (`driver/control.ts`): locally platform-api's process group gets SIGKILL and is started again as
 *   an orchestrator restarts a dead container (the local stack has one instance); in staging one platform-api pod is
 *   deleted without grace. **Recovery** is from the kill to the end of the last failed request; it counts only when
 *   the 10 s after it had no failure. **Reconnect** is the slowest tab's time from its close to its next working
 *   connection.
 * - **The runner host kill**: first every load runner gets a thread working on a turn (the owner asks the project
 *   chat; the scenario's own fake model starts the thread and holds its turn open), then the host goes: locally
 *   `docker kill` of the load runner containers (this machine is their one host), in staging the node of a load
 *   runner. PLT-07 restarts each workspace as a new runner instance, and RUN-08 resumes each thread by itself; a thread
 *   whose turn never reports finished is a lost turn. The tabs' reconnect is timed again.
 *
 * Server side (recorded): the API's latency and requests over the run; the runners the platform counted running.
 */
import { RESUME_TEXT_STARTS } from '../../../packages/shared/src/threads/lifecycle.ts'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeTurn } from '../../../apps/electron/e2e/support/fake-llm-server.ts'
import { defaultChannel } from '../../../apps/platform-api/scripts/gateway-probe.ts'
import { controlFor } from '../driver/control.ts'
import { GatewayRpc } from '../driver/gateway.ts'
import { ensureLoadPeople, ensureRunningWorkspaces, localOrgs, localStack, routeThroughFront, shareWorkspace, signInAll, stopWorkspaces, type LoadWorkspace } from '../driver/local.ts'
import { paced } from '../driver/pace.ts'
import { metric, Samples, Tally } from '../driver/stats.ts'
import { QUERIES, type Window } from '../driver/store.ts'
import { dropsBetween, Tab } from '../driver/tab.ts'
import { trustedCheckout, useLoadModel } from '../driver/workspace.ts'
import { call, type Session } from '../../tests/isolation/helpers/http.ts'
import { L1_WRITE, planL1 } from './L1-api.ts'
import { assignConnections } from './L2-gateway.ts'
import type { Scenario, ScenarioContext, ScenarioRun } from './types.ts'

export function planL8(scale: number) {
  const api = planL1(scale)
  const runners = Math.max(1, Math.round(100 * scale))
  const tabPeople = Math.max(runners, Math.round(200 * scale))
  return { ratePerSecond: api.ratePerSecond, apiPeople: api.people, maxInFlight: api.maxInFlight, runners, tabPeople, tabs: Math.max(tabPeople, Math.round(1600 * scale)), threads: runners }
}

/** A request of the API load: when it started and ended (performance.now()) and whether it failed. */
export interface Request {
  start: number
  end: number
  failed: boolean
}

/**
 * From the kill at `killAt` to the end of the last failed request started after it, or 0 when none failed; null when
 * failures went on into the last `quietMs` before `until` (not recovered).
 */
export function apiRecoveryMs(requests: readonly Request[], killAt: number, until: number, quietMs = 10_000): number | null {
  let last = -1
  for (const r of requests) if (r.failed && r.start >= killAt - 1_000 && r.start < until) last = Math.max(last, r.end)
  if (last < 0) return 0
  if (last > until - quietMs) return null
  return Math.max(0, last - killAt)
}

/** The slowest reconnect of the drops, or null when one did not come back. */
export function slowestReconnect(drops: ReadonlyArray<{ ms: number | null }>): number | null {
  let max = 0
  for (const d of drops) {
    if (d.ms === null) return null
    max = Math.max(max, d.ms)
  }
  return max
}

const RESUMED = Object.values(RESUME_TEXT_STARTS)

interface ThreadModel {
  /** Threads whose first turn is held open (working), by number, with when. */
  working: Map<number, number>
  /** Threads resumed after a stop, by number. */
  resumed: Set<number>
  release(): void
}

/**
 * The scenario's own model: the project chat starts thread `L8TASK_<n>` when the person asks `L8_<n> please`; the
 * thread's first turn is held open (it is running when the host dies); a resumed turn reports finished at once.
 */
async function startThreadModel(): Promise<{ baseUrl: string; state: ThreadModel; close(): Promise<void> }> {
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  const state: ThreadModel = { working: new Map(), resumed: new Set(), release: () => release() }
  const server = await startFakeLlmServer({
    reply: 'NO_REPLY',
    model: 'l8-thread-model',
    autoModeReview: 'allow',
    respond: (body): FakeTurn | undefined => {
      const start = offeredToolName(body, /start_thread$/)
      if (start) {
        if (lastMessageRole(body) !== 'user') return { content: 'Started a thread.' }
        const text = lastUserText(body)
        const at = text.lastIndexOf('<event source="person"')
        const n = /L8_(\d+) please/.exec(at >= 0 ? text.slice(at) : '')?.[1]
        return n ? { toolCalls: [{ name: start, arguments: { title: `Load thread ${n}`, task: `L8TASK_${n}: count the files in the checkout.` } }] } : { content: 'NO_REPLY' }
      }
      const report = offeredToolName(body, /report_to_project$/)
      if (report) {
        if (lastMessageRole(body) !== 'user') return { content: 'Reported.' }
        const n = Number(/L8TASK_(\d+)/.exec(allMessagesText(body))?.[1] ?? Number.NaN)
        if (!Number.isFinite(n)) return undefined
        if (RESUMED.some((words) => lastUserText(body).includes(words))) {
          state.resumed.add(n)
          return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Counted the files.', did: 'Counted the files after the runner came back.' } }] }
        }
        if (!state.working.has(n)) state.working.set(n, performance.now())
        return { content: 'Still counting.', holdUntil: held }
      }
      return undefined
    },
  })
  return { baseUrl: server.baseUrl, state, close: () => server.close() }
}

interface ThreadSide {
  ws: LoadWorkspace
  n: number
  engineId: string
  projectId: string
  owner: Tab
}

async function prepareThreads(ctx: ScenarioContext, workspaces: readonly LoadWorkspace[], web: string, model: { runnerBaseUrl: string; modelId: string }): Promise<ThreadSide[]> {
  const out: ThreadSide[] = []
  for (const [i, ws] of workspaces.entries()) {
    const owner = new Tab({ base: web, orgId: ws.org.id, workspaceId: ws.id, cookie: ws.org.owner.cookie, label: `${ws.org.slug}/${ws.name} owner` })
    await owner.connect()
    const rpc = owner.rpc!
    await useLoadModel(rpc, model.runnerBaseUrl, model.modelId)
    const engine = ((await rpc.invoke('workspaces:get')) as Array<{ id: string }>)[0]
    if (!engine) throw new Error(`${ws.org.slug}/${ws.name}: the runner has no workspace`)
    await rpc.invoke('window:switchWorkspace', engine.id).catch(() => {})
    const checkout = await trustedCheckout(rpc)
    const projects = (await rpc.invoke('projects:get', engine.id)) as Array<{ config: { id: string; workingDirectory?: string } }>
    const project = projects.find((p) => p.config.workingDirectory === checkout)
    if (!project) throw new Error(`${ws.org.slug}/${ws.name}: no project for ${checkout}`)
    await rpc.invoke('threads:setSettings', { exploreOnFirstOpen: false, maxAtOnce: 3, defaultIsolation: 'folder' })
    await rpc.invoke('threads:updateProjectSettings', engine.id, project.config.id, { startPolicy: 'start' })
    out.push({ ws, n: Date.now() % 1_000_000 * 100 + i, engineId: engine.id, projectId: project.config.id, owner })
    ctx.log(`L8: ${ws.org.slug}/${ws.name} ready for its thread`)
  }
  return out
}

/** The outcome of thread `n`'s last report, read through the owner's tab (null while unknown). */
async function threadOutcome(t: ThreadSide): Promise<string | null> {
  if (!t.owner.connected) return null
  try {
    await t.owner.rpc!.invoke('window:switchWorkspace', t.engineId).catch(() => {})
    const state = (await t.owner.rpc!.invoke('threads:getProject', t.engineId, t.projectId)) as { threads: Array<{ task: string; lastReport?: { report: { outcome: string } } }> }
    return state.threads.find((th) => th.task.includes(`L8TASK_${t.n}:`))?.lastReport?.report.outcome ?? null
  } catch {
    return null
  }
}

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs: number, everyMs = 500): Promise<boolean> {
  const deadline = performance.now() + timeoutMs
  while (performance.now() < deadline) {
    if (await check()) return true
    await Bun.sleep(everyMs)
  }
  void what
  return false
}

const num = (v: string | undefined, fallback: number) => (v && Number.isFinite(Number(v)) ? Number(v) : fallback)

export const L8: Scenario = {
  id: 'L8',
  title: 'Failure',
  defaultDurationSeconds: { local: 600, staging: 1800 },
  plan: planL8,
  async run(ctx: ScenarioContext): Promise<ScenarioRun> {
    if (ctx.env !== 'local') throw new Error('L8 in staging needs the load people and OPS-11\'s hosts (#580 A); its control is driver/control.ts KubectlControl')
    const plan = planL8(ctx.scale)
    const stack = localStack()
    const control = controlFor(ctx.env)
    const limits = { perUser: num(stack.env.GATEWAY_MAX_CONNECTIONS_PER_USER, 10), perWorkspace: num(stack.env.GATEWAY_MAX_CONNECTIONS_PER_WORKSPACE, 20), perOrgRunning: num(stack.env.PLATFORM_DEFAULT_MAX_RUNNING, 3) }
    const assignment = assignConnections({ runners: plan.runners, people: plan.tabPeople, connections: plan.tabs, organisations: 1, rpcPerSecondEach: 1 }, limits)
    const emails = await ensureLoadPeople(stack, Math.max(plan.apiPeople, plan.tabPeople), ctx.log)
    const people = await signInAll(stack.target, emails)
    const orgs = await localOrgs(stack.target)
    const workspaces = await ensureRunningWorkspaces(stack.target, orgs, plan.runners, limits.perOrgRunning, ctx.log)
    for (const [w, ws] of workspaces.entries()) await shareWorkspace(stack.target, ws, assignment.filter((a) => a.workspace === w).map((a) => people[a.person]!))
    const model = await startThreadModel()
    const route = await routeThroughFront(stack, model.baseUrl)
    const problems = new Tally()
    const tabs: Tab[] = []
    let threads: ThreadSide[] = []
    const stopLoad = new AbortController()
    try {
      threads = await prepareThreads(ctx, workspaces, stack.target.web, route)

      // The tabs, one RPC a second each
      for (const a of assignment) {
        const ws = workspaces[a.workspace]!
        const who: Session = people[a.person]!
        for (let c = 0; c < a.connections; c++) {
          const tab = new Tab({ base: stack.target.web, orgId: ws.org.id, workspaceId: ws.id, cookie: who.cookie, label: `${who.email} on ${ws.org.slug}/${ws.name}` })
          try {
            await tab.connect()
            tabs.push(tab)
          } catch (error) {
            problems.add('tab did not connect', error instanceof Error ? error.message : String(error))
          }
          await Bun.sleep(50)
        }
      }
      let rpcCalls = 0
      let rpcFailed = 0
      const rpcLoops = tabs.map(async (tab) => {
        await Bun.sleep(Math.random() * 1000)
        while (!stopLoad.signal.aborted) {
          const rpc = tab.rpc
          if (rpc && !rpc.closed) {
            const channel = defaultChannel(rpc.registered)
            if (channel) {
              rpcCalls++
              await rpc.invoke(channel).catch(() => void rpcFailed++)
            }
          }
          await Bun.sleep(1000)
        }
      })

      // The API load
      const apiPeople = people.slice(0, plan.apiPeople)
      const routes = orgs.flatMap((o) => [`/api/v1/orgs/${o.id}/workspaces?limit=20`, `/api/v1/orgs/${o.id}/spec-projects?limit=20`, `/api/v1/orgs/${o.id}/members?limit=20`, `/api/v1/orgs/${o.id}/repositories?limit=20`])
      const requests: Request[] = []
      const latency = new Samples()
      const loadStart = new Date()
      const apiLoad = paced({ ratePerSecond: plan.ratePerSecond, durationMs: ctx.durationMs, maxInFlight: plan.maxInFlight, signal: stopLoad.signal }, async (i) => {
        const who = apiPeople[i % apiPeople.length]!
        const start = performance.now()
        let failed = true
        try {
          const a = i % 10 === 9 ? await call(stack.target, who, 'PUT', '/api/v1/me/notification-preferences', L1_WRITE) : await call(stack.target, who, 'GET', routes[i % routes.length]!)
          failed = !(a.status >= 200 && a.status < 300) && a.status !== 429
          if (failed) problems.add(`HTTP ${a.status}`)
        } catch (error) {
          problems.add('no answer', error instanceof Error ? error.message.slice(0, 80) : String(error))
        }
        const end = performance.now()
        if (!failed) latency.add(end - start)
        requests.push({ start, end, failed })
      })
      ctx.log(`L8: ${plan.ratePerSecond} requests/s from ${apiPeople.length} people and ${tabs.length} tabs on ${workspaces.length} runners; warming up 20 s`)
      await Bun.sleep(20_000)

      // 1. One API instance
      const apiKillAt = performance.now()
      await control.killApiInstance(ctx.log)
      await until('tabs back after the API kill', () => tabs.every((t) => t.connected || t.down === null), 150_000)
      // Recovered: 10 s in a row without a failed request
      await until('API errors back to normal', () => !requests.some((r) => r.failed && r.end > performance.now() - 10_000), 120_000)
      const apiPhaseEnd = performance.now()
      const apiRecovery = apiRecoveryMs(requests, apiKillAt, apiPhaseEnd)
      const apiDrops = dropsBetween(tabs, apiKillAt, apiPhaseEnd)
      const apiReconnect = slowestReconnect(apiDrops)
      const apiFailed = requests.filter((r) => r.failed && r.start >= apiKillAt - 1_000).length
      ctx.log(`L8 API kill: errors back to normal ${apiRecovery === null ? 'never' : `${Math.round(apiRecovery)} ms`} after it (${apiFailed} failed requests); ${apiDrops.length} tabs dropped, slowest back ${apiReconnect === null ? 'never' : `${Math.round(apiReconnect)} ms`}`)
      for (const d of apiDrops.filter((x) => x.ms === null || x.ms > 30_000).slice(0, 3)) problems.add('slow reconnect after the API kill', `${d.tab}: ${d.close}, ${d.attempts} attempts, ${d.ms === null ? 'not back' : `${Math.round(d.ms)} ms`}`)

      // 2. One runner host, with a thread turn running on each of its runners
      for (const t of threads) {
        if (!t.owner.connected) await until('owner tab back', () => t.owner.connected, 60_000)
        await t.owner.rpc!.invoke('threads:sendMessage', t.engineId, t.projectId, `L8_${t.n} please`)
      }
      const allWorking = await until('every thread working', () => threads.every((t) => model.state.working.has(t.n)), 180_000)
      if (!allWorking) problems.add('threads not working before the kill', threads.filter((t) => !model.state.working.has(t.n)).map((t) => `${t.ws.org.slug}/${t.ws.name}`).join(', '))
      await Bun.sleep(2_000)
      const hostKillAt = performance.now()
      const killed = await control.killRunnerHost(workspaces.map((w) => w.id), ctx.log)
      const finishedMs = new Samples()
      const finished = new Set<number>()
      await until(
        'threads finished',
        async () => {
          for (const t of threads) {
            if (finished.has(t.n)) continue
            if ((await threadOutcome(t)) === 'finished') {
              finished.add(t.n)
              finishedMs.add(performance.now() - hostKillAt)
            }
          }
          return finished.size === threads.length && tabs.every((t) => t.connected || t.down === null)
        },
        300_000,
        2_000,
      )
      const hostPhaseEnd = performance.now()
      const hostDrops = dropsBetween(tabs, hostKillAt, hostPhaseEnd)
      const hostReconnect = slowestReconnect(hostDrops)
      const lost = threads.filter((t) => !finished.has(t.n))
      for (const t of lost) problems.add('lost turn', `${t.ws.org.slug}/${t.ws.name}: thread L8TASK_${t.n} ${model.state.resumed.has(t.n) ? 'resumed but did not report' : 'was not resumed'}`)
      for (const d of hostDrops.filter((x) => x.ms === null || x.ms > 30_000).slice(0, 3)) problems.add('slow reconnect after the host kill', `${d.tab}: ${d.close}, ${d.attempts} attempts, ${d.ms === null ? 'not back' : `${Math.round(d.ms)} ms`}`)
      ctx.log(`L8 host kill: ${killed.runners} runners killed; ${finished.size} of ${threads.length} threads finished; ${hostDrops.length} tabs dropped, slowest back ${hostReconnect === null ? 'never' : `${Math.round(hostReconnect)} ms`}`)

      stopLoad.abort()
      const pace = await apiLoad
      await Promise.all(rpcLoops)
      const w: Window = { start: loadStart, end: new Date() }
      await ctx.settle()
      await ctx.server.read('failure.api_server_requests', QUERIES.apiRequests(w), w.end)
      await ctx.server.read('failure.runners_running_server_max', QUERIES.runnersRunningMax(w), w.end)
      const s = latency.summary()
      const f = finishedMs.summary()
      return {
        load: { ...plan },
        limits: { ...limits, tabRetryMs: 1000, staleConnectionSeconds: 90 },
        environment: { web: stack.target.web, runners: workspaces.map((x) => `${x.org.slug}/${x.name}`).join(', '), control: control.label, model: 'the scenario\'s thread model (held first turn, resumed turn reports finished)' },
        metrics: {
          'failure.api_recovery_ms': apiRecovery === null ? null : Math.round(apiRecovery),
          'failure.api_failed_requests': apiFailed,
          'failure.reconnect_ms': apiReconnect === null ? null : Math.round(apiReconnect),
          'failure.host_reconnect_ms': hostReconnect === null ? null : Math.round(hostReconnect),
          'failure.api_tabs_dropped': apiDrops.length,
          'failure.host_tabs_dropped': hostDrops.length,
          'failure.lost_turns': allWorking ? lost.length : null,
          'failure.threads': threads.length,
          'failure.threads_resumed': model.state.resumed.size,
          'failure.thread_finished.max_ms': metric(f.max),
          'failure.runners_killed': killed.runners,
          'api.latency.p95_ms': metric(s.p95),
          'api.requests': requests.length,
          'api.rate.achieved_per_s': pace.achievedPerSecond,
          'gateway.rpc_calls': rpcCalls,
          'gateway.rpc_failed': rpcFailed,
        },
        notes: problems.notes(),
      }
    } finally {
      stopLoad.abort()
      model.state.release()
      for (const t of [...tabs, ...threads.map((x) => x.owner)]) await t.stop().catch(() => {})
      await route.remove()
      await model.close()
      if (!process.env.NEXGILE_LOAD_KEEP_RUNNERS) await stopWorkspaces(stack.target, workspaces)
    }
  },
}
