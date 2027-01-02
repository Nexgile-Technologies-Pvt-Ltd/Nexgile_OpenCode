/**
 * WHL-1: the reading of a run that makes a tree, as a part of its work (work.ts), which looks at a run when something
 * happens and every minute (docs/specs/recovery-runs.md, "The tree"). Each look, with the run's row held:
 *
 * - **Settles what ended:** what each agent job cost, and what becomes of its part. An answer is written by the job itself
 *   (reading-kind.ts), so nothing that was read is read again after a stop, a pause or a crash at any moment. A part whose
 *   answer could not be used is asked about once more; then it is divided, and its halves too, and a part of one file that
 *   nobody can read goes where the files beside it go. A job that ran out of time or money had too much to read, and is divided at once.
 * - **Starts agent jobs** as the person who started the run: the parts of the code and of the documents, several at a time;
 *   then one that makes the tree; then at most two that correct it; then some that hold the documents of each feature against
 *   its code (reading-tree.ts says what comes next).
 * - **Writes the tree** when nothing is left to ask, and the run waits for a person.
 * - **Keeps the run's rules:** its budget (without one, what a reading may cost at most), its pauses, its limit of the day.
 *
 * A run that is paused starts nothing more, and what is at work ends and counts. One that is stopped has its jobs ended at
 * once. Logs hold ids, codes and counts.
 */
import type { OrgTx } from '@nexgile/db'
import { RECOVERY_LIMITS, type FlagKey, type LongWorkStep } from '@nexgile/platform-client'
import { agentLimit } from '../../agent-limits/limits.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { cancelAgentJobWith, createAgentJobWith, observeFinished, registerAgentJobKind } from '../agent-jobs/service.ts'
import { reasonOfRefusal } from '../feature-updates.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import { projectWritingStandard } from '../templates.ts'
import { ruleVerdictsEnv, type RuleVerdictsEnv } from '../rule-verdicts/env.ts'
import { jobsHaveRoom, type RunRules } from '../rule-verdicts/work.ts'
import { filesLeftOut, leaveOutOfRun } from './left-out.ts'
import { keepOrders, ordersOfReader } from './orders.ts'
import { READING_KINDS, readingKind, stepOf } from './reading-kind.ts'
import { endedJobs, insertReadings, NO_MACHINE, readingOfJob, readReadings, waitAfter, waitsUntil, writeReading, type EndedJob, type NewReading, type ReadingPart, type ReadingRow } from './reading-store.ts'
import { openSources } from './reading-documents.ts'
import { countPagesToWrite } from './page-rows.ts'
import { pagesOfProject, requiredByPages } from './planned-pages.ts'
import { isBeforeCompare, keyedPages, knowledgeIn, nextStep, pagesOfTree, pagesWithCode, readProduct, writtenTree } from './reading-tree.ts'
import { said, RECOVERY_FLAG } from './service.ts'
import { MODEL_AWAY, MODEL_GONE, modelSaid, modelsOfRun, withEnded, withStarted, type StepModel } from './step-models.ts'
import { readRepositories, readRun, writeRun, type RunRow } from './store.ts'
import { placedLeftOut, storedTree } from './stored-tree.ts'
import { readBeside, writeTree } from './tree-store.ts'
import { comparedWithBefore, droppedBefore, knownDifferences, toldFindings, toldPages, toldProduct, treeAfterBefore, writtenBefore } from './written-before.ts'
import { enqueueWork, lockOrgRecovery } from './work-store.ts'

export type ReadingEnv = Pick<RuleVerdictsEnv, 'db' | 'logger' | 'now' | 'jobs' | 'evidence' | 'hidden' | 'personScope' | 'hostedModel' | 'switchOn'> & Pick<AppDeps, 'auditSink'>

export const readingEnv = (deps: AppDeps): ReadingEnv => ({ ...ruleVerdictsEnv(deps), auditSink: deps.auditSink })

