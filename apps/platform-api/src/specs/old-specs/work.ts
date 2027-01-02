/**
 * RUL-9 step 1: the work on a plan, without a person who starts each run. The job `specs.old_specs.work` looks at one plan:
 * when it starts or goes on, when a run ended, when one of its files has a new version, and every 15 minutes while it waits
 * for room. It keeps the rules of the long recovery run (RPO-7, specs/recovery/work.ts) for a budget, pauses and tries; its
 * tables are its own, since a recovery run is about areas of code. Each look:
 *
 * - **Makes the open points** of what was found (points.ts), as many as may wait for a person at once. The others follow when there is room:
 *   the comparison does not wait for them (OLD-4: a team decides by kind, and needs all of them for that).
 * - **Sorts the files** (sort.ts): new ones are added, near-copies and unreadable ones cost nothing, and a file with a new
 *   version waits again. A plan that is done goes on by itself for such a file, and for no other.
 * - **Starts the next run**, one at a time, with up to ten files, as the person who started the plan. Once all files are compared, the
 *   runs of the other direction follow (OLD-4, rules-kind.ts): the rules of the code are looked for in the files, 30 at a time.
 *   A run may cost what is left of the budget at most, and never more than one agent job may.
 * - **Pauses** when the budget is spent, when the organisation's agent jobs reached the limit of the day (it goes on by
 *   itself), after three runs that failed one after another, and when the agent cannot work.
 *
 * A plan that is stopped starts nothing more; the run at work ends and keeps what it found. Whoever changes a plan holds its
 * row, and no file's text is read here but that of near-copies. Logs hold ids, codes and counts.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { OLD_SPEC_LIMITS, type FlagKey, type OldSpecPause } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { onTextChanged } from '../../knowledge/version-texts.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { connectedRepositories, readingSplit } from '../agent-jobs/project-repositories.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { createAgentJobWith } from '../agent-jobs/service.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { reasonOfRefusal } from '../feature-updates.ts'
import { OPEN_POINTS_FLAG } from '../open-points/service.ts'
import { OLD_SPECS_FLAG, said } from './events.ts'
import type { OldSpecsEnv } from './env.ts'
import { COMPARE_OLD_SPECS_KIND, shareWithCopies } from './kind.ts'
import { raisePoints } from './points.ts'
import { FIND_RULES_KIND, OLD_SPECS_FROM_CODE_FLAG } from './rules-kind.ts'
import { endRules, readRules, sortRulesNow, writeRules } from './rules.ts'
import { nextRules, type SortedRules } from './sort-rules.ts'
import { nextRun, sortFiles } from './sort.ts'
import { deleteFindings, dropFiles, filesNow, planOfJob, plansOfFile, readFiles, readPlan, similarPairs, writeFiles, writePlan, type FileRow, type PlanRow } from './store.ts'
import { Passages, textToCompare } from './texts.ts'

export const OLD_SPECS_WORK_JOB = 'specs.old_specs.work'
export const OLD_SPECS_FINISHED_SUBSCRIBER = 'old_specs.job_finished'
const L = OLD_SPEC_LIMITS
/** How often a plan that waits for room is looked at. */
export const WAITING_EVERY_MS = 900_000
/** After a failed run nothing starts for this long, after two in a row twice as long: a fault that passes costs few tries. */
export const FAILED_WAIT_MS = 60_000
/** How long after a run that found no free machine the next one is tried. */
export const NO_MACHINE_WAIT_MS = 5 * 60_000
/** A run needs at least this much, in US dollars: with less left the budget is spent. */
export const RUN_LEAST_USD = 0.05
/** What must be on for the agent to compare anything. */
const SWITCHES = [OLD_SPECS_FLAG, OPEN_POINTS_FLAG, 'specs.agent_drafting', 'specs.agent_job_tools', 'specs.mcp'] as const satisfies readonly FlagKey[]
/** Ends of an agent job that say nothing about the files: the plan pauses until somebody sees to it. */
const UNAVAILABLE: ReadonlySet<string> = new Set(['no_ai_connection', 'feature_disabled', 'project_read_only'])

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the work on old specs is queued in the transaction of the change only')
    },
  }),
)

