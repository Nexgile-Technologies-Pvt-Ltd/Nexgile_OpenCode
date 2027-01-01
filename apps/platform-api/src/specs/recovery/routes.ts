/**
 * RPO-7: the `specs.recovery.*` routes (`packages/platform-client/src/schemas/specs-recovery.ts`). Everyone who reads the
 * project's documents reads its recovery runs; who edits them plans, starts, pauses and stops one; what it may cost is
 * said by who manages the project. While the kill switch `specs.recovery_runs` is off, everything can be read and nothing
 * changes (the route gates of the registry); the answers then say that the person may change nothing. The tree of a run
 * (`specs.recovery.tree.*`, WHL-2) has the same rights, behind `specs.full_depth`, and so have the run while it works (`specs.recovery.work.*`,
 * WHL-4) and the report at its end (`specs.recovery.report.*`, WHL-5).
 */
import type { OrgTx } from '@nexgile/db'
import { RECOVERY_LIMITS, type RecoveryArea, type RecoveryRun, type RecoveryReport, type RecoveryTree, type SPECS_RECOVERY_REPORT_ROUTES, type SPECS_RECOVERY_ROUTES, type SPECS_RECOVERY_TREE_ROUTES, type SPECS_RECOVERY_WORK_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { hostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { personScopeCheck } from '../agent-jobs/person-scope.ts'
import { allowedSpecsActions, findLiveProject, specsCheckOf } from '../authz.ts'
import { codeOwnersOn } from '../code-owners/files.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import { mapOptionsOf } from '../design-map/routes.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { openPointsEnv } from '../open-points/routes.ts'
import { openPointsOn } from '../open-points/service.ts'
import { ruleVerdictsEnv } from '../rule-verdicts/env.ts'
import { checksAtOnce, RULE_VERDICTS_FLAG } from '../rule-verdicts/work.ts'
import { fullDepthOf, fullDepthOn } from '../full-depth.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { suggestionsEnv } from '../suggestions.ts'
import { UNUSED_CODE_FLAG } from '../unused-code/service.ts'
import type { RunMapEnv } from './draw-map.ts'
import { codeCheckEnv } from '../rule-evidence/env.ts'
import type { RecoveryPlanEnv } from './jobs.ts'
import { readingEnv } from './reading.ts'
import type { RecoveryNoticeEnv } from './notices.ts'
import { branchesNow } from './branch-work.ts'
import { wordsCount } from './step-models.ts'
import { dayLimitOf, isModelBack, type RecoveryWorkEnv } from './work.ts'
import { agentChatEnvOf, configuredAgentChatEnv } from '../agent-chat/env.ts'
import { areaDocuments, areaPage, areasJson, continueRun, createRun, endRun, mergeAreas, pauseRun, RECOVERY_FLAG, runJson, runList, setBudget, setModel, splitArea, startRun, stopRun, updateArea, type RecoveryViewer } from './service.ts'
import { askLines, decideLine, orderLine } from './report-decide.ts'
import { changePage } from './report-change.ts'
import { weighEnv, weighNow } from './report-weigh.ts'
import { reportJson } from './report.ts'
import { partOfReport, runsWithReport } from './report-part.ts'
import { workJson, workPages } from './run-work.ts'
import { sourcesOfRun } from './source-view.ts'
import { readArea, readRun, readRuns, type AreaRow, type RunRow } from './store.ts'
import { cutTree } from './cut.ts'
import { answerTree, askTree, treeAskEnv } from './tree-ask.ts'
import { approveTree, changeRunTree, treeJson, treePlace, undoTree, whoMay, type TreeViewer } from './tree-service.ts'
import { startOf, ticketsOn } from './whole-product.ts'

type R = typeof SPECS_RECOVERY_ROUTES & typeof SPECS_RECOVERY_TREE_ROUTES & typeof SPECS_RECOVERY_REPORT_ROUTES & typeof SPECS_RECOVERY_WORK_ROUTES

/** A look at the files of a place asks the Git host. */
const PLACE_READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

/** WHL-4: a page that shows a run while it works asks every second and a half, and somebody may have it open more than once. */
const WORK_READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }

/** DGN-1: what draws the map of a run, which no request asks for. */
export const runMapEnv = (deps: AppDeps): RunMapEnv => ({
  ...coverageEnv(deps),
  audit: deps.auditSink,
  suggestions: suggestionsEnv(deps),
  specs: {
    audit: deps.auditSink,
    limits: deps.config.specs,
    now: deps.now,
    onLimit: (limit) => {
      deps.metrics.specsLimitReached.inc({ limit })
      deps.logger.info('Specs limit reached', { event: 'specs.limit_reached', limit })
    },
    onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
  },
  check: specsCheckOf(deps),
  deepEnabled: (orgId, userId) => fullDepthOn(deps.flags, orgId, userId),
  personScope: personScopeCheck({ db: deps.db, git: deps.git }),
  mapOptions: mapOptionsOf(deps),
})

export const recoveryPlanEnv = (deps: AppDeps): RecoveryPlanEnv => ({
  ...coverageEnv(deps),
  audit: deps.auditSink,
  recoveryEnabled: (orgId) => deps.flags.isEnabled(RECOVERY_FLAG, { orgId }),
  unusedEnabled: (orgId) => deps.flags.isEnabled(UNUSED_CODE_FLAG, { orgId }),
  codeOwners: codeOwnersOn(deps),
  map: runMapEnv(deps),
  hidden: codeCheckEnv(deps).hidden!,
  personScope: personScopeCheck({ db: deps.db, git: deps.git }),
  knowledgeOn: (who) => deps.flags.isEnabled('specs.knowledge', who),
  ticketsOn: (who) => ticketsOn((key, w) => deps.flags.isEnabled(key, w), who),
})

export const recoveryWorkEnv = (deps: AppDeps): RecoveryWorkEnv => ({
  db: deps.db,
  now: deps.now,
  logger: deps.logger,
  audit: deps.auditSink,
  config: deps.config.specsRecovery,
  flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx),
  chat: configuredAgentChatEnv() ?? agentChatEnvOf(deps),
  workspacesMost: (tx) => deps.usage.runnerQuota.runningMax(tx, { lock: false }),
  notifier: createSpecsNotifier(deps.notifier),
  verdicts: ruleVerdictsEnv(deps),
  map: runMapEnv(deps),
  reading: readingEnv(deps),
})