export const READING_LIMITS = {
  /** Jobs of one run at the same time, however many the organisation allows. */
  jobsAtOnce: 6,
  /** What a reading costs at most while nobody said what the run may cost, in US dollars: for each file, and in all. */
  perFileUsd: 0.005,
  leastUsd: RECOVERY_LIMITS.readingLeastUsd,
  mostUsd: RECOVERY_LIMITS.readingMostUsd,
} as const
/** A job needs at least this much, in US dollars. */
const JOB_LEAST_USD = 0.05
/** A job whose cost nobody can say counts as this many times the dearest that its run has finished. */
const UNTOLD_TIMES = 3
/** Answers about a part that could not be used, before it is divided. */
const PART_TRIES = 2
const REPAIR_TRIES = 2
/** A job that was ended says what it cost a moment later. */
const COST_WAIT_MS = 30_000
/** What must be on for the agent to read. */
const SWITCHES = [RECOVERY_FLAG, FULL_DEPTH_FLAG, 'specs.agent_drafting'] as const satisfies readonly FlagKey[]
/** Ends of an agent job that say nothing about its part: the run pauses until somebody sees to it. */
const UNAVAILABLE: ReadonlySet<string> = new Set(['no_ai_connection', 'feature_disabled', 'project_read_only'])
/** Ends of a job whose agent had no chance to answer; so has one whose prompt could not be made, or whose answer could not be stored. */
const NOT_ASKED: ReadonlySet<string> = new Set(['runner_unavailable', 'lost'])
/** Ends of a job that had too much to read. */
const TOO_MUCH: ReadonlySet<string> = new Set(['timeout', 'cost_limit'])

const usd = (n: number): number => Math.round(n * 1e6) / 1e6

/** What the reading of a run may cost when nobody said what the run may. */
export const readingCapUsd = (files: number): number => Math.min(READING_LIMITS.mostUsd, Math.max(READING_LIMITS.leastUsd, usd(files * READING_LIMITS.perFileUsd)))

/** What a run may still cost while it reads. */
export async function readingLimitUsd(tx: OrgTx, run: Pick<RunRow, 'id' | 'budgetUsd'>): Promise<number> {
  return run.budgetUsd ?? readingCapUsd((await readRepositories(tx, run.id)).reduce((n, r) => n + (r.files ?? 0), 0))
}

/** The refusal of a job, which can come after a write: everything is rolled back, and the pause is written by itself. */
class Refused extends Error {
  constructor(readonly refusal: ApiError) {
    super(`no job that reads a product: ${refusal.code}`)
  }
}

/** Settles what ended and starts what may start. */
export async function workReading(env: ReadingEnv, orgId: string, runId: string, rules: RunRules): Promise<void> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>, userId?: string): Promise<T> => env.db.withOrg(orgId, work, { name: `specs.recovery.reading_${name}`, ...(userId ? { userId } : {}) })
  const run = await inOrg('settle', (tx) => settleAll(env, tx, runId))
  if (!run) return
  if (run.endedAt !== null) return inOrg('stop', (tx) => stopJobs(env, tx, run))
  // its organisation had no money left for the day: another day began, or another run left it some; or its model is offered again (TIM-3)
  if (run.state === 'paused' && (run.pause === 'daily_limit' || run.pause === 'model_away')) {
    const isOn = await inOrg('next_day', async (tx) => {
      const at = new Date(env.now())
      const now = await readRun(tx, runId, { lock: true })
      if (now?.state !== 'paused' || now.pause !== run.pause) return false
      if (now.pause === 'daily_limit') {
        const day = await rules.day(tx, now, at)
        if (usd(day.leftUsd - day.reservedUsd) < JOB_LEAST_USD || !(await jobsHaveRoom(env, tx))) return false
      } else if (!(await rules.isModelBack(tx, now, at))) return false
      await writeRun(tx, { ...now, state: 'reading', pause: null, away: now.away.filter((a) => a.why === 'no_answer') }, at)
      await said(tx, { audit: env.auditSink }, null, now, 'continued')
      return true
    })
    if (isOn) await inOrg('look', (tx) => enqueueWork(tx, runId, `day:${env.now()}`))
    return
  }
  const userId = run.startedBy
  if (run.state !== 'reading') return
  if (userId === null || !SWITCHES.every((key) => env.switchOn(key, { orgId, userId }))) {
    await inOrg('pause', async (tx) => {
      const now = await readRun(tx, runId, { lock: true })
      if (now?.state === 'reading') await rules.pause(tx, now, 'agent_unavailable', new Date(env.now()))
    })
    return
  }
  try {
    // each job in a transaction of its own: a refusal takes back nothing that started before it
    while ((await inOrg('work', (tx) => goOn(env, tx, runId, rules), userId)) === 'more');
  } catch (err) {
    if (!(err instanceof Refused)) throw err
    const reason = reasonOfRefusal(err.refusal)
    await inOrg('pause', async (tx) => {
      const now = await readRun(tx, runId, { lock: true })
      if (now?.state === 'reading') await rules.pause(tx, now, reason === 'cost_limit' || reason === 'jobs_limit' ? 'daily_limit' : 'agent_unavailable', new Date(env.now()))
    })
  }
}

