/**
 * SOU-5: the work on a comparison, without a person who starts each job. The job `specs.rule_reasons.work` looks at one: when everything
 * is read (gather.ts), when an agent job ended, and every 15 minutes while it waits for the next day. It keeps the rules of OLD-2
 * (code-sorts/work.ts) for a budget, pauses and tries. Each look:
 *
 * - **Starts agent jobs** as the person who started the comparison, each with up to `BATCH_RULES` rules and the wishes that they are
 *   compared with, on the model that sorts. As many at once as the organisation allows but one, so that somebody else's job has a place.
 *   Rules without a usable answer are asked about once more, a few at a time.
 * - **Pauses** when the budget is spent, when the organisation's agent jobs reached the limit of the day (it goes on by itself), after
 *   three jobs that failed one after another, and when the agent cannot work.
 * - **Is done** when no rule waits for an agent. One that follows (follow.ts) goes on by itself with what is new.
 *
 * A comparison that is stopped starts nothing more; a job at work ends and its answer counts. Whoever changes a comparison holds its row.
 * Logs hold ids, codes and counts.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { FlagKey, RuleReasonPause } from '@nexgile/platform-client'
import { agentLimit } from '../../agent-limits/limits.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { createAgentJobWith } from '../agent-jobs/service.ts'
import { reasonOfRefusal } from '../feature-updates.ts'
import { AGAIN_RULES, BATCH_RULES, firstBatch } from './batches.ts'
import type { RuleReasonsEnv } from './env.ts'
import { FULL_DEPTH_FLAG, said } from './events.ts'
import { queueGather } from './gather.ts'
import { MATCH_TICKETS_KIND } from './kind.ts'
import { askedInVain, endJob, insertJob, jobOf, pairsOf, readCheck, runningJobs, waitingRules, writeCheck, type CheckRow } from './store.ts'

export const RULE_REASONS_WORK_JOB = 'specs.rule_reasons.work'
export const RULE_REASONS_FINISHED_SUBSCRIBER = 'rule_reasons.job_finished'
/** How often a comparison that waits for the next day is looked at. */
export const WAITING_EVERY_MS = 900_000
/** After a failed job nothing starts for this long, after two in a row twice as long: a fault that passes costs few tries. */
export const FAILED_WAIT_MS = 60_000
/** How long after a job that found no free machine the next one is tried. */
export const NO_MACHINE_WAIT_MS = 5 * 60_000
/** Jobs that fail one after another before the comparison pauses. */
export const FAILURES_IN_A_ROW = 3
/** How often an agent is asked about a rule. */
export const TRIES = 2
/** A job needs at least this much, in US dollars: with less left the budget is spent. */
export const JOB_LEAST_USD = 0.02
/** And may cost at most this much: twenty rules cost about half a cent with a small model. */
export const JOB_MOST_USD = 0.5
/** Jobs of one comparison at the same time, however many the organisation allows. */
export const JOBS_AT_ONCE = 6
/** What must be on for the agent to compare anything. */
const SWITCHES = [FULL_DEPTH_FLAG, 'specs.agent_drafting'] as const satisfies readonly FlagKey[]
/** Ends of an agent job that say nothing about the rules: the comparison pauses until somebody sees to it. */
const UNAVAILABLE: ReadonlySet<string> = new Set(['no_ai_connection', 'feature_disabled', 'project_read_only'])
/** Ends that say that the plan has no room for a machine now: that is no failed job. */
const NO_MACHINE: ReadonlySet<string> = new Set(['running_limit', 'runner_time_limit', 'plan_limit'])
/** Ends of a job whose agent had no chance to answer: the rules were asked about nothing. */
const NOT_ASKED: ReadonlySet<string> = new Set(['runner_unavailable', 'lost'])

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the work on the reasons of rules is queued in the transaction of the change only')
    },
  }),
)

const usd = (n: number) => Math.round(n * 1e6) / 1e6

/** Has the comparison looked at: now, or at a time, for which one look is enough. */
export async function queueWork(tx: OrgTx, checkId: string, at?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: RULE_REASONS_WORK_JOB, payload: { checkId }, maxAttempts: 5, ...(at ? { runAt: at, dedupeKey: `rule-reasons:${checkId}:${Math.ceil(at.getTime() / FAILED_WAIT_MS)}` } : {}) }, tx)
}

/** Why no agent can work for this person now, a code; null when one can. Whether they still may is asked with each job. */
export function whyUnavailable(env: Pick<RuleReasonsEnv, 'switchOn'>, orgId: string, userId: string | null): string | null {
  if (!userId) return 'no_person'
  return SWITCHES.every((key) => env.switchOn(key, { orgId, userId })) ? null : 'feature_disabled'
}

/** It is reading or comparing, or waits for the next day. */
export const worksByItself = (c: Pick<CheckRow, 'state' | 'pause'>) => c.state === 'reading' || c.state === 'running' || (c.state === 'paused' && c.pause === 'daily_limit')

