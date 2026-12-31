/**
 * WHL-5: the agent job `weigh_report`: the agent says what it costs when a line of the report of a long run stays wrong, and why in one sentence,
 * so that people decide the most costly ones first (docs/specs/recovery-runs.md#the-report; `@nexgile/spec-model/run-report-order`).
 *
 * - The queue job `specs.recovery.report` starts it once a run has ended, for the person the run worked for, and again until every line has its
 *   sentence: one answer weighs `REPORT_ORDER_LIMITS.lines` of them. A person can have it done for a run that is paused.
 * - The agent gets the lines that this person may see, and nothing else: no file and no tool. It orders, and says which lines ask the same, so that these
 *   stand in the list once (report-same.ts). No line goes, and none is decided.
 * - Until it answered, and when it does not, the lines have the order of `guessedWeight`. What a person said of a line, or put somewhere, stays.
 * - That the run ended is said when the order is there or cannot be made (`tellEndedOnce`), so that the message has the number of lines that the page has.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { AgentJobErrorCode } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { EARS_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { buildReportOrderPrompt, parseReportOrder, REPORT_ORDER_LIMITS } from '@nexgile/spec-model/run-report-order'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../../notifications/producers.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { configuredAgentJobsEnv, createAgentJobWith, invalid, registerAgentJobKind, type AgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import { projectWritingStandard } from '../templates.ts'
import { tellEndedOnce } from './notices.ts'
import { reportChangeKind, withdrawChange } from './report-change.ts'
import { lockReport, readRunReport, writeRunReport, writeWeights, type LineRef, type ReportOrder, type Weighed } from './report-store.ts'
import { standing } from './report-same.ts'
import { hasReport, reportLines, reportRefused, stateOf, toWeigh, type ReportLine } from './report.ts'
import { RECOVERY_FLAG, RECOVERY_REPORT_ATTEMPTS, RECOVERY_REPORT_JOB, said } from './service.ts'
import { modelByStep } from './step-models.ts'
import { readRun, type RunRow } from './store.ts'

export const WEIGH_REPORT_KIND = 'weigh_report'
const L = REPORT_ORDER_LIMITS

export interface WeighEnv {
  db: Db
  jobs: () => AgentJobsEnv
  /** The switches, for the organisation and the person that the run worked for. */
  isOn: (ctx: { orgId: string; userId: string }) => boolean
  /** Whom to tell that the run ended, once its lines have their order. */
  notifier?: SpecsNotifier
}

let own: { deps: AppDeps; env: AgentJobsEnv } | null = null

export const weighEnv = (deps: AppDeps): WeighEnv => ({
  db: deps.db,
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  jobs: () => configuredAgentJobsEnv() ?? (own?.deps === deps ? own : (own = { deps, env: agentJobsEnvOf(deps) })).env,
  isOn: (ctx) => ([RECOVERY_FLAG, FULL_DEPTH_FLAG] as const).every((flag) => deps.flags.isEnabled(flag, ctx)),
  notifier: createSpecsNotifier(deps.notifier),
})

/** The kinds of agent jobs of a report (API and worker roles). Returns the function that removes them. */
export function startReportJobKinds(deps: AppDeps): () => void {
  const stop = [weighReportKind, reportChangeKind].map((kind) => registerAgentJobKind(kind(() => weighEnv(deps))))
  return () => stop.forEach((one) => one())
}

/** Lines that wait for somebody and of which nobody said what they cost; what is decided needs no place any more. */
const isUnweighed = (l: ReportLine): boolean => l.row?.weighedBy == null && stateOf(l) !== 'decided'
const unweighed = async (tx: OrgTx, run: RunRow, userId: string): Promise<ReportLine[]> => (await reportLines(tx, run, userId)).lines.filter(isUnweighed)

const setOrder = async (tx: OrgTx, runId: string, change: Partial<ReportOrder>): Promise<void> => {
  const row = await readRunReport(tx, runId, { lock: true })
  const before = row?.order ?? { state: 'working', error: null, jobId: null, costUsd: 0 }
  await writeRunReport(tx, runId, { early: null, ...row, order: { ...before, ...change } })
}

/** Has the agent weigh the lines that nobody weighed yet, for `userId`; whether there is something to weigh. */
async function start(env: WeighEnv, tx: OrgTx, run: RunRow, userId: string): Promise<boolean> {
  const lines = await unweighed(tx, run, userId)
  if (lines.length === 0) {
    if ((await readRunReport(tx, run.id))?.order) await setOrder(tx, run.id, { state: 'weighed', error: null })
    return false
  }
  const job = await createAgentJobWith(env.jobs(), tx, { projectId: run.projectId, kind: WEIGH_REPORT_KIND, reportOrder: { runId: run.id, lines: Math.min(lines.length, L.lines) }, requestedBy: userId, source: 'person', ...(run.modelWord ? { model: run.modelWord } : {}) })
  await setOrder(tx, run.id, { state: 'working', error: null, jobId: job.id })
  return true
}