/** One step of a run: a job, a new piece, or the tree. `more`: there may be another one. */
async function goOn(env: ReadingEnv, tx: OrgTx, runId: string, rules: RunRules): Promise<'more' | 'over'> {
  const at = new Date(env.now())
  const run = await readRun(tx, runId, { lock: true })
  if (!run?.startedBy || run.state !== 'reading') return 'over'
  await lockOrgRecovery(tx)
  const readings = await readReadings(tx, runId)
  const names = new Map((await readRepositories(tx, runId)).map((r) => [r.id, r.fullName]))
  const isMade = isBeforeCompare(readings)
  const required = isMade ? await requiredByPages(tx, pagesWithCode(readings)) : undefined
  const told = isMade ? await toldProduct(tx, run, readings, readProduct(readings, names)) : null
  const step = nextStep(readings, () => told ?? readProduct(readings, names), required)
  if (step.do === 'wait') return 'over'
  if (step.do === 'write') {
    await finish(env, tx, run, readings, names, step.tree, at)
    return 'over'
  }
  const highest = Math.max(...readings.map((r) => r.position))
  if (step.do === 'compare') {
    await insertReadings(tx, run, step.features.map((features, i) => ({ id: Bun.randomUUIDv7(), position: highest + 1 + i, kind: 'compare' as const, repositoryId: null, commitSha: null, part: { features } })), at)
    return 'more'
  }
  if (step.do === 'add') {
    const product = readProduct(readings, names)
    if (step.kind === 'tree' && !product.isNew && product.repositories.length === 0) {
      // the person may open none of the repositories any more
      await end(env, tx, run, readings, at)
      return 'over'
    }
    await insertReadings(tx, run, [{ id: Bun.randomUUIDv7(), position: highest + 1, kind: step.kind, repositoryId: null, commitSha: null, part: step.kind === 'tree' ? { pages: keyedPages(await pagesOfProject(tx, run.projectId)) } : {} }], at)
    return 'more'
  }

  const jobs = env.jobs()
  const held = readings.filter((r) => r.maxCostUsd !== null)
  const running = readings.filter((r) => r.state === 'running').length
  const places = Math.min(READING_LIMITS.jobsAtOnce, Math.max(1, (await agentLimit(tx, 'jobsAtOnce', jobs.config.orgConcurrentJobs)) - 1))
  if (running >= places) return 'over'
  // the end of a job had the run looked at again once this is over
  const waits = waitsUntil(readings, run.failures)
  if (waits && at.getTime() < waits.until) return 'over'
  if (run.failures >= RECOVERY_LIMITS.failuresInARow) {
    // one that works now may end well
    if (running === 0) await rules.pause(tx, run, 'failures', at)
    return 'over'
  }
  const reserved = held.reduce((n, r) => n + r.maxCostUsd!, 0)
  const room = usd((await readingLimitUsd(tx, run)) - run.spentUsd - reserved)
  if (room < JOB_LEAST_USD) {
    // what works now may cost less than it may
    if (reserved === 0) await rules.pause(tx, run, 'budget', at)
    return 'over'
  }
  const day = await rules.day(tx, run, at)
  const today = usd(day.leftUsd - day.reservedUsd)
  if (today < JOB_LEAST_USD) {
    if (day.leftUsd < JOB_LEAST_USD) await rules.pause(tx, run, 'daily_limit', at)
    return 'over'
  }
  let hosted: boolean
  try {
    hosted = (await refuseWhenNotReady(tx, run.projectId, env.hostedModel)).hostedModel
  } catch (err) {
    if (err instanceof ApiError) throw new Refused(err)
    throw err
  }
  const choose = await modelsOfRun(tx, run, { switchOn: env.switchOn, hosted, at })
  const waiting = step.waiting.toSorted((a, b) => a.tries - b.tries || a.position - b.position)
  const chosen = new Map<ReadingRow['kind'], StepModel>()
  for (const { kind } of waiting) if (!chosen.has(kind)) chosen.set(kind, choose(READING_STEPS[kind], run))
  // what another model does goes on while one is away
  const next = waiting.find((r) => 'model' in chosen.get(r.kind)!)
  const model = chosen.get((next ?? waiting[0]!).kind)!
  if (!next || 'away' in model) {
    if ('away' in model) await rules.waits(tx, run, model.away, at)
    return 'over'
  }
  const kind = stepOf(next.kind)
  // one tree of a large product is a long answer: it may cost as much as an area of a run
  const most = kind === 'tree' ? Math.max(jobs.config.jobMaxCostUsd, day.areaUsd) : jobs.config.jobMaxCostUsd
  const maxCostUsd = Math.min(most, room, today)
  let job: { id: string }
  try {
    job = await createAgentJobWith(jobs, tx, { projectId: run.projectId, kind: READING_KINDS[kind], requestedBy: run.startedBy, source: 'automation', maxCostUsd, leftOutFiles: await filesLeftOut(tx, run), productReading: { runId, items: itemsOf(next.part), mostUsd: most } })
  } catch (err) {
    if (err instanceof ApiError) throw new Refused(err)
    throw err
  }
  await writeReading(tx, { ...next, state: 'running', agentJobId: job.id, maxCostUsd, model: model.model, startedAt: next.startedAt ?? at, answer: undefined, part: undefined })
  const begun = withStarted(run, model, at)
  if (begun !== run) await writeRun(tx, begun, at)
  return 'more'
}

