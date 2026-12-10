/**
 * GA (OPS-08 step 3): five times L1, L2, L3 and L6 together, with 50 editors per document: 1,000 requests/s, 10,000
 * WebSockets, 500 runners and 10,625 editors for 60 minutes, held to OPS-04's GA targets (`budgets.json`: API p95
 * 300 ms and p99 1 s, round trip p95 50 ms, task start p95 3 s, edit propagation p95 300 ms).
 *
 * `--scale` is a share of the GA load: `--scale 0.2` is the beta load of each scenario, all at once (the run the issue
 * asks for before GA); the full GA run is OPS-10's. Each part is the scenario's own run at five times the scale (L1, L2
 * and L3) or the co-editing run with documents of 50 editors, started together on the same stack. The load runners are
 * made running once for L2 and L3 and kept until every part is done, so one part ending does not stop another's
 * runners. L3 drives each runner over a gateway connection of its own, so L2 opens one fewer to each runner than its
 * own plan (PLT-08 allows 20 a workspace): at GA, 9,500 of L2's and 500 of L3's make the 10,000 WebSockets.
 *
 * Each part runs in a process of its own (driver/part.ts), as staging's parts run on load generators of their own,
 * and the co-editing documents are spread over several processes (`coeditProcesses`): a document of 50 editors costs
 * the driver about 0.3 cores, since each edit reaches 49 other clients. Metrics keep their scenario's names (they do
 * not overlap); notes and the planned load name their part, and the co-editing processes' propagation percentiles are
 * taken over all their edits together.
 */
import { cpus } from 'node:os'
import { peopleFor, ensureCoeditTarget } from '../driver/coediting.ts'
import { ensureLoadPeople, ensureRunningWorkspaces, localOrgs, localStack, signInAll, stopWorkspaces } from '../driver/local.ts'
import { runPart, type PartSpec } from '../driver/part.ts'
import { metric, Samples } from '../driver/stats.ts'
import { planL1 } from './L1-api.ts'
import { planL2 } from './L2-gateway.ts'
import { planL3 } from './L3-runners.ts'
import { LOAD_PEOPLE, planL6, SOCKETS_PER_PERSON, type CoeditShare } from './L6-coediting.ts'
import type { Scenario, ScenarioContext, ScenarioRun } from './types.ts'

/** GA is five times the beta load. */
export const GA_FACTOR = 5
export const GA_EDITORS_PER_DOCUMENT = 50

export function planGA(scale: number) {
  const beta = GA_FACTOR * scale
  const editors = Math.max(GA_EDITORS_PER_DOCUMENT, Math.round(planL6(1).editors * GA_FACTOR * scale))
  const runners = Math.max(planL2(beta).runners, planL3(beta).runners)
  return {
    betaScale: beta,
    ratePerSecond: planL1(beta).ratePerSecond,
    connections: planL2(beta).connections,
    // L3's sessions are connections through the gateway to the same runners
    l2Connections: planL2(beta).connections - planL3(beta).runners,
    runners,
    documents: Math.max(1, Math.round(editors / GA_EDITORS_PER_DOCUMENT)),
    editorsPerDocument: GA_EDITORS_PER_DOCUMENT,
  }
}

/**
 * How many processes share the co-editing documents: `NEXGILE_LOAD_COEDIT_PROCESSES` when set, otherwise one a
 * document up to the machine's CPUs less two (the other parts and the stack need some).
 */
export function coeditProcesses(documents: number, env: Record<string, string | undefined> = process.env, cpuCount = cpus().length): number {
  const set = Number(env.NEXGILE_LOAD_COEDIT_PROCESSES)
  const wanted = Number.isInteger(set) && set > 0 ? set : Math.max(1, cpuCount - 2)
  return Math.max(1, Math.min(documents, wanted))
}

