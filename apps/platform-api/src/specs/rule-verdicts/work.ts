/**
 * OLD-3: the checks of a recovery run's rules, as a part of its work (recovery/work.ts), which looks at a run when something
 * happens and every minute. Each look, with the run's row held:
 *
 * - **Takes the rules** of the areas that are over (collect.ts), and brings the outcome of checked ones where it belongs (place.ts).
 * - **Starts agent jobs** as the person who started the run: readers for up to `BATCH_RULES` rules whose code stands together,
 *   and writers for the rules that a reader found wrong or not whole, once enough of them wait or nothing else is left. A rule
 *   without a usable answer is asked about once more, with few others.
 * - **Keeps the run's rules:** its budget, its pauses and its limit of the day (`RunRules`). What a job may cost is held while it
 *   works. Jobs that fail one after another count as the run's tries that failed.
 *
 * A run that is paused or stopped starts nothing more; a job at work ends, and its answer counts, so nothing is paid twice.
 * Logs hold ids, codes and counts.
 */
import type { OrgTx } from '@nexgile/db'
import { RECOVERY_LIMITS, type FlagKey, type RecoveryPause } from '@nexgile/platform-client'
import { agentLimit } from '../../agent-limits/limits.ts'
import { ApiError } from '../../http/errors.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { createAgentJobWith } from '../agent-jobs/service.ts'
import { reasonOfRefusal } from '../feature-updates.ts'
import { filesLeftOut } from '../recovery/left-out.ts'
import { MODEL_AWAY, MODEL_GONE, modelSaid, modelsOfRun, withEnded, withStarted, type AwayModel, type ChooseStep, type StepModel } from '../recovery/step-models.ts'
import { readRun, writeRun, type RunRow } from '../recovery/store.ts'
import { enqueueWork, lockOrgRecovery, readJobs } from '../recovery/work-store.ts'
import { collectProposed } from './collect.ts'
import { withReading, withRewriting } from './course.ts'
import type { RuleVerdictsEnv } from './env.ts'
import { VERDICT_KINDS, type VerdictStep } from './kind.ts'
import { placeVerdicts } from './place.ts'
import { endVerdictJob, insertVerdictJob, nextVerdicts, openVerdicts, verdictJobOf, verdictJobs, verdictsByIds, writeVerdicts, type VerdictJobRow, type VerdictRow } from './store.ts'

export const RULE_VERDICTS_FLAG = 'specs.rule_verdicts'
export const RULE_VERDICTS_FINISHED_SUBSCRIBER = 'rule_verdicts.job_finished'
/** Rules of one job, and the files they may be about together. */
export const BATCH_RULES = 8
export const BATCH_FILES = 3
/** Rules of a job that asks once more: what made the answer unusable is one of them. */
const AGAIN_RULES = 2
/** Rules that are looked at to choose those of a job. */
const CHOSEN_FROM = 60
/** Jobs of one run at the same time, however many the organisation allows. */
const JOBS_AT_ONCE = 8
/** How many answers read rules beside each other: one place of the organisation stays free for what somebody asks meanwhile. */
export const checksAtOnce = async (tx: OrgTx, configured: number): Promise<number> => Math.min(JOBS_AT_ONCE, Math.max(1, (await agentLimit(tx, 'jobsAtOnce', configured)) - 1))
/** A job needs at least this much, in US dollars: with less left the budget is spent. */
export const JOB_LEAST_USD = 0.05
/** After a job that failed nothing starts for this long, after two in a row twice as long. */
const FAILED_WAIT_MS = 60_000
/** How long after a job that found no free machine the next one is tried. */
const NO_MACHINE_WAIT_MS = 5 * 60_000
/** What must be on for the agent to check anything. */
const SWITCHES = [RULE_VERDICTS_FLAG, 'specs.agent_drafting'] as const satisfies readonly FlagKey[]
/** Ends that say that the plan has no room for a machine now: that is no failed job. */
const NO_MACHINE: ReadonlySet<string> = new Set(['running_limit', 'runner_time_limit', 'plan_limit', 'budget_ended'])
/** Ends of an agent job that say nothing about the rules: the run pauses until somebody sees to it. */
const UNAVAILABLE: ReadonlySet<string> = new Set(['no_ai_connection', 'feature_disabled', 'project_read_only'])
/** Ends of a job whose agent had no chance to answer. */
const NOT_ASKED: ReadonlySet<string> = new Set(['runner_unavailable', 'lost'])

const usd = (n: number) => Math.round(n * 1e6) / 1e6

