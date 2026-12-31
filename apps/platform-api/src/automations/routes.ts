/**
 * The automation routes (SAG-04 step 7, `packages/platform-client/src/schemas/specs-automations.ts`). Who may do what
 * is PLT-04's `automations.read` (every project role) and `automations.manage` (Editor and above), given by the
 * resolvers of authz.ts from the caller's role on the project (404 without one); the risky settings also need the
 * project's Admin or Owner role (the service's 403). Pause all and Resume are the organisation action
 * `automations.pause` (Owners and Admins); whether automations are paused is shown to every member (`org.read`).
 *
 * Rate limits (step 13): create and edit (also delete, turn on and off, Take over) 60 an hour per person, Run now 30 an
 * hour, Pause all and Resume 10 a minute, reads 120 a minute. Create and Run now take an `Idempotency-Key` (PLT-13).
 * The kill switch `specs.automations` gates create, Add of a recommended automation, turn on, Run now and Test (OPS-16,
 * 403 `feature_disabled`).
 *
 * AUTO-1.2: a run's page lists its pending calls (their arguments only for those who may decide them); approving or
 * rejecting one (`automations.read`, then the run-as person or a project Admin or Owner, else 403) is 60 an hour per
 * person. Approve runs the call outside the route's transaction (`authz-only`), as the tool opens its own.
 *
 * AUTO-2.1: the Recommended list is `automations.read` (120 a minute); Add (`automations.manage`, an
 * `Idempotency-Key`, the kill switch) and the update to an entry's newer version (`automations.manage`) are edits, 60
 * an hour per person (recommended.ts). Every automation answer says which entry it was added from
 * (`deps.recommendedAutomations`).
 *
 * RPO-13: the offer of the code drift check is `automations.read` (120 a minute); Turn on (an `Idempotency-Key`) and Not
 * now are `automations.manage` edits (code-drift-offer.ts).
 */
import type { SPECS_AUTOMATIONS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { FlagKey } from '@nexgile/platform-client'
import { memberAllows } from '../authz/policy.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { stopIncidentThreads } from '../incidents/pause.ts'
import { cut } from '../modules/identity/store.ts'
import { actorOf, OWN_AUDIT, specsContext, traceProject } from '../specs/http.ts'
import { connectedPushPaths } from '../specs/repo-sync/push-files.ts'
import { workItemsEnv } from '../specs/work-items/live.ts'
import { dbMcpStore } from '../mcp/store.ts'
import { runApprovedCall } from '../mcp/approved-call.ts'
import { enqueueLookNow } from './actions/queue.ts'
import { stopReason } from './actions/run.ts'
import { automationProjectResource, automationResource, automationRunResource, projectRoleOf, roleMayUseRiskySettings, automationActionsOf } from './authz.ts'
import type { CompareElsewhere } from './offers/routes.ts'
import { approveCall, mayDecide, pendingCallsJson, rejectCall, runCalls, type DecideEnv } from './pending-calls.ts'
import { codeDriftOffer, hideCodeDriftOffer, turnOnCodeDrift } from './code-drift-offer.ts'
import { addRecommended, listRecommended, updateRecommended } from './recommended.ts'
import {
  acceptRunAs,
  automationJson,
  automationsJson,
  createAutomation,
  listProjectAutomations,
  orgPauseView,
  pauseAll,
  removeAutomation,
  resumeAll,
  runJson,
  runNow,
  setEnabled,
  updateAutomation,
  type AutomationsEnv,
} from './service.ts'
import { listRuns, readAutomation, readRun, type AutomationRow } from './store.ts'
import { testRecords, testRun } from './test-runs.ts'

export const AUTOMATION_READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
export const AUTOMATION_EDITS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 3600 }
export const AUTOMATION_RUNS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }
export const AUTOMATION_PAUSES: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }

export const AUTOMATIONS_OWN_AUDIT = 'the automations module writes its own audit rows (automations.*) in the transaction of each change, with ids, types and field names only'

