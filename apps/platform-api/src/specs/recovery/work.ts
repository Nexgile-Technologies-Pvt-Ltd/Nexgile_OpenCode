/**
 * RPO-7.2: the work on a long recovery run (docs/specs/recovery-runs.md), without a person who says "continue". The job
 * `specs.recovery.work` looks at one run: when it starts or goes on, when an answer of it ended, when it is stopped, and
 * every minute while it runs. Each look, under the run's row:
 *
 * - **An answer whose worker is gone** (its lease is over: the service was started again, or an instance died) is stopped on
 *   its runner and ends `lost`.
 * - **What ended is settled:** what it cost, also of a try that failed; the area is done, goes on in another answer (it ran
 *   out of time with something written), waits for its next try, or failed after three.
 * - **The run pauses** when the agent cannot work (`agent_unavailable`), after five tries that failed one after another
 *   (`failures`; one that found no free machine is none), when its budget is spent (`budget`) and when the organisation's long runs reached their limit of the day
 *   (`daily_limit`: it goes on the next day by itself), or when what a person approved first of its tree is written (`part`, WHL-2). What works then still ends, but for the first.
 * - **Each step has its model** (TIM-3, step-models.ts), by the word of the run. While the provider of one does not answer, what needs it waits, which counts
 *   as no failed try; one that is not offered any more, or was silent for some hours, pauses the run (`model_away`).
 * - **The branches of a tree** (WHL-3; branch-work.ts, course.ts) start up to six at a time, also in one repository, each with its part of the budget that
 *   is left, and go on in new answers until each of their features has its page and its design. The two points below are of a run without a tree.
 * - **Areas start** in the order of the plan, those that failed before after the others, at most two at a time and each in
 *   another repository, so that no worker opens or closes a repository under another. What works counts with its limit, so a
 *   run spends at most its budget and one area's limit, and two workers never take the same last dollar.
 * - **The person it works for is told** what they have to look at (notices.ts).
 * - **The rules** of the documents that ended areas proposed are read beside their code and written again where they are wrong
 *   (OLD-3, rule-verdicts/work.ts), with the run's budget and its pauses. A run of the kind `check` does nothing else.
 * - **The map of the system comes first** (DGN-1, `specs.full_depth`; draw-map.ts): one answer of the agent looks for the parts that no build file shows,
 *   then the map is drawn from the code and that answer, without a person, and only then the areas start, which are told of it. Whatever goes wrong
 *   with it, the areas are written.
 * - **The pages of the design come after the features** (DGN-2, pages.ts), so that they can link to them: one for each part that runs and for each piece that parts share, two
 *   at a time, and the overview last, since it says something of all of them, also which part has no page. Between them stand the designs of the features (DGN-3,
 *   feature-designs.ts), one answer for those of an area, once every difference between the sources is known: a design begins with what nobody decided.
 * - **At the end of the areas** one answer reads what people wrote and no area read, where the run reads that too (SOU-1, sources.ts), and one
 *   reads the list of all features and names those that describe the same thing; then come the pages, and the run is done.
 *
 * WHL-1: a run that makes a tree reads first (reading.ts); nothing of the above happens before the tree is there.
 *
 * An area is an answer of Ask the agent in a chat of its own, of the person who started the run (agent-chat/service.ts
 * `storeRecoveryTurn`): the agent proposes with that person's rights, as in any chat, and nothing is created before
 * a person does. Nothing here reads a repository or an answer's text but the list of features to put together. Logs hold
 * ids, codes and counts.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { RECOVERY_LIMITS, type FlagKey, type LongWorkStep, type RecoveryMerge, type RecoveryPause } from '@nexgile/platform-client'
import { agentLimit } from '../../agent-limits/limits.ts'
import type { AuditSink } from '../../audit/sink.ts'
import type { SpecsRecoveryConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import { modelOfJobs } from '../../knowledge/labels/model.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { chatSubject, whereInLine } from '../../modules/runners/line/work.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import type { Logger } from '../../observability/logger.ts'
import { mergeCandidates } from '../agent-chat/recovery-turn.ts'
import { startStoredTurn, stopAnswer, storeRecoveryTurn, type AgentChatEnv, type AgentChatTurnStart } from '../agent-chat/service.ts'
import { readChat, readMessage } from '../agent-chat/store.ts'
import { agentSpendToday, refusePastHostedPlanCap, utcDay } from '../agent-jobs/limits.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { projectRepositories } from '../design-docs/coverage.ts'
import { FULL_DEPTH_FLAG, fullDepthOf } from '../full-depth.ts'
import type { RuleVerdictsEnv } from '../rule-verdicts/env.ts'
import { checksLeft, jobsHaveRoom, workRules, type RunRules } from '../rule-verdicts/work.ts'
import { checksOfRun, takeCostOfRun } from '../depth/check-store.ts'
import { designsChatTitle, DESIGNS_GO_ON_TEXT, DESIGNS_TEXT } from './designs-prompt.ts'
import { drawRunMap, type RunMapEnv } from './draw-map.ts'
import { areAllProposed, leftToDesign, makeDesignRows } from './feature-designs.ts'
import { headingsOfPage, isOfSystem, leftOfPage, suggestedBy } from './page-docs.ts'
import { PAGE_GOES_ON_TEXT, PAGE_TEXT } from './page-prompt.ts'
import { makePages } from './page-rows.ts'
import { AREA_GOES_ON_TEXT, AREA_TEXT, BRANCH_GOES_ON_TEXT, COMPARE_TEXT, MERGE_CHAT_TITLE, MERGE_TEXT, mergesOf, SOURCES_CHAT_TITLE, SOURCES_TEXT } from './prompt.ts'
import { workReading, type ReadingEnv } from './reading.ts'
import { COMPARISONS_MOST, textsToCompare } from './compare.ts'
import { branchesNow, mayBegin, moneyOf, mostOf, neededBy, pageUsd, readyBranches, settleBranch, type BranchEnv } from './branch-work.ts'
import { budgetLeft, keptBack, leastOf, shareOf } from './course.ts'
import { isAnythingLeft, leftToRead } from './source-state.ts'
import { leaveOutInChat } from './left-out.ts'
import { tellBudget, tellPaused, tellReady, tellReadyLater } from './notices.ts'
import { MAP_CHAT_TITLE, MAP_TEXT, mapAnswerOf } from './run-map.ts'
import { endRun, RECOVERY_FLAG, said, type DayLimit } from './service.ts'
import { isAwayForGood, MODEL_AWAY, modelSaid, modelsOfRun, withAway, withEnded, withStarted } from './step-models.ts'
import { readArea, readAreas, readRun, readRunMap, writeArea, writeRun, writeRunMap, type AreaRow, type RunRow } from './store.ts'
import { hasOpenFeatures } from './tree-store.ts'
import { answersInLine, endJob, enqueueWork, insertJob, lockOrgRecovery, readDocuments, readJobs, RECOVERY_WORK_JOB, recoverySpendToday, renewLease, withoutMachine, isForLater, type JobRow } from './work-store.ts'
import { budgetEnded } from '../../modules/usage/budget-gate.ts'

export interface RecoveryWorkEnv extends BranchEnv {
  db: Db
  now: () => number
  logger: Logger
  audit: AuditSink
  config: SpecsRecoveryConfig
  flagEnabled: (key: FlagKey, ctx: { orgId: string; userId?: string }) => boolean
  /** Ask the agent, with the runner side. */
  chat: AgentChatEnv
  notifier?: SpecsNotifier
  /** OLD-3: without it no rule is checked. */
  verdicts?: RuleVerdictsEnv
  /** DGN-1. */
  map: RunMapEnv
  /** WHL-1: without it no run reads for a tree. */
  reading?: ReadingEnv
}

