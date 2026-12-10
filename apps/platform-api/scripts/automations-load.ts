#!/usr/bin/env bun
/**
 * SAG-04's non-functional target: the scheduler starts 10,000 enabled schedule automations due in the same minute with
 * at most 1 minute of lag at p99 (`started_at` of each run minus its due time). It fills a database made by PLT-02's
 * `createTestDatabase()` with one organisation and one project: 24 webhook automations made through the route (in eight
 * timezones, daily, monthly and weekly crons that all come due in the same minute), then copies of them in the shape
 * the service writes up to `--automations`, each with its `automations.schedule` job at that minute. Then it runs PLT-02's worker (`--workers` workers of `--concurrency`
 * jobs each, as PLATFORM_JOBS_CONCURRENCY sets it) with the real schedule and run jobs until every run has finished
 * or `--minutes` pass. The webhooks go to a counting fake receiver (the guard's resolver and fetch are replaced; no
 * connection leaves the process). The organisation's runs per hour (AUTOMATION_ORG_RUNS_PER_HOUR) is raised to the
 * number of automations, because the target is the scheduler's, not that limit's.
 *
 * Prints p50, p99 and the largest lag, the runs by status, the receiver's count and the machine it ran on; exits 1
 * when the p99 is above `--budget-seconds` (60) or a run did not start. The database is dropped at the end.
 *
 *   TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun apps/platform-api/scripts/automations-load.ts --automations 10000
 */
import { cpus, totalmem } from 'node:os'
import { orgsWorld, twoOrgs } from '../test/helpers/two-orgs.ts'
import { automationActionsOf, type AutomationActionsEnv } from '../src/automations/actions/env.ts'
import { registerAutomationActionJobs } from '../src/automations/actions/index.ts'
import { automationsEnvOf } from '../src/automations/routes.ts'
import { registerAutomationJobs } from '../src/automations/triggers/index.ts'
import { SCHEDULE_JOB, TRIGGER_JOB_ATTEMPTS } from '../src/automations/triggers/queue.ts'
import { JobRegistry } from '../src/jobs/registry.ts'
import { startWorker, type WorkerHandle } from '../src/jobs/worker.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../src/specs/store.ts'