export function automationsEnvOf(deps: AppDeps, meta?: AutomationsEnv['meta']): Omit<AutomationsEnv, 'log'> {
  const { automations, specsAgent, handoff } = deps.config
  return {
    audit: deps.auditSink,
    notifier: deps.notifier,
    now: deps.now,
    limits: { projectMax: automations.projectMax, orgRunsPerHour: automations.orgRunsPerHour, disabled: automations.disabled, jobMaxCostUsd: specsAgent.jobMaxCostUsd, cloudRunMaxCostUsd: handoff.maxBudgetUsd },
    featureEnabled: (orgId) => deps.flags.isEnabled('specs.automations', { orgId }),
    flagEnabled: (key, orgId) => deps.flags.isEnabled(key as FlagKey, { orgId }),
    specsLimits: deps.config.specs,
    pushedPaths: (orgId, push) => connectedPushPaths(deps, orgId, push),
    workItems: workItemsEnv(deps).work,
    metrics: {
      labelStarts: deps.metrics.automationLabelStarts,
      runs: deps.metrics.automationRuns,
      skips: deps.metrics.automationSkips,
      schedulerLag: deps.metrics.automationSchedulerLag,
      webhookRequests: deps.metrics.automationWebhookRequests,
    },
    ...(meta ? { meta } : {}),
  }
}

export function envOf(deps: AppDeps, ctx: RequestContext): AutomationsEnv {
  return { ...automationsEnvOf(deps, { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }), log: ctx.log }
}

/** The signed-in person (every automation route is a session route). */
export function personOf(ctx: RequestContext): string {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return ctx.principal.userId
}

export async function found(ctx: RequestContext, id: string): Promise<AutomationRow> {
  const row = await readAutomation(orgScope(ctx).tx, id)
  if (!row) throw new ApiError('not_found')
  traceProject(ctx, row.projectId)
  return row
}

/** AUTO-1.2: what approving and rejecting a pending call need (the call runs through the Specs MCP server). */
function decideEnvOf(deps: AppDeps, ctx: RequestContext): DecideEnv {
  const env = envOf(deps, ctx)
  const store = dbMcpStore(deps.db)
  return {
    ...env,
    db: deps.db,
    runApprovedCall: (input) =>
      runApprovedCall(deps, store, input, { requestId: ctx.requestId, meta: { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }, log: ctx.log }),
    lookNow: (tx, runId, key) => enqueueLookNow(tx, runId, key),
    stopReason: (tx) => stopReason(tx, env),
  }
}

