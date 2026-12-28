/**
 * OLD-2: the work on a sorting, without a person who starts each job. The job `specs.code_sorts.work` looks at one sorting:
 * when it starts or goes on, when a repository was read, when an agent job ended, and every 15 minutes while it waits for
 * the next day. It keeps the rules of RPO-7 for a budget, pauses and tries. Each look:
 *
 * - **Starts agent jobs** as the person who started the sorting: the first and the second look side by side, each with up to
 *   `BATCH_PIECES` pieces, and the third for the pieces of which the two said different things, once enough of them wait or
 *   nothing else is left. As many at once as the organisation allows but one, so that somebody else's job has a place.
 *   Pieces without a usable answer are asked about once more, in smaller parts.
 * - **Pauses** when the budget is spent, when the organisation's agent jobs reached the limit of the day (it goes on by
 *   itself), after three jobs that failed one after another, and when the agent cannot work.
 * - **Is done** when no piece waits for an agent. What waits for a person can wait: a sorting that is done goes on by itself
 *   when a push brings new code, for as much as is left of its budget.
 *
 * A sorting that is stopped starts nothing more; a job at work ends and its answer counts. Whoever changes a sorting holds
 * its row. Logs hold ids, codes and counts.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { CODE_SORT_LIMITS, type CodeSortPause, type FlagKey } from '@nexgile/platform-client'
import { agentLimit } from '../../agent-limits/limits.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { createAgentJobWith } from '../agent-jobs/service.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { reasonOfRefusal } from '../feature-updates.ts'
import { firstBatch } from './batches.ts'
import type { CodeSortsEnv } from './env.ts'
import { CODE_SORTS_FLAG, said } from './events.ts'
import { SORT_CODE_KIND } from './kind.ts'
import { withLook } from './pieces.ts'
import { countPieces, endJob, insertJob, jobOf, nextPieces, piecesByIds, piecesWithWords, readSort, repositoriesOf, runningJobs, writePieces, writeSort, type LookNo, type PieceRow, type PlacedPiece, type SortRow } from './store.ts'

export const CODE_SORTS_WORK_JOB = 'specs.code_sorts.work'
export const CODE_SORTS_FINISHED_SUBSCRIBER = 'code_sorts.job_finished'
const L = CODE_SORT_LIMITS
/** How often a sorting that waits for the next day is looked at. */
export const WAITING_EVERY_MS = 900_000
/** After a failed job nothing starts for this long, after two in a row twice as long: a fault that passes costs few tries. */
export const FAILED_WAIT_MS = 60_000
/** How long after a job that found no free machine the next one is tried. */
export const NO_MACHINE_WAIT_MS = 5 * 60_000
/** A job needs at least this much, in US dollars: with less left the budget is spent. */
export const JOB_LEAST_USD = 0.05
/** Jobs of one sorting at the same time, however many the organisation allows. */
export const JOBS_AT_ONCE = 8
/** So many pieces make a third look worth its job while the first two are not over. */
export const THIRDS_WORTH_A_JOB = 20
/** Pieces of a job that asks once more: what made the answer unusable is in one of them. */
export const AGAIN_PIECES = 10
/** Pieces that a look reads to choose those of the next job: what says the same is asked once. */
const CHOSEN_FROM = 400
/** What must be on for the agent to sort anything. */
const SWITCHES = [CODE_SORTS_FLAG, 'specs.agent_drafting'] as const satisfies readonly FlagKey[]
/** Ends of an agent job that say nothing about the pieces: the sorting pauses until somebody sees to it. */
const UNAVAILABLE: ReadonlySet<string> = new Set(['no_ai_connection', 'feature_disabled'])
/** Ends that say that the plan has no room for a machine now: that is no failed job. */
const NO_MACHINE: ReadonlySet<string> = new Set(['running_limit', 'runner_time_limit', 'plan_limit'])
/** Ends of a job whose agent had no chance to answer: the pieces were asked about nothing. */
const NOT_ASKED: ReadonlySet<string> = new Set(['runner_unavailable', 'lost'])

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the work on code to sort is queued in the transaction of the change only')
    },
  }),
)

const usd = (n: number) => Math.round(n * 1e6) / 1e6

/** Has the sorting looked at: now, or at a time, for which one look is enough. */
export async function queueWork(tx: OrgTx, sortId: string, at?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: CODE_SORTS_WORK_JOB, payload: { sortId }, maxAttempts: 5, ...(at ? { runAt: at, dedupeKey: `code-sort:${sortId}:${Math.ceil(at.getTime() / FAILED_WAIT_MS)}` } : {}) }, tx)
}