/** TIM-3: the step of each piece. */
const READING_STEPS = { code: 'read_code', documents: 'read_documents', tree: 'tree', repair: 'tree', compare: 'compare' } as const satisfies Record<ReadingRow['kind'], LongWorkStep>

const itemsOf = (part: ReadingPart): number => (part.files ?? part.pieces ?? part.features)?.length ?? 1

/** The tree is written, and the run waits for a person. */
async function finish(env: ReadingEnv, tx: OrgTx, run: RunRow, readings: readonly ReadingRow[], names: ReadonlyMap<string, string>, tree: Parameters<typeof writtenTree>[0], at: Date): Promise<void> {
  const before = pagesOfTree(readings)
  const product = readProduct(readings, names)
  const beside = await readBeside(tx, run.id)
  const compared = await comparedWithBefore(tx, run, readings, product.repositories)
  const findings = compared ? toldFindings(product.findings, product.found, compared.now, compared.told, before) : []
  const written = writtenTree(compared ? treeAfterBefore(tree, findings, compared.told) : tree, product, { read: beside.read, leftOut: placedLeftOut(beside.leftOut) }, keyedPages(await pagesOfProject(tx, run.projectId), before), toldPages(findings))
  const { language } = await projectWritingStandard(tx, run.projectId)
  const dropped = compared ? droppedBefore(written.features, compared.now, compared.told) : new Map<string, string | null>()
  const already = compared ? writtenBefore(written.features, compared.now, compared.told, dropped) : new Map<string, string[]>()
  const known = compared ? knownDifferences(written.features, compared.now, compared.told, written.pageOf, written.leftOut) : new Map<string, ReadonlySet<number>>()
  const stored = storedTree(written, { already, dropped, known, names, sources: await openSources(tx, knowledgeIn(product)), newId: () => Bun.randomUUIDv7(), language })
  await writeTree(tx, run, stored, at)
  if (compared) await countPagesToWrite(tx, run, at)
  await writeRun(tx, { ...run, state: 'planned', readAt: at, failures: 0 }, at)
  // WLK-2: what a reader found that speaks to agents, and files about another product, which nobody of the run gets from now on
  const orders = readings.flatMap((r) => ordersOfReader(r.answer?.orders ?? [], r.repositoryId))
  const kept = await keepOrders(tx, run, null, orders.filter((o) => !('repositoryId' in o.place) || !product.gone.has(o.place.repositoryId)), at)
  const others = stored.read.flatMap((r) => (r.otherProduct && r.id !== null ? [r.id] : []))
  if (others.length > 0) await leaveOutOfRun(tx, run, others, at)
  await said(tx, { audit: env.auditSink }, null, run, 'planned', { files: written.count.files })
  env.logger.info('Recovery run: the tree is there', { event: 'specs.recovery.tree_made', run_id: run.id, features: stored.features.length, files: written.count.files, left_out: written.count.leftOut, orders: kept, other_products: others.length, written_before: already.size, dropped_before: dropped.size, known_differences: [...known.values()].reduce((n, list) => n + list.size, 0) })
}