const arg = (name: string, fallback: number): number => {
  const at = process.argv.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  const raw = at < 0 ? undefined : process.argv[at]!.includes('=') ? process.argv[at]!.split('=')[1] : process.argv[at + 1]
  const n = raw === undefined ? fallback : Number(raw)
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a whole number of at least 1`)
  return n
}

const AUTOMATIONS = arg('automations', 10_000)
const WORKERS = arg('workers', 1)
const CONCURRENCY = arg('concurrency', 8)
const MINUTES = arg('minutes', 5)
const BUDGET_SECONDS = arg('budget-seconds', 60)
/** Time for the copies and their jobs to be written before the minute they are due. */
const LEAD_MS = 40_000 + AUTOMATIONS * 2
const HOST = 'receiver.load.test'

const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] as number
const s = (n: number) => `${n.toFixed(2)} s`

/** The timezones of the schedules: the due minute is a different wall-clock time in each. */
const ZONES = ['UTC', 'Europe/London', 'Europe/Berlin', 'Asia/Kolkata', 'Asia/Tokyo', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney']

/** Schedules that are all next due at `due`: in each zone, daily, on that day of the month, and on that weekday. */
function schedulesAt(due: Date): Array<{ cron: string; timezone: string }> {
  return ZONES.flatMap((timezone) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: timezone, minute: 'numeric', hour: 'numeric', day: 'numeric', weekday: 'short', hourCycle: 'h23' })
        .formatToParts(due)
        .map((p) => [p.type, p.value]),
    )
    const time = `${Number(parts.minute)} ${Number(parts.hour)}`
    const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday!)
    return [`${time} * * *`, `${time} ${Number(parts.day)} * *`, `${time} * * ${weekday}`].map((cron) => ({ cron, timezone }))
  })
}

if (!process.env.TEST_DATABASE_URL) {
  console.error('automations-load: set TEST_DATABASE_URL to the local PostgreSQL (docs/cloud/local-stack.md)')
  process.exit(2)
}

const w = await orgsWorld()
const log = createCapturingLogger({ env: 'test', version: 'load', level: 'warn' })
const lifecycle = new Lifecycle()
const workers: WorkerHandle[] = []
let failed = false
try {
  const ctx = await twoOrgs(w, 'aul')
  const orgId = ctx.orgA.id
  const owner = ctx.members.A.owner
  const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => Date.now() }
  const project = await w.t.db.withOrg(orgId, (tx) => createProject(tx, sctx, { userId: owner.userId, source: 'person' }, { name: 'Automations load', key: 'AUL', description: 'SAG-04 scheduler lag', visibility: 'private' }), { userId: owner.userId })

  // ---- seed: one automation per schedule through the route, then the copies and their jobs ----
  const due = new Date(Math.ceil((Date.now() + LEAD_MS) / 60_000) * 60_000)
  const dueIso = due.toISOString()
  const templates: string[] = []
  for (const cron of schedulesAt(due)) {
    const made = await w.call(owner, 'POST', `/api/v1/orgs/${orgId}/spec-projects/${project.id}/automations`, {
      name: `Load ${templates.length + 1}`,
      trigger: { type: 'schedule', ...cron },
      action: { type: 'webhook', url: `https://${HOST}/hook`, bodyTemplate: '{"run":"{{event.runId}}"}' },
      restrictions: { webhookAllowedHosts: [HOST] },
    })
    if (made.status !== 201) throw new Error(`creating an automation answered ${made.status} ${made.text}`)
    const a = made.body.automation as { id: string; nextRunAt: string }
    if (a.nextRunAt !== dueIso) throw new Error(`${cron.cron} (${cron.timezone}) is due at ${a.nextRunAt}, not ${dueIso}`)
    templates.push(a.id)
  }
  const seeding = performance.now()
  const sql = w.t.admin
  await sql.begin(async (tx) => {
    for (const [i, id] of templates.entries()) {
      const copies = Math.floor(AUTOMATIONS / templates.length) + (i < AUTOMATIONS % templates.length ? 1 : 0) - 1
      if (copies < 1) continue
      await tx`
        insert into automations (id, org_id, project_id, name, enabled, run_as_user_id, run_as_accepted_at, trigger, action, restrictions, accepted_restrictions,
                                 next_run_at, created_by, updated_by, created_at, updated_at)
        select gen_random_uuid(), org_id, project_id, name || '.' || n, enabled, run_as_user_id, run_as_accepted_at, trigger, action, restrictions, accepted_restrictions,
               next_run_at, created_by, updated_by, created_at, updated_at
        from automations, generate_series(1, ${copies}) as n where id = ${id}`
    }
    await tx`
      insert into jobs (id, org_id, kind, payload, run_at, max_attempts, dedupe_key)
      select gen_random_uuid(), org_id, ${SCHEDULE_JOB}, jsonb_build_object('automationId', id::text, 'dueAt', ${dueIso}::text), next_run_at, ${TRIGGER_JOB_ATTEMPTS},
             'automation-schedule:' || id || ':' || ${dueIso}::text
      from automations where org_id = ${orgId} and id not in ${tx(templates)}`
  })
  const seedSeconds = (performance.now() - seeding) / 1000
  const waiting = ((await sql`select count(*)::int as n from jobs where kind = ${SCHEDULE_JOB} and org_id = ${orgId} and status = 'queued' and run_at = ${due}`) as Array<{ n: number }>)[0]!.n
  if (waiting !== Math.max(AUTOMATIONS, templates.length)) throw new Error(`${waiting} schedule jobs wait for ${dueIso}, not ${AUTOMATIONS}`)
  if (Date.now() >= due.getTime()) throw new Error(`seeding took ${s(seedSeconds)} and passed the due minute; run again (the lead is ${LEAD_MS / 1000} s)`)

  // ---- the worker, with the real jobs and a counting receiver ----
  let received = 0
  const real = automationActionsOf(w.deps)
  const actions: AutomationActionsEnv = {
    ...real,
    webhook: {
      resolve: async () => ['93.184.216.34'],
      async fetch() {
        received++
        return new Response(null, { status: 204 })
      },
      sleep: async () => undefined,
    },
  }
  const base = automationsEnvOf(w.deps)
  const envOf = () => ({ ...base, limits: { ...base.limits, orgRunsPerHour: AUTOMATIONS + 1 } })
  // the real kinds, each handler timed (what the worker's time goes to)
  const kinds = new JobRegistry()
  registerAutomationJobs(kinds, envOf)
  registerAutomationActionJobs(kinds, () => ({ ...envOf(), actions }))
  const handled = new Map<string, number[]>()
  const registry = new JobRegistry()
  for (const [kind, def] of kinds.entries()) {
    registry.register(kind, {
      ...def,
      async handler(payload, jobCtx) {
        const started = performance.now()
        try {
          await def.handler(payload, jobCtx)
        } finally {
          const list = handled.get(kind) ?? []
          list.push(performance.now() - started)
          handled.set(kind, list)
        }
      },
    })
  }
  for (let i = 0; i < WORKERS; i++) {
    workers.push(startWorker({ logger: log.logger, lifecycle, db: w.t.db, jobs: { pollMs: 1000, concurrency: CONCURRENCY, lockSeconds: 300 }, registry, workerId: `automations-load-${i + 1}` }))
  }
  console.log(`automations-load: ${AUTOMATIONS} automations with ${templates.length} schedules due at ${dueIso} (seeded in ${s(seedSeconds)}); ${WORKERS} worker(s) of ${CONCURRENCY} jobs`)

  // ---- wait for every run to finish, or the time to pass ----
  const until = due.getTime() + MINUTES * 60_000
  let finished = 0
  while (Date.now() < until) {
    await Bun.sleep(2_000)
    if (Date.now() < due.getTime()) continue
    finished = ((await sql`select count(*)::int as n from automation_runs where org_id = ${orgId} and status in ('succeeded', 'failed', 'skipped', 'canceled')`) as Array<{ n: number }>)[0]!.n
    if (finished >= AUTOMATIONS) break
  }
  const endedAt = Date.now()
  await Promise.all(workers.map((wk) => wk.stop()))

  // ---- measure ----
  const lags = ((await sql`
    select extract(epoch from (started_at - (trigger_summary->>'dueAt')::timestamptz))::float8 as lag from automation_runs
    where org_id = ${orgId} and started_at is not null order by 1`) as Array<{ lag: number }>).map((r) => r.lag)
  const byStatus = (await sql`select status, count(*)::int as n from automation_runs where org_id = ${orgId} group by status order by status`) as Array<{ status: string; n: number }>
  const runs = byStatus.reduce((n, r) => n + r.n, 0)
  const notStarted = AUTOMATIONS - lags.length
  const p50 = lags.length ? percentile(lags, 50) : Number.NaN
  const p99 = lags.length ? percentile(lags, 99) : Number.NaN
  const max = lags.length ? (lags.at(-1) as number) : Number.NaN
  const version = ((await sql`select version() as v`) as Array<{ v: string }>)[0]!.v
  const cpu = cpus()
  const warnings = log.lines
  console.log('')
  console.log(`Machine: ${cpu[0]?.model ?? 'unknown CPU'} × ${cpu.length}, ${(totalmem() / 1024 ** 3).toFixed(1)} GiB, ${process.platform} ${process.arch}, Bun ${Bun.version}`)
  console.log(`Database: ${version.split(' on ')[0]}`)
  console.log(`Runs: ${runs} of ${AUTOMATIONS} (${byStatus.map((r) => `${r.status} ${r.n}`).join(', ')}); the receiver got ${received}; all finished ${s((endedAt - due.getTime()) / 1000)} after the due time`)
  for (const [kind, list] of handled) {
    const sorted = list.sort((a, b) => a - b)
    console.log(`Handler ${kind}: ${sorted.length} jobs, p50 ${sorted.length ? percentile(sorted, 50).toFixed(1) : '-'} ms, p99 ${sorted.length ? percentile(sorted, 99).toFixed(1) : '-'} ms`)
  }
  console.log(`Worker log: ${warnings.length} warning or error line(s)${warnings.length ? `; first: ${warnings[0]!.slice(0, 300)}` : ''}`)
  console.log('')
  console.log(`| Automations | Workers × jobs | p50 lag | p99 lag | Largest | Not started | Within ${BUDGET_SECONDS} s at p99 |`)
  console.log('|---|---|---|---|---|---|---|')
  failed = !(p99 <= BUDGET_SECONDS) || notStarted > 0
  console.log(`| ${AUTOMATIONS} | ${WORKERS} × ${CONCURRENCY} | ${s(p50)} | ${s(p99)} | ${s(max)} | ${notStarted} | ${failed ? '**no**' : 'yes'} |`)
} finally {
  await Promise.all(workers.map((wk) => wk.stop()))
  await w.close()
}
process.exit(failed ? 1 : 0)
