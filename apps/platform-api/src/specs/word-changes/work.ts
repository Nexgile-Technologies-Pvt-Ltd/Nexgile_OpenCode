/**
 * OLD-6: the work of the agents on a change of words, without a person who starts each job. The job `specs.word_changes.work` looks at one
 * change: when it starts or goes on, when an agent job ended, and every 15 minutes while it waits for the next day. It keeps the rules
 * of RPO-7 for a budget, pauses and tries, as the sorting of code does (code-sorts/work.ts). Each look:
 *
 * - **Starts agent jobs** as the person who started it: for the ten texts of the trial, then for all. A rule that is written again is
 *   read beside its code by another agent, once enough of them wait or nothing else is left.
 * - **Pauses** when the budget is spent, when the organisation's agent jobs reached the limit of the day (it goes on by itself), after
 *   three jobs that failed one after another, and when the agent cannot work.
 * - **Is ready** when no text waits for an agent. Nothing is in a document then: a person puts it there (put.ts).
 *
 * A change that is stopped starts nothing more; a job at work ends and its answer counts, so nothing is paid twice. Whoever changes a
 * change of words holds its row. Logs hold ids, codes and counts.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { WORD_CHANGE_LIMITS, type FlagKey, type WordChangePause } from '@nexgile/platform-client'
import { agentLimit } from '../../agent-limits/limits.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { createAgentJobWith } from '../agent-jobs/service.ts'
import { reasonOfRefusal } from '../feature-updates.ts'
import { withCheck, withReading, withRewriting } from './course.ts'
import type { WordChangesEnv } from './env.ts'
import { BATCH, firstBatch, tokensOf } from './estimate.ts'
import { said, WORD_CHANGES_FLAG } from './events.ts'
import { WORD_CHANGE_KINDS } from './kind.ts'
import { countTexts, endJob, insertJob, jobOf, nextTexts, readChange, runningJobs, textsByIds, writeChange, writeTexts, type ChangeRow, type JobRow, type TextRow, type WordStep } from './store.ts'

export const WORD_CHANGES_WORK_JOB = 'specs.word_changes.work'
export const WORD_CHANGES_FINISHED_SUBSCRIBER = 'word_changes.job_finished'
const L = WORD_CHANGE_LIMITS
/** How often a change that waits for the next day is looked at. */
export const WAITING_EVERY_MS = 900_000
/** After a failed job nothing starts for this long, after two in a row twice as long: a fault that passes costs few tries. */
export const FAILED_WAIT_MS = 60_000
/** How long after a job that found no free machine the next one is tried. */
export const NO_MACHINE_WAIT_MS = 5 * 60_000
/** A job needs at least this much, in US dollars: with less left the budget is spent. */
export const JOB_LEAST_USD = 0.02
/** Jobs of one change at the same time, however many the organisation allows. */
export const JOBS_AT_ONCE = 8
/** What must be on for the agent to do anything. */
const SWITCHES = [WORD_CHANGES_FLAG, 'specs.agent_drafting'] as const satisfies readonly FlagKey[]
/** Ends of an agent job that say nothing about the texts: the change pauses until somebody sees to it. */
const UNAVAILABLE: ReadonlySet<string> = new Set(['no_ai_connection', 'feature_disabled', 'project_read_only'])
/** Ends that say that the plan has no room for a machine now: that is no failed job. */
const NO_MACHINE: ReadonlySet<string> = new Set(['running_limit', 'runner_time_limit', 'plan_limit', 'budget_ended'])
/** Ends of a job whose agent had no chance to answer. */
const NOT_ASKED: ReadonlySet<string> = new Set(['runner_unavailable', 'lost'])

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the work on a change of words is queued in the transaction of the change only')
    },
  }),
)

const usd = (n: number) => Math.round(n * 1e6) / 1e6

