/**
 * IMP-11: the `specs.retirement.*` routes (`packages/platform-client/src/schemas/specs-retirement.ts`). Whoever reads the
 * feature reads its plan. Who may edit its text plans; the approver answers, or who stands in for them. What goes on after
 * the day asks for the right on the project, since nobody edits a retired feature (all of it in `service.ts`). While the kill
 * switch `specs.feature_retirement` is off, a retired feature can still be read and brought back.
 */
import { createJobQueue, type OrgTx } from '@nexgile/db'
import type { FeatureRetirement, SPECS_RETIREMENT_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { deputiesNow } from '../deputies/store.ts'
import { actorOf, documentResource, OWN_AUDIT, READS, SPEC_CREATES, specsContext, traceProject, WRITES } from '../http.ts'
import { IMPACT_FLAG } from '../impact/job.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { workItemsContext } from '../work-items/routes.ts'
import { retirementJson } from './reads.ts'
import * as service from './service.ts'
import { retirementOn } from './switch.ts'

type R = typeof SPECS_RETIREMENT_ROUTES
interface Params {
  orgId: string
  documentId: string
}

export const retirementTelling = (deps: Pick<AppDeps, 'now' | 'flags' | 'notifier'>): service.RetirementTelling => ({ notifier: createSpecsNotifier(deps.notifier), deputies: (orgId) => deputiesNow(deps, orgId) })

export function retirementHandlers(deps: AppDeps): Handlers<R> {
  const queue = createJobQueue(deps.db)
  const telling = retirementTelling(deps)
  const read = { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource } as const
  const write = { authz: { ...read, action: 'specs.document.edit' }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  // the text of a retired feature is nobody's to edit, and the approver need not be an editor
  const later = { ...write, authz: read } as const

  const answer = async (ctx: RequestContext, params: Params): Promise<FeatureRetirement> => {
    const { userId } = actorOf(ctx)
    const reader = { userId, principal: ctx.principal, testsOn: deps.flags.isEnabled('specs.tests', { orgId: params.orgId, userId }) }
    const { projectId, answer } = await retirementJson(orgScope(ctx).tx, reader, params.documentId, { enabled: retirementOn(deps.flags, params.orgId, userId), now: deps.now(), deputies: deputiesNow(deps, params.orgId) })
    traceProject(ctx, projectId)
    return answer
  }
  /** Makes the change and answers the plan as it is then. */
  const change = async (ctx: RequestContext, params: Params, make: (tx: OrgTx, sctx: SpecsContext, actor: SpecsChangeActor) => Promise<unknown>): Promise<FeatureRetirement> => {
    await make(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx))
    return answer(ctx, params)
  }

  return {
    'specs.retirement.get': { authz: read, rateLimit: READS, audit: null, handle: (ctx, { params }) => answer(ctx, params) },
    'specs.retirement.plan': {
      ...write,
      rateLimit: SPEC_CREATES,
      handle: (ctx, { params, body }) =>
        change(ctx, params, (tx, sctx, actor) => service.planRetirement(tx, sctx, { ...telling, queue, impactOn: deps.flags.isEnabled(IMPACT_FLAG, { orgId: params.orgId, userId: actor.userId }) }, actor, params.documentId, body)),
    },
    'specs.retirement.change': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.changeRetirement(tx, sctx, telling, actor, params.documentId, body)) },
    'specs.retirement.withdraw': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.withdrawRetirement(tx, sctx, actor, params.documentId, body.version)) },
    'specs.retirement.decide': {
      ...later,
      async handle(ctx, { params, body }) {
        let retired = false
        const done = await change(ctx, params, async (tx, sctx, actor) => {
          retired = (await service.decideRetirement(tx, sctx, telling, actor, params.documentId, body)).retired
        })
        ctx.log.info('Plan to retire a feature answered', { event: 'specs.feature_retirement.decided', document_id: params.documentId, decision: body.decision, retired })
        return done
      },
    },
    'specs.retirement.decideWork': { ...later, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.decideWork(tx, sctx, actor, params.documentId, body)) },
    'specs.retirement.makeItems': { ...later, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.makeItems(tx, sctx, workItemsContext(deps, ctx), actor, params.documentId, body)) },
    'specs.retirement.bringBack': {
      ...later,
      async handle(ctx, { params, body }) {
        const done = await change(ctx, params, (tx, sctx, actor) => service.bringBack(tx, sctx, actor, params.documentId, body))
        ctx.log.info('Retired feature brought back', { event: 'specs.feature_retirement.brought_back', document_id: params.documentId })
        return done
      },
    },
  }
}
