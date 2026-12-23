/**
 * RUL-9: the `specs.oldSpecs.*` routes (`packages/platform-client/src/schemas/specs-old-specs.ts`). Everyone who reads the
 * project's documents reads the comparisons, as far as they may read the files; who edits the documents makes, starts, stops
 * and deletes them. While the kill switch `specs.old_specs` is off they can be read, stopped and deleted, and no run starts
 * (the route gates of the registry, and work.ts).
 */
import type { SPECS_OLD_SPECS_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { hostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { OLD_SPECS_FLAG } from './events.ts'
import { createPlan, deletePlan, findingsJson, planJson, planOf, plansJson, startPlan, stopPlan, type OldSpecsViewer } from './service.ts'
import type { PlanRow } from './store.ts'

type R = typeof SPECS_OLD_SPECS_ROUTES

export function oldSpecsHandlers(deps: AppDeps): Handlers<R> {
  const read = { authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: READS, audit: null } as const
  const edit = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

  async function viewer(ctx: RequestContext, projectId: string): Promise<OldSpecsViewer> {
    const { tx } = orgScope(ctx)
    const { userId } = actorOf(ctx)
    const project = await findLiveProject(tx, projectId)
    if (!project) throw new ApiError('not_found')
    const { allowed } = await allowedSpecsActions(tx, { userId }, project)
    return { userId, enabled: deps.flags.isEnabled(OLD_SPECS_FLAG, { orgId: tx.orgId, userId }), mayRun: allowed.includes('document.edit') }
  }
  type Change = (tx: OrgTx, sctx: SpecsContext, actor: SpecsChangeActor) => Promise<PlanRow>
  const change = async (ctx: RequestContext, projectId: string, make: Change) => {
    const { tx } = orgScope(ctx)
    return planJson(tx, await make(tx, specsContext(deps, ctx), actorOf(ctx)), await viewer(ctx, projectId))
  }

  return {
    'specs.oldSpecs.list': { ...read, handle: async (ctx, { params }) => plansJson(orgScope(ctx).tx, params.projectId, await viewer(ctx, params.projectId)) },
    'specs.oldSpecs.get': { ...read, handle: async (ctx, { params }) => planJson(orgScope(ctx).tx, await planOf(orgScope(ctx).tx, params.projectId, params.planId), await viewer(ctx, params.projectId)) },
    'specs.oldSpecs.findings': { ...read, handle: async (ctx, { params, query }) => findingsJson(orgScope(ctx).tx, await planOf(orgScope(ctx).tx, params.projectId, params.planId), query) },
    'specs.oldSpecs.create': { ...edit, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => createPlan(tx, sctx, actor, params.projectId, body)) },
    'specs.oldSpecs.start': {
      ...edit,
      handle: (ctx, { params, body }) =>
        change(ctx, params.projectId, (tx, sctx, actor) => startPlan(tx, sctx, actor, () => refuseWhenNotReady(tx, params.projectId, hostedModelGate(deps)), params.projectId, params.planId, body.budgetUsd)),
    },
    'specs.oldSpecs.stop': { ...edit, handle: (ctx, { params }) => change(ctx, params.projectId, (tx, sctx, actor) => stopPlan(tx, sctx, actor, params.projectId, params.planId)) },
    'specs.oldSpecs.delete': {
      ...edit,
      async handle(ctx, { params }) {
        await deletePlan(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.planId)
        return undefined
      },
    },
  }
}