/** How often a run that works is looked at when nothing happens. */
export const WORK_EVERY_MS = 60_000
/** How often a run that waits for the next day is: another run may leave it room today. */
const WAITING_EVERY_MS = 900_000
/** Pauses that end by themselves once what the run waits for is there. */
const BY_ITSELF: ReadonlySet<RecoveryPause> = new Set(['daily_limit', 'model_away'])
/** After a failed try nothing starts for this long, for two in a row twice as long, and so on: a fault that passes costs a run few tries. */
export const FAILED_WAIT_MS = 60_000
/** The longest an answer may take: the life of its token for the Specs tools. */
export const AREA_TIMEOUT_MS = 900_000
/** Answers of one try: one that ran out of time goes on in the next while there is money left for it. */
export const ROUNDS_PER_TRY = 6
/** A try goes on only with at least this part of the area's limit left. */
const ROUND_LEAST = 0.1
export const MERGE_TRIES = 2
/** Answers that look for the parts of the system; then the map is drawn with what the rules found. */
export const MAP_TRIES = 2
/** Every area waits for the answer that completes the map, so it gets less time and money than an area. */
export const MAP_TIMEOUT_MS = 480_000
export const MAP_MAX_USD = 2
/** The longest wait between two looks for a free machine. The first one is after a minute, the next after two, and so on. */
const NO_MACHINE_WAITS = 10

/** What must be on for the agent to write an area's documents. */
const SWITCHES = [RECOVERY_FLAG, 'specs.agent_chat', 'specs.mcp', 'specs.agent_writes'] as const satisfies readonly FlagKey[]

const usd = (n: number) => Math.round(n * 1e6) / 1e6

interface Plan {
  starts: AgentChatTurnStart[]
  /** Answers to stop, since nobody waits for them any more. */
  stops: string[]
  /** The map of the system is to be drawn, before anything else starts. */
  draws?: true
}

