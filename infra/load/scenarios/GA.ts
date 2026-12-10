/**
 * GA (OPS-08 step 3): five times L1, L2, L3 and L6 together, with 50 editors per document: 1,000 requests/s, 10,000
 * WebSockets, 500 runners and 10,625 editors for 60 minutes, held to OPS-04's GA targets (`budgets.json`: API p95
 * 300 ms and p99 1 s, round trip p95 50 ms, task start p95 3 s, edit propagation p95 300 ms).
 *
 * `--scale` is a share of the GA load: `--scale 0.2` is the beta load of each scenario, all at once (the run the issue
 * asks for before GA); the full GA run is OPS-10's. Each part is the scenario's own run at five times the scale (L1, L2
 * and L3) or the co-editing run with documents of 50 editors, started together on the same stack. The load runners are
 * made running once for L2 and L3 and kept until every part is done, so one part ending does not stop another's
 * runners. Metrics keep their scenario's names (they do not overlap); notes and the planned load name their part.
 */
import { ensureRunningWorkspaces, localOrgs, localStack, stopWorkspaces } from '../driver/local.ts'
import { L1, planL1 } from './L1-api.ts'
import { L2, planL2 } from './L2-gateway.ts'
import { L3, planL3 } from './L3-runners.ts'
import { coediting, planL6 } from './L6-coediting.ts'
import type { Scenario, ScenarioContext, ScenarioRun } from './types.ts'

/** GA is five times the beta load. */
export const GA_FACTOR = 5
export const GA_EDITORS_PER_DOCUMENT = 50

export function planGA(scale: number) {
  const beta = GA_FACTOR * scale
  const editors = Math.max(GA_EDITORS_PER_DOCUMENT, Math.round(planL6(1).editors * GA_FACTOR * scale))
  return {
    betaScale: beta,
    ratePerSecond: planL1(beta).ratePerSecond,
    connections: planL2(beta).connections,
    runners: Math.max(planL2(beta).runners, planL3(beta).runners),
    documents: Math.max(1, Math.round(editors / GA_EDITORS_PER_DOCUMENT)),
    editorsPerDocument: GA_EDITORS_PER_DOCUMENT,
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
    const keep = process.env.NEXGILE_LOAD_KEEP_RUNNERS
    process.env.NEXGILE_LOAD_KEEP_RUNNERS = '1'
    ctx.log(`GA at ${ctx.scale} (each beta scenario at ${plan.betaScale}): ${plan.ratePerSecond} requests/s, ${plan.connections} WebSockets, ${plan.runners} runners, ${plan.documents} documents of ${plan.editorsPerDocument} editors, together for ${Math.round(ctx.durationMs / 1000)} s`)
    try {
      const sub = (name: string): ScenarioContext => ({ ...ctx, scale: plan.betaScale, log: (line) => ctx.log(`[${name}] ${line}`) })
      const parts = await Promise.allSettled([
        L1.run(sub('L1')).then((run) => ({ name: 'L1', run })),
        L2.run(sub('L2')).then((run) => ({ name: 'L2', run })),
        L3.run(sub('L3')).then((run) => ({ name: 'L3', run })),
        coediting(
          { ...ctx, log: (line) => ctx.log(`[L6] ${line}`) },
          Array.from({ length: plan.documents }, () => plan.editorsPerDocument),
          { documents: plan.documents, editorsPerDocument: plan.editorsPerDocument },
        ).then((run) => ({ name: 'L6', run })),
      ])
      const failed = parts.flatMap((p, i) => (p.status === 'rejected' ? [`${['L1', 'L2', 'L3', 'L6'][i]}: ${p.reason instanceof Error ? p.reason.message : String(p.reason)}`] : []))
      if (failed.length) throw new Error(`GA parts failed: ${failed.join('; ')}`)
      const merged = mergeParts(parts.map((p) => (p as PromiseFulfilledResult<{ name: string; run: ScenarioRun }>).value))
      return { ...merged, load: { ...plan, ...merged.load }, limits: { ...merged.limits, gaFactor: GA_FACTOR } }
    } finally {
      if (keep === undefined) delete process.env.NEXGILE_LOAD_KEEP_RUNNERS
      else process.env.NEXGILE_LOAD_KEEP_RUNNERS = keep
      if (!keep) await stopWorkspaces(stack.target, workspaces)
    }
  },
}