/** There is nothing left that may be read. */
async function end(env: ReadingEnv, tx: OrgTx, run: RunRow, readings: readonly ReadingRow[], at: Date): Promise<void> {
  const error = readings.some((r) => r.error === 'no_access') ? 'access_refused' : 'repository_removed'
  await writeRun(tx, { ...run, state: 'failed', error, endedAt: at }, at)
  await said(tx, { audit: env.auditSink }, null, run, 'plan_failed')
}

// ---- what ended ----

/** Counts what the jobs that ended cost, and says what becomes of their pieces. */
async function settleAll(env: ReadingEnv, tx: OrgTx, runId: string): Promise<RunRow | null> {
  let run = await readRun(tx, runId, { lock: true })
  if (!run) return null
  const readings = await readReadings(tx, runId)
  const open = readings.filter((r) => r.maxCostUsd !== null)
  if (open.length === 0) return run
  const finished = readings.flatMap((r) => (r.state === 'done' ? [r.costUsd] : []))
  const at = new Date(env.now())
  const ended = await endedJobs(tx, open.flatMap((r) => r.agentJobId ?? []))
  let last = 0
  for (const reading of open) {
    const job = reading.agentJobId === null ? null : ended.get(reading.agentJobId)
    if (job === undefined) continue
    // somebody ended it a moment ago, and its runner still says what it cost
    if (job?.status === 'canceled' && job.began && job.costUsd === null && at.getTime() < job.endedAt.getTime() + COST_WAIT_MS) {
      await enqueueWork(tx, run.id, `cost:${reading.id}:${reading.tries}`, new Date(job.endedAt.getTime() + COST_WAIT_MS))
      continue
    }
    const { reading: next, divided, failed, isGood } = settled(reading, job, at, finished)
    run = { ...run, spentUsd: usd(run.spentUsd + (next.costUsd - reading.costUsd)), failures: isGood ? 0 : run.failures + Number(failed) }
    run = withEnded(run, reading.model, modelSaid(job === null ? 'lost' : job.detail === MODEL_AWAY ? MODEL_AWAY : job.error), at)
    await writeReading(tx, next)
    if (divided) {
      last ||= Math.max(...(await readReadings(tx, runId)).map((r) => r.position))
      await insertReadings(tx, run, [{ ...divided, position: ++last }], at)
    }
    // for a model that is away the look of every minute waits (step-models.ts)
    const wait = next.state === 'waiting' && next.error !== null ? waitAfter(next.error, run.failures) : 0
    if (wait > 0) await enqueueWork(tx, run.id, `reading:${reading.id}:${at.getTime()}`, new Date(at.getTime() + wait))
  }
  await writeRun(tx, run, at)
  return run
}