export async function workRun(env: RecoveryWorkEnv, orgId: string, runId: string): Promise<void> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, work, { name: `specs.recovery.work_${name}` })
  // the next look first, in a transaction of its own: whatever goes wrong below, the run is looked at again
  const going = await inOrg('next', async (tx) => {
    const run = await readRun(tx, runId)
    if (!run) return false
    if (run.state === 'running' || run.state === 'reading') await lookAgain(tx, run.id, env.now() + WORK_EVERY_MS)
    else if (run.pause !== null && BY_ITSELF.has(run.pause)) await lookAgain(tx, run.id, Math.min(utcDay(env.now()).end.getTime(), env.now() + WAITING_EVERY_MS))
    return run.way === 'tree' && run.readAt === null ? 'reading' : 'work'
  })
  if (!going) return
  const rules: RunRules = {
    pause: async (tx, run, why, at) => void (await pauseFor(env, tx, run, why, at)),
    day: (tx, run, at) => dayLimitOf(env, tx, run, at),
    waits: async (tx, run, away, at) => {
      if (isAwayForGood(away, at)) await pauseFor(env, tx, withAway(run, away), 'model_away', at)
    },
    isModelBack: (tx, run, at) => isModelBack(env, tx, run, at),
  }
  if (going === 'reading') {
    if (env.reading) await workReading(env.reading, orgId, runId, rules)
    return
  }
  for (const job of await inOrg('lost', (tx) => readJobs(tx, runId, { state: 'running' }))) {
    if (job.leaseUntil.getTime() > env.now()) continue
    // TIM-4: it waits in line for a workspace, or just got one: nobody has to say that they work on it
    const inLine = await inOrg('in_line', async (tx) => {
      const place = await whereInLine(tx, chatSubject(job.messageId))
      if (!place || (place.begunAt !== null && place.state === 'started')) return false
      await renewLease(tx, job.messageId, new Date(env.now()), false)
      return true
    })
    if (inLine) continue
    env.logger.warn('Recovery run: the worker of an area is gone', { event: 'specs.recovery.worker_lost', run_id: runId, job_id: job.id })
    await stopAnswer(env.chat, orgId, job.messageId, { status: 'failed', errorCode: 'lost' })
  }
  let { starts, stops, draws } = await inOrg('look', (tx) => look(env, tx, runId))
  // the hosts are read for it, so it is in no transaction; what starts after it is seen by another look
  if (draws && (await drawRunMap(env.map, orgId, runId))) ({ starts, stops } = await inOrg('look', (tx) => look(env, tx, runId)))
  const stopped = new Set<string>()
  for (;;) {
    for (const messageId of stops) await stopAnswer(env.chat, orgId, messageId, { status: 'canceled' })
    // each start hands its turn to the runner and comes back; the answer's end has the run looked at again
    for (const turn of starts) await startStoredTurn(env.chat, turn)
    stops.forEach((messageId) => stopped.add(messageId))
    if (stops.length === 0) break
    // what a stopped answer leaves free is given to the next one at once
    const next = await inOrg('settle', (tx) => look(env, tx, runId))
    starts = next.starts
    stops = next.stops.filter((messageId) => !stopped.has(messageId))
  }
  if (env.verdicts) await workRules(env.verdicts, orgId, runId, rules)
}

const lookAgain = (tx: OrgTx, runId: string, at: number) => enqueueWork(tx, runId, `at:${Math.ceil(at / WORK_EVERY_MS)}`, new Date(at))

/** One look at a run, and what the person it works for is told of it. */
async function look(env: RecoveryWorkEnv, tx: OrgTx, runId: string): Promise<Plan> {
  const at = new Date(env.now())
  const plan = await lookAt(env, tx, runId, at)
  const run = await readRun(tx, runId)
  if (run && (run.state === 'running' || run.state === 'paused')) {
    const ready = await tellReady(tx, env, await tellBudget(tx, env, run, at), at)
    await tellReadyLater(tx, ready.run, ready.next)
  }
  return plan
}