/** `compare`: SWI-1's offer of the same (offers/routes.ts). */
export function automationHandlers(deps: AppDeps, compare: CompareElsewhere): Handlers<typeof SPECS_AUTOMATIONS_ROUTES> {
  /** An automation with the organisation's pause, as most routes answer. */
  const answer = async (ctx: RequestContext, row: AutomationRow) => {
    const { tx } = orgScope(ctx)
    const pause = await orgPauseView(tx)
    return { automation: await automationJson(tx, row, pause.row !== null, deps.recommendedAutomations), orgPause: pause.json }
  }

  /** A decided call and its run, as the decision routes answer them (read in a transaction of their own). */
  const decidedAnswer = (orgId: string, call: Parameters<typeof pendingCallsJson>[1][number], run: Parameters<typeof runJson>[1]) =>
    deps.db.withOrg(orgId, async (tx) => ({ pendingCall: (await pendingCallsJson(tx, [call], true))[0]!, run: await runJson(tx, run) }), { name: 'automations.pending_call_answer' })

  return {
    'specs.automations.list': {
      authz: { action: 'automations.read', orgFrom: 'params.orgId', resource: automationProjectResource },
      rateLimit: AUTOMATION_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const { rows, orgPaused } = await listProjectAutomations(tx, envOf(deps, ctx), params.projectId)
        const role = await projectRoleOf(tx, personOf(ctx), params.projectId)
        const pause = await orgPauseView(tx)
        return {
          items: await automationsJson(tx, rows, orgPaused, deps.recommendedAutomations),
          orgPause: pause.json,
          canManage: Boolean(automationActionsOf(role)?.has('automations.manage')),
          canSetRisky: roleMayUseRiskySettings(role),
        }
      },
    },

    'specs.automations.create': {
      authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationProjectResource },
      rateLimit: AUTOMATION_EDITS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const row = await createAutomation(orgScope(ctx).tx, envOf(deps, ctx), personOf(ctx), params.projectId, body)
        return answer(ctx, row)
      },
    },

    'specs.automations.get': {
      authz: { action: 'automations.read', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_READS,
      audit: null,
      async handle(ctx, { params }) {
        return answer(ctx, await found(ctx, params.automationId))
      },
    },

    'specs.automations.update': {
      authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_EDITS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const row = await updateAutomation(orgScope(ctx).tx, envOf(deps, ctx), personOf(ctx), params.automationId, body)
        traceProject(ctx, row.projectId)
        return answer(ctx, row)
      },
    },

    'specs.automations.delete': {
      authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_EDITS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params }) {
        await removeAutomation(orgScope(ctx).tx, envOf(deps, ctx), personOf(ctx), params.automationId)
        return { deleted: true as const }
      },
    },

    'specs.automations.enable': {
      authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_EDITS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params }) {
        const row = await setEnabled(orgScope(ctx).tx, envOf(deps, ctx), personOf(ctx), params.automationId, true)
        traceProject(ctx, row.projectId)
        return answer(ctx, row)
      },
    },

    'specs.automations.disable': {
      authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_EDITS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params }) {
        const row = await setEnabled(orgScope(ctx).tx, envOf(deps, ctx), personOf(ctx), params.automationId, false)
        traceProject(ctx, row.projectId)
        return answer(ctx, row)
      },
    },

    'specs.automations.runNow': {
      authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_RUNS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const run = await runNow(tx, envOf(deps, ctx), personOf(ctx), params.automationId)
        return { run: await runJson(tx, run) }
      },
    },

    'specs.automations.testRecords': {
      // AUTO-3: the records a Test may pick; the same people as Run now (a project's documents, items and pushes)
      authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const row = await found(ctx, params.automationId)
        return testRecords(orgScope(ctx).tx, row, query)
      },
    },

    'specs.automations.test': {
      authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_RUNS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const run = await testRun(tx, envOf(deps, ctx), personOf(ctx), params.automationId, body)
        return { run: await runJson(tx, run) }
      },
    },

    'specs.automations.acceptRunAs': {
      // the member asked: they need only to see the project's automations; the service checks they are the one asked
      authz: { action: 'automations.read', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_EDITS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const row = await acceptRunAs(orgScope(ctx).tx, envOf(deps, ctx), personOf(ctx), params.automationId, body?.seen)
        traceProject(ctx, row.projectId)
        return answer(ctx, row)
      },
    },

    'specs.automations.recommended': {
      authz: { action: 'automations.read', orgFrom: 'params.orgId', resource: automationProjectResource },
      rateLimit: AUTOMATION_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const role = await projectRoleOf(tx, personOf(ctx), params.projectId)
        return { items: await listRecommended(tx, deps.recommendedAutomations, params.projectId, envOf(deps, ctx)), canManage: Boolean(automationActionsOf(role)?.has('automations.manage')) }
      },
    },

    'specs.automations.addRecommended': {
      authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationProjectResource },
      rateLimit: AUTOMATION_EDITS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const { tx } = orgScope(ctx)
        const { row, firstRun } = await addRecommended(tx, envOf(deps, ctx), deps.recommendedAutomations, personOf(ctx), params.projectId, params.entryId, body)
        return { ...(await answer(ctx, row)), firstRun: firstRun ? await runJson(tx, firstRun) : null }
      },
    },

    'specs.automations.updateRecommended': {
      authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_EDITS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const row = await updateRecommended(orgScope(ctx).tx, envOf(deps, ctx), deps.recommendedAutomations, personOf(ctx), params.automationId, body)
        traceProject(ctx, row.projectId)
        return answer(ctx, row)
      },
    },

    'specs.automations.codeDriftOffer': {
      authz: { action: 'automations.read', orgFrom: 'params.orgId', resource: automationProjectResource },
      rateLimit: AUTOMATION_READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const answer = await codeDriftOffer(orgScope(ctx).tx, envOf(deps, ctx), deps.recommendedAutomations, personOf(ctx), params.projectId)
        return answer.offer && (await compare.now(ctx, params.projectId))?.isOffered === false ? { ...answer, offer: null } : answer
      },
    },

    'specs.automations.turnOnCodeDrift': {
      authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationProjectResource },
      rateLimit: AUTOMATION_EDITS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return turnOnCodeDrift(orgScope(ctx).tx, envOf(deps, ctx), deps.recommendedAutomations, personOf(ctx), params.projectId)
      },
    },

    'specs.automations.hideCodeDriftOffer': {
      authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationProjectResource },
      rateLimit: AUTOMATION_EDITS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const { tx } = orgScope(ctx)
        await hideCodeDriftOffer(tx, deps, specsContext(deps, ctx), actorOf(ctx), params.projectId)
        await compare.notNow(ctx, params.projectId)
        return codeDriftOffer(tx, envOf(deps, ctx), deps.recommendedAutomations, personOf(ctx), params.projectId)
      },
    },

    'specs.automations.runs': {
      authz: { action: 'automations.read', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const row = await found(ctx, params.automationId)
        const page = await listRuns(tx, row.id, query)
        const items = []
        for (const run of page.items) items.push(await runJson(tx, run))
        return { items, nextCursor: page.nextCursor }
      },
    },

    'specs.automations.run': {
      authz: { action: 'automations.read', orgFrom: 'params.orgId', resource: automationRunResource },
      rateLimit: AUTOMATION_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const run = await readRun(tx, params.runId)
        if (!run) throw new ApiError('not_found')
        const row = await found(ctx, run.automationId)
        const pause = await orgPauseView(tx)
        const canDecide = await mayDecide(tx, personOf(ctx), run, row.projectId)
        return {
          run: await runJson(tx, run),
          automation: await automationJson(tx, row, pause.row !== null, deps.recommendedAutomations),
          orgPause: pause.json,
          pendingCalls: await pendingCallsJson(tx, await runCalls(tx, run.id), canDecide),
          canDecide,
        }
      },
    },

    'specs.automations.approveCall': {
      authz: { action: 'automations.read', orgFrom: 'params.orgId', resource: automationRunResource, transaction: 'authz-only' },
      rateLimit: AUTOMATION_EDITS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params }) {
        const { call, run } = await approveCall(decideEnvOf(deps, ctx), params.orgId, personOf(ctx), params.runId, params.callId)
        return decidedAnswer(params.orgId, call, run)
      },
    },

    'specs.automations.rejectCall': {
      authz: { action: 'automations.read', orgFrom: 'params.orgId', resource: automationRunResource, transaction: 'authz-only' },
      rateLimit: AUTOMATION_EDITS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { call, run } = await rejectCall(decideEnvOf(deps, ctx), params.orgId, personOf(ctx), params.runId, params.callId, body.note ?? null)
        return decidedAnswer(params.orgId, call, run)
      },
    },

    'specs.automations.pauseState': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: AUTOMATION_READS,
      audit: null,
      async handle(ctx) {
        const scope = orgScope(ctx)
        const pause = await orgPauseView(scope.tx)
        return { orgPause: pause.json, canPause: memberAllows(scope.standing, 'automations.pause') }
      },
    },

    'specs.automations.pauseAll': {
      authz: { action: 'automations.pause', orgFrom: 'params.orgId' },
      rateLimit: AUTOMATION_PAUSES,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        const env = envOf(deps, ctx)
        const { canceled } = await pauseAll(tx, env, personOf(ctx))
        const looking = await stopIncidentThreads(tx, personOf(ctx))
        env.log.info('Automations paused for the organisation', { event: 'automations.org_paused', canceled_runs: canceled.length, incident_threads: looking })
        return { orgPause: (await orgPauseView(tx)).json, canceledRuns: canceled.length + looking }
      },
    },

    'specs.automations.resumeAll': {
      authz: { action: 'automations.pause', orgFrom: 'params.orgId' },
      rateLimit: AUTOMATION_PAUSES,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        await resumeAll(tx, envOf(deps, ctx), personOf(ctx))
        return { orgPause: (await orgPauseView(tx)).json }
      },
    },
  }
}
