/**
 * L1, the API (OPS-08 step 3): 200 requests a second at beta scale, 70 percent list reads, 20 percent detail reads and
 * 10 percent writes, paced open-loop (driver/pace.ts) and spread over the load people, so the per-person route limits
 * (PLT-01) are not what is measured; the share of 429 answers says whether they were.
 *
 * - Lists: the organisation's spec projects, workspaces, members and repositories.
 * - Details: the organisation, a spec project and a spec.
 * - Writes: one of the person's notification preferences set to its default (`PUT /api/v1/me/notification-preferences`,
 *   `member.joined` in the app on, PLT-12's catalogue default): a write through the whole write path (session, Origin
 *   and CSRF checks, a transaction) that changes nothing the person would notice, the same on every run.
 *
 * Latency is each request's round trip seen by the driver; errors are answers other than 2xx and 429, and requests
 * with no answer. The API's CPU, its own latency and memory and the database's connections come from OPS-04's store
 * (driver/store.ts: the local `otel` profile's Prometheus, or staging's).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { call, callOk, type Session } from '../../tests/isolation/helpers/http.ts'
import { ensureLoadPeople, localOrgs, localStack, signInAll } from '../driver/local.ts'
import { paced, pickWeighted } from '../driver/pace.ts'
import { metric, Samples, Tally } from '../driver/stats.ts'
import { apiVcpus, QUERIES, type ServerMetrics, type Window } from '../driver/store.ts'
import { LOAD_DIR } from '../result.ts'
import type { Scenario, ScenarioContext, ScenarioRun } from './types.ts'

export const L1_MIX = { list: 70, detail: 20, write: 10 } as const

/** The write: a preference set to the value it has by default (`member.joined`'s defaults are in the app on, email off). */
export const L1_WRITE = { items: [{ orgId: null, type: 'member.joined', channel: 'in_app', enabled: true }] } as const

/** The staging environment's sizes (OPS-02), for the vCPUs of an API instance. */
export function stagingTfvars(): string | undefined {
  try {
    return readFileSync(join(LOAD_DIR, '..', 'tofu', 'envs', 'staging', 'terraform.tfvars'), 'utf8')
  } catch {
    return undefined
  }
}

/**
 * L1's server side over `w`: the busiest API instance's CPU as a share of its vCPUs (the threshold), and, recorded,
 * the API's own p95, its largest memory, the database's connections at the most and their limit.
 */
export async function readApiServerMetrics(server: ServerMetrics, w: Window, vcpus: number): Promise<void> {
  await server.read('api.cpu.max_ratio', QUERIES.apiCpuCores(w), w.end, (cores) => cores / vcpus)
  await server.read('api.server.p95_ms', QUERIES.apiLatency(w, 0.95), w.end, (s) => s * 1000)
  await server.read('api.memory.max_mib', QUERIES.apiMemoryMax(w), w.end, (b) => b / 2 ** 20)
  await server.read('db.connections.max', QUERIES.dbConnectionsMax(w), w.end)
  await server.read('db.connections.limit', QUERIES.dbConnectionsLimit(), w.end)
}

export function planL1(scale: number) {
  const ratePerSecond = Math.max(1, Math.round(200 * scale * 100) / 100)
  return { ratePerSecond, people: Math.max(5, Math.ceil(ratePerSecond / 2)), maxInFlight: Math.max(50, Math.ceil(ratePerSecond * 5)) }
}

interface Target {
  orgId: string
  lists: string[]
  details: string[]
}

async function targetsOf(who: Session, orgs: Array<{ id: string }>, web: ReturnType<typeof localStack>['target']): Promise<Target[]> {
  const out: Target[] = []
  for (const org of orgs) {
    const base = `/api/v1/orgs/${org.id}`
    const projects = await callOk<{ items: Array<{ id: string }> }>(web, who, 'GET', `${base}/spec-projects?limit=20`)
    const details = [base]
    for (const p of projects.items.slice(0, 5)) {
      details.push(`${base}/spec-projects/${p.id}`)
      const specs = await callOk<{ items: Array<{ id: string }> }>(web, who, 'GET', `${base}/spec-projects/${p.id}/specs?limit=5`)
      for (const s of specs.items.slice(0, 2)) details.push(`${base}/specs/${s.id}`)
    }
    out.push({ orgId: org.id, lists: [`${base}/spec-projects?limit=20`, `${base}/workspaces?limit=20`, `${base}/members?limit=20`, `${base}/repositories?limit=20`], details })
  }
  return out
}