async function lookAt(env: RecoveryWorkEnv, tx: OrgTx, runId: string, at: Date): Promise<Plan> {
  const plan: Plan = { starts: [], stops: [] }
  const found = await readRun(tx, runId, { lock: true })
  if (!found) return plan
  let run: RunRow = found
  await lockOrgRecovery(tx)
  // DPH-5: what the checks of its answers cost, also those that ended after the run did
  const checked = await takeCostOfRun(tx, run.id)
  if (checked > 0) {
    run = { ...run, spentUsd: usd(run.spentUsd + checked) }
    await writeRun(tx, run, at)
  }
  const running: JobRow[] = []
  for (const job of await readJobs(tx, run.id, { state: 'running' })) {
    const message = await readMessage(tx, job.messageId)
    if (message?.status === 'streaming') running.push(job)
    // the answer may have ended between these two reads: what its end wrote on the job is read again
    else run = await settle(tx, run, (await readJobs(tx, run.id, { id: job.id }))[0]!, message, at)
  }
  if (run.state === 'paused' && run.pause === 'daily_limit') {
    if (!(await dayHasRoom(env, tx, run, at)).room || (env.verdicts && !(await jobsHaveRoom(env.verdicts, tx)))) return plan
    run = { ...run, state: 'running', pause: null }
    await writeRun(tx, run, at)
    await said(tx, env, null, run, 'continued')
  }
  if (run.state === 'paused' && run.pause === 'model_away' && (await isModelBack(env, tx, run, at))) {
    run = { ...run, state: 'running', pause: null, away: run.away.filter((a) => a.why === 'no_answer') }
    await writeRun(tx, run, at)
    await said(tx, env, null, run, 'continued')
  }
  const isTree = run.treeVersion > 0
  // a person stopped the branch while its agent worked: the others go on
  const stopped = isTree ? await stoppedBranches(tx, run, running) : []
  if (run.state !== 'running') {
    // paused: what works now ends by itself; stopped, or the agent was turned off: it ends at once
    plan.stops = run.state !== 'paused' || run.pause === 'agent_unavailable' ? running.map((j) => j.messageId) : [...new Set([...stopped, ...(await answersInLine(tx, running))])]
    return plan
  }
  plan.stops = stopped

  const map = await mapStep(env, tx, run, at)
  const isDeep = env.flagEnabled(FULL_DEPTH_FLAG, { orgId: tx.orgId, ...(run.startedBy ? { userId: run.startedBy } : {}) })
  if (isDeep && !run.hasPages && (run.mapState === 'drawn' || run.mapState === 'failed')) {
    await makePages(tx, env.map.mapOptions(tx.orgId), run, at)
    run = { ...run, hasPages: true }
  }
  const all = await readAreas(tx, run.id)
  // its repository was disconnected: there is nothing to read any more
  if (!run.isNew) for (const area of all.filter((a) => a.state === 'waiting' && a.repositoryId === null)) {
    Object.assign(area, { state: 'failed', lastError: 'repository_removed', finishedAt: at } satisfies Partial<AreaRow>)
    await writeArea(tx, area, at)
  }
  const areas = all.filter((a) => a.page === null)
  // a run that began with the switch ends without them once it is off
  let pages = isDeep ? all.filter((a) => a.page !== null) : []
  const toDo = areas.filter((a) => a.state === 'waiting')
  const { waiting, written } = isTree ? await readyBranches(tx, run, toDo, at) : { waiting: toDo, written: [] }
  const rules = env.verdicts ? await checksLeft(env.verdicts, tx, run, at) : { left: false, reservedUsd: 0, running: 0 }
  // DPH-5: a second agent looks at what its answers wrote
  const depth = await checksOfRun(tx, run.id, at)
  const checks = { left: rules.left || depth.running > 0, reservedUsd: rules.reservedUsd + depth.reservedUsd, running: rules.running + depth.running }
  // it costs nothing, so no budget and no limit of the day holds it up
  if (map === 'draw') return { ...plan, draws: true }
  const isWritten = !map && waiting.length === 0 && running.length === 0
  // WHL-2: a person had only a part of the tree written first, to look at it
  const isPart = isWritten && run.treeVersion > 0 && (await hasOpenFeatures(tx, run.id))
  // what no area read is read first: it can say more of the features than their names do
  const sources = isWritten && !isPart ? await wantsSources(env, tx, run) : null
  const last = sources ? 'sources' : isWritten && (await wantsMerge(tx, run, areas)) ? 'merge' : null
  const areasOver = !map && !last && !isPart && waiting.length === 0 && running.every((j) => pages.some((p) => p.id === j.areaId))
  // what the features are, and what is open about each, is known only now
  if (isDeep && areasOver && (await makeDesignRows(tx, run, at)) > 0) pages = (await readAreas(tx, run.id)).filter((a) => a.page !== null)
  const nextPages = areasOver ? pagesNow(pages) : []
  const over = isWritten && !last && nextPages.length === 0
  if (over && !checks.left) {
    if (isPart) {
      await pauseFor(env, tx, run, 'part', at)
      return plan
    }
    await endRun(env.db, tx, env, null, run, 'done', at)
    return plan
  }

  const pause = async (why: RecoveryPause): Promise<Plan> => {
    await pauseFor(env, tx, run, why, at)
    plan.stops = why === 'agent_unavailable' ? running.map((j) => j.messageId) : [...new Set([...plan.stops, ...(await answersInLine(tx, running))])]
    return plan
  }
  const agent = await agentOf(env, tx, run)
  if (!agent) return pause('agent_unavailable')
  // what checks the last rules now may be all that is left: its end has the run looked at again
  const lastAtWork = checks.running > 0 && over
  if (run.failures >= (isTree ? RECOVERY_LIMITS.branchFailuresInARow : RECOVERY_LIMITS.failuresInARow)) return lastAtWork ? plan : pause('failures')
  if (run.spentUsd >= run.budgetUsd!) return lastAtWork ? plan : pause('budget')

  const choose = await modelsOfRun(tx, run, { switchOn: env.flagEnabled, hosted: agent.hostedModel, at })
  const jobs = await readJobs(tx, run.id)
  const without = withoutMachine(jobs)
  if (without && at.getTime() < without.finishedAt!.getTime() + Math.min(jobs.length - 1 - jobs.findLastIndex((j) => !isForLater(j.error)), NO_MACHINE_WAITS) * FAILED_WAIT_MS) return plan
  const failedAt = Math.max(0, ...jobs.filter((j) => j.state === 'failed').map((j) => j.finishedAt!.getTime()))
  if (run.failures > 0 && at.getTime() < failedAt + run.failures * FAILED_WAIT_MS) return plan
  // one at a time asks whether a machine is free by now
  const atOnce = without ? 1 : isTree ? (await branchesNow(env, tx)).now : RECOVERY_LIMITS.areasAtOnce
  let reserved = checks.reservedUsd + running.reduce((n, j) => n + j.maxCostUsd, 0)
  const busy = new Set(running.map((j) => areas.find((a) => a.id === j.areaId)?.repositoryId))
  const mapAtWork = running.some((j) => j.kind === 'map')
  const next: Array<AreaRow | keyof typeof OF_THE_RUN> = map ? (mapAtWork ? [] : ['map']) : last ? [last] : (waiting.length > 0 ? mayBegin(waiting, areas) : nextPages).toSorted((a, b) => goesOn(jobs, b) - goesOn(jobs, a) || a.tries - b.tries || a.position - b.position)
  const page = pageUsd(jobs.filter((j) => !pages.some((p) => p.id === j.areaId)), written)
  for (const [i, work] of next.entries()) {
    const area = typeof work === 'string' ? null : work
    if (running.length + plan.starts.length >= atOnce || usd(run.spentUsd + reserved) >= run.budgetUsd!) break
    // (a branch, and a page of the design that reads the code of the whole system, opens what it needs in a chat of its own, so nobody closes a repository under another)
    if (area && (isTree ? running.some((j) => j.areaId === area.id) : area.page === null && busy.has(area.repositoryId))) continue
    const atWork = running.length + plan.starts.length
    let cap: number
    if (isTree) {
      const day = await dayLimitOf(env, tx, run, at)
      const needed = neededBy(area, pages, jobs, page)
      const money = moneyOf(run, reserved, day, needed)
      const most = Math.min(work === 'map' ? MAP_MAX_USD : Infinity, mostOf(area, day.areaUsd))
      const share = shareOf(money, Math.min(atOnce - atWork, next.length - i), most)
      // what works now, and a check of what is written, may leave some of its money: it is looked at again when that ended, or in a minute
      if (share === null) return atWork > 0 || checks.running + depth.coming > 0 ? plan : pause(budgetLeft(money) < leastOf(needed, most) ? 'budget' : 'daily_limit')
      cap = share
    } else {
      const day = await dayHasRoom(env, tx, run, at)
      // what works now holds money of the day that it may not need: it is looked at again when that ended
      if (!day.room) return day.later ? plan : pause('daily_limit')
      const limit = day.limitUsd
      cap = usd(Math.min(work === 'map' ? MAP_MAX_USD : Infinity, Math.max(limit * ROUND_LEAST, limit - (area ? spentIn(tryOf(jobs, area)) : 0))))
    }
    if (agent.hostedModel && !(await planHasRoom(env, tx, cap))) return isTree && atWork > 0 ? plan : pause('agent_unavailable')
    const model = choose(typeof work === 'string' ? STEPS[work] : 'write', run)
    if ('away' in model) {
      if (isAwayForGood(model.away, at)) {
        run = withAway(run, model.away)
        return pause('model_away')
      }
      continue
    }
    const turn = await storeRecoveryTurn(env.chat, tx, {
      projectId: run.projectId,
      userId: run.startedBy!,
      chatId: area ? (jobs.findLast((j) => j.areaId === area.id && j.chatId !== null)?.chatId ?? null) : null,
      ...(typeof work === 'string'
        ? { ...OF_THE_RUN[work], ...(work === 'sources' && sources === 'compare' ? { text: COMPARE_TEXT } : {}) }
        : { title: work.page?.kind === 'features' ? designsChatTitle(work.name) : work.name, text: textOf(work, jobs.some((j) => j.areaId === work.id)) }),
      maxCostUsd: cap,
      timeoutMs: work === 'map' ? MAP_TIMEOUT_MS : AREA_TIMEOUT_MS,
    })
    // the person asks something in the chat of this area right now
    if (!turn) continue
    await leaveOutInChat(tx, run, turn.chatId, at)
    await insertJob(tx, { id: Bun.randomUUIDv7(), projectId: run.projectId, runId: run.id, kind: typeof work === 'string' ? work : 'area', areaId: area?.id ?? null, chatId: turn.chatId, messageId: turn.messageId, maxCostUsd: cap, model: model.model }, at)
    const begun = withStarted(run, model, at)
    if (begun !== run) await writeRun(tx, (run = begun), at)
    if (area) {
      await writeArea(tx, { ...area, state: 'running', startedAt: area.startedAt ?? at, finishedAt: null }, at)
      busy.add(area.repositoryId)
    }
    reserved += cap
    plan.starts.push(turn)
  }
  return plan
}