/** Has the change looked at: now, or at a time, for which one look is enough. */
export async function queueWork(tx: OrgTx, changeId: string, at?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: WORD_CHANGES_WORK_JOB, payload: { changeId }, maxAttempts: 5, ...(at ? { runAt: at, dedupeKey: `word-change:${changeId}:${Math.ceil(at.getTime() / FAILED_WAIT_MS)}` } : {}) }, tx)
}

/** The refusal of a job, which can come after a write: everything is rolled back, and the pause is written by itself. */
class Refused extends Error {
  constructor(readonly refusal: ApiError) {
    super(`no job for a change of words: ${refusal.code}`)
  }
}

/** The agents work on it, or wait for the next day. */
const worksByItself = (c: Pick<ChangeRow, 'state' | 'pause'>) => (c.state === 'trial' || c.state === 'making') && (c.pause === null || c.pause === 'daily_limit')
/** What the agents may cost in all until the change is ready. */
const budgetOf = (c: ChangeRow): number => (c.state === 'trial' ? L.trialUsd : (c.budgetUsd ?? 0))

export async function workChange(env: WordChangesEnv, orgId: string, changeId: string): Promise<void> {
  const change = await env.db.withOrg(orgId, (tx) => readChange(tx, changeId), { name: 'specs.word_changes.work_read' })
  if (!change || !worksByItself(change)) return
  const userId = change.startedBy
  const run = { ...(userId ? { userId } : {}), name: 'specs.word_changes.work' }
  const pauseFor = (why: WordChangePause, error: string | null) =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const now = await readChange(tx, changeId, { lock: true })
        if (now) await pause(env, tx, now, why, error)
      },
      run,
    )
  const unavailable = whyUnavailable(env, orgId, userId)
  if (unavailable) return pauseFor('agent_unavailable', unavailable)
  try {
    // each job in a transaction of its own: a refusal takes back nothing that started before it
    while ((await env.db.withOrg(orgId, (tx) => look(env, tx, changeId), run)) === 'started');
  } catch (err) {
    if (!(err instanceof Refused)) throw err
    const reason = reasonOfRefusal(err.refusal)
    if (reason === 'cost_limit' || reason === 'jobs_limit') return pauseFor('daily_limit', null)
    await pauseFor('agent_unavailable', err.refusal.code === 'agent_not_ready' ? 'agent_not_ready' : reason)
  }
}

/** Why no agent can work for this person now, a code; null when one can. Whether they still may is asked with each job. */
function whyUnavailable(env: WordChangesEnv, orgId: string, userId: string | null): string | null {
  if (!userId) return 'no_person'
  return SWITCHES.every((key) => env.switchOn(key, { orgId, userId })) ? null : 'feature_disabled'
}

/** Pauses a change that works by itself; one that waited for the next day before says nothing again. */
async function pause(env: WordChangesEnv, tx: OrgTx, change: ChangeRow, why: WordChangePause, error: string | null): Promise<void> {
  const at = new Date(env.now())
  // somebody stopped it in between
  if (!worksByItself(change)) return
  if (why === 'daily_limit') await queueWork(tx, change.id, new Date(at.getTime() + WAITING_EVERY_MS))
  if (change.pause === why) return
  await writeChange(tx, { ...change, pause: why, error }, at)
  await said(tx, env.events, null, change, 'paused', { reason: why })
  env.logger.info('Change of words: the agents pause', { event: 'specs.word_changes.paused', change_id: change.id, reason: why, ...(error ? { error } : {}) })
}

/** The next job: sentences to read, or rules to write again; those to check once a job is full of them, or when nothing else brings more. */
async function nextJob(tx: OrgTx, change: ChangeRow, running: readonly JobRow[]): Promise<{ step: WordStep; texts: TextRow[] } | null> {
  const batch = async (step: WordStep) => firstBatch(step, await nextTexts(tx, change.id, { step, trial: change.state === 'trial', limit: BATCH[step].texts * 2 }))
  if (change.way === 'exchange') {
    const texts = await batch('read')
    return texts.length > 0 ? { step: 'read', texts } : null
  }
  const toCheck = await batch('check')
  if (toCheck.length >= BATCH.check.texts) return { step: 'check', texts: toCheck }
  const toWrite = await batch('write')
  if (toWrite.length > 0) return { step: 'write', texts: toWrite }
  return toCheck.length > 0 && !running.some((j) => j.step === 'write') ? { step: 'check', texts: toCheck } : null
}