/** The refusal of a job, which can come after a write: everything is rolled back, and the pause is written by itself. */
class Refused extends Error {
  constructor(readonly refusal: ApiError) {
    super(`no job that sorts code: ${refusal.code}`)
  }
}

export async function workSort(env: CodeSortsEnv, orgId: string, sortId: string): Promise<void> {
  const sort = await env.db.withOrg(orgId, (tx) => readSort(tx, sortId), { name: 'specs.code_sorts.work_read' })
  if (!sort || !worksByItself(sort)) return
  const userId = sort.startedBy
  const run = { ...(userId ? { userId } : {}), name: 'specs.code_sorts.work' }
  const pauseFor = (why: CodeSortPause, error: string | null) =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const now = await readSort(tx, sortId, { lock: true })
        if (now) await pause(env, tx, now, why, error)
      },
      run,
    )
  const unavailable = await env.db.withOrg(orgId, (tx) => whyUnavailable(env, tx, sort), run)
  if (unavailable) {
    // a sorting that is done has nothing to pause, unless a push brought new code
    const waits = sort.state !== 'done' || (await env.db.withOrg(orgId, (tx) => countPieces(tx, [sortId]), run)).some((c) => c.state === 'waiting')
    return waits ? pauseFor('agent_unavailable', unavailable) : undefined
  }
  const scope = await env.personScope({ orgId, projectId: sort.projectId, userId: userId! })
  try {
    // each job in a transaction of its own: a refusal takes back nothing that started before it
    while ((await env.db.withOrg(orgId, (tx) => look(env, tx, sortId, scope?.readable ?? null), run)) === 'started');
  } catch (err) {
    if (!(err instanceof Refused)) throw err
    const reason = reasonOfRefusal(err.refusal)
    if (reason === 'cost_limit' || reason === 'jobs_limit') return pauseFor('daily_limit', null)
    await pauseFor('agent_unavailable', err.refusal.code === 'agent_not_ready' ? 'agent_not_ready' : reason)
  }
}

/** Why the agent cannot work for this sorting now, a code; null when it can. */
async function whyUnavailable(env: CodeSortsEnv, tx: OrgTx, sort: SortRow): Promise<string | null> {
  const userId = sort.startedBy
  if (!userId) return 'no_person'
  if (!SWITCHES.every((key) => env.switchOn(key, { orgId: tx.orgId, userId }))) return 'feature_disabled'
  const project = await findLiveProject(tx, sort.projectId)
  return !project || !(await allowedSpecsActions(tx, { userId }, project)).allowed.includes('document.edit') ? 'forbidden' : null
}

/** It is running, waits for the next day, or is done, and then goes on with code that came. */
const worksByItself = (sort: Pick<SortRow, 'state' | 'pause'>) => sort.state === 'running' || sort.state === 'done' || (sort.state === 'paused' && sort.pause === 'daily_limit')

/** Pauses a sorting that works by itself; one that waited for the next day before says nothing again. */
async function pause(env: CodeSortsEnv, tx: OrgTx, sort: SortRow, why: CodeSortPause, error: string | null): Promise<void> {
  const at = new Date(env.now())
  // somebody stopped it in between
  if (!worksByItself(sort)) return
  if (why === 'daily_limit') await queueWork(tx, sort.id, new Date(at.getTime() + WAITING_EVERY_MS))
  if (sort.state === 'paused' && sort.pause === why) return
  await writeSort(tx, { ...sort, state: 'paused', pause: why, error, endedAt: null }, at)
  await said(tx, env.events, null, sort, 'paused', { reason: why })
  env.logger.info('Code to sort: the sorting paused', { event: 'specs.code_sorts.paused', sort_id: sort.id, reason: why, ...(error ? { error } : {}) })
}

/** The pieces that the next job of this look reads; none when none waits. */
async function batchOf(tx: OrgTx, sortId: string, no: LookNo, among: readonly string[]): Promise<PlacedPiece[]> {
  // what was asked in vain comes last, in small parts
  for (const again of [false, true]) {
    const seen = new Set<string>()
    const waiting = (await nextPieces(tx, sortId, no, again ? 1 : 0, among, CHOSEN_FROM)).filter((p) => {
      const tries = [p.firstTries, p.secondTries, p.thirdTries][no - 1]!
      if ((!again && tries > 0) || seen.has(p.wordsHash)) return false
      seen.add(p.wordsHash)
      return true
    })
    if (waiting.length > 0) return firstBatch(waiting, again ? AGAIN_PIECES : undefined)
  }
  return []
}