const textOf = (area: AreaRow, isAgain: boolean) => {
  if (area.page?.kind === 'features') return isAgain ? DESIGNS_GO_ON_TEXT : DESIGNS_TEXT
  if (area.page) return isAgain ? PAGE_GOES_ON_TEXT : PAGE_TEXT
  return !isAgain ? AREA_TEXT : area.branch ? BRANCH_GOES_ON_TEXT : AREA_GOES_ON_TEXT
}

/** The answers of branches that a person stopped while they were written, and maybe took back since. */
async function stoppedBranches(tx: OrgTx, run: RunRow, running: readonly JobRow[]): Promise<string[]> {
  if (running.length === 0) return []
  const areas = new Map((await readAreas(tx, run.id)).map((a) => [a.id, a]))
  return running.filter((j) => j.areaId !== null && areas.get(j.areaId)?.state !== 'running').map((j) => j.messageId)
}

/** The pages that may be written now: the overview once no other one waits or works. */
function pagesNow(pages: readonly AreaRow[]): AreaRow[] {
  const open = pages.filter((p) => p.state === 'waiting' || p.state === 'running')
  const others = open.filter((p) => p.page!.kind !== 'overview')
  return (others.length > 0 ? others : open).filter((p) => p.state === 'waiting')
}

/** TIM-3: the step of the answers that are about the whole run. */
const STEPS = { map: 'map', merge: 'merge', sources: 'read_rest' } as const satisfies Record<keyof typeof OF_THE_RUN, LongWorkStep>

/** TIM-3: whether every model is offered again for which the run paused. One that was silent for hours is asked again when a person has the run go on. */
export async function isModelBack(env: Pick<RecoveryWorkEnv, 'chat' | 'flagEnabled'>, tx: OrgTx, run: RunRow, at: Date): Promise<boolean> {
  const gone = run.away.filter((a) => a.why === 'not_offered')
  if (gone.length === 0) return false
  const agent = await agentOf(env, tx, run)
  if (!agent) return false
  const choose = await modelsOfRun(tx, run, { switchOn: env.flagEnabled, hosted: agent.hostedModel, at })
  return gone.every((a) => 'model' in choose(a.kind === 'strong' ? 'write' : 'read_code', run))
}

/** Pauses a run by itself, and says so. */
async function pauseFor(env: RecoveryWorkEnv, tx: OrgTx, run: RunRow, why: RecoveryPause, at: Date): Promise<void> {
  const paused: RunRow = { ...run, state: 'paused', pause: why }
  await writeRun(tx, paused, at)
  await said(tx, env, null, run, 'paused')
  await tellPaused(tx, env, paused, why, at)
  env.logger.info('Recovery run paused', { event: 'specs.recovery.paused', run_id: run.id, reason: why })
  if (BY_ITSELF.has(why)) await lookAgain(tx, run.id, Math.min(utcDay(at.getTime()).end.getTime(), at.getTime() + WAITING_EVERY_MS))
}

