/**
 * PAS-1: the work on a history, without a person who starts each job. The job `specs.past_work.work` looks at one reading: when it
 * starts or goes on, when a repository is read, when an agent job ended, and every 15 minutes while it waits for the next day.
 * It keeps the rules of the sorting of code (`code-sorts/work.ts`) for a budget, pauses and tries. Each look:
 *
 * - **Joins** what belongs together, once every repository is read (joining.ts).
 * - **Has it read** by a quick model, `PAST_WORK_PROMPT_LIMITS.works` pieces of work in one job, the newest first, so that a budget
 *   that ends early was spent on what people remember. As many jobs at once as the organisation allows but one. Where a project has
 *   no features yet, the first job goes alone: the others use the names that it gave.
 * - **Puts items together** when there are more than `GATHER_FROM`: a list of thousands is read by nobody.
 * - **Makes phases** of them, at most ten in all.
 *
 * It pauses when the budget is spent, when the organisation's agent jobs reached the limit of the day (it goes on by itself), after
 * three jobs that failed one after another, and when the agent cannot work. One that is stopped starts nothing more; a job at
 * work ends and its answer counts. Everything it makes is a proposal: no work item is made here.
 *
 * Whoever changes a reading holds its row. Logs hold ids, codes and counts.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { PAST_WORK_LIMITS, type FlagKey, type PastWorkPause } from '@nexgile/platform-client'
import { PAST_WORK_PROMPT_LIMITS, worksThatFit } from '@nexgile/spec-model/past-work'
import { agentLimit } from '../../agent-limits/limits.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { createAgentJobWith } from '../agent-jobs/service.ts'
import { reasonOfRefusal } from '../feature-updates.ts'
import type { PastWorkEnv } from './env.ts'
import { FULL_DEPTH_FLAG, said } from './events.ts'
import { isCollected, joinHistory } from './joining.ts'
import { READ_PAST_WORK_KIND } from './kind.ts'
import { plainPhases } from './phases.ts'
import { phaseTask, placed, type PhaseTask } from './phasing.ts'
import { Features, worksToRead } from './reading.ts'
import {
  countTry,
  countWaiting,
  datesOfPhases,
  endJob,
  insertItems,
  insertJob,
  insertPhases,
  itemsWithoutPhase,
  jobOf,
  looseSources,
  newFeatureNames,
  nextBundles,
  phasesOf,
  putIntoPhases,
  readPastWork,
  repositoriesOf,
  runningJobs,
  setGathered,
  settleBundles,
  sourcesOfBundles,
  writePastWork,
  type ItemRow,
  type JobRow,
  type PastWorkRow,
  type PastWorkStep,
} from './store.ts'

export const PAST_WORK_WORK_JOB = 'specs.past_work.work'
export const PAST_WORK_FINISHED_SUBSCRIBER = 'past_work.job_finished'
const L = PAST_WORK_LIMITS
/** How often a reading that waits for the next day is looked at. */
export const WAITING_EVERY_MS = 900_000
/** After a failed job nothing starts for this long, after two in a row twice as long: a fault that passes costs few tries. */
export const FAILED_WAIT_MS = 60_000
/** How long after a job that found no free machine the next one is tried. */
export const NO_MACHINE_WAIT_MS = 5 * 60_000
/** A job needs at least this much, in US dollars: with less left the budget is spent. */
export const JOB_LEAST_USD = 0.02
/** What one job may cost at most: it is little work, and what it does not use is not free for another one while it runs. */
export const JOB_MOST_USD = 0.25
/** Jobs of one reading at the same time, however many the organisation allows. */
export const JOBS_AT_ONCE = 8
/** Pieces of work of a job that asks once more: what made the answer unusable is one of them. */
export const AGAIN_WORKS = 30
/** Times that agents are asked about a piece of work before its own title has to do. */
export const TRIES = 3
/** More items than this are put together, until about `GATHER_TO` are left. */
export const GATHER_FROM = 600
export const GATHER_TO = 400
/** What must be on for the agent to read anything. */
const SWITCHES = [FULL_DEPTH_FLAG, 'specs.agent_drafting'] as const satisfies readonly FlagKey[]
/** Ends of an agent job that say nothing about the work: the reading pauses until somebody sees to it. */
const UNAVAILABLE: ReadonlySet<string> = new Set(['no_ai_connection', 'feature_disabled', 'project_read_only'])
/** Ends that say that the plan has no room for a machine now: that is no failed job. */
const NO_MACHINE: ReadonlySet<string> = new Set(['running_limit', 'runner_time_limit', 'plan_limit', 'budget_ended'])
/** Ends of a job whose agent had no chance to answer: nobody was asked about anything. */
const NOT_ASKED: ReadonlySet<string> = new Set(['runner_unavailable', 'lost'])

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the work on a history is queued in the transaction of the change only')
    },
  }),
)