/** A person has the rest weighed: of a run that is paused, or after it could not be done. */
export async function weighNow(env: WeighEnv, tx: OrgTx, projectId: string, runId: string, userId: string): Promise<RunRow> {
  await lockReport(tx, projectId)
  const run = await readRun(tx, runId, { projectId, lock: true })
  if (!run) throw new ApiError('not_found')
  if (!hasReport(run)) throw reportRefused('report_not_ready', 'There is a report once the run has ended or is paused.', { state: run.state })
  if ((await readRunReport(tx, run.id))?.order?.state === 'working' || !(await start(env, tx, run, userId))) throw reportRefused('report_weighed', 'Every line has its place already, or the agent is about it.')
  return run
}

/** What the queue job does: nothing for a run that goes on, whose person is gone, or where the agent is about it already. */
export async function weighReport(env: WeighEnv, orgId: string, runId: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const run = await readRun(tx, runId, { lock: true })
      const userId = run?.startedBy ?? run?.createdBy
      if (!run) return
      if (!userId || !hasReport(run) || !env.isOn({ orgId, userId })) return tellEndedOnce(tx, env, run)
      const order = (await readRunReport(tx, runId))?.order
      if (order?.state === 'working' && order.jobId) return
      try {
        if (await start(env, tx, run, userId)) return
      } catch (err) {
        // no AI connection, or a limit is reached: the page says why, and a person can have it done later
        if (!(err instanceof ApiError)) throw err
        await setOrder(tx, runId, { state: 'failed', error: err.code, jobId: null })
      }
      await tellEndedOnce(tx, env, run)
    },
    { name: 'specs.recovery.report_weigh' },
  )
}

/** Says that the run ended, whatever became of the order of its lines. */
export async function tellRunEnded(env: WeighEnv, orgId: string, runId: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const run = await readRun(tx, runId, { lock: true })
      if (run) await tellEndedOnce(tx, env, run)
    },
    { name: 'specs.recovery.report_tell' },
  )
}