// ---- what ended ----

/** The answers of the try that an area is in: the last ones, each of which goes on in the next. */
function tryOf(jobs: readonly JobRow[], area: AreaRow): JobRow[] {
  const own = jobs.filter((j) => j.areaId === area.id && j.state !== 'running')
  return own.slice(own.findLastIndex((j) => !j.goesOn) + 1)
}
const spentIn = (jobs: readonly JobRow[]) => jobs.reduce((n, j) => n + (j.costUsd ?? 0), 0)
/** 1: a try of it is not over. */
const goesOn = (jobs: readonly JobRow[], area: AreaRow) => (tryOf(jobs, area).length > 0 ? 1 : 0)

type Ended = Awaited<ReturnType<typeof readMessage>>

/** Counts what an answer cost, and says what becomes of its area. */
async function settle(tx: OrgTx, run: RunRow, job: JobRow, message: Ended, at: Date): Promise<RunRow> {
  const canceled = message?.status === 'canceled'
  // a runner that went away with the work says nothing about its cost: then its limit counts, never nothing
  const costUsd = usd(message?.costUsd ?? (job.began ? job.maxCostUsd : 0))
  const next: RunRow = { ...run, spentUsd: usd(run.spentUsd + costUsd) }
  const area = job.areaId ? await readArea(tx, run.id, job.areaId) : null
  // nobody but the run ended it: stopped, paused by a switch, or turned off
  const calledOff = canceled && (run.state !== 'running' || message.errorCode === 'feature_disabled')
  let error = calledOff ? null : message === null ? 'lost' : canceled ? 'canceled' : message.status === 'failed' ? (message.errorCode ?? 'turn_failed') : null
  let merges: RecoveryMerge[] | null = null
  let goesOn = false

  if (job.kind === 'merge') {
    if (!error && !calledOff) {
      merges = mergesOf(message!.text, await mergeCandidates(tx, run.id))
      if (!merges) error = 'no_answer'
    }
  } else if (job.kind === 'map') {
    const map = !error && !calledOff ? await readRunMap(tx, run.id) : null
    const answer = map && mapAnswerOf(message!.text, (await projectRepositories(tx, run.projectId)).filter((r) => !r.forkOf).map((r) => r.fullName))
    if (map?.state === 'found' && answer) {
      await writeRunMap(tx, run.id, { ...map, state: 'answered', said: answer }, at)
      next.mapState = 'answered'
    } else if (map?.state === 'found') error = 'no_answer'
  } else if (area && area.page === null && run.treeVersion > 0) {
    // the runner takes an answer also while the model refuses every call
    const answered = message !== null && (costUsd > 0 || message.text !== '' || message.stepCount > 0 || (message.toolCalls ?? 0) > 0)
    const end = await settleBranch(tx, run, area, job, { error, calledOff, answered, cannotSee: message?.toolsUnreachable ?? false, questions: message?.questions?.length ?? 0, costUsd }, at)
    ;({ error, goesOn } = end)
    next.failures = end.failures
    await writeArea(tx, { ...end.area, costUsd: usd(end.area.costUsd) }, at)
  } else if (area) {
    const own = (await readDocuments(tx, run.id)).filter((d) => d.areaId === area.id)
    // the workspace says which commit an answer read: without one it never had the code, whatever the answer proposes
    // (the overview is made of the pages, and may need none)
    if (!error && !calledOff && !message!.toolsUnreachable && job.commitSha === null && area.page?.kind !== 'overview' && !run.isNew) error = 'code_unavailable'
    const { page } = area
    const suggested = page ? await suggestedBy(tx, job.messageId) : 0
    // DGN-2: an answer about a page that exists may find nothing to change in it; one that nobody wrote has to say something under each heading
    const unsaid = page && !error && !calledOff ? await unsaidOf(tx, run, { ...area, page }, suggested > 0 || own.some((d) => d.messageId === job.messageId)) : []
    if (!error && !calledOff && (page ? unsaid === null : own.length === 0 && !run.withCovered)) error = message!.toolsUnreachable ? 'tools_unreachable' : 'no_documents'
    if (unsaid && unsaid.length > 0) error = 'page_not_whole'
    const changed: AreaRow = { ...area, suggested: area.suggested + suggested, costUsd: usd(area.costUsd + costUsd), documents: own.length, questions: area.questions + (message?.questions?.length ?? 0), commitSha: job.commitSha ?? area.commitSha }
    if (calledOff) changed.state = 'waiting'
    // neither says anything about the area
    else if (isForLater(error) || error === MODEL_AWAY) Object.assign(changed, { state: 'waiting', lastError: error } satisfies Partial<AreaRow>)
    else if (!error) {
      Object.assign(changed, { state: 'done', tries: area.tries + 1, lastError: null, finishedAt: at } satisfies Partial<AreaRow>)
      next.failures = 0
    } else if (page && (error === 'timeout' || error === 'lost') && own.some((d) => d.messageId === job.messageId) && (await isWhole(tx, run, { ...area, page }))) {
      // it was cut off after its last page and before its end was stored: the next answer would find nothing to write, and be paid for it
      Object.assign(changed, { state: 'done', tries: area.tries + 1, lastError: null, finishedAt: at } satisfies Partial<AreaRow>)
      next.failures = 0
    } else if ((error === 'timeout' || error === 'lost' || error === 'page_not_whole') && (suggested > 0 || own.some((d) => d.messageId === job.messageId)) && (await tryHasRoom(tx, run, area, job, costUsd))) {
      goesOn = true
      // it wrote something and only ran out of time, or ended before the page was whole: that is no failure, and it goes on from there
      Object.assign(changed, { state: 'waiting', lastError: error } satisfies Partial<AreaRow>)
    } else {
      const tries = area.tries + 1
      const over = tries >= RECOVERY_LIMITS.tries
      Object.assign(changed, { state: over ? 'failed' : 'waiting', tries, lastError: error, finishedAt: over ? at : null } satisfies Partial<AreaRow>)
      // the service that was started again says nothing about the areas
      if (error !== 'lost') next.failures += 1
    }
    await writeArea(tx, changed, at)
  }
  await endJob(tx, job.id, { state: calledOff ? 'canceled' : error ? 'failed' : 'done', error, goesOn, costUsd, merges }, at)
  const after = withEnded(next, job.model, calledOff ? 'nothing' : modelSaid(error), at)
  await writeRun(tx, after, at)
  return after
}