const usd = (n: number) => Math.round(n * 1e6) / 1e6

/** Has the reading looked at: now, or at a time, for which one look is enough. */
export async function queueWork(tx: OrgTx, pastWorkId: string, at?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: PAST_WORK_WORK_JOB, payload: { pastWorkId }, maxAttempts: 5, ...(at ? { runAt: at, dedupeKey: `past-work:${pastWorkId}:${Math.ceil(at.getTime() / FAILED_WAIT_MS)}` } : {}) }, tx)
}

/** The refusal of a job, which can come after a write: everything is rolled back, and the pause is written by itself. */
class Refused extends Error {
  constructor(readonly refusal: ApiError) {
    super(`no job that reads past work: ${refusal.code}`)
  }
}

/** It is at work, or waits for the next day. */
const worksByItself = (p: Pick<PastWorkRow, 'state' | 'pause'>) => p.state === 'collecting' || p.state === 'reading' || p.state === 'phases' || (p.state === 'paused' && p.pause === 'daily_limit')

/** Why no agent can work for this person now, a code; null when one can. Whether they still may is asked with each job. */
export function whyUnavailable(env: PastWorkEnv, orgId: string, userId: string | null): string | null {
  if (!userId) return 'no_person'
  return SWITCHES.every((key) => env.switchOn(key, { orgId, userId })) ? null : 'feature_disabled'
}

/** Pauses a reading that works by itself; one that waited for the next day before says nothing again. */
async function pause(env: PastWorkEnv, tx: OrgTx, p: PastWorkRow, why: PastWorkPause, error: string | null): Promise<void> {
  const at = new Date(env.now())
  // somebody stopped it in between
  if (!worksByItself(p)) return
  if (why === 'daily_limit') await queueWork(tx, p.id, new Date(at.getTime() + WAITING_EVERY_MS))
  if (p.state === 'paused' && p.pause === why) return
  await writePastWork(tx, { ...p, state: 'paused', pause: why, error, endedAt: null }, at)
  await said(tx, env.events, null, p, 'paused', { reason: why })
  env.logger.info('Past work: the reading paused', { event: 'specs.past_work.paused', past_work_id: p.id, reason: why, ...(error ? { error } : {}) })
}

export async function pauseWith(env: PastWorkEnv, orgId: string, id: string, why: PastWorkPause, error: string | null): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const now = await readPastWork(tx, id, { lock: true })
      if (now) await pause(env, tx, now, why, error)
    },
    { name: 'specs.past_work.pause' },
  )
}

/** Where a reading that was paused or stopped goes on. */
export async function stateNow(tx: OrgTx, pastWorkId: string): Promise<'collecting' | 'reading'> {
  if (!isCollected(await repositoriesOf(tx, pastWorkId))) return 'collecting'
  return (await looseSources(tx, pastWorkId, null, 1)).length > 0 ? 'collecting' : 'reading'
}

export async function workPastWork(env: PastWorkEnv, orgId: string, id: string): Promise<void> {
  const past = await env.db.withOrg(orgId, (tx) => readPastWork(tx, id), { name: 'specs.past_work.work_read' })
  if (!past || !worksByItself(past)) return
  const userId = past.startedBy
  const run = { ...(userId ? { userId } : {}), name: 'specs.past_work.work' }
  const unavailable = whyUnavailable(env, orgId, userId)
  if (unavailable) return pauseWith(env, orgId, id, 'agent_unavailable', unavailable)
  const scope = await env.personScope({ orgId, projectId: past.projectId, userId: userId! })
  if (past.state === 'collecting') await joinHistory(env, orgId, id, run)
  try {
    // each step in a transaction of its own: a refusal takes back nothing that started before it
    while ((await env.db.withOrg(orgId, (tx) => look(env, tx, id, scope?.readable ?? null), run)) === 'more');
  } catch (err) {
    if (!(err instanceof Refused)) throw err
    const reason = reasonOfRefusal(err.refusal)
    if (reason === 'cost_limit' || reason === 'jobs_limit') return pauseWith(env, orgId, id, 'daily_limit', null)
    await pauseWith(env, orgId, id, 'agent_unavailable', err.refusal.code === 'agent_not_ready' ? 'agent_not_ready' : reason)
  }
}