/** The documents split into `processes` shares in order, each with its first document and editor. */
export function coeditShares(perDoc: readonly number[], processes: number, people: number): Array<{ perDoc: number[]; share: CoeditShare }> {
  const out: Array<{ perDoc: number[]; share: CoeditShare }> = []
  let firstDocument = 0
  let firstEditor = 0
  for (let i = 0; i < processes; i++) {
    const count = Math.floor(perDoc.length / processes) + (i < perDoc.length % processes ? 1 : 0)
    if (count === 0) continue
    const mine = perDoc.slice(firstDocument, firstDocument + count)
    out.push({ perDoc: mine, share: { firstDocument, firstEditor, people } })
    firstDocument += count
    firstEditor += mine.reduce((a, b) => a + b, 0)
  }
  return out
}

/** Counts that add up over the co-editing processes; every other metric is the largest of theirs. */
const COEDIT_SUMS = new Set([
  'coediting.documents',
  'coediting.editors',
  'coediting.edits_sent',
  'coediting.edits_propagated',
  'coediting.edits_lost',
  'coediting.edit_line_missing',
  'coediting.achieved_edits_per_second',
  'coediting.skipped_starts',
  'coediting.socket_closes',
  'coediting.diverged_clients',
  'coediting.stored_differs',
])

/** The co-editing processes' runs as one: counts added, percentiles over every process's edits, the rest the largest. */
export function mergeCoediting(runs: readonly ScenarioRun[]): ScenarioRun {
  if (runs.length === 1) return runs[0]!
  const metrics: Record<string, number | null> = {}
  for (const name of new Set(runs.flatMap((r) => Object.keys(r.metrics)))) {
    const values = runs.map((r) => r.metrics[name]).filter((v): v is number => typeof v === 'number')
    metrics[name] = values.length === 0 ? null : COEDIT_SUMS.has(name) ? Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100 : Math.max(...values)
  }
  const propagation = new Samples()
  for (const r of runs) for (const v of r.samples?.['coediting.propagation'] ?? []) propagation.add(v)
  const p = propagation.summary()
  const measured = metrics['coediting.edits_lost'] === 0
  metrics['coediting.propagation.p50_ms'] = measured ? metric(p.p50) : null
  metrics['coediting.propagation.p95_ms'] = measured ? metric(p.p95) : null
  metrics['coediting.propagation.p99_ms'] = measured ? metric(p.p99) : null
  metrics['coediting.propagation.max_ms'] = metric(p.max)
  const notCollected = Object.assign({}, ...runs.map((r) => r.notCollected ?? {})) as Record<string, string>
  return {
    load: runs[0]!.load,
    limits: runs[0]!.limits,
    environment: { ...runs[0]!.environment, processes: runs.length },
    metrics,
    ...(Object.keys(notCollected).length ? { notCollected } : {}),
    notes: runs.flatMap((r, i) => r.notes.map((n) => `process ${i + 1}: ${n}`)),
    samples: { 'coediting.propagation': propagation.values },
  }
}

/** One result from the parts' results: metrics merged (no name is in two parts), the rest by part. */
export function mergeParts(parts: ReadonlyArray<{ name: string; run: ScenarioRun }>): Omit<ScenarioRun, 'load'> & { load: Record<string, number> } {
  const metrics: Record<string, number | null> = {}
  const notCollected: Record<string, string> = {}
  const load: Record<string, number> = {}
  const limits: Record<string, number | string | null> = {}
  const environment: Record<string, unknown> = {}
  const notes: string[] = []
  for (const { name, run } of parts) {
    for (const [k, v] of Object.entries(run.metrics)) {
      if (k in metrics && metrics[k] !== v) notes.push(`${name}: ${k} also measured by an earlier part (${metrics[k]}); kept ${v}`)
      metrics[k] = v
    }
    for (const [k, v] of Object.entries(run.notCollected ?? {})) notCollected[k] = v
    for (const [k, v] of Object.entries(run.load)) load[`${name}.${k}`] = v
    for (const [k, v] of Object.entries(run.limits)) limits[`${name}.${k}`] = v
    environment[name] = run.environment
    for (const n of run.notes) notes.push(`${name}: ${n}`)
  }
  return { metrics, notCollected, load, limits, environment, notes }
}

