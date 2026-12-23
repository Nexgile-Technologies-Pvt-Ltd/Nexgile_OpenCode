/**
 * RPL-5: the `specs.cutover.*` routes (`packages/platform-client/src/schemas/specs-cutover.ts`). Everyone who reads the
 * project's documents reads its switch-over plans and their runs; who edits them changes the plans and runs them. What
 * the owner or deputy of a step may press without that right, and who takes a decision, is decided in `runs.ts`. While the
 * kill switch `specs.cutover` is off, everything can be read, printed and downloaded and nothing changes (the route
 * gates of the registry); the answers then say that the person may change nothing.
 */
import type { OrgTx } from '@nexgile/db'
import type { CutoverPlan, CutoverRun, SPECS_CUTOVER_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { acceptProposal, addStep, createPlan, CUTOVER_FLAG, deletePlan, deleteStep, dropProposal, planJson, planList, updatePlan, updateStep } from './plans.ts'
import { act, runJson, startRun } from './runs.ts'
import { readPlan, readRun, type PlanRow } from './store.ts'

type R = typeof SPECS_CUTOVER_ROUTES

export function cutoverHandlers(deps: AppDeps): Handlers<R> {
  const read = { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource } as const
  const edit = { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource } as const
  const write = { authz: edit, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

  async function viewer(ctx: RequestContext, projectId: string): Promise<{ enabled: boolean; mayEdit: boolean }> {
    const { tx } = orgScope(ctx)
    const { userId } = actorOf(ctx)
    const project = await findLiveProject(tx, projectId)
    if (!project) throw new ApiError('not_found')
    const enabled = deps.flags.isEnabled(CUTOVER_FLAG, { orgId: tx.orgId, userId })
    return { enabled, mayEdit: enabled && (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('document.edit') }
  }
  const plan = async (ctx: RequestContext, projectId: string, row: PlanRow | null): Promise<CutoverPlan> => {
    if (!row) throw new ApiError('not_found')
    return planJson(orgScope(ctx).tx, row, await viewer(ctx, projectId))
  }
  const run = async (ctx: RequestContext, params: { projectId: string; planId: string }, runId: string): Promise<CutoverRun> => {
    const { tx } = orgScope(ctx)
    const row = await readRun(tx, params.projectId, params.planId, runId)
    if (!row) throw new ApiError('not_found')
    const { enabled, mayEdit } = await viewer(ctx, params.projectId)
    return runJson(tx, row, { userId: actorOf(ctx).userId, enabled, mayRun: mayEdit }, new Date(deps.now()))
  }
  /** Makes the change and answers the plan as it is then. */
  const change = async (ctx: RequestContext, projectId: string, make: (tx: OrgTx, sctx: SpecsContext, actor: SpecsChangeActor) => Promise<PlanRow>): Promise<CutoverPlan> =>
    plan(ctx, projectId, await make(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx)))

  return {
    'specs.cutover.list': {
      authz: read,
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params }) => ({ ...(await viewer(ctx, params.projectId)), ...(await planList(orgScope(ctx).tx, params.projectId)) }),
    },
    'specs.cutover.create': { ...write, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => createPlan(tx, sctx, actor, params.projectId, body)) },
    'specs.cutover.get': { authz: read, rateLimit: READS, audit: null, handle: async (ctx, { params }) => plan(ctx, params.projectId, await readPlan(orgScope(ctx).tx, params.projectId, params.planId)) },
    'specs.cutover.update': { ...write, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => updatePlan(tx, sctx, actor, params.projectId, params.planId, body)) },
    'specs.cutover.delete': {
      ...write,
      handle: async (ctx, { params }) => {
        await deletePlan(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.planId)
        return undefined
      },
    },
    'specs.cutover.addStep': { ...write, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => addStep(tx, sctx, actor, params.projectId, params.planId, body)) },
    'specs.cutover.updateStep': { ...write, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => updateStep(tx, sctx, actor, params.projectId, params.planId, params.stepId, body)) },
    'specs.cutover.deleteStep': { ...write, handle: (ctx, { params }) => change(ctx, params.projectId, (tx, sctx, actor) => deleteStep(tx, sctx, actor, params.projectId, params.planId, params.stepId)) },
    'specs.cutover.acceptProposal': { ...write, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => acceptProposal(tx, sctx, actor, params.projectId, params.planId, body)) },
    'specs.cutover.dropProposal': { ...write, handle: (ctx, { params, query }) => change(ctx, params.projectId, (tx, sctx, actor) => dropProposal(tx, sctx, actor, params.projectId, params.planId, query.proposalId)) },
    'specs.cutover.startRun': {
      ...write,
      handle: async (ctx, { params, body }) => run(ctx, params, await startRun(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.planId, body.kind)),
    },
    'specs.cutover.run': { authz: read, rateLimit: READS, audit: null, handle: (ctx, { params }) => run(ctx, params, params.runId) },
    'specs.cutover.act': {
      ...write,
      authz: read,
      handle: async (ctx, { params, body }) => {
        const { mayEdit } = await viewer(ctx, params.projectId)
        await act(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), mayEdit, params.projectId, params.planId, params.runId, body)
        return run(ctx, params, params.runId)
      },
    },
  }
}