/** The next job; `wait`: those at work come first; `again`: something was written, and the next look goes on; `hidden`: what is left is in repositories that the person may not open. */
type Next = { step: PastWorkStep; subjectIds: string[]; maxCostUsd: number } | 'wait' | 'again' | 'hidden' | 'done'

/** The pieces of work of one job. Pieces that no agent answered for are asked about in smaller parts, and in the end their own titles have to do. */
async function nextRead(env: PastWorkEnv, tx: OrgTx, past: PastWorkRow, running: readonly JobRow[], readable: ReadonlySet<string> | null): Promise<Next | null> {
  const waiting = await countWaiting(tx, past.id)
  if (waiting.bundles === 0) return running.some((j) => j.step === 'read') ? 'wait' : null
  const features = await Features.of(tx, past.projectId)
  if (running.length > 0 && features.list.length === 0 && (await newFeatureNames(tx, past.id, 1)).length === 0) return 'wait'
  const visible = readable === null ? null : (await repositoriesOf(tx, past.id)).filter((r) => readable.has(r.gitRepositoryId.toLowerCase())).map((r) => r.id)
  const found = await nextBundles(tx, past.id, visible, PAST_WORK_PROMPT_LIMITS.works)
  const tries = found[0]?.tries
  if (tries === undefined) return running.length > 0 ? 'wait' : 'hidden'
  const ids = found.filter((b) => b.tries === tries).slice(0, tries === 0 ? undefined : AGAIN_WORKS).map((b) => b.id)
  const sources = await sourcesOfBundles(tx, ids)
  if (tries >= TRIES) {
    if (past.failures >= L.failuresInARow) return { step: 'read', subjectIds: ids, maxCostUsd: JOB_MOST_USD }
    await keepOwnTitles(tx, past, sources, new Date(env.now()))
    return 'again'
  }
  const { works, bundles } = worksToRead(sources, features)
  return { step: 'read', subjectIds: [...bundles.values()].slice(0, worksThatFit(works)), maxCostUsd: JOB_MOST_USD }
}

/** What no agent said anything about becomes items with the titles that it has. */
async function keepOwnTitles(tx: OrgTx, past: PastWorkRow, sources: Awaited<ReturnType<typeof sourcesOfBundles>>, at: Date): Promise<void> {
  const items = [...Map.groupBy(sources, (s) => s.bundle)].map(([bundle, of]) => {
    const days = of.map((s) => s.at.getTime())
    const title = of.find((s) => s.title !== '')?.title
    return { bundle, title, item: { id: Bun.randomUUIDv7(), title: title ?? '', featureId: null, featureName: null, from: new Date(Math.min(...days)), to: new Date(Math.max(...days)), gathered: false } }
  })
  await insertItems(tx, past, items.filter((i) => i.title !== undefined).map((i) => i.item), at)
  await settleBundles(tx, items.map((i) => (i.title === undefined ? { bundle: i.bundle, itemId: null, leftOut: 'says_nothing' } : { bundle: i.bundle, itemId: i.item.id, leftOut: null })))
}

const featureKey = (i: ItemRow) => i.featureId ?? i.featureName ?? ''
/** How many items these become, when so many are left of one. */
export const gatheredTo = (items: number, share: number) => Math.max(1, Math.round(items * share))

/** Items of one feature that become fewer; `again` when some can stay as they are, null when none is left. */
async function nextGather(env: PastWorkEnv, tx: OrgTx, past: PastWorkRow, running: readonly JobRow[], items: readonly ItemRow[]): Promise<Next | null> {
  if (past.gatherShare === null) {
    if (items.length <= GATHER_FROM) return null
    await writePastWork(tx, { ...past, gatherShare: GATHER_TO / items.length }, new Date(env.now()))
    return 'again'
  }
  const busy = new Set(running.flatMap((j) => (j.step === 'gather' ? j.subjectIds : [])))
  const open = items.filter((i) => !i.gathered)
  if (open.length === 0) return null
  const few: string[] = []
  for (const of of Map.groupBy(open.filter((i) => !busy.has(i.id)), featureKey).values()) {
    const batch = of.slice(0, PAST_WORK_PROMPT_LIMITS.items)
    if (gatheredTo(batch.length, past.gatherShare) > batch.length * 0.8) few.push(...batch.map((i) => i.id))
    else return { step: 'gather', subjectIds: batch.map((i) => i.id), maxCostUsd: JOB_MOST_USD }
  }
  if (few.length === 0) return 'wait'
  await setGathered(tx, few)
  return 'again'
}