export function registerReportJobs(registry: JobRegistry, env: () => WeighEnv): void {
  if (registry.has(RECOVERY_REPORT_JOB)) return
  registry.register(RECOVERY_REPORT_JOB, {
    samplePayload: { runId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: RECOVERY_REPORT_ATTEMPTS,
    async handler(payload, ctx) {
      if (!ctx.orgId) return
      if (typeof payload.withdraw === 'string') await withdrawChange(env().jobs(), ctx.orgId, payload.withdraw)
      else if (payload.tell === true) await tellRunEnded(env(), ctx.orgId, String(payload.runId))
      else await weighReport(env(), ctx.orgId, String(payload.runId))
    },
  })
}

/** What `onResult` needs from the time the prompt was made: the lines that the agent was shown, in their order. */
interface Shown {
  runId: string
  lines: LineRef[]
  /** Those of earlier answers, by their keys. */
  before: string[]
}

export function weighReportKind(envOf: () => WeighEnv): AgentJobKind {
  /** The run that a job is about; null: it is gone, or goes on again. */
  const runOf = async (tx: OrgTx, job: { projectId: string; result: Record<string, unknown> | null }, lock = false): Promise<RunRow | null> => {
    const runId = job.result?.runId
    const run = typeof runId === 'string' ? await readRun(tx, runId, { projectId: job.projectId, lock }) : null
    return run && hasReport(run) ? run : null
  }
  return {
    kind: WEIGH_REPORT_KIND,
    automatable: false,
    modelOf: modelByStep('weigh'),

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (!input.reportOrder) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.edit', { projectId: input.projectId })
      const { runId, lines } = input.reportOrder
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: WEIGH_REPORT_KIND, runId, counts: { lines } } }
    },

    async buildRequest(tx, job) {
      const { requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      if (!envOf().isOn({ orgId: job.orgId, userId: requestedBy })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const run = await runOf(tx, job)
      if (!run) throw new AgentJobTargetGone('run_goes_on')
      const { lines: all } = await reportLines(tx, run, requestedBy)
      const lines = all.filter(isUnweighed).slice(0, L.lines)
      // none that is decided: a question that a person never saw is not answered by it because the agent says so
      const before = standing(all).filter((l) => !isUnweighed(l) && stateOf(l) !== 'decided').slice(0, L.before)
      if (lines.length === 0) throw new AgentJobTargetGone('nothing_to_weigh')
      const { language } = await projectWritingStandard(tx, job.projectId)
      const [project] = await tx.named('specs.recovery.report_project')<{ name: string }>`select name from spec_projects where org_id = ${tx.orgId} and id = ${job.projectId}`
      return { prompt: buildReportOrderPrompt({ product: project?.name ?? '', lines: lines.map(toWeigh), before: before.map(toWeigh), language: EARS_LANGUAGES[language].englishName }), context: { runId: run.id, lines: lines.map(({ same, files }) => ({ same, files })), before: before.map((l) => l.same) } satisfies Shown, noFiles: true }
    },

    async onResult(jobs, job, result, raw) {
      const { runId, lines, before = [] } = raw as Omit<Shown, 'before'> & Partial<Shown>
      const { requestedBy, orgId, projectId } = job
      if (!requestedBy) return { error: 'target_gone', detail: 'requester_deleted' }
      const read = parseReportOrder(result.reply, lines.length, before.length)
      if (!read || read.size === 0) return { error: 'no_verdict', detail: 'no_lines_block' }
      const at = new Date(jobs.now())
      const ended = await jobs.db.withOrg(
        orgId,
        async (tx): Promise<{ weighed: number } | { error: AgentJobErrorCode; detail: string }> => {
          // in the order of `lockReport` and the run's row, as everything else here
          await lockReport(tx, projectId)
          const run = await runOf(tx, { ...job, result: { ...job.result, runId } }, true)
          if (!run) return { error: 'target_gone', detail: 'run_goes_on' }
          const weights: Weighed[] = []
          // what was decided while the agent thought joins nothing either
          const decided = new Set((await reportLines(tx, run, requestedBy)).lines.filter((l) => stateOf(l) === 'decided').map((l) => l.same))
          const openOne = (same: string | undefined) => (same === undefined || decided.has(same) ? null : same)
          for (const [i, w] of read) {
            const reason = await sentence(tx, w.reason ?? '')
            const line = lines[i]!
            const sameAs = w.same && openOne(line.same) ? openOne(w.same.of === 'before' ? before[w.same.at] : lines[w.same.at]?.same) : null
            if (reason) weights.push({ ...line, score: w.score, costs: w.costs, reason, sameAs })
          }
          if (weights.length === 0) return { error: 'no_verdict', detail: 'personal_data' }
          await writeWeights(tx, projectId, weights, at)
          const costUsd = ((await readRunReport(tx, runId))?.order?.costUsd ?? 0) + (result.usage?.costUsd ?? 0)
          const left = (await unweighed(tx, run, requestedBy)).length
          await setOrder(tx, runId, { state: left > 0 ? 'working' : 'weighed', error: null, jobId: null, costUsd })
          if (left > 0) await createJobQueue(jobs.db).enqueue({ kind: RECOVERY_REPORT_JOB, payload: { runId }, dedupeKey: `specs-recovery-report:${runId}:${job.id}`, runAt: at, maxAttempts: RECOVERY_REPORT_ATTEMPTS }, tx)
          else await tellEndedOnce(tx, envOf(), run)
          await said(tx, jobs.events, { userId: requestedBy, source: 'agent' }, run, 'report_weighed')
          return { weighed: weights.length }
        },
        { userId: requestedBy, name: 'specs.recovery.report_result' },
      )
      if ('error' in ended) return ended
      await saveReport(jobs, job, (r) => ({ ...r, counts: { lines: lines.length, weighed: ended.weighed } }))
      return { suggestionCount: 0, skippedCount: lines.length - ended.weighed }
    },

    async onEndedWithout(tx, job) {
      const runId = job.result?.runId
      if (typeof runId !== 'string') return
      const run = await readRun(tx, runId, { projectId: job.projectId, lock: true })
      const order = (await readRunReport(tx, runId, { lock: true }))?.order
      if (!run || !order || order.jobId !== job.id) return
      // there was nothing left to say: a person decided the last of them meanwhile
      const isOver = job.errorDetail === 'nothing_to_weigh'
      await setOrder(tx, runId, { state: isOver ? 'weighed' : 'failed', error: isOver ? null : (job.errorCode ?? (job.status === 'canceled' ? 'canceled' : 'turn_failed')), jobId: null, costUsd: order.costUsd + (job.costUsd ?? 0) })
      await tellEndedOnce(tx, envOf(), run)
    },
  }
}

/** The agent's sentence as it may be stored; null when the organisation's rules for personal data refuse it. */
async function sentence(tx: OrgTx, text: string): Promise<string | null> {
  try {
    return (await enforceText(tx, redactSecretsInText(text), L.reasonChars)) || null
  } catch (err) {
    if (err instanceof ApiError && err.code === 'personal_data_refused') return null
    throw err
  }
}