/** Pauses a comparison that works by itself; one that waited for the next day before says nothing again. */
async function pause(env: RuleReasonsEnv, tx: OrgTx, c: CheckRow, why: RuleReasonPause, error: string | null): Promise<void> {
  const at = new Date(env.now())
  // somebody stopped it in between
  if (!worksByItself(c)) return
  if (why === 'daily_limit') await queueWork(tx, c.id, new Date(at.getTime() + WAITING_EVERY_MS))
  if (c.state === 'paused' && c.pause === why) return
  await writeCheck(tx, { ...c, state: 'paused', pause: why, error, endedAt: null }, at)
  await said(tx, env.events, null, c, 'paused', { reason: why })
  env.logger.info('Reasons of rules: the comparison paused', { event: 'specs.rule_reasons.paused', check_id: c.id, reason: why, ...(error ? { error } : {}) })
}

export async function pauseWith(env: RuleReasonsEnv, orgId: string, id: string, why: RuleReasonPause, error: string | null): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const now = await readCheck(tx, { id }, { lock: true })
      if (now) await pause(env, tx, now, why, error)
    },
    { name: 'specs.rule_reasons.pause' },
  )
}

/** The refusal of a job, which can come after a write: everything is rolled back, and the pause is written by itself. */
class Refused extends Error {
  constructor(readonly refusal: ApiError) {
    super(`no job that compares rules: ${refusal.code}`)
  }
}

export async function workCheck(env: RuleReasonsEnv, orgId: string, id: string): Promise<void> {
  const check = await env.db.withOrg(orgId, (tx) => readCheck(tx, { id }), { name: 'specs.rule_reasons.work_read' })
  if (!check || !worksByItself(check) || check.state === 'reading') return
  const userId = check.startedBy
  const run = { ...(userId ? { userId } : {}), name: 'specs.rule_reasons.work' }
  const unavailable = whyUnavailable(env, orgId, userId)
  if (unavailable) return pauseWith(env, orgId, id, 'agent_unavailable', unavailable)
  try {
    // each job in a transaction of its own: a refusal takes back nothing that started before it
    while ((await env.db.withOrg(orgId, (tx) => look(env, tx, id), run)) === 'started');
  } catch (err) {
    if (!(err instanceof Refused)) throw err
    const reason = reasonOfRefusal(err.refusal)
    if (reason === 'cost_limit' || reason === 'jobs_limit') return pauseWith(env, orgId, id, 'daily_limit', null)
    await pauseWith(env, orgId, id, 'agent_unavailable', err.refusal.code === 'agent_not_ready' ? 'agent_not_ready' : reason)
  }
}

/** The rules of the next job; what was asked in vain comes last, a few at a time. */
async function nextRules(tx: OrgTx, projectId: string, running: readonly string[]): Promise<string[]> {
  const waiting = await waitingRules(tx, projectId, { tries: TRIES, not: running, limit: BATCH_RULES })
  if (waiting.length === 0) return []
  const tries = waiting[0]!.tries
  const same = waiting.filter((w) => w.tries === tries)
  const wishes = Map.groupBy((await pairsOf(tx, projectId, same.map((w) => w.ruleId))).filter((p) => p.waits && p.decision === null), (p) => p.ruleId)
  return firstBatch(same.map((w) => ({ id: w.ruleId, wishes: (wishes.get(w.ruleId) ?? []).map((p) => p.wishId) })), tries === 0 ? BATCH_RULES : AGAIN_RULES).map((w) => w.id)
}

async function look(env: RuleReasonsEnv, tx: OrgTx, id: string): Promise<'started' | 'over'> {
  const at = new Date(env.now())
  const check = await readCheck(tx, { id }, { lock: true })
  if (!check?.startedBy || !worksByItself(check) || check.state === 'reading') return 'over'
  const jobs = env.jobs()
  const running = await runningJobs(tx, id)
  const places = Math.min(JOBS_AT_ONCE, Math.max(1, (await agentLimit(tx, 'jobsAtOnce', jobs.config.orgConcurrentJobs)) - 1))
  if (running.length >= places) return 'over'
  const ruleIds = await nextRules(tx, check.projectId, running.flatMap((j) => j.ruleIds))
  // with the reason of the last job: whoever reads the page can see to it
  if (check.failures >= FAILURES_IN_A_ROW) {
    if (running.length === 0) await pause(env, tx, check, 'failures', check.error)
    return 'over'
  }
  if (ruleIds.length === 0) {
    if (running.length > 0) return 'over'
    await writeCheck(tx, { ...check, state: 'done', pause: null, error: null, failures: 0, endedAt: at }, at)
    await said(tx, env.events, null, check, 'done')
    env.logger.info('Reasons of rules: every rule was compared', { event: 'specs.rule_reasons.done', check_id: id })
    return 'over'
  }
  const room = usd(check.budgetUsd - check.spentUsd - running.reduce((n, j) => n + j.maxCostUsd, 0))
  if (room < JOB_LEAST_USD) {
    // a job at work may cost less than it may
    if (running.length === 0) await pause(env, tx, check, 'budget', null)
    return 'over'
  }
  const maxCostUsd = Math.min(jobs.config.jobMaxCostUsd, JOB_MOST_USD, room)
  let job: { id: string }
  try {
    await refuseWhenNotReady(tx, check.projectId, env.hostedModel)
    job = await createAgentJobWith(jobs, tx, { projectId: check.projectId, kind: MATCH_TICKETS_KIND, requestedBy: check.startedBy, source: 'automation', maxCostUsd, ruleReasons: { checkId: id, rules: ruleIds.length } })
  } catch (err) {
    if (err instanceof ApiError) throw new Refused(err)
    throw err
  }
  await insertJob(tx, check, { id: Bun.randomUUIDv7(), agentJobId: job.id, ruleIds, chars: 0, maxCostUsd }, at)
  if (check.state !== 'running') {
    await writeCheck(tx, { ...check, state: 'running', pause: null, error: null, endedAt: null }, at)
    await said(tx, env.events, null, check, 'continued')
  }
  return 'started'
}