export interface Settled {
  reading: ReadingRow
  /** The second half of a part that was too much. */
  divided: NewReading | null
  failed: boolean
  isGood: boolean
}

/**
 * What counts for a job whose runner went away before it said what it cost: never nothing, and not its limit when the run
 * knows what its pieces cost, because the limit is often all that the run has left, and one lost piece would end it. Pure.
 */
export function untoldUsd(limitUsd: number, finished: readonly number[]): number {
  const dearest = Math.max(0, ...finished)
  return dearest === 0 ? limitUsd : Math.min(limitUsd, usd(Math.max(JOB_LEAST_USD, dearest * UNTOLD_TIMES)))
}

/** What becomes of a piece whose job ended; `job` null: it is not there any more; `finished`: what the pieces that are done cost. Pure. */
export function settled(reading: ReadingRow, job: EndedJob | null, at: Date, finished: readonly number[]): Settled {
  const isUntold = job === null || (job.costUsd === null && job.began && job.status === 'failed')
  const cost = isUntold ? untoldUsd(reading.maxCostUsd!, finished) : (job.costUsd ?? 0)
  const over: ReadingRow = { ...reading, maxCostUsd: null, costUsd: usd(reading.costUsd + cost), endedAt: at }
  const same = { divided: null, failed: false, isGood: false }
  if (reading.state !== 'running') return { ...same, reading: { ...over, endedAt: reading.endedAt ?? at }, isGood: reading.state === 'done' }
  const error = job === null ? 'lost' : job.detail === MODEL_AWAY ? MODEL_AWAY : (job.error ?? 'turn_failed')
  const waiting: ReadingRow = { ...over, state: 'waiting', agentJobId: null, error }
  // its repository or its documents are not there for this person any more: asking again changes nothing
  if (error === 'target_gone') return { ...same, reading: { ...over, state: 'failed', error: job?.detail ?? error } }
  if (job !== null && (job.detail === MODEL_AWAY || job.detail === MODEL_GONE || job.status === 'refused' || job.status === 'canceled' || UNAVAILABLE.has(error) || NO_MACHINE.has(error))) return { ...same, reading: waiting }
  if (NOT_ASKED.has(error) || /^(?:prepare:|suggestions_failed$)/.test(job?.detail ?? '')) return { ...same, reading: waiting, failed: true }
  const tries = reading.tries + 1
  const again: Settled = { ...same, reading: { ...waiting, tries }, failed: true }
  if (reading.kind === 'tree') return again
  // the tree is good enough without
  if (reading.kind === 'repair' || reading.kind === 'compare') return tries < REPAIR_TRIES ? again : { ...same, reading: { ...over, state: 'failed', tries, error }, failed: false }
  const halves = halvesOf(reading.part)
  if (tries < (reading.part.isHalf && halves ? 1 : PART_TRIES) && !TOO_MUCH.has(error)) return again
  if (!halves) return { ...same, reading: { ...over, state: 'failed', tries, error }, failed: true }
  return {
    ...same,
    reading: { ...waiting, tries: 0, part: halves[0] },
    divided: { id: Bun.randomUUIDv7(), position: 0, kind: reading.kind, repositoryId: reading.repositoryId, commitSha: reading.commitSha, part: halves[1] },
    failed: true,
  }
}