export const phaseTaskOf = async (tx: OrgTx, past: PastWorkRow, items: readonly ItemRow[]): Promise<PhaseTask> =>
  phaseTask(items, await phasesOf(tx, past.id), (await repositoriesOf(tx, past.id)).flatMap((r) => r.releases.map((x) => ({ name: x.name, at: Date.parse(x.at) }))))

async function next(env: PastWorkEnv, tx: OrgTx, past: PastWorkRow, running: readonly JobRow[], readable: ReadonlySet<string> | null, room: number): Promise<Next> {
  const read = await nextRead(env, tx, past, running, readable)
  if (read) return read
  const items = await itemsWithoutPhase(tx, past.id)
  const gather = await nextGather(env, tx, past, running, items)
  if (gather) return gather
  if (items.length === 0) return 'done'
  if (running.length > 0) return 'wait'
  const task = await phaseTaskOf(tx, past, items)
  if (task.direct.length > 0) {
    await putIntoPhases(tx, task.direct)
    return 'again'
  }
  // the last step: when no agent can do it, the clearest places and the names of the features have to do
  if (past.failures >= 2 || room < JOB_LEAST_USD) {
    const { phases, items: inside } = placed(plainPhases(task.sections, task.most, []), task.before, await phasesOf(tx, past.id))
    await insertPhases(tx, past, phases, new Date(env.now()))
    await putIntoPhases(tx, inside)
    return 'again'
  }
  return { step: 'phases', subjectIds: [past.id], maxCostUsd: JOB_MOST_USD }
}

async function look(env: PastWorkEnv, tx: OrgTx, id: string, readable: ReadonlySet<string> | null): Promise<'more' | 'over'> {
  const at = new Date(env.now())
  const past = await readPastWork(tx, id, { lock: true })
  if (!past?.startedBy || !worksByItself(past) || past.state === 'collecting' || (past.state === 'paused' && (await stateNow(tx, id)) === 'collecting')) return 'over'
  const userId = past.startedBy
  const jobs = env.jobs()
  const running = await runningJobs(tx, id)
  const places = Math.min(JOBS_AT_ONCE, Math.max(1, (await agentLimit(tx, 'jobsAtOnce', jobs.config.orgConcurrentJobs)) - 1))
  if (running.length >= places) return 'over'
  const room = usd(past.budgetUsd - past.spentUsd - running.reduce((n, j) => n + j.maxCostUsd, 0))
  const job = await next(env, tx, past, running, readable, room)
  if (job === 'again') return 'more'
  if (job === 'wait') return 'over'
  if (job === 'hidden') {
    // BRN-4: what is left is in repositories that the person who started it may not open any more
    await pause(env, tx, past, 'agent_unavailable', 'no_access')
    return 'over'
  }
  if (job === 'done') {
    await datesOfPhases(tx, id)
    await writePastWork(tx, { ...past, state: 'done', pause: null, error: null, failures: 0, gatherShare: null, endedAt: at }, at)
    const phases = await phasesOf(tx, id)
    await said(tx, env.events, null, past, 'done', { phases: phases.length })
    env.logger.info('Past work: the reading is done', { event: 'specs.past_work.done', past_work_id: id, phases: phases.length })
    return 'over'
  }
  // with the reason of the last job: whoever reads the page can see to it
  if (past.failures >= L.failuresInARow) {
    await pause(env, tx, past, 'failures', past.error)
    return 'over'
  }
  if (room < JOB_LEAST_USD) {
    // a job at work may cost less than it may
    if (running.length === 0) await pause(env, tx, past, 'budget', null)
    return 'over'
  }
  const maxCostUsd = Math.min(jobs.config.jobMaxCostUsd, job.maxCostUsd, room)
  let made: { id: string }
  try {
    await refuseWhenNotReady(tx, past.projectId, env.hostedModel)
    made = await createAgentJobWith(jobs, tx, { projectId: past.projectId, kind: READ_PAST_WORK_KIND, requestedBy: userId, source: 'automation', maxCostUsd, pastWork: { pastWorkId: id, step: job.step, works: job.subjectIds.length } })
  } catch (err) {
    if (err instanceof ApiError) throw new Refused(err)
    throw err
  }
  await insertJob(tx, past, { id: Bun.randomUUIDv7(), agentJobId: made.id, step: job.step, subjectIds: job.subjectIds, maxCostUsd }, at)
  const state = job.step === 'phases' ? 'phases' : 'reading'
  if (past.state !== state) {
    await writePastWork(tx, { ...past, state, pause: null, error: null, endedAt: null }, at)
    if (past.state === 'paused') await said(tx, env.events, null, past, 'continued')
  }
  return 'more'
}