/** What a row that is no area of code does not say yet: sections of its page, or features without a design; null: this answer wrote nothing of it. */
async function unsaidOf(tx: OrgTx, run: RunRow, area: AreaRow & { page: NonNullable<AreaRow['page']> }, wrote: boolean): Promise<string[] | null> {
  const { page } = area
  if (isOfSystem(page)) return leftOfPage(tx, run, area, () => headingsOfPage(tx, run.projectId, page))
  const left = await leftToDesign(tx, { runId: run.id, projectId: run.projectId, userId: run.startedBy!, isNew: run.isNew }, { id: area.id, key: page.key })
  return left.length > 0 && !wrote ? null : left
}

/** Whether all that a row had to write is proposed, whatever became of the answer that wrote the last of it. */
async function isWhole(tx: OrgTx, run: RunRow, area: AreaRow & { page: NonNullable<AreaRow['page']> }): Promise<boolean> {
  if (isOfSystem(area.page)) return (await unsaidOf(tx, run, area, true))?.length === 0
  return areAllProposed(tx, { runId: run.id, projectId: run.projectId, userId: run.startedBy!, isNew: run.isNew }, { id: area.id, key: area.page.key })
}

async function tryHasRoom(tx: OrgTx, run: RunRow, area: AreaRow, job: JobRow, costUsd: number): Promise<boolean> {
  const before = tryOf(await readJobs(tx, run.id, { areaId: area.id }), area)
  const spent = spentIn(before) + costUsd
  // the first answer of a try had the whole limit
  const limit = (before[0] ?? job).maxCostUsd
  return before.length + 1 < ROUNDS_PER_TRY && limit - spent >= limit * ROUND_LEAST
}

/** An answer that failed, and not only because there was no machine, no model or no money for it. */
const isTry = (job: JobRow): boolean => job.state === 'failed' && !isForLater(job.error) && job.error !== MODEL_AWAY

/**
 * SOU-1: `compare`: texts are left that no answer laid beside the pages of the run (compare.ts). `rest`: there is no such text, and no answer looked yet
 * at something that no area read, or at a promise that an area found in no code of its own.
 */
async function wantsSources(env: RecoveryWorkEnv, tx: OrgTx, run: RunRow): Promise<'compare' | 'rest' | null> {
  // WHL-7: a product without code was read whole for its tree, and there is no code that a text could be laid beside
  if (run.isNew || !run.withSources || !fullDepthOf(tx.orgId) || !run.startedBy || run.spentUsd >= run.budgetUsd!) return null
  if (run.treeVersion > 0 && budgetLeft({ budgetUsd: run.budgetUsd!, spentUsd: run.spentUsd, reservedUsd: 0 }) < leastOf(null, Infinity)) return null
  const jobs = await readJobs(tx, run.id, { kind: 'sources' })
  const done = jobs.filter((j) => j.state === 'done').length
  if (done >= COMPARISONS_MOST || jobs.filter(isTry).length >= MERGE_TRIES) return null
  const on = (key: FlagKey) => env.flagEnabled(key, { orgId: tx.orgId, userId: run.startedBy! })
  const who = { userId: run.startedBy, projectId: run.projectId, knowledge: on('specs.knowledge'), tickets: on('specs.agent_tracker_items') && on('specs.tracker_comments') }
  return tx.readForModel(await modelOfJobs(tx), async () => {
    if ((await textsToCompare(tx, who, run.id)).texts.length > 0) return 'compare'
    return done === 0 && isAnythingLeft(await tx.readFilesAs({ userId: who.userId }, () => leftToRead(tx, who, run.id))) ? 'rest' : null
  })
}

/** The answers that are about the whole run and not about one area. */
const OF_THE_RUN = {
  map: { title: MAP_CHAT_TITLE, text: MAP_TEXT },
  merge: { title: MERGE_CHAT_TITLE, text: MERGE_TEXT },
  sources: { title: SOURCES_CHAT_TITLE, text: SOURCES_TEXT },
}

/**
 * DGN-1: what the map of the system waits for: an answer of the agent (`ask`, also while it works), or to be drawn. Null: it is there, it could not be
 * drawn, or this run draws none. After its tries it is drawn without the agent.
 */