/** Of the work on the run: how it pauses, and what a day has left for it. */
export interface RunRules {
  pause: (tx: OrgTx, run: RunRow, why: RecoveryPause, at: Date) => Promise<void>
  /** What the organisation's long runs may still cost today, and how much of that is held by what works now. */
  day: (tx: OrgTx, run: RunRow, at: Date) => Promise<{ leftUsd: number; reservedUsd: number; areaUsd: number }>
  /** TIM-3: the next step waits for this model; the run pauses when nobody knows for how long. */
  waits: (tx: OrgTx, run: RunRow, away: AwayModel, at: Date) => Promise<void>
  /** TIM-3: a run that paused for a model that was not offered any more finds it again. */
  isModelBack: (tx: OrgTx, run: RunRow, at: Date) => Promise<boolean>
}

/** Whether rules are checked for this person now. */
export const checksRules = (env: Pick<RuleVerdictsEnv, 'switchOn'>, orgId: string, userId: string | null): boolean => userId !== null && SWITCHES.every((key) => env.switchOn(key, { orgId, userId }))

/** What of the checks is not over; the rules of areas that ended are taken first. */
export async function checksLeft(env: RuleVerdictsEnv, tx: OrgTx, run: RunRow, at: Date): Promise<{ left: boolean; reservedUsd: number; running: number }> {
  // WHL-7: nothing of a new product is built, so no rule of it is held beside code. What asks for it is looked at in the check of depth
  const checks = !run.isNew && checksRules(env, tx.orgId, run.startedBy)
  if (checks) await collectProposed(tx, run, at)
  const { running } = await verdictJobs(tx, run.id)
  const { open, toPlace } = await openVerdicts(tx, run.id)
  // switched off, what waits stays as it is: the run ends without it
  const waits = checks ? open + toPlace : 0
  return { left: waits > 0 || running.length > 0, reservedUsd: running.reduce((n, j) => n + j.maxCostUsd, 0), running: running.length }
}

/** Whether one more agent job may start today: a run that waits for the next day goes on only then. */
export async function jobsHaveRoom(env: Pick<RuleVerdictsEnv, 'jobs'>, tx: OrgTx): Promise<boolean> {
  return (await env.jobs().quotas?.check(tx, 'specs.agent_jobs.daily', { adding: 1 }))?.allowed ?? true
}

/** The refusal of a job, which can come after a write: everything is rolled back, and the pause is written by itself. */
class Refused extends Error {
  constructor(readonly refusal: ApiError) {
    super(`no job that checks rules: ${refusal.code}`)
  }
}

/** Places what is over and starts what may start. The run was looked at just before. */
export async function workRules(env: RuleVerdictsEnv, orgId: string, runId: string, rules: RunRules): Promise<void> {
  const run = await env.db.withOrg(orgId, (tx) => readRun(tx, runId), { name: 'specs.rule_verdicts.run' })
  const userId = run?.startedBy ?? null
  if (!run || userId === null || !checksRules(env, orgId, userId)) return
  // also of a run that was paused or stopped: what is paid for is not lost
  const placed = await placeVerdicts(env, { orgId, projectId: run.projectId, runId, userId })
  const who = { userId, name: 'specs.rule_verdicts.work' }
  try {
    // each job in a transaction of its own: a refusal takes back nothing that started before it
    while ((await env.db.withOrg(orgId, (tx) => startOne(env, tx, runId, rules), who)) === 'started');
  } catch (err) {
    if (!(err instanceof Refused)) throw err
    const reason = reasonOfRefusal(err.refusal)
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const now = await readRun(tx, runId, { lock: true })
        if (now?.state === 'running') await rules.pause(tx, now, reason === 'cost_limit' || reason === 'jobs_limit' ? 'daily_limit' : 'agent_unavailable', new Date(env.now()))
      },
      who,
    )
  }
  // with the last rule placed the run may be over
  if (placed > 0) await env.db.withOrg(orgId, (tx) => enqueueWork(tx, runId, `placed:${Bun.randomUUIDv7()}`), who)
}

/** Rules for one job: those that follow the first one and whose code stands in few files together. */
export function firstBatch(waiting: readonly VerdictRow[]): VerdictRow[] {
  const [first] = waiting
  if (!first) return []
  const again = first.tries > 0
  const files = new Set(first.code.map((c) => c.path))
  const out = [first]
  for (const row of waiting.slice(1)) {
    if (out.length >= (again ? AGAIN_RULES : BATCH_RULES)) break
    if (row.tries > 0 !== again) continue
    const more = new Set([...files, ...row.code.map((c) => c.path)])
    if (more.size > Math.max(BATCH_FILES, files.size)) continue
    for (const path of more) files.add(path)
    out.push(row)
  }
  return out
}

/** TIM-3: a rule that was written again, and one that a reader could not tell of, get the last look. */
const isLastLook = (row: VerdictRow): boolean => row.versions.length > 1 || row.checkedAt !== null