/** Whether the rules of the code are looked for in the old files too. */
export const looksForRules = (env: Pick<OldSpecsEnv, 'switchOn'>, orgId: string, userId: string): boolean => env.switchOn(OLD_SPECS_FROM_CODE_FLAG, { orgId, userId })

const usd = (n: number) => Math.round(n * 1e6) / 1e6

/** Has the plan looked at: now, or at a time, for which one look is enough. */
export async function queueWork(tx: OrgTx, planId: string, at?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: OLD_SPECS_WORK_JOB, payload: { planId }, maxAttempts: 5, ...(at ? { runAt: at, dedupeKey: `old-specs:${planId}:${Math.ceil(at.getTime() / FAILED_WAIT_MS)}` } : {}) }, tx)
}

/** The refusal of a run, which can come after a write: everything is rolled back, and the pause is written by itself. */
class Refused extends Error {
  constructor(readonly refusal: ApiError) {
    super(`no run of old specs: ${refusal.code}`)
  }
}

export async function workPlan(env: OldSpecsEnv, orgId: string, planId: string): Promise<void> {
  const plan = await env.db.withOrg(orgId, (tx) => readPlan(tx, planId), { name: 'specs.old_specs.work_read' })
  if (!plan || plan.state === 'draft') return
  const userId = plan.startedBy
  const run = { ...(userId ? { userId } : {}), name: 'specs.old_specs.work' }
  const unavailable = await env.db.withOrg(orgId, (tx) => whyUnavailable(env, tx, plan), run)
  if (unavailable) {
    // a plan that is done has nothing to pause: what changed since shows to whoever opens it
    if (plan.state !== 'done') await env.db.withOrg(orgId, (tx) => pauseNow(env, tx, planId, 'agent_unavailable', unavailable), run)
    return
  }
  const points = await raisePoints(env, orgId, planId, userId!)
  const repository = plan.agentJobId === null ? await repositoryOf(env, orgId, plan.projectId, userId!) : null
  try {
    await env.db.withOrg(orgId, (tx) => look(env, tx, planId, points, repository), run)
  } catch (err) {
    if (!(err instanceof Refused)) throw err
    const reason = reasonOfRefusal(err.refusal)
    const [pause, error]: [OldSpecPause, string | null] = reason === 'cost_limit' || reason === 'jobs_limit' ? ['daily_limit', null] : ['agent_unavailable', err.refusal.code === 'agent_not_ready' ? 'agent_not_ready' : reason]
    await env.db.withOrg(orgId, (tx) => pauseNow(env, tx, planId, pause, error), run)
  }
}

/** Why the agent cannot work for this plan now, a code; null when it can. */
async function whyUnavailable(env: OldSpecsEnv, tx: OrgTx, plan: PlanRow): Promise<string | null> {
  const userId = plan.startedBy
  if (!userId) return 'no_person'
  if (!SWITCHES.every((key) => env.switchOn(key, { orgId: tx.orgId, userId }))) return 'feature_disabled'
  const project = await findLiveProject(tx, plan.projectId)
  if (!project || !(await allowedSpecsActions(tx, { userId }, project)).allowed.includes('document.edit')) return 'forbidden'
  if (plan.folderId === null && plan.sourceId === null) return 'place_gone'
  return null
}

/** The project's first main repository that the agent may read for the person. */
async function repositoryOf(env: OldSpecsEnv, orgId: string, projectId: string, userId: string): Promise<{ fullName: string; defaultBranch: string } | null> {
  const scope = await env.personScope({ orgId, projectId, userId })
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const first = readingSplit(await connectedRepositories(tx, projectId)).main.find((r) => scope === null || scope.readable.has(r.id.toLowerCase()))
      if (!first) return null
      const [row] = await tx.named('specs.old_specs.branch')<{ branch: string | null }>`select default_branch as branch from repositories where org_id = ${tx.orgId} and id = ${first.id}`
      return { fullName: first.fullName, defaultBranch: row?.branch || 'main' }
    },
    { name: 'specs.old_specs.repository' },
  )
}