async function look(env: WordChangesEnv, tx: OrgTx, changeId: string): Promise<'started' | 'over'> {
  const at = new Date(env.now())
  const change = await readChange(tx, changeId, { lock: true })
  if (!change?.startedBy || !worksByItself(change)) return 'over'
  const jobs = env.jobs()
  const running = await runningJobs(tx, changeId)
  const places = Math.min(JOBS_AT_ONCE, Math.max(1, (await agentLimit(tx, 'jobsAtOnce', jobs.config.orgConcurrentJobs)) - 1))
  if (running.length >= places) return 'over'
  const next = await nextJob(tx, change, running)
  if (!next) {
    if (running.length === 0) await isMade(env, tx, change, at)
    return 'over'
  }
  // with the reason of the last job: whoever reads the page can see to it
  if (change.failures >= L.failuresInARow) {
    await pause(env, tx, change, 'failures', change.error)
    return 'over'
  }
  const room = usd(budgetOf(change) - change.spentUsd - running.reduce((n, j) => n + j.maxCostUsd, 0))
  if (room < JOB_LEAST_USD) {
    // a job at work may cost less than it may
    if (running.length === 0) await pause(env, tx, change, 'budget', null)
    return 'over'
  }
  const maxCostUsd = Math.min(jobs.config.jobMaxCostUsd, room)
  let job: { id: string }
  try {
    await refuseWhenNotReady(tx, change.projectId, env.hostedModel)
    job = await createAgentJobWith(jobs, tx, {
      projectId: change.projectId,
      kind: WORD_CHANGE_KINDS[next.step],
      requestedBy: change.startedBy,
      source: 'automation',
      maxCostUsd,
      wordChange: { changeId, texts: next.texts.length },
    })
  } catch (err) {
    if (err instanceof ApiError) throw new Refused(err)
    throw err
  }
  const size = { n: next.texts.length, chars: next.texts.reduce((n, t) => n + t.before.length, 0) }
  await insertJob(tx, change, { id: Bun.randomUUIDv7(), agentJobId: job.id, step: next.step, textIds: next.texts.map((t) => t.id), tokens: tokensOf(next.step, size), maxCostUsd }, at)
  if (change.pause !== null) {
    await writeChange(tx, { ...change, pause: null, error: null }, at)
    await said(tx, env.events, null, change, 'continued')
  }
  return 'started'
}

/** No text waits any more: of the trial, and a person looks at it; or of all, and they can go into the documents. */
async function isMade(env: WordChangesEnv, tx: OrgTx, change: ChangeRow, at: Date): Promise<void> {
  if (change.pause !== null) await writeChange(tx, { ...change, pause: null, error: null }, at)
  if (change.state === 'trial') return said(tx, env.events, null, change, 'tried')
  const rules = (await countTexts(tx, [change.id])).filter((c) => c.kind === 'rule' && c.state === 'made').reduce((n, c) => n + c.n, 0)
  await writeChange(tx, { ...change, state: 'ready', pause: null, error: null, failures: 0 }, at)
  await said(tx, env.events, null, change, 'ready', { rules })
  env.logger.info('Change of words: all new words are made', { event: 'specs.word_changes.ready', change_id: change.id, rules })
}

const KINDS: ReadonlySet<string> = new Set(Object.values(WORD_CHANGE_KINDS))

/** A text that an answer left out, or that no answer came for, is asked about once more, and then a person sees to it. */
const unanswered = (t: TextRow, words: ChangeRow['words']): TextRow => (t.step === 'read' ? withReading(t, undefined, words) : t.step === 'write' ? withRewriting(t, undefined) : withCheck(t, undefined))