export const L1: Scenario = {
  id: 'L1',
  title: 'API mix',
  defaultDurationSeconds: { local: 120, staging: 1800 },
  plan: planL1,
  async run(ctx: ScenarioContext): Promise<ScenarioRun> {
    if (ctx.env !== 'local') throw new Error('L1 in staging arrives with OPS-08 M2')
    const plan = planL1(ctx.scale)
    const stack = localStack()
    const emails = await ensureLoadPeople(stack, plan.people, ctx.log)
    const people = await signInAll(stack.target, emails)
    const orgs = await localOrgs(stack.target)
    const targets = await targetsOf(people[0]!, orgs, stack.target)
    ctx.log(`L1: ${plan.ratePerSecond} requests/s for ${ctx.durationMs / 1000} s from ${people.length} people over ${targets.length} organisations (${targets.reduce((n, t) => n + t.lists.length + t.details.length, 0)} routes)`)

    const latency = new Samples()
    const kinds = new Tally()
    const problems = new Tally()
    let answered = 0
    let errors = 0
    let limited = 0
    let rng = 0x9e3779b9
    // A fixed sequence (xorshift), so two runs send the same mix in the same order
    const random = () => {
      rng ^= rng << 13
      rng ^= rng >>> 17
      rng ^= rng << 5
      return (rng >>> 0) / 2 ** 32
    }
    const windowStart = new Date()
    const pace = await paced({ ratePerSecond: plan.ratePerSecond, durationMs: ctx.durationMs, maxInFlight: plan.maxInFlight }, async (i) => {
      const who = people[i % people.length]!
      const target = targets[Math.floor(random() * targets.length)]!
      const kind = pickWeighted(L1_MIX, random())
      kinds.add(kind)
      const t0 = performance.now()
      let status = 0
      try {
        if (kind === 'write') status = (await call(stack.target, who, 'PUT', '/api/v1/me/notification-preferences', L1_WRITE)).status
        else {
          const routes = kind === 'list' ? target.lists : target.details
          status = (await call(stack.target, who, 'GET', routes[Math.floor(random() * routes.length)]!)).status
        }
      } catch (error) {
        problems.add('no answer', error instanceof Error ? error.message : String(error))
        errors++
        return
      }
      latency.add(performance.now() - t0)
      answered++
      if (status === 429) limited++
      else if (status < 200 || status >= 300) {
        errors++
        problems.add(`HTTP ${status} (${kind})`)
      }
    })
    const window = { start: windowStart, end: new Date() }
    const sent = answered + problems.get('no answer')
    const s = latency.summary()
    const vcpus = apiVcpus(ctx.env, process.env, stagingTfvars())
    await ctx.settle()
    await readApiServerMetrics(ctx.server, window, vcpus)
    return {
      load: { ...plan, durationSeconds: ctx.durationMs / 1000 },
      limits: { perPersonRouteLimits: 'PLT-01 route rules', edgeLimitPerMinute: null, apiVcpusPerInstance: vcpus },
      environment: { web: stack.target.web, people: people.length, organisations: orgs.map((o) => o.slug).join(', ') },
      metrics: {
        'api.latency.p50_ms': metric(s.p50),
        'api.latency.p95_ms': metric(s.p95),
        'api.latency.p99_ms': metric(s.p99),
        'api.errors.ratio': sent ? errors / sent : null,
        'api.rate_limited.ratio': sent ? limited / sent : null,
        'api.requests': sent,
        'api.rate.achieved_per_s': pace.achievedPerSecond,
        'api.skipped_starts': pace.skipped,
      },
      notes: [`mix sent: ${kinds.notes().join(', ')}`, ...problems.notes()],
    }
  },
}