export const GA: Scenario = {
  id: 'GA',
  title: 'GA',
  defaultDurationSeconds: { local: 120, staging: 3600 },
  plan: planGA,
  async run(ctx: ScenarioContext): Promise<ScenarioRun> {
    if (ctx.env !== 'local') throw new Error('GA in staging needs the load people on the account server and the load generators (#580 A); the full GA run is an OPS-10 criterion')
    const plan = planGA(ctx.scale)
    const stack = localStack()
    const orgs = await localOrgs(stack.target)
    const perOrgRunning = Number(stack.env.PLATFORM_DEFAULT_MAX_RUNNING || 3)
    // the runners L2 and L3 share, made once and kept until every part is done
    const workspaces = await ensureRunningWorkspaces(stack.target, orgs, plan.runners, perOrgRunning, ctx.log)
    // the co-editing people and project, made once before its processes start
    const perDoc = Array.from({ length: plan.documents }, () => plan.editorsPerDocument)
    const people = peopleFor(perDoc, SOCKETS_PER_PERSON, LOAD_PEOPLE)
    const sessions = await signInAll(stack.target, await ensureLoadPeople(stack, people, ctx.log))
    for (const org of orgs) await ensureCoeditTarget(stack.target, org, sessions, 0, '')
    const shares = coeditShares(perDoc, coeditProcesses(plan.documents), people)
    const keep = process.env.NEXGILE_LOAD_KEEP_RUNNERS
    process.env.NEXGILE_LOAD_KEEP_RUNNERS = '1'
    ctx.log(`GA at ${ctx.scale} (each beta scenario at ${plan.betaScale}): ${plan.ratePerSecond} requests/s, ${plan.connections} WebSockets (${plan.l2Connections} from L2, ${plan.connections - plan.l2Connections} L3 sessions), ${plan.runners} runners, ${plan.documents} documents of ${plan.editorsPerDocument} editors, together for ${Math.round(ctx.durationMs / 1000)} s, in ${3 + shares.length} processes`)
    try {
      const sub = (name: string): ScenarioContext => ({ ...ctx, scale: plan.betaScale, log: (line) => ctx.log(`[${name}] ${line}`) })
      const part = (name: string, spec: PartSpec) => runPart(name, spec, sub(name)).then((run) => ({ name, run }))
      const durationMs = ctx.durationMs
      const coeditPlan = { documents: plan.documents, editorsPerDocument: plan.editorsPerDocument }
      const names = ['L1', 'L2', 'L3', ...shares.map((_, i) => (shares.length > 1 ? `L6.${i + 1}` : 'L6'))]
      const parts = await Promise.allSettled([
        part('L1', { kind: 'L1', scale: plan.betaScale, durationMs }),
        part('L2', { kind: 'L2', scale: plan.betaScale, durationMs, plan: { ...planL2(plan.betaScale), connections: plan.l2Connections } }),
        part('L3', { kind: 'L3', scale: plan.betaScale, durationMs }),
        ...shares.map((s, i) => part(names[3 + i]!, { kind: 'coediting', durationMs, perDoc: s.perDoc, plan: coeditPlan, share: s.share })),
      ])
      const failed = parts.flatMap((p, i) => (p.status === 'rejected' ? [`${names[i]}: ${p.reason instanceof Error ? p.reason.message : String(p.reason)}`] : []))
      if (failed.length) throw new Error(`GA parts failed: ${failed.join('; ')}`)
      const done = parts.map((p) => (p as PromiseFulfilledResult<{ name: string; run: ScenarioRun }>).value)
      const coedit = mergeCoediting(done.slice(3).map((d) => d.run))
      const merged = mergeParts([...done.slice(0, 3), { name: 'L6', run: coedit }])
      return { ...merged, load: { ...plan, coeditProcesses: shares.length, ...merged.load }, limits: { ...merged.limits, gaFactor: GA_FACTOR } }
    } finally {
      if (keep === undefined) delete process.env.NEXGILE_LOAD_KEEP_RUNNERS
      else process.env.NEXGILE_LOAD_KEEP_RUNNERS = keep
      if (!keep) await stopWorkspaces(stack.target, workspaces)
    }
  },
}