/** The next job: of the first two looks the one that is behind, and the third once enough pieces wait for it or nothing else is left. */
async function nextJob(tx: OrgTx, sortId: string, running: readonly LookNo[], among: readonly string[]): Promise<{ no: LookNo; pieces: PlacedPiece[] } | null> {
  const thirds = await batchOf(tx, sortId, 3, among)
  if (thirds.length >= THIRDS_WORTH_A_JOB) return { no: 3, pieces: thirds }
  const at = (no: LookNo) => running.filter((r) => r === no).length
  for (const no of at(1) <= at(2) ? ([1, 2] as const) : ([2, 1] as const)) {
    const pieces = await batchOf(tx, sortId, no, among)
    if (pieces.length > 0) return { no, pieces }
  }
  // the jobs at work may bring more of them
  return thirds.length > 0 && !running.some((r) => r !== 3) ? { no: 3, pieces: thirds } : null
}

async function look(env: CodeSortsEnv, tx: OrgTx, sortId: string, readable: ReadonlySet<string> | null): Promise<'started' | 'over'> {
  const at = new Date(env.now())
  const sort = await readSort(tx, sortId, { lock: true })
  if (!sort?.startedBy || !worksByItself(sort)) return 'over'
  const userId = sort.startedBy
  const jobs = env.jobs()
  const running = await runningJobs(tx, sortId)
  const places = Math.min(JOBS_AT_ONCE, Math.max(1, (await agentLimit(tx, 'jobsAtOnce', jobs.config.orgConcurrentJobs)) - 1))
  if (running.length >= places) return 'over'
  const repositories = await repositoriesOf(tx, [sortId])
  const mayRead = repositories.filter((r) => readable === null || readable.has(r.gitRepositoryId.toLowerCase()))
  // while a repository is read, pieces may still find what is known of them
  const next = await nextJob(tx, sortId, running.map((j) => j.look), mayRead.filter((r) => r.state !== 'reading').map((r) => r.id))
  if (!next) {
    if (running.length > 0 || repositories.some((r) => r.state === 'waiting' || r.state === 'reading')) return 'over'
    const counted = await countPieces(tx, [sortId])
    if (counted.some((c) => c.state === 'waiting')) {
      // BRN-4: what is left is in repositories that the person who started it may not open
      await pause(env, tx, sort, 'agent_unavailable', 'no_access')
    } else if (sort.failures >= L.failuresInARow && counted.some((c) => c.unanswered > 0)) {
      // the last jobs failed one after another: what no agent answered is asked again once somebody saw to it
      await pause(env, tx, sort, 'failures', sort.error)
    } else if (sort.state !== 'done') {
      await writeSort(tx, { ...sort, state: 'done', pause: null, error: null, failures: 0, endedAt: at }, at)
      await said(tx, env.events, null, sort, 'done', { pieces: counted.reduce((n, c) => n + c.pieces, 0) })
      env.logger.info('Code to sort: the sorting is done', { event: 'specs.code_sorts.done', sort_id: sortId })
    }
    return 'over'
  }
  // with the reason of the last job: whoever reads the page can see to it
  if (sort.failures >= L.failuresInARow) {
    await pause(env, tx, sort, 'failures', sort.error)
    return 'over'
  }
  const room = usd(sort.budgetUsd! - sort.spentUsd - running.reduce((n, j) => n + j.maxCostUsd, 0))
  if (room < JOB_LEAST_USD) {
    // a job at work may cost less than it may
    if (running.length === 0) await pause(env, tx, sort, 'budget', null)
    return 'over'
  }
  const maxCostUsd = Math.min(jobs.config.jobMaxCostUsd, room)
  let job: { id: string }
  try {
    await refuseWhenNotReady(tx, sort.projectId, env.hostedModel)
    job = await createAgentJobWith(jobs, tx, { projectId: sort.projectId, kind: SORT_CODE_KIND, requestedBy: userId, source: 'automation', maxCostUsd, codeSort: { sortId, look: next.no, pieces: next.pieces.length } })
  } catch (err) {
    if (err instanceof ApiError) throw new Refused(err)
    throw err
  }
  await insertJob(tx, sort, { id: Bun.randomUUIDv7(), agentJobId: job.id, look: next.no, pieceIds: next.pieces.map((p) => p.id), chars: next.pieces.reduce((n, p) => n + p.chars, 0), maxCostUsd }, at)
  if (sort.state !== 'running') {
    await writeSort(tx, { ...sort, state: 'running', pause: null, error: null, endedAt: null }, at)
    await said(tx, env.events, null, sort, 'continued')
  }
  return 'started'
}