async function pauseNow(env: OldSpecsEnv, tx: OrgTx, planId: string, why: OldSpecPause, error: string | null): Promise<void> {
  const plan = await readPlan(tx, planId, { lock: true })
  if (plan) await pause(env, tx, plan, why, error)
}

/** Pauses a plan that works by itself; one that waited for the same room before says nothing again. */
async function pause(env: OldSpecsEnv, tx: OrgTx, plan: PlanRow, why: OldSpecPause, error: string | null = null): Promise<void> {
  const at = new Date(env.now())
  const waits = why === 'daily_limit' || why === 'points'
  // somebody stopped it in between
  if (!worksByItself(plan)) return
  if (waits) await queueWork(tx, plan.id, new Date(at.getTime() + WAITING_EVERY_MS))
  if (plan.state === 'paused' && plan.pause === why) return
  await writePlan(tx, { ...plan, state: 'paused', pause: why, error }, at)
  await said(tx, env.events, null, plan, 'paused', { reason: why })
  env.logger.info('Old specs: the plan paused', { event: 'specs.old_specs.paused', plan_id: plan.id, reason: why, ...(error ? { error } : {}) })
}
/** It is running, waits for room, or is done, and then goes on with files that changed. */
const worksByItself = (plan: Pick<PlanRow, 'state' | 'pause'>) => plan.state === 'running' || plan.state === 'done' || (plan.state === 'paused' && (plan.pause === 'daily_limit' || plan.pause === 'points'))

/** The files of the plan as they are to be now, written. `added`: with the new ones of its place, which only a person takes in. */
export async function sortNow(tx: OrgTx, plan: PlanRow, userId: string, at: Date, { added }: { added: boolean }): Promise<{ rows: FileRow[]; tooMany: number }> {
  const before = (await readFiles(tx, plan.id)).map((r) => (r.state === 'comparing' && plan.agentJobId === null ? { ...r, state: 'waiting' as const } : r))
  const known = new Set(before.map((r) => r.fileId))
  const files = (await filesNow(tx, plan, userId)).filter((f) => added || known.has(f.id))
  const { rows, tooMany } = sortFiles(before, files, await similarPairs(tx, files.map((f) => f.id)))
  const old = new Map(before.map((r) => [r.fileId, JSON.stringify(r)]))
  const changed = rows.filter((r) => old.get(r.fileId) !== JSON.stringify(r))
  await writeFiles(tx, plan, changed, at)
  // what was found in a version that is not there any more says nothing of a file that cannot be compared again
  const left = new Set(changed.flatMap((r) => (r.state === 'left_out' ? [r.fileId] : [])))
  for (const r of before) if (left.has(r.fileId)) await deleteFindings(tx, r.id)
  const there = new Set(rows.map((r) => r.fileId))
  await dropFiles(tx, plan.id, before.filter((r) => !there.has(r.fileId)).map((r) => r.id))
  return { rows: await readFiles(tx, plan.id), tooMany: added ? tooMany : plan.tooMany }
}

/** Near-copies of a file that was compared, which say nothing of their own: they are done without the agent. */
async function settleCopies(tx: OrgTx, plan: PlanRow, rows: FileRow[], at: Date): Promise<void> {
  const over = new Set(rows.filter((r) => r.state === 'done').map((r) => r.fileId))
  const passages = new Passages(tx)
  const settled: FileRow[] = []
  for (const row of rows) {
    if (row.state !== 'waiting' || row.copyOf === null || !over.has(row.copyOf)) continue
    const read = await textToCompare(tx, passages, row)
    if (!read) continue
    row.characters = read.text.length
    if (!read.text.trim()) settled.push(Object.assign(row, { state: 'done', version: read.version, readTo: 0, covered: null, unproven: 0, tries: 0, error: null, comparedAt: at } satisfies Partial<FileRow>))
  }
  await writeFiles(tx, plan, settled, at)
  await shareWithCopies(tx, plan, rows, settled, passages, at)
  // what they share with the original is in its open points: each gets one more source
  if (settled.length > 0) await queueWork(tx, plan.id)
}