async function mapStep(env: Pick<RecoveryWorkEnv, 'flagEnabled'>, tx: OrgTx, run: RunRow, at: Date): Promise<'ask' | 'draw' | null> {
  const { mapState } = run
  // WHL-7: nothing of a new product runs yet
  if (run.isNew) return null
  if ((mapState !== 'found' && mapState !== 'answered') || !env.flagEnabled(FULL_DEPTH_FLAG, { orgId: tx.orgId, ...(run.startedBy ? { userId: run.startedBy } : {}) })) return null
  if (mapState === 'answered') return 'draw'
  const failed = (await readJobs(tx, run.id, { kind: 'map' })).filter(isTry)
  if (failed.length < MAP_TRIES) return 'ask'
  const map = await readRunMap(tx, run.id)
  if (map) await writeRunMap(tx, run.id, { ...map, state: 'answered', said: null }, at)
  return 'draw'
}

/** Two areas proposed a feature each, and nobody has compared the features yet. The features of a tree have one place each already. */
async function wantsMerge(tx: OrgTx, run: RunRow, areas: readonly AreaRow[]): Promise<boolean> {
  if (run.treeVersion > 0 || areas.length < 2 || run.spentUsd >= run.budgetUsd!) return false
  const jobs = await readJobs(tx, run.id, { kind: 'merge' })
  if (jobs.some((j) => j.state === 'done') || jobs.filter(isTry).length >= MERGE_TRIES) return false
  return new Set((await readDocuments(tx, run.id)).filter((d) => d.kind === 'feature').map((d) => d.areaId)).size > 1
}

// ---- what may start ----

/** Whether the agent can work for this run now: the switches, the project, its AI connection, and the rights of the person it works as. */
async function agentOf(env: Pick<RecoveryWorkEnv, 'chat' | 'flagEnabled'>, tx: OrgTx, run: RunRow): Promise<{ hostedModel: boolean } | null> {
  const userId = run.startedBy
  if (!userId || !SWITCHES.every((key) => env.flagEnabled(key, { orgId: tx.orgId, userId }))) return null
  const project = await findLiveProject(tx, run.projectId)
  if (!project || !(await allowedSpecsActions(tx, { userId }, project)).allowed.includes('document.edit')) return null
  try {
    return await refuseWhenNotReady(tx, run.projectId, env.chat.hostedModel)
  } catch (err) {
    if (err instanceof ApiError) return null
    throw err
  }
}

/**
 * Whether one more area fits into what the organisation's long runs may cost today. On Nexgile's own model the lower
 * limit of all of the organisation's agent work holds too. `later`: there is no room only because of what works now.
 * An answer of a tree takes what is left, so there is room for it as long as it can bring something.
 */
async function dayHasRoom(env: RecoveryWorkEnv, tx: OrgTx, run: RunRow, at: Date): Promise<{ room: boolean; later: boolean; limitUsd: number }> {
  const { limitUsd, leftUsd, areaUsd, reservedUsd } = await dayLimitOf(env, tx, run, at)
  if (run.treeVersion > 0) return { room: usd(leftUsd - keptBack(limitUsd) - reservedUsd) >= leastOf(null, areaUsd), later: leftUsd >= areaUsd, limitUsd: areaUsd }
  return { room: usd(leftUsd - reservedUsd) >= areaUsd, later: leftUsd >= areaUsd, limitUsd: areaUsd }
}

/** What the organisation's long runs may cost in a day, what of it is left today (what works now still counts there), and what one area may. */
export async function dayLimitOf(env: Pick<RecoveryWorkEnv, 'config' | 'chat' | 'flagEnabled'>, tx: OrgTx, run: RunRow, at: Date): Promise<DayLimit & { reservedUsd: number }> {
  const { spentUsd, reservedUsd } = await recoverySpendToday(tx, at.getTime())
  const areaMaxUsd = Math.min(env.config.areaMaxCostUsd, run.areaMaxUsd ?? Infinity)
  const orgDailyCostUsd = await agentLimit(tx, 'recoveryDayUsd', env.config.orgDailyCostUsd)
  const hosted = env.chat.hostedModel?.config && (await agentOf(env, tx, run))?.hostedModel ? env.chat.hostedModel.config.dailyCostUsd : null
  const others = hosted === null ? 0 : await agentSpendToday(tx, tx.orgId, at.getTime())
  const limitUsd = Math.min(orgDailyCostUsd, hosted ?? Infinity)
  // CTL-1: at the end of a budget of the person who started it, or of the organisation, nothing is left either
  const isOver = await budgetEnded(tx, { userId: run.startedBy ?? run.createdBy, work: 'specs' })
  return { limitUsd, areaUsd: Math.min(areaMaxUsd, limitUsd), leftUsd: isOver ? 0 : usd(Math.min(orgDailyCostUsd, hosted === null ? Infinity : hosted - others) - spentUsd), reservedUsd }
}

/** ACC-5: the monthly cap of the plan on Nexgile's own model. */
async function planHasRoom(env: RecoveryWorkEnv, tx: OrgTx, capUsd: number): Promise<boolean> {
  try {
    await refusePastHostedPlanCap(env.chat, tx, capUsd, null)
    return true
  } catch (err) {
    if (err instanceof ApiError) return false
    throw err
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `env` is asked for each job, since Ask the agent is configured after the jobs are registered. */
export function registerRecoveryWork(registry: JobRegistry, env: () => RecoveryWorkEnv): void {
  registry.register(RECOVERY_WORK_JOB, {
    samplePayload: { runId: '01a2273d-97a2-7000-9e62-918f72541c99' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      const runId = String(payload.runId ?? '')
      if (!ctx.orgId || !UUID.test(runId)) return
      await workRun(env(), ctx.orgId, runId)
    },
  })
}