const nameOf = (m: StepModel): string => ('away' in m ? `away:${m.away.connection}:${m.away.model}` : m.model ? `${m.model.connection}:${m.model.model}` : '')

type NextJob = { step: VerdictStep; rows: VerdictRow[]; model: Extract<StepModel, { wanted: unknown }> }

/**
 * The next job of a run: rules to read first; rules to write again once a job is full of them, or when no reader brings more. Readers of one job
 * have the same model, so first and last looks are not in one job. `away`: all that waits needs a model that is away.
 */
async function nextJob(tx: OrgTx, run: RunRow, running: readonly VerdictJobRow[], choose: ChooseStep): Promise<NextJob | { away: AwayModel } | null> {
  const toWrite = firstBatch(await nextVerdicts(tx, run.id, 'rewrite', CHOSEN_FROM))
  const toRead = await nextVerdicts(tx, run.id, 'check', CHOSEN_FROM)
  const isOneModel = nameOf(choose('check', run)) === nameOf(choose('last_check', run))
  const looks = isOneModel ? [{ by: 'check', rows: toRead } as const] : [{ by: 'check', rows: toRead.filter((r) => !isLastLook(r)) } as const, { by: 'last_check', rows: toRead.filter(isLastLook) } as const]
  // in the order in which they wait
  const reads = looks.filter((l) => l.rows.length > 0).sort((a, b) => toRead.indexOf(a.rows[0]!) - toRead.indexOf(b.rows[0]!)).map(({ by, rows }) => ({ step: 'check', by, rows: firstBatch(rows) }) as const)
  const write = { step: 'rewrite', by: 'rewrite', rows: toWrite } as const
  const noReader = !running.some((j) => j.kind === 'check') && reads.every((r) => 'away' in choose(r.by, run))
  const order = toWrite.length >= BATCH_RULES ? [write, ...reads] : [...reads, ...(toWrite.length > 0 && noReader ? [write] : [])]
  let away: AwayModel | null = null
  for (const { step, rows, by } of order) {
    const model = choose(by, run)
    if (!('away' in model)) return { step, rows, model }
    away ??= model.away
  }
  return away && { away }
}

async function startOne(env: RuleVerdictsEnv, tx: OrgTx, runId: string, rules: RunRules): Promise<'started' | 'over'> {
  const at = new Date(env.now())
  const run = await readRun(tx, runId, { lock: true })
  if (!run?.startedBy || run.state !== 'running') return 'over'
  await lockOrgRecovery(tx)
  const jobs = env.jobs()
  const { running, last } = await verdictJobs(tx, runId)
  const places = await checksAtOnce(tx, jobs.config.orgConcurrentJobs)
  if (running.length >= places) return 'over'
  // the end of a job had the run looked at again once this is over
  if (last?.error && at.getTime() < last.endedAt!.getTime() + waitAfter(last.error, run.failures)) return 'over'
  const choose = await modelsOfRun(tx, run, { switchOn: env.switchOn, hosted: await isOnHosted(env, tx, run), at })
  const next = await nextJob(tx, run, running, choose)
  if (!next) return 'over'
  if ('away' in next) {
    await rules.waits(tx, run, next.away, at)
    return 'over'
  }
  // one that works now may end well: the look at the run pauses it when none does
  if (run.failures >= RECOVERY_LIMITS.failuresInARow) return 'over'
  const areas = await readJobs(tx, runId, { state: 'running' })
  const held = running.reduce((n, j) => n + j.maxCostUsd, 0) + areas.reduce((n, j) => n + j.maxCostUsd, 0)
  const room = usd(run.budgetUsd! - run.spentUsd - held)
  if (room < JOB_LEAST_USD) {
    // what works now may cost less than it may
    if (held === 0) await rules.pause(tx, run, 'budget', at)
    return 'over'
  }
  const day = await rules.day(tx, run, at)
  const today = usd(day.leftUsd - day.reservedUsd)
  if (today < JOB_LEAST_USD) {
    if (day.leftUsd < JOB_LEAST_USD) await rules.pause(tx, run, 'daily_limit', at)
    return 'over'
  }
  const maxCostUsd = Math.min(jobs.config.jobMaxCostUsd, room, today)
  let job: { id: string }
  try {
    await refuseWhenNotReady(tx, run.projectId, env.hostedModel)
    job = await createAgentJobWith(jobs, tx, { projectId: run.projectId, kind: VERDICT_KINDS[next.step], requestedBy: run.startedBy, source: 'automation', maxCostUsd, leftOutFiles: await filesLeftOut(tx, run), ruleCheck: { runId, rules: next.rows.length } })
  } catch (err) {
    if (err instanceof ApiError) throw new Refused(err)
    throw err
  }
  await insertVerdictJob(tx, { id: Bun.randomUUIDv7(), runId, projectId: run.projectId, agentJobId: job.id, kind: next.step, verdictIds: next.rows.map((r) => r.id), maxCostUsd, model: next.model.model }, at)
  const begun = withStarted(run, next.model, at)
  if (begun !== run) await writeRun(tx, begun, at)
  return 'started'
}

