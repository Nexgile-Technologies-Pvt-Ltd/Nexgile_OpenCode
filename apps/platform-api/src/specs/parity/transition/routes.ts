/**
 * RPL-3: the `specs.transition.*` routes (`packages/platform-client/src/schemas/specs-transition.ts`). The table belongs
 * to a parity plan of the project in the path; everyone who reads that project reads it, with the names of the old
 * features as the plan has them. While the kill switch `specs.transition` is off, the table can be read and nothing in
 * it changes (the route gates of the registry); the answer then says that the person may change nothing.
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_TRANSITION_ROUTES, Transition } from '@nexgile/platform-client'
import { orgScope } from '../../../authz/authorize.ts'
import type { Handlers } from '../../../http/bind-routes.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import { allowedSpecsActions, findLiveProject } from '../../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, SPEC_CREATES, specsContext, WRITES } from '../../http.ts'
import { namesShown, PLACES_FLAG } from '../../places/service.ts'
import type { SpecsChangeActor, SpecsContext } from '../../store.ts'
import { syncPlan } from '../sync.ts'
import { addRecord, addStep, deleteRecord, deleteStep, makeSpec, setCells, transitionOf, TRANSITION_FLAG, updateRecord, updateStep } from './service.ts'

type R = typeof SPECS_TRANSITION_ROUTES
interface PlanParams {
  orgId: string
  projectId: string
  planId: string
}

export function transitionHandlers(deps: AppDeps): Handlers<R> {
  const read = { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource } as const
  const edit = { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource } as const

  const placesOn = (ctx: RequestContext, orgId: string) => deps.flags.isEnabled(PLACES_FLAG, { orgId, userId: actorOf(ctx).userId })
  /** A step names places only while the kill switch `specs.places` is on. */
  const checkPlaces = (ctx: RequestContext, orgId: string, body: { places?: readonly string[] }) => {
    if (body.places && body.places.length > 0 && !placesOn(ctx, orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: PLACES_FLAG } })
  }

  async function answer(ctx: RequestContext, params: PlanParams): Promise<Transition> {
    const { tx } = orgScope(ctx)
    const { userId } = actorOf(ctx)
    const plan = await syncPlan(tx, params.projectId, params.planId, new Date(deps.now()))
    const project = plan && (await findLiveProject(tx, plan.projectId))
    if (!plan || !project) throw new ApiError('not_found')
    const enabled = deps.flags.isEnabled(TRANSITION_FLAG, { orgId: params.orgId, userId })
    const { allowed } = await allowedSpecsActions(tx, { userId }, project)
    const places = { enabled: placesOn(ctx, params.orgId), named: await namesShown(tx, userId, project.id) }
    return transitionOf(tx, plan, { enabled, mayEdit: enabled && allowed.includes('document.edit'), mayMakeSpec: enabled && allowed.includes('spec.create'), places })
  }
  /** Makes the change and answers the table as it is then. */
  const change = async (ctx: RequestContext, params: PlanParams, make: (tx: OrgTx, sctx: SpecsContext, actor: SpecsChangeActor) => Promise<void>): Promise<Transition> => {
    await make(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx))
    return answer(ctx, params)
  }
  const write = { authz: edit, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

  return {
    'specs.transition.get': { authz: read, rateLimit: READS, audit: null, handle: (ctx, { params }) => answer(ctx, params) },
    'specs.transition.addStep': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => {
      checkPlaces(ctx, params.orgId, body)
      return addStep(tx, sctx, actor, params.projectId, params.planId, body)
    }) },
    'specs.transition.updateStep': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => {
      checkPlaces(ctx, params.orgId, body)
      return updateStep(tx, sctx, actor, params.projectId, params.planId, params.stepId, body)
    }) },
    'specs.transition.deleteStep': { ...write, handle: (ctx, { params }) => change(ctx, params, (tx, sctx, actor) => deleteStep(tx, sctx, actor, params.projectId, params.planId, params.stepId)) },
    'specs.transition.set': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => setCells(tx, sctx, actor, params.projectId, params.planId, params.stepId, body)) },
    'specs.transition.makeSpec': {
      authz: { ...edit, action: 'specs.spec.create' },
      rateLimit: SPEC_CREATES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params }) => change(ctx, params, (tx, sctx, actor) => makeSpec(tx, sctx, actor, params.projectId, params.planId, params.stepId)),
    },
    'specs.transition.addRecord': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => addRecord(tx, sctx, actor, params.projectId, params.planId, body)) },
    'specs.transition.updateRecord': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => updateRecord(tx, sctx, actor, params.projectId, params.planId, params.recordId, body)) },
    'specs.transition.deleteRecord': { ...write, handle: (ctx, { params }) => change(ctx, params, (tx, sctx, actor) => deleteRecord(tx, sctx, actor, params.projectId, params.planId, params.recordId)) },
  }
}