/** An agent job that ended: what it cost, and which pieces of work it gave no usable answer for. The next look starts the next one. */
export async function onJobFinished(env: PastWorkEnv, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { kind?: string }
  if (data.kind !== READ_PAST_WORK_KIND || !entry.objectId) return
  const jobId = entry.objectId
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const found = await jobOf(tx, jobId)
      const past = found && (await readPastWork(tx, found.pastWorkId, { lock: true }))
      // delivered twice: the first one ended it, maybe while this one waited for the row
      const open = past && (await jobOf(tx, jobId))
      if (!open) return
      const at = new Date(env.now())
      const [job] = await tx.named('specs.past_work.agent_job_end')<{ status: string; error: string | null; costUsd: number | null; started: boolean }>`
        select status, error_code as error, cost_usd::float8 as "costUsd", started_at is not null as started from agent_jobs where org_id = ${tx.orgId} and id = ${jobId}`
      const error = job?.error ?? null
      // a runner that went away with the work says nothing about its cost: then its limit counts, never nothing
      const cost = job?.costUsd ?? (job?.started && job.status === 'failed' ? open.maxCostUsd : 0)
      const unavailable = job?.status === 'refused' || UNAVAILABLE.has(error ?? '')
      const canceled = !unavailable && job?.status === 'canceled'
      const noMachine = job?.status === 'failed' && NO_MACHINE.has(error ?? '')
      const calledOff = unavailable || canceled || noMachine
      const wasAsked = !calledOff && !NOT_ASKED.has(error ?? '')
      if (wasAsked && open.step === 'read') await countTry(tx, open.subjectIds)
      // the same items twice in vain: they stay as they are
      if (wasAsked && open.step === 'gather' && open.answered === 0 && past.failures > 0) await setGathered(tx, open.subjectIds)
      await endJob(tx, open.id, { costUsd: usd(cost), error }, at)
      const failed = open.answered === 0 && !calledOff
      const failures = open.answered > 0 ? 0 : past.failures + Number(failed)
      // one that is paused already says why it was
      const whyNot = past.state === 'paused' ? past.error : failed ? (error ?? 'no_verdict') : failures === 0 ? null : past.error
      // somebody canceled the agent's job: that stops the reading too
      const stops = canceled && (past.state === 'reading' || past.state === 'phases')
      const after: PastWorkRow = { ...past, spentUsd: usd(past.spentUsd + cost), failures, error: whyNot, ...(stops ? { state: 'stopped' as const } : {}) }
      await writePastWork(tx, after, at)
      if (stops) await said(tx, env.events, null, past, 'stopped')
      if (unavailable) await pause(env, tx, after, 'agent_unavailable', error ?? 'no_ai_connection')
      await queueWork(tx, past.id, noMachine ? new Date(at.getTime() + NO_MACHINE_WAIT_MS) : failed ? new Date(at.getTime() + failures * FAILED_WAIT_MS) : undefined)
    },
    { name: 'specs.past_work.job_finished' },
  )
}

/** Follows the end of agent jobs. Returns the function that ends it. */
export const watchPastWork = (envOf: () => PastWorkEnv): (() => void) => onSpecsActivity(PAST_WORK_FINISHED_SUBSCRIBER, ['specs.agent_job.finished'], (entry) => onJobFinished(envOf(), entry))

export function registerWork(registry: JobRegistry, envOf: () => PastWorkEnv): void {
  if (registry.has(PAST_WORK_WORK_JOB)) return
  registry.register(PAST_WORK_WORK_JOB, {
    samplePayload: { pastWorkId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      if (ctx.orgId && typeof payload.pastWorkId === 'string') await workPastWork(envOf(), ctx.orgId, payload.pastWorkId)
    },
  })
}