/** The project is on Nexgile's own model, so there is one model. An agent that is not ready is refused where its job is made. */
async function isOnHosted(env: RuleVerdictsEnv, tx: OrgTx, run: RunRow): Promise<boolean> {
  try {
    return (await refuseWhenNotReady(tx, run.projectId, env.hostedModel)).hostedModel
  } catch (err) {
    if (err instanceof ApiError) return true
    throw err
  }
}

const waitAfter = (error: string, failures: number): number => (NO_MACHINE.has(error) ? NO_MACHINE_WAIT_MS : failures * FAILED_WAIT_MS)

const JOB_KINDS: ReadonlySet<string> = new Set(Object.values(VERDICT_KINDS))

/** An agent job that ended: what it cost, and which rules it gave no usable answer for. The run is looked at again, and starts the next one. */
export async function onJobFinished(env: RuleVerdictsEnv, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { kind?: string }
  if (!JOB_KINDS.has(data.kind ?? '') || !entry.objectId) return
  const jobId = entry.objectId
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const mine = await verdictJobOf(tx, jobId)
      const run = mine && (await readRun(tx, mine.runId, { lock: true }))
      // delivered twice: the first one ended it, maybe while this one waited for the row
      const open = run && (await verdictJobOf(tx, jobId))
      if (!open) return
      const at = new Date(env.now())
      const [job] = await tx.named('specs.rule_verdicts.agent_job_end')<{ status: string; error: string | null; detail: string | null; costUsd: number | null; started: boolean }>`
        select status, error_code as error, error_detail as detail, cost_usd::float8 as "costUsd", started_at is not null as started from agent_jobs where org_id = ${tx.orgId} and id = ${jobId}`
      const error = job?.error ?? null
      // a runner that went away with the work says nothing about its cost: then its limit counts, never nothing
      const cost = job?.costUsd ?? (job?.started && job.status === 'failed' ? open.maxCostUsd : 0)
      const isAway = job?.detail === MODEL_AWAY || job?.detail === MODEL_GONE
      const calledOff = isAway || job?.status === 'refused' || job?.status === 'canceled' || UNAVAILABLE.has(error ?? '') || NO_MACHINE.has(error ?? '')
      // while no job ends well, that says nothing of the rules: only the first one that failed counts as a try of its own
      const asked = !calledOff && !NOT_ASKED.has(error ?? '') && !(job?.detail ?? '').startsWith('prepare:') && (error === null || error === 'no_verdict' || run!.failures === 0)
      const left = (await verdictsByIds(tx, open.verdictIds)).filter((r) => r.state === open.kind)
      // a rule that an answer said something of has another state by now, or was looked up more code for
      const unsaid = open.answered > 0 ? left.filter((r) => !answeredSince(r, open)) : left
      if (asked) await writeVerdicts(tx, unsaid.map((r) => (open.kind === 'check' ? withReading(r, null, { at, commit: null, isConfirmed: false, found: false }) : withRewriting(r, null))), at)
      await endVerdictJob(tx, open.id, { costUsd: usd(cost), error }, at)
      // code that is gone meanwhile leaves nothing to answer: that is no failure either
      const failed = open.answered === 0 && !calledOff && left.length > 0
      const next: RunRow = withEnded({ ...run!, spentUsd: usd(run!.spentUsd + cost), failures: open.answered > 0 ? 0 : run!.failures + Number(failed) }, open.model, modelSaid(job?.detail === MODEL_AWAY ? MODEL_AWAY : job ? error : 'lost'), at)
      await writeRun(tx, next, at)
      const wait = error === null ? 0 : waitAfter(error, next.failures)
      await enqueueWork(tx, run!.id, `rules:${open.id}`, wait > 0 && (failed || NO_MACHINE.has(error ?? '')) ? new Date(at.getTime() + wait) : undefined)
    },
    { name: 'specs.rule_verdicts.job_finished' },
  )
}

/** Still in the same state although it was answered: the reader could not tell, and the next one gets what it asked for. */
const answeredSince = (row: VerdictRow, job: VerdictJobRow): boolean => row.checkedAt !== null && row.checkedAt.getTime() > job.createdAt.getTime()

/** Follows the end of agent jobs. Returns the function that ends it. */
export const watchRuleVerdicts = (envOf: () => RuleVerdictsEnv): (() => void) => onSpecsActivity(RULE_VERDICTS_FINISHED_SUBSCRIBER, ['specs.agent_job.finished'], (entry) => onJobFinished(envOf(), entry))