/** An agent job that ended: what it cost, and which rules it gave no usable answer for. The next look starts the next one. */
export async function onJobFinished(env: RuleReasonsEnv, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { kind?: string }
  if (data.kind !== MATCH_TICKETS_KIND || !entry.objectId) return
  const jobId = entry.objectId
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const mine = await jobOf(tx, jobId)
      const check = mine && (await readCheck(tx, { id: mine.checkId }, { lock: true }))
      // delivered twice: the first one ended it, maybe while this one waited for the row
      const open = check && (await jobOf(tx, jobId))
      if (!open) return
      const at = new Date(env.now())
      const [job] = await tx.named('specs.rule_reasons.agent_job_end')<{ status: string; error: string | null; detail: string | null; costUsd: number | null; started: boolean }>`
        select status, error_code as error, error_detail as detail, cost_usd::float8 as "costUsd", started_at is not null as started from agent_jobs where org_id = ${tx.orgId} and id = ${jobId}`
      const error = job?.error ?? null
      // a runner that went away with the work says nothing about its cost: then its limit counts, never nothing
      const cost = job?.costUsd ?? (job?.started && job.status === 'failed' ? open.maxCostUsd : 0)
      const unavailable = job?.status === 'refused' || UNAVAILABLE.has(error ?? '')
      const canceled = !unavailable && job?.status === 'canceled'
      const noMachine = job?.status === 'failed' && NO_MACHINE.has(error ?? '')
      const calledOff = unavailable || canceled || noMachine
      const waits = new Set((await pairsOf(tx, check.projectId, open.ruleIds)).filter((p) => p.waits && p.decision === null).map((p) => p.ruleId))
      if (!calledOff && !NOT_ASKED.has(error ?? '') && !(job?.detail ?? '').startsWith('prepare:')) await askedInVain(tx, [...waits], TRIES, at)
      await endJob(tx, open.id, { costUsd: usd(cost), error }, at)
      // rules that a person decided meanwhile leave nothing to answer: that is no failure either
      const failed = open.answered === 0 && !calledOff && waits.size > 0
      const failures = open.answered > 0 ? 0 : check.failures + Number(failed)
      // one that is paused already says why it was
      const whyNot = check.state === 'paused' ? check.error : failed ? (error ?? 'no_verdict') : failures === 0 ? null : check.error
      // somebody canceled the agent's job: that stops the comparison too
      const next: CheckRow = { ...check, spentUsd: usd(check.spentUsd + cost), failures, error: whyNot, ...(canceled && check.state === 'running' ? { state: 'stopped' as const } : {}) }
      await writeCheck(tx, next, at)
      if (next.state !== check.state) await said(tx, env.events, null, check, 'stopped')
      if (unavailable) await pause(env, tx, next, 'agent_unavailable', error ?? 'no_ai_connection')
      await queueWork(tx, check.id, noMachine ? new Date(at.getTime() + NO_MACHINE_WAIT_MS) : failed ? new Date(at.getTime() + failures * FAILED_WAIT_MS) : undefined)
    },
    { name: 'specs.rule_reasons.job_finished' },
  )
}

/** Has a comparison read again what is there, and then compared what is new of it. The caller holds its row. */
export async function readAgain(env: Pick<RuleReasonsEnv, 'now'>, tx: OrgTx, check: CheckRow, more: Partial<CheckRow>, why: string): Promise<CheckRow> {
  const next: CheckRow = { ...check, ...more, state: 'reading', pause: null, error: null, failures: 0, turn: 'tickets', reading: check.reading + 1, endedAt: null }
  await writeCheck(tx, next, new Date(env.now()))
  await queueGather(tx, next, why)
  return next
}

/** Follows the end of agent jobs. Returns the function that ends it. */
export const watchRuleReasons = (envOf: () => RuleReasonsEnv): (() => void) => onSpecsActivity(RULE_REASONS_FINISHED_SUBSCRIBER, ['specs.agent_job.finished'], (entry) => onJobFinished(envOf(), entry))

export function registerWork(registry: JobRegistry, envOf: () => RuleReasonsEnv): void {
  if (registry.has(RULE_REASONS_WORK_JOB)) return
  registry.register(RULE_REASONS_WORK_JOB, {
    samplePayload: { checkId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      if (ctx.orgId && typeof payload.checkId === 'string') await workCheck(envOf(), ctx.orgId, payload.checkId)
    },
  })
}