/** A part in two; null: it is one file or one piece that cannot be cut. */
export function halvesOf(part: ReadingPart): [ReadingPart, ReadingPart] | null {
  if (part.files) {
    if (part.files.length < 2) return null
    const middle = Math.ceil(part.files.length / 2)
    const { rest: _, ...own } = part
    // the files that nobody opens stay with the first half: they have their places by the files beside them
    return [{ ...part, isHalf: true, files: part.files.slice(0, middle) }, { ...own, isHalf: true, files: part.files.slice(middle) }]
  }
  const pieces = part.pieces ?? []
  if (pieces.length > 1) {
    const middle = Math.ceil(pieces.length / 2)
    return [{ isHalf: true, pieces: pieces.slice(0, middle) }, { isHalf: true, pieces: pieces.slice(middle) }]
  }
  const [one] = pieces
  if (!one || one.to - one.from < 2_000) return null
  const at = Math.floor((one.from + one.to) / 2)
  const { isLast: _, ...first } = one
  return [{ isHalf: true, pieces: [{ ...first, to: at }] }, { isHalf: true, pieces: [{ ...one, from: at }] }]
}

/** The run was stopped: what works on it ends at once. */
async function stopJobs(env: ReadingEnv, tx: OrgTx, run: RunRow): Promise<void> {
  const jobs = env.jobs()
  for (const r of await readReadings(tx, run.id)) {
    if (r.state !== 'running' || r.agentJobId === null) continue
    const [asked] = await tx.named('specs.recovery.reading_asked_by')<{ userId: string | null }>`select requested_by as "userId" from agent_jobs where org_id = ${tx.orgId} and id = ${r.agentJobId}`
    if (!asked?.userId) continue
    const { job, stopped } = await cancelAgentJobWith(jobs, tx, r.agentJobId, { userId: asked.userId })
    if (stopped) observeFinished(jobs, job)
  }
}

const JOB_KINDS: ReadonlySet<string> = new Set(Object.values(READING_KINDS))
export const READING_FINISHED_SUBSCRIBER = 'recovery_reading.job_finished'

/** An agent job that ended: its run is looked at, which settles it and starts the next one. */
export async function onReadingFinished(env: Pick<ReadingEnv, 'db'>, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { kind?: string }
  if (!JOB_KINDS.has(data.kind ?? '') || !entry.objectId) return
  const jobId = entry.objectId
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const mine = await readingOfJob(tx, jobId)
      if (mine) await enqueueWork(tx, mine.runId, `read:${jobId}`)
    },
    { name: 'specs.recovery.reading_finished' },
  )
}

export const SYSTEM_CLOSED_SUBSCRIBER = 'recovery_reading.system_closed'

/** RPL-9: nobody may write in the project any more: its runs are looked at now, which ends the answers at work, and not when those end by themselves. */
export async function onSystemClosed(env: Pick<ReadingEnv, 'db'>, entry: SpecsActivityEntry): Promise<void> {
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const runs = await tx.named('specs.recovery.of_closed')<{ id: string }>`select id from recovery_runs where org_id = ${tx.orgId} and project_id = ${entry.projectId} and state in ('reading', 'running')`
      for (const { id } of runs) await enqueueWork(tx, id, `closed:${entry.id}`)
    },
    { name: 'specs.recovery.system_closed' },
  )
}

/** The agent jobs' kinds, and what follows the end of a job (API and worker roles). Returns the function that removes them. */
export function startReading(deps: AppDeps): () => void {
  const envOf = (): ReadingEnv => readingEnv(deps)
  const off = [
    registerAgentJobKind(readingKind('part', envOf)),
    registerAgentJobKind(readingKind('tree', envOf)),
    onSpecsActivity(READING_FINISHED_SUBSCRIBER, ['specs.agent_job.finished'], (entry) => onReadingFinished(envOf(), entry)),
    onSpecsActivity(SYSTEM_CLOSED_SUBSCRIBER, ['specs.closing.closed'], (entry) => onSystemClosed(envOf(), entry)),
  ]
  return () => off.forEach((end) => end())
}