async function look(env: OldSpecsEnv, tx: OrgTx, planId: string, points: 'done' | 'full', repository: { fullName: string; defaultBranch: string } | null): Promise<void> {
  const at = new Date(env.now())
  let plan = await readPlan(tx, planId, { lock: true })
  // a run at work has the plan looked at when it ends
  if (!plan?.startedBy || plan.agentJobId !== null) return
  const userId = plan.startedBy
  const wasDone = plan.state === 'done'
  if (!worksByItself(plan)) return
  // at one of a few times a day, so that many looks ask for one more only
  if (points === 'full') await queueWork(tx, plan.id, new Date(Math.floor(at.getTime() / WAITING_EVERY_MS + 1) * WAITING_EVERY_MS))

  const { rows } = await sortNow(tx, plan, userId, at, { added: false })
  plan = { ...plan, lookedAt: at }
  await settleCopies(tx, plan, rows, at)
  const run = nextRun(rows)
  if (run.length === 0 && wasDone) return
  // rules that are new since the plan was done wait for a person who goes on
  const hasFiles = rows.some((r) => r.state === 'done')
  const all = run.length === 0 && hasFiles && looksForRules(env, tx.orgId, userId) ? await sortRulesNow(tx, plan, rows, at) : []
  const rules = nextRules(all)
  if (run.length === 0 && rules.length === 0) {
    const over: PlanRow = { ...plan, state: 'done', pause: null, error: null, endedAt: at }
    await writePlan(tx, over, at)
    await said(tx, env.events, null, plan, 'done', { files: rows.length })
    env.logger.info('Old specs: the plan is done', { event: 'specs.old_specs.done', plan_id: plan.id, files: rows.length, runs: plan.runs })
    return
  }
  // what waited for room, or was done, goes on when a run can start
  const goesOn: PlanRow = { ...plan, state: 'running', pause: null, error: null, endedAt: null }
  // with the reason of the last run: whoever reads the page can see to it, and to nothing else
  if (plan.failures >= L.failuresInARow) return pause(env, tx, goesOn, 'failures', [...rows, ...all].find((r) => r.run === plan.runs && r.error !== null)?.error ?? null)
  const room = usd(plan.budgetUsd! - plan.spentUsd)
  if (room < RUN_LEAST_USD) return pause(env, tx, goesOn, 'budget')

  const jobs = env.jobs()
  let job: { id: string }
  try {
    await refuseWhenNotReady(tx, plan.projectId, env.hostedModel)
    job = await createAgentJobWith(jobs, tx, {
      projectId: plan.projectId,
      kind: rules.length > 0 ? FIND_RULES_KIND : COMPARE_OLD_SPECS_KIND,
      requestedBy: userId,
      source: 'automation',
      maxCostUsd: Math.min(jobs.config.jobMaxCostUsd, room),
      oldSpecs: { repository },
    })
  } catch (err) {
    if (err instanceof ApiError) throw new Refused(err)
    throw err
  }
  if (plan.state !== 'running') await said(tx, env.events, null, plan, 'continued')
  const n = plan.runs + 1
  await writeFiles(tx, plan, run.map((r) => ({ ...r, state: 'comparing' as const, run: n, error: null })), at)
  await writeRules(tx, plan, rules.map((r: SortedRules['rules'][number]) => ({ ...r, state: 'looking' as const, run: n, error: null })), at)
  await writePlan(tx, { ...goesOn, agentJobId: job.id, runs: n }, at)
}