const lookOf = (p: PieceRow, no: LookNo) => [p.first, p.second, p.third][no - 1]

/** An agent job that ended: what it cost, and which pieces it gave no usable answer for. The next look starts the next one. */
export async function onJobFinished(env: CodeSortsEnv, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { kind?: string }
  if (data.kind !== SORT_CODE_KIND || !entry.objectId) return
  const jobId = entry.objectId
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const mine = await jobOf(tx, jobId)
      const sort = mine && (await readSort(tx, mine.sortId, { lock: true }))
      // delivered twice: the first one ended it, maybe while this one waited for the row
      const open = sort && (await jobOf(tx, jobId))
      if (!open) return
      const at = new Date(env.now())
      const [job] = await tx.named('specs.code_sorts.agent_job_end')<{ status: string; error: string | null; detail: string | null; costUsd: number | null; started: boolean }>`
        select status, error_code as error, error_detail as detail, cost_usd::float8 as "costUsd", started_at is not null as started from agent_jobs where org_id = ${tx.orgId} and id = ${jobId}`
      const error = job?.error ?? null
      // a runner that went away with the work says nothing about its cost: then its limit counts, never nothing
      const cost = job?.costUsd ?? (job?.started && job.status === 'failed' ? open.maxCostUsd : 0)
      const unavailable = job?.status === 'refused' || UNAVAILABLE.has(error ?? '')
      const canceled = !unavailable && job?.status === 'canceled'
      const noMachine = job?.status === 'failed' && NO_MACHINE.has(error ?? '')
      const calledOff = unavailable || canceled || noMachine
      const left = (await piecesByIds(tx, sort.id, open.pieceIds)).filter((p) => p.state === 'waiting' && !lookOf(p, open.look))
      if (!calledOff && !NOT_ASKED.has(error ?? '') && !(job?.detail ?? '').startsWith('prepare:')) {
        const same = (await piecesWithWords(tx, sort.id, left.map((p) => p.wordsHash), { waiting: true })).filter((p) => !lookOf(p, open.look))
        await writePieces(tx, { sortId: sort.id, projectId: sort.projectId }, same.map((p) => withLook(p, open.look, null)), at)
      }
      await endJob(tx, open.id, { costUsd: usd(cost), error }, at)
      // code that changed meanwhile leaves nothing to answer: that is no failure either
      const failed = open.answered === 0 && !calledOff && left.length > 0
      const failures = open.answered > 0 ? 0 : sort.failures + Number(failed)
      // one that is paused already says why it was
      const whyNot = sort.state === 'paused' ? sort.error : failed ? (error ?? 'no_verdict') : failures === 0 ? null : sort.error
      // somebody canceled the agent's job: that stops the sorting too
      const next: SortRow = { ...sort, spentUsd: usd(sort.spentUsd + cost), failures, error: whyNot, ...(canceled && sort.state === 'running' ? { state: 'stopped' as const } : {}) }
      await writeSort(tx, next, at)
      if (next.state !== sort.state) await said(tx, env.events, null, sort, 'stopped')
      if (unavailable) await pause(env, tx, next, 'agent_unavailable', error ?? 'no_ai_connection')
      await queueWork(tx, sort.id, noMachine ? new Date(at.getTime() + NO_MACHINE_WAIT_MS) : failed ? new Date(at.getTime() + failures * FAILED_WAIT_MS) : undefined)
    },
    { name: 'specs.code_sorts.job_finished' },
  )
}

/** Follows the end of agent jobs. Returns the function that ends it. */
export const watchCodeSorts = (envOf: () => CodeSortsEnv): (() => void) => onSpecsActivity(CODE_SORTS_FINISHED_SUBSCRIBER, ['specs.agent_job.finished'], (entry) => onJobFinished(envOf(), entry))

export function registerWork(registry: JobRegistry, envOf: () => CodeSortsEnv): void {
  if (registry.has(CODE_SORTS_WORK_JOB)) return
  registry.register(CODE_SORTS_WORK_JOB, {
    samplePayload: { sortId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      if (ctx.orgId && typeof payload.sortId === 'string') await workSort(envOf(), ctx.orgId, payload.sortId)
    },
  })
}
