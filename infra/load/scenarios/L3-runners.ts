/**
 * L3, runners (OPS-08 step 3): at beta scale 100 runners, each running a scripted task turn every 30 s.
 *
 * Every load workspace gets an "OpenAI Compatible" connection to the load fake model (`fake-load`: read a file, `git
 * status`, write a file, a short command, then its reply; 2 to 10 s a turn) and one session in its repository
 * checkout, which the owner trusts first as in the web app (RUN-05; an untrusted folder asks before each command).
 * Each runner's turns start on its own phase of the 30 s, through the gateway as the web app sends them
 * (`sessions:sendMessage`):
 *
 * - **Task start**: from sending the message to the session's first event at the client (OPS-04's "task start, runner
 *   running" SLI).
 * - **Lost turns**: turns sent whose reply is not in the session's messages at the end, or that ended in an error.
 * - **Killed for memory**: runner containers Docker reports as killed for memory (local; staging reads OPS-11's host
 *   events in M2). Not measured when Docker cannot say, so the threshold fails rather than passes unseen. Runners not
 *   running at the end are counted apart.
 * - **A real model** (`NEXGILE_LOAD_MODEL=deepseek`, a low rate only): DeepSeek through a local forwarder that holds
 *   `DEEPSEEK_API_KEY` (driver/forwarder.ts); each turn asks for `git status` and a one-sentence answer, and a turn is
 *   lost when no answer follows it in the thread.
 * - **What a runner uses** (recorded, the input of step 5's runners per host and step 6's cost per runner-hour): each
 *   runner container's memory and CPU, sampled with `docker stats` every 10 s locally (driver/containers.ts), and the
 *   runners platform-api counts as running at the most, from OPS-04's store.
 */

/** The usage figures of a run, as result metrics (MiB and cores). */
export function usageMetrics(usage: UsageSummary | null): Record<string, number | null> {
  return {
    'runners.memory.p50_mib': usage?.memoryMiB.p50 ?? null,
    'runners.memory.p95_mib': usage?.memoryMiB.p95 ?? null,
    'runners.memory.max_mib': usage?.memoryMiB.max ?? null,
    'runners.cpu.p50_cores': usage?.cpuCores.p50 ?? null,
    'runners.cpu.p95_cores': usage?.cpuCores.p95 ?? null,
    'runners.cpu.max_cores': usage?.cpuCores.max ?? null,
    'runners.usage_samples': usage?.samples ?? 0,
  }
}
import { spawnSync } from 'node:child_process'
import { sampleRunners, type UsageSummary } from '../driver/containers.ts'
import { GatewayRpc } from '../driver/gateway.ts'
import { answeredTurns, startDeepSeekModel } from '../driver/forwarder.ts'
import { ensureRunningWorkspaces, localOrgs, localStack, startLocalModel, stopWorkspaces } from '../driver/local.ts'
import { trustedCheckout, useLoadModel } from '../driver/workspace.ts'
import { metric, Samples, Tally } from '../driver/stats.ts'
import { QUERIES } from '../driver/store.ts'
import { loadScripts } from '../fake-llm/model.ts'
import { callOk } from '../../tests/isolation/helpers/http.ts'
import type { Scenario, ScenarioContext, ScenarioRun } from './types.ts'

export const TURN_EVERY_MS = 30_000

export function planL3(scale: number) {
  return { runners: Math.max(1, Math.round(100 * scale)), turnEverySeconds: TURN_EVERY_MS / 1000 }
}

const num = (v: string | undefined, fallback: number) => (v && Number.isFinite(Number(v)) ? Number(v) : fallback)

/** The text of a session message, whatever shape the runner gives it. */
export function messageText(m: unknown): string {
  const x = m as { content?: unknown; text?: unknown }
  if (typeof x?.content === 'string') return x.content
  if (typeof x?.text === 'string') return x.text
  if (Array.isArray(x?.content)) return x.content.map((p) => (typeof p === 'string' ? p : ((p as { text?: string })?.text ?? ''))).join('')
  return ''
}

/**
 * How many of `workspaceIds`' runner containers Docker reports as killed for memory (`State.OOMKilled`; the Docker
 * provider labels each container `nexgile.workspace=<id>`, PLT-07); null when Docker cannot say.
 */
export function oomKilledContainers(workspaceIds: readonly string[]): number | null {
  let killed = 0
  for (const id of workspaceIds) {
    const ps = spawnSync('docker', ['ps', '-aq', '--filter', `label=nexgile.workspace=${id}`], { encoding: 'utf8', timeout: 15_000 })
    if (ps.status !== 0) return null
    const containers = ps.stdout.split('\n').filter(Boolean)
    if (containers.length === 0) continue
    const inspect = spawnSync('docker', ['inspect', '--format', '{{.State.OOMKilled}}', ...containers], { encoding: 'utf8', timeout: 15_000 })
    if (inspect.status !== 0) return null
    killed += inspect.stdout.split('\n').filter((l) => l.trim() === 'true').length
  }
  return killed
}