/** An agent job that ended: what it cost, and which texts it gave no usable answer for. The next look starts the next one. */
export async function onJobFinished(env: WordChangesEnv, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { kind?: string }
  if (!KINDS.has(data.kind ?? '') || !entry.objectId) return
  const jobId = entry.objectId
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const mine = await jobOf(tx, jobId)
      const change = mine && (await readChange(tx, mine.changeId, { lock: true }))
      // delivered twice: the first one ended it, maybe while this one waited for the row
      const open = change && (await jobOf(tx, jobId))
      if (!open) return
      const at = new Date(env.now())
      const [job] = await tx.named('specs.word_changes.agent_job_end')<{ status: string; error: string | null; detail: string | null; costUsd: number | null; started: boolean }>`
        select status, error_code as error, error_detail as detail, cost_usd::float8 as "costUsd", started_at is not null as started from agent_jobs where org_id = ${tx.orgId} and id = ${jobId}`
      const error = job?.error ?? null
      // a runner that went away with the work says nothing about its cost: then its limit counts, never nothing
      const cost = job?.costUsd ?? (job?.started && job.status === 'failed' ? open.maxCostUsd : 0)
      const unavailable = job?.status === 'refused' || UNAVAILABLE.has(error ?? '')
      const canceled = !unavailable && job?.status === 'canceled'
      const noMachine = job?.status === 'failed' && NO_MACHINE.has(error ?? '')
      const calledOff = unavailable || canceled || noMachine
      const left = (await textsByIds(tx, change.id, open.textIds)).filter((t) => t.state === 'waiting' && t.step === open.step)
      if (!calledOff && !NOT_ASKED.has(error ?? '') && !(job?.detail ?? '').startsWith('prepare:')) await writeTexts(tx, left.map((t) => unanswered(t, change.words)), at)
      await endJob(tx, open.id, { costUsd: usd(cost), error }, at)
      const failed = open.answered === 0 && !calledOff && left.length > 0
      const failures = open.answered > 0 ? 0 : change.failures + Number(failed)
      // one that is paused already says why it was
      const whyNot = change.pause !== null ? change.error : failed ? (error ?? 'no_verdict') : failures === 0 ? null : change.error
      const works = change.state === 'trial' || change.state === 'making'
      // somebody canceled the agent's job: that stops the change too
      const next: ChangeRow = { ...change, spentUsd: usd(change.spentUsd + cost), failures, error: works ? whyNot : change.error, ...(canceled && works ? { state: 'stopped' as const, pause: null, error: null } : {}) }
      await writeChange(tx, next, at)
      if (next.state !== change.state) await said(tx, env.events, null, change, 'stopped')
      if (unavailable) await pause(env, tx, next, 'agent_unavailable', error ?? 'no_ai_connection')
      await queueWork(tx, change.id, noMachine ? new Date(at.getTime() + NO_MACHINE_WAIT_MS) : failed ? new Date(at.getTime() + failures * FAILED_WAIT_MS) : undefined)
    },
    { name: 'specs.word_changes.job_finished' },
  )
}

/** Follows the end of agent jobs. Returns the function that ends it. */
export const watchWordChanges = (envOf: () => WordChangesEnv): (() => void) => onSpecsActivity(WORD_CHANGES_FINISHED_SUBSCRIBER, ['specs.agent_job.finished'], (entry) => onJobFinished(envOf(), entry))

export function registerWork(registry: JobRegistry, envOf: () => WordChangesEnv): void {
  if (registry.has(WORD_CHANGES_WORK_JOB)) return
  registry.register(WORD_CHANGES_WORK_JOB, {
    samplePayload: { changeId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      if (ctx.orgId && typeof payload.changeId === 'string') await workChange(envOf(), ctx.orgId, payload.changeId)
    },
  })
}