export function recoveryHandlers(deps: AppDeps): Handlers<R> {
  const read = { authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: READS, audit: null } as const
  const edit = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  const manage = { ...edit, authz: { ...edit.authz, action: 'specs.project.manage' } } as const
  const scopeOf = personScopeCheck({ db: deps.db, git: deps.git })

  async function viewer(ctx: RequestContext, projectId: string): Promise<TreeViewer> {
    const { tx } = orgScope(ctx)
    const { userId } = actorOf(ctx)
    const project = await findLiveProject(tx, projectId)
    if (!project) throw new ApiError('not_found')
    const enabled = deps.flags.isEnabled(RECOVERY_FLAG, { orgId: tx.orgId, userId })
    const { allowed } = await allowedSpecsActions(tx, { userId }, project)
    const readable = async () => (await scopeOf({ orgId: tx.orgId, projectId, userId }))?.readable ?? null
    const who = { orgId: tx.orgId, userId }
    const reads = { knowledge: deps.flags.isEnabled('specs.knowledge', who), tickets: ticketsOn((key, of) => deps.flags.isEnabled(key, of), who) }
    return { userId, readable, reads, enabled, treeOn: fullDepthOn(deps.flags, tx.orgId, userId), mayCheck: deps.flags.isEnabled(RULE_VERDICTS_FLAG, { orgId: tx.orgId, userId }), mayPlan: enabled && allowed.includes('document.edit'), maySetBudget: enabled && allowed.includes('project.manage'), hasMap: fullDepthOn(deps.flags, tx.orgId, userId), hasWords: wordsCount((key, who) => deps.flags.isEnabled(key, who), tx.orgId, userId) }
  }
  /** How many helpers write, and how many answers check rules, at the same time. */
  const places = (tx: OrgTx) => ({ branches: () => branchesNow(recoveryWorkEnv(deps), tx), checks: () => checksAtOnce(tx, deps.config.specsAgent.orgConcurrentJobs) })
  const run = async (ctx: RequestContext, projectId: string, row: RunRow | null): Promise<RecoveryRun> => {
    if (!row) throw new ApiError('not_found')
    const { tx } = orgScope(ctx)
    const at = new Date(deps.now())
    return runJson(tx, row, await viewer(ctx, projectId), at, () => dayLimitOf(recoveryWorkEnv(deps), tx, row, at), places(tx))
  }
  type Change<T> = (tx: OrgTx, sctx: SpecsContext & RecoveryNoticeEnv, actor: SpecsChangeActor) => Promise<T>
  const change = async (ctx: RequestContext, projectId: string, make: Change<RunRow>): Promise<RecoveryRun> => run(ctx, projectId, await make(orgScope(ctx).tx, { ...specsContext(deps, ctx), notifier: createSpecsNotifier(deps.notifier) }, actorOf(ctx)))
  const changeArea = async (ctx: RequestContext, { runId, projectId }: { runId: string; projectId: string }, make: Change<AreaRow>): Promise<RecoveryArea> => (await areasJson(orgScope(ctx).tx, (await readRun(orgScope(ctx).tx, runId))!, [await make(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx))], new Date(deps.now())))[0]!
  const tree = async (ctx: RequestContext, projectId: string, row: RunRow | null): Promise<RecoveryTree> => {
    if (!row) throw new ApiError('not_found')
    const { tx } = orgScope(ctx)
    const { branches, checks } = places(tx)
    return treeJson(tx, row, await viewer(ctx, projectId), new Date(deps.now()), { helpers: (await branches()).now, checks: await checks() })
  }
  const changeTreeOf = async (ctx: RequestContext, projectId: string, make: Change<RunRow>): Promise<RecoveryTree> => tree(ctx, projectId, await make(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx)))
  const report = async (ctx: RequestContext, projectId: string, row: RunRow | null): Promise<RecoveryReport> => {
    if (!row) throw new ApiError('not_found')
    const { tx } = orgScope(ctx)
    const { userId, readable, mayPlan } = await viewer(ctx, projectId)
    return reportJson(deps.db, tx, row, { userId, readable, mayEdit: mayPlan, mayAsk: openPointsOn(openPointsEnv(deps), tx.orgId, userId) }, new Date(deps.now()))
  }
  /** SGN-7, SGN-10: somebody with a role on a part of the project, and a guest, get the report of the pages that they may open. */
  const hasPart = async (ctx: RequestContext, projectId: string): Promise<boolean> => {
    const { tx } = orgScope(ctx)
    const project = await findLiveProject(tx, projectId)
    if (!project) throw new ApiError('not_found')
    const { areas, guest } = await allowedSpecsActions(tx, { userId: actorOf(ctx).userId }, project)
    return areas === true || guest === true
  }
  type ReportChange<B> = (tx: OrgTx, env: ReturnType<typeof openPointsEnv>, sctx: SpecsContext, actor: SpecsChangeActor, projectId: string, runId: string, body: B) => Promise<RunRow>
  const changeReport = async <B>(ctx: RequestContext, params: { projectId: string; runId: string }, body: B, make: ReportChange<B>): Promise<RecoveryReport> =>
    report(ctx, params.projectId, await make(orgScope(ctx).tx, openPointsEnv(deps), specsContext(deps, ctx), actorOf(ctx), params.projectId, params.runId, body))
  /** Refuses while the project's agent has no AI connection. */
  const ready = (ctx: RequestContext, projectId: string) => () => refuseWhenNotReady(orgScope(ctx).tx, projectId, hostedModelGate(deps))

  return {
    'specs.recovery.list': {
      ...read,
      handle: async (ctx, { params }) => {
        const { tx } = orgScope(ctx)
        const { enabled, mayPlan, maySetBudget } = await viewer(ctx, params.projectId)
        return { items: await runList(tx, await readRuns(tx, params.projectId, RECOVERY_LIMITS.runsListed)), enabled, mayPlan, maySetBudget }
      },
    },
    'specs.recovery.create': {
      ...edit,
      handle: async (ctx, { params, body }) => {
        const may = await viewer(ctx, params.projectId)
        return change(ctx, params.projectId, (tx, sctx, actor) => createRun(deps.db, tx, sctx, actor, may, params.projectId, body, ready(ctx, params.projectId)))
      },
    },
    'specs.recovery.get': { ...read, handle: async (ctx, { params }) => run(ctx, params.projectId, await readRun(orgScope(ctx).tx, params.runId, { projectId: params.projectId })) },
    'specs.recovery.areas': {
      ...read,
      handle: async (ctx, { params, query }) => {
        const { tx } = orgScope(ctx)
        const row = await readRun(tx, params.runId, { projectId: params.projectId })
        if (!row) throw new ApiError('not_found')
        return areaPage(tx, row, query, new Date(deps.now()))
      },
    },
    'specs.recovery.sources': {
      ...read,
      handle: async (ctx, { params }) => {
        const { tx } = orgScope(ctx)
        const row = await readRun(tx, params.runId, { projectId: params.projectId })
        // a run that began before it read any has nothing to say of it
        if (!row?.withSources || !fullDepthOf(tx.orgId)) throw new ApiError('not_found')
        return sourcesOfRun(tx, row, actorOf(ctx).userId)
      },
    },
    'specs.recovery.documents': {
      ...read,
      handle: async (ctx, { params }) => {
        const { tx } = orgScope(ctx)
        const row = await readRun(tx, params.runId, { projectId: params.projectId })
        const area = row && (await readArea(tx, row.id, params.areaId))
        if (!area) throw new ApiError('not_found')
        return areaDocuments(tx, row.id, area.id)
      },
    },
    'specs.recovery.setBudget': { ...manage, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => setBudget(tx, sctx, actor, params.projectId, params.runId, body.budgetUsd)) },
    'specs.recovery.setModel': {
      ...edit,
      handle: async (ctx, { params, body }) => {
        const may = await viewer(ctx, params.projectId)
        return change(ctx, params.projectId, (tx, sctx, actor) => setModel(tx, sctx, actor, may, params.projectId, params.runId, body))
      },
    },
    'specs.recovery.start': { ...edit, handle: (ctx, { params }) => change(ctx, params.projectId, (tx, sctx, actor) => startRun(tx, sctx, actor, ready(ctx, params.projectId), params.projectId, params.runId)) },
    'specs.recovery.pause': { ...edit, handle: (ctx, { params }) => change(ctx, params.projectId, (tx, sctx, actor) => pauseRun(tx, sctx, actor, params.projectId, params.runId)) },
    'specs.recovery.continue': { ...edit, handle: (ctx, { params }) => change(ctx, params.projectId, (tx, sctx, actor) => continueRun(tx, sctx, actor, { ready: ready(ctx, params.projectId), isModelThere: (row) => isModelBack(recoveryWorkEnv(deps), tx, row, new Date(deps.now())), day: (row) => dayLimitOf(recoveryWorkEnv(deps), tx, row, new Date(deps.now())) }, params.projectId, params.runId)) },
    'specs.recovery.stop': { ...edit, handle: (ctx, { params }) => change(ctx, params.projectId, (tx, sctx, actor) => stopRun(deps.db, tx, sctx, actor, params.projectId, params.runId)) },
    'specs.recovery.updateArea': { ...edit, handle: (ctx, { params, body }) => changeArea(ctx, params, (tx, sctx, actor) => updateArea(tx, sctx, actor, params.projectId, params.runId, params.areaId, body)) },
    'specs.recovery.splitArea': { ...edit, handle: (ctx, { params, body }) => changeArea(ctx, params, (tx, sctx, actor) => splitArea(tx, sctx, actor, params.projectId, params.runId, params.areaId, body)) },
    'specs.recovery.mergeAreas': { ...edit, handle: (ctx, { params, body }) => changeArea(ctx, params, (tx, sctx, actor) => mergeAreas(tx, sctx, actor, params.projectId, params.runId, params.areaId, body)) },
    'specs.recovery.tree.get': { ...read, handle: async (ctx, { params }) => tree(ctx, params.projectId, await readRun(orgScope(ctx).tx, params.runId, { projectId: params.projectId })) },
    'specs.recovery.tree.change': { ...edit, handle: (ctx, { params, body }) => changeTreeOf(ctx, params.projectId, (tx, sctx, actor) => changeRunTree(tx, sctx, actor, params.projectId, params.runId, body)) },
    'specs.recovery.tree.undo': { ...edit, handle: (ctx, { params, body }) => changeTreeOf(ctx, params.projectId, (tx, sctx, actor) => undoTree(tx, sctx, actor, params.projectId, params.runId, body.version)) },
    'specs.recovery.tree.ask': { ...edit, handle: (ctx, { params, body }) => changeTreeOf(ctx, params.projectId, (tx, sctx, actor) => askTree(treeAskEnv(deps), tx, sctx, actor, params.projectId, params.runId, body.text)) },
    'specs.recovery.tree.answer': { ...edit, handle: (ctx, { params, body }) => changeTreeOf(ctx, params.projectId, (tx, sctx, actor) => answerTree(treeAskEnv(deps), tx, sctx, actor, params.projectId, params.runId, body)) },
    'specs.recovery.tree.approve': {
      ...edit,
      handle: async (ctx, { params, body }) => {
        const may = await viewer(ctx, params.projectId)
        return change(ctx, params.projectId, (tx, sctx, actor) => approveTree(tx, sctx, actor, may, { ready: ready(ctx, params.projectId), cut: cutTree, finish: (itsTx, row, at) => endRun(deps.db, itsTx, sctx, actor, row, 'done', at) }, params.projectId, params.runId, body))
      },
    },
    'specs.recovery.work.get': {
      ...read,
      rateLimit: WORK_READS,
      handle: async (ctx, { params }) => {
        const { tx } = orgScope(ctx)
        const row = await readRun(tx, params.runId, { projectId: params.projectId })
        if (!row) throw new ApiError('not_found')
        return workJson(tx, row, actorOf(ctx).userId, new Date(deps.now()))
      },
    },
    'specs.recovery.work.pages': {
      ...read,
      handle: async (ctx, { params }) => {
        const { tx } = orgScope(ctx)
        const row = await readRun(tx, params.runId, { projectId: params.projectId })
        if (!row) throw new ApiError('not_found')
        return workPages(tx, row, actorOf(ctx).userId)
      },
    },
    'specs.recovery.report.runs': { ...read, handle: async (ctx, { params }) => ({ items: await runsWithReport(orgScope(ctx).tx, params.projectId, await hasPart(ctx, params.projectId)) }) },
    'specs.recovery.report.get': {
      ...read,
      handle: async (ctx, { params }) => {
        const { tx } = orgScope(ctx)
        if (await hasPart(ctx, params.projectId)) return partOfReport(tx, params.projectId, params.runId, actorOf(ctx).userId)
        return report(ctx, params.projectId, await readRun(tx, params.runId, { projectId: params.projectId }))
      },
    },
    'specs.recovery.report.decide': { ...edit, handle: (ctx, { params, body }) => changeReport(ctx, params, body, decideLine) },
    'specs.recovery.report.ask': { ...edit, handle: (ctx, { params, body }) => changeReport(ctx, params, body, askLines) },
    'specs.recovery.report.order': { ...edit, handle: (ctx, { params, body }) => changeReport(ctx, params, body, orderLine) },
    'specs.recovery.report.weigh': {
      ...edit,
      handle: async (ctx, { params }) => {
        await ready(ctx, params.projectId)()
        return report(ctx, params.projectId, await weighNow(weighEnv(deps), orgScope(ctx).tx, params.projectId, params.runId, actorOf(ctx).userId))
      },
    },
    'specs.recovery.report.change': {
      ...edit,
      handle: async (ctx, { params, body }) => {
        await ready(ctx, params.projectId)()
        return report(ctx, params.projectId, await changePage(weighEnv(deps), orgScope(ctx).tx, params.projectId, params.runId, body, actorOf(ctx).userId))
      },
    },
    'specs.recovery.known': {
      ...read,
      handle: async (ctx, { params }) => {
        const { mayPlan, enabled, treeOn, userId } = await viewer(ctx, params.projectId)
        const { tx } = orgScope(ctx)
        const installed = { hosted: hostedModelGate(deps), hasMachines: deps.config.runners.provider !== null }
        return {
          start: mayPlan ? await startOf((key, who) => deps.flags.isEnabled(key, who), tx, { userId, projectId: params.projectId }, installed) : null,
          starters: enabled && treeOn && !mayPlan ? await whoMay(tx, params.projectId, 'document.edit') : [],
        }
      },
    },
    // the files are read at the Git host, outside of the transaction
    'specs.recovery.tree.place': {
      authz: { ...read.authz, transaction: 'authz-only' },
      rateLimit: PLACE_READS,
      audit: null,
      handle: (ctx, { params, query }) => treePlace(ruleVerdictsEnv(deps), params.orgId, actorOf(ctx).userId, params, query),
    },
  }
}