/** A run that ended: what it cost, and what becomes of the files it did not compare, or of the rules it said nothing of. The next look starts the next one. */
export async function onRunFinished(env: OldSpecsEnv, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { kind?: string }
  if ((data.kind !== COMPARE_OLD_SPECS_KIND && data.kind !== FIND_RULES_KIND) || !entry.objectId) return
  const jobId = entry.objectId
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const plan = await planOfJob(tx, jobId, { lock: true })
      // delivered twice: the first one took the run off its plan
      if (!plan) return
      const at = new Date(env.now())
      const [job] = await tx.named('specs.old_specs.job_end')<{ status: string; error: string | null; costUsd: number | null; maxCostUsd: number; started: boolean }>`
        select status, error_code as error, cost_usd::float8 as "costUsd", max_cost_usd::float8 as "maxCostUsd", started_at is not null as started from agent_jobs where org_id = ${tx.orgId} and id = ${jobId}`
      // a runner that went away with the work says nothing about its cost: then its limit counts, never nothing
      const cost = job?.costUsd ?? (job?.started && job.status === 'failed' ? job.maxCostUsd : 0)
      const mine = (await readFiles(tx, plan.id)).filter((r) => r.run === plan.runs)
      const looked = (await readRules(tx, plan.id)).filter((r) => r.run === plan.runs)
      const compared = mine.filter((r) => r.state !== 'comparing').length
      const answered = looked.filter((r) => r.state !== 'looking').length
      const unavailable = job?.status === 'refused' || UNAVAILABLE.has(job?.error ?? '')
      const canceled = !unavailable && job?.status === 'canceled'
      // as many workspaces run as the plan allows, or a budget is used up: that says nothing about the files, and is no failed run
      const noMachine = job?.status === 'failed' && (job.error === 'running_limit' || job.error === 'budget_ended')
      const calledOff = unavailable || canceled || noMachine
      const share = usd(cost / Math.max(1, mine.length + looked.length))
      /** What becomes of one that the run did not finish. */
      const again = (r: { tries: number; error: string | null }) =>
        calledOff ? { state: 'waiting' as const, tries: r.tries, error: null } : { state: r.tries + 1 >= L.tries ? ('failed' as const) : ('waiting' as const), tries: r.tries + 1, error: r.error ?? job?.error ?? 'no_answer' }
      await writeFiles(
        tx,
        plan,
        mine.map((r) => ({ ...r, costUsd: usd(r.costUsd + share), ...(r.state === 'comparing' ? again(r) : {}) })),
        at,
      )
      await endRules(tx, plan.id, looked.map((r) => ({ id: r.id, ...(r.state === 'looking' ? again(r) : { state: r.state, tries: r.tries, error: r.error }) })), share, at)
      const failures = compared + answered > 0 ? 0 : calledOff ? plan.failures : plan.failures + 1
      // somebody canceled the agent's job: that stops the plan too
      const next: PlanRow = { ...plan, agentJobId: null, spentUsd: usd(plan.spentUsd + cost), failures, ...(canceled && plan.state === 'running' ? { state: 'stopped' as const } : {}) }
      await writePlan(tx, next, at)
      await said(tx, env.events, null, plan, 'compared', { files: compared, run: plan.runs, ...(looked.length > 0 ? { rules: answered } : {}) })
      if (next.state !== plan.state) await said(tx, env.events, null, plan, 'stopped')
      if (unavailable) await pause(env, tx, next, 'agent_unavailable', job?.error ?? 'no_ai_connection')
      await queueWork(tx, plan.id, noMachine ? new Date(at.getTime() + NO_MACHINE_WAIT_MS) : failures > 0 ? new Date(at.getTime() + failures * FAILED_WAIT_MS) : undefined)
    },
    { name: 'specs.old_specs.run_finished', files: 'platform' },
  )
}

/** A file has a new text: every plan that has it is looked at, but one that a person stopped. */
async function onFileChanged(tx: OrgTx, fileId: string): Promise<void> {
  for (const plan of await plansOfFile(tx, fileId)) if (plan.state === 'running' || plan.state === 'done') await queueWork(tx, plan.id)
}

/** Follows the end of runs and new versions of files. Returns the function that ends it. */
export function watchOldSpecs(envOf: () => OldSpecsEnv): () => void {
  const offs = [onSpecsActivity(OLD_SPECS_FINISHED_SUBSCRIBER, ['specs.agent_job.finished'], (entry) => onRunFinished(envOf(), entry)), onTextChanged(onFileChanged)]
  return () => offs.forEach((off) => off())
}

export function registerOldSpecsWork(registry: JobRegistry, envOf: () => OldSpecsEnv): void {
  if (registry.has(OLD_SPECS_WORK_JOB)) return
  registry.register(OLD_SPECS_WORK_JOB, {
    samplePayload: { planId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      if (ctx.orgId && typeof payload.planId === 'string') await workPlan(envOf(), ctx.orgId, payload.planId)
    },
  })
}