interface Runner {
  name: string
  rpc: GatewayRpc
  sessionId: string
  sent: number
  completed: number
  failed: number
  /** When the running turn was sent; null between turns. */
  busySince: number | null
  /** Sends turn `k`. */
  send(k: number): Promise<void>
}

export const L3: Scenario = {
  id: 'L3',
  title: 'Runners with scripted turns',
  defaultDurationSeconds: { local: 300, staging: 3600 },
  plan: planL3,
  async run(ctx: ScenarioContext): Promise<ScenarioRun> {
    if (ctx.env !== 'local') throw new Error('L3 in staging arrives with OPS-08 M2')
    const plan = planL3(ctx.scale)
    const stack = localStack()
    const perOrgRunning = num(stack.env.PLATFORM_DEFAULT_MAX_RUNNING, 3)
    const orgs = await localOrgs(stack.target)
    const workspaces = await ensureRunningWorkspaces(stack.target, orgs, plan.runners, perOrgRunning, ctx.log)
    // NEXGILE_LOAD_MODEL=deepseek: the low-rate run with a real provider (driver/forwarder.ts)
    const real = process.env.NEXGILE_LOAD_MODEL === 'deepseek' ? await startDeepSeekModel(stack) : null
    const fake = real ? null : await startLocalModel(stack, [2, 10])
    const model = { modelId: (real ?? fake)!.modelId, runnerBaseUrl: (real ?? fake)!.runnerBaseUrl, close: () => (real ?? fake)!.close() }
    const reply = loadScripts().get('load')!.turns[0]!.reply
    const startLatency = new Samples()
    const turnTime = new Samples()
    const problems = new Tally()
    const runners: Runner[] = []
    let toolCalls = 0
    let toolErrors = 0
    try {
      for (const ws of workspaces) {
        const rpc = await GatewayRpc.open({ base: stack.target.web, orgId: ws.org.id, workspaceId: ws.id, cookie: ws.org.owner.cookie, timeoutMs: 60_000, onUnexpectedClose: () => problems.add('unexpected close', `${ws.org.slug}/${ws.name}`) })
        await useLoadModel(rpc, model.runnerBaseUrl, model.modelId)
        const engine = ((await rpc.invoke('workspaces:get')) as Array<{ id: string }>)[0]
        if (!engine) throw new Error(`${ws.org.slug}/${ws.name}: the runner has no workspace`)
        await rpc.invoke('window:switchWorkspace', engine.id).catch(() => {})
        // The session works in the repository checkout, trusted as its owner trusts it in the web app (RUN-05)
        const checkout = await trustedCheckout(rpc)
        const session = (await rpc.invoke('sessions:create', engine.id, { permissionMode: 'allow-all', unattended: true, workingDirectory: checkout })) as { id: string }
        let sentAt = 0
        let first = true
        const runner: Runner = {
          name: `${ws.org.slug}/${ws.name}`,
          rpc,
          sessionId: session.id,
          sent: 0,
          completed: 0,
          failed: 0,
          busySince: null,
          send: async (k) => {
            sentAt = performance.now()
            first = true
            runner.busySince = sentAt
            runner.sent++
            await rpc.invoke('sessions:sendMessage', runner.sessionId, real ? `Load turn ${k} on ${runner.name}: run git status in the repository and say in one sentence what it shows.` : `Load turn ${k} on ${runner.name}: run the load script.`)
          },
        }
        rpc.on('session:event', (event: unknown) => {
          const ev = event as { type?: string; sessionId?: string }
          if (ev?.sessionId !== runner.sessionId || runner.busySince === null) return
          if (first) {
            startLatency.add(performance.now() - sentAt)
            first = false
          }
          if (ev.type === 'tool_result') {
            toolCalls++
            if ((event as { isError?: boolean }).isError) {
              toolErrors++
              problems.add('tool error', `${runner.name}: ${JSON.stringify((event as { result?: unknown }).result ?? '').slice(0, 140)}`)
            }
          } else if (ev.type === 'complete') {
            turnTime.add(performance.now() - sentAt)
            runner.completed++
            runner.busySince = null
          } else if (ev.type === 'error' || ev.type === 'typed_error' || ev.type === 'interrupted') {
            runner.failed++
            runner.busySince = null
            problems.add(`turn ${ev.type}`, `${runner.name}: ${JSON.stringify(event).slice(0, 160)}`)
          }
        })
        runners.push(runner)
      }
      ctx.log(`L3: ${runners.length} runners, a turn every ${plan.turnEverySeconds} s each, for ${ctx.durationMs / 1000} s (model ${model.modelId} -> ${real ? real.label : 'the load fake model'})`)

      const windowStart = new Date()
      const usage = sampleRunners(workspaces.map((w) => w.id))
      const end = performance.now() + ctx.durationMs
      await Promise.all(
        runners.map(async (runner, i) => {
          let k = 0
          for (let next = performance.now() + (i * TURN_EVERY_MS) / runners.length; next < end; next += TURN_EVERY_MS) {
            const wait = next - performance.now()
            if (wait > 0) await Bun.sleep(wait)
            if (runner.busySince !== null) {
              problems.add('turn still running at the next tick', runner.name)
              continue
            }
            try {
              await runner.send(++k)
            } catch (error) {
              runner.failed++
              runner.busySince = null
              problems.add('send failed', `${runner.name}: ${error instanceof Error ? error.message : String(error)}`)
            }
          }
        }),
      )
      // The last turns finish
      const deadline = performance.now() + 60_000
      while (runners.some((r) => r.busySince !== null) && performance.now() < deadline) await Bun.sleep(250)
      const used = await usage.stop()
      const window = { start: windowStart, end: new Date() }

      // Every turn that completed has its reply in the thread
      let found = 0
      for (const runner of runners) {
        const messages = (await runner.rpc.invoke('sessions:getMessages', runner.sessionId)) as { messages?: unknown[] } | unknown[] | null
        const list = Array.isArray(messages) ? messages : (messages?.messages ?? [])
        // the fake model's fixed reply; a real model's words vary, so each turn needs an answer after it
        const replies = real ? answeredTurns(list as Array<{ role?: string; content?: unknown }>, 'Load turn ').answered : list.filter((m) => messageText(m).includes(reply)).length
        found += Math.min(replies, runner.sent)
        if (replies < runner.sent) problems.add('turns missing from the thread', `${runner.name}: ${runner.sent} sent, ${replies} replies`)
      }
      const sent = runners.reduce((n, r) => n + r.sent, 0)
      let notRunning = 0
      for (const ws of workspaces) {
        const { workspace } = await callOk<{ workspace: { state: string } }>(stack.target, ws.org.owner, 'GET', `/api/v1/orgs/${ws.org.id}/workspaces/${ws.id}`)
        if (workspace.state !== 'running') {
          notRunning++
          problems.add('runner not running at the end', `${ws.org.slug}/${ws.name}: ${workspace.state}`)
        }
      }
      const oom = oomKilledContainers(workspaces.map((w) => w.id))
      const s = startLatency.summary()
      const t = turnTime.summary()
      await ctx.settle()
      await ctx.server.read('runners.running.server_max', QUERIES.runnersRunningMax(window), window.end)
      await ctx.server.read('runners.task_start.server_p95_ms', `histogram_quantile(0.95, sum by (le) (increase(gateway_task_start_seconds_bucket{job="nexgile-platform-api"}[${Math.max(60, Math.round((window.end.getTime() - window.start.getTime()) / 1000))}s])))`, window.end, (v) => v * 1000)
      return {
        load: { ...plan, durationSeconds: ctx.durationMs / 1000 },
        limits: { perOrgRunning, runningCap: num(stack.env.PLATFORM_MAX_RUNNING_RUNNERS, 10), maxTurnMinutes: num(stack.env.RUNNER_MAX_TURN_MINUTES, 240) },
        environment: { web: stack.target.web, runners: runners.map((r) => r.name).join(', '), model: real ? real.label : 'fake-load (2-10 s a turn)' },
        metrics: {
          'runners.count': runners.length,
          'runners.turns': sent,
          'runners.turns_completed': runners.reduce((n, r) => n + r.completed, 0),
          'runners.task_start.p50_ms': metric(s.p50),
          'runners.task_start.p95_ms': metric(s.p95),
          'runners.turn.p95_ms': metric(t.p95),
          'runners.lost_turns': sent - found + runners.reduce((n, r) => n + r.failed, 0),
          'runners.killed_for_memory': oom,
          'runners.not_running_at_end': notRunning,
          'runners.per_host': runners.length,
          // Recorded, not a threshold: a scripted command that fails is still a turn, but a run where they all fail
          // does not load the runners as real work does
          'runners.tool_calls': toolCalls,
          'runners.tool_errors': toolErrors,
          ...(fake ? { 'model.answers': fake.model.served.length } : {}),
          ...(real ? { 'model.calls': [...real.calls.values()].reduce((a, b) => a + b, 0), 'model.calls_failed': [...real.calls].filter(([status]) => status !== 200).reduce((a, [, n]) => a + n, 0) } : {}),
          ...usageMetrics(used),
        },
        notes: [...problems.notes(), ...(oom === null ? ['Docker could not say whether a runner container was killed for memory'] : [])],
      }
    } finally {
      for (const r of runners) {
        await r.rpc.invoke('sessions:delete', r.sessionId).catch(() => {})
        await r.rpc.close()
      }
      await model.close()
      if (!process.env.NEXGILE_LOAD_KEEP_RUNNERS) await stopWorkspaces(stack.target, workspaces)
    }
  },
}
