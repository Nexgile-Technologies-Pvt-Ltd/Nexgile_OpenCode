/**
 * RPL-9: the `specs.closing.*` routes (`packages/platform-client/src/schemas/specs-closing.ts`). Everyone who reads the
 * plan's project reads the list; who edits its documents changes it. Who closes the system must be an owner or admin of
 * the old one's project too, and who keeps its dates may be somebody who could edit the project before it was closed itself
 * (both in `service.ts`). While the kill switch `specs.closing` is off, everything can be read, a closed system can be
 * opened again, and nothing else changes.
 */
import type { OrgTx } from '@nexgile/db'
import type { Closing, SPECS_CLOSING_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../../authz/authorize.ts'
import type { Handlers } from '../../../http/bind-routes.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { jobPlansOn } from '../../config-tables/jobs.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../../http.ts'
import type { SpecsChangeActor, SpecsContext } from '../../store.ts'
import { workItemsContext } from '../../work-items/routes.ts'
import { closingJson } from './reads.ts'
import * as service from './service.ts'
import { closingOn } from './switch.ts'

type R = typeof SPECS_CLOSING_ROUTES
interface PlanParams {
  orgId: string
  projectId: string
  planId: string
}

export function closingHandlers(deps: AppDeps): Handlers<R> {
  const read = { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource } as const
  const write = { authz: { ...read, action: 'specs.document.edit' }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  const manage = { ...write, authz: { ...read, action: 'specs.project.manage' } } as const
  const keep = { ...write, authz: read } as const

  const answer = (ctx: RequestContext, params: PlanParams): Promise<Closing> => {
    const { userId } = actorOf(ctx)
    return closingJson(orgScope(ctx).tx, { userId }, params.projectId, params.planId, { enabled: closingOn(deps.flags, params.orgId, userId), now: deps.now() })
  }
  /** Makes the change and answers the list as it is then. */
  const change = async (ctx: RequestContext, params: PlanParams, make: (tx: OrgTx, sctx: SpecsContext, actor: SpecsChangeActor) => Promise<void>): Promise<Closing> => {
    await make(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx))
    return answer(ctx, params)
  }

  return {
    'specs.closing.get': { authz: read, rateLimit: READS, audit: null, handle: (ctx, { params }) => answer(ctx, params) },
    'specs.closing.start': {
      ...write,
      handle: (ctx, { params }) =>
        change(ctx, params, (tx, sctx, actor) =>
          service.startClosing(tx, sctx, actor, params.projectId, params.planId, {
            sheets: deps.flags.isEnabled('specs.integration_sheets', { orgId: params.orgId, userId: actor.userId }),
            jobs: jobPlansOn(deps.flags, params.orgId, actor.userId),
          }),
        ),
    },
    'specs.closing.addPoint': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.addPoint(tx, sctx, actor, params.projectId, params.planId, body)) },
    'specs.closing.updatePoint': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.updatePoint(tx, sctx, actor, params.projectId, params.planId, params.pointId, body)) },
    'specs.closing.deletePoint': { ...write, handle: (ctx, { params }) => change(ctx, params, (tx, sctx, actor) => service.deletePoint(tx, sctx, actor, params.projectId, params.planId, params.pointId)) },
    'specs.closing.prove': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.provePoint(tx, sctx, actor, params.projectId, params.planId, params.pointId, body)) },
    'specs.closing.confirm': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.confirmPoint(tx, sctx, actor, params.projectId, params.planId, params.pointId, body.version)) },
    'specs.closing.makeItems': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.makeItems(tx, sctx, workItemsContext(deps, ctx), actor, params.projectId, params.planId, body)) },
    'specs.closing.acceptProposal': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.acceptProposal(tx, sctx, actor, params.projectId, params.planId, body)) },
    'specs.closing.dropProposal': { ...write, handle: (ctx, { params, query }) => change(ctx, params, (tx, sctx, actor) => service.dropProposal(tx, sctx, actor, params.projectId, params.planId, query.proposalId)) },
    'specs.closing.close': {
      ...manage,
      async handle(ctx, { params, body }) {
        const done = await change(ctx, params, (tx, sctx, actor) => service.closeSystem(tx, sctx, actor, params.projectId, params.planId, body))
        ctx.log.info('Old system closed', { event: 'specs.closing.closed', plan_id: params.planId, open: done.list!.points.filter((p) => !p.done).length })
        return done
      },
    },
    'specs.closing.reopen': {
      ...manage,
      async handle(ctx, { params, body }) {
        const done = await change(ctx, params, (tx, sctx, actor) => service.reopenSystem(tx, sctx, actor, params.projectId, params.planId, body.version))
        ctx.log.info('Old system opened again', { event: 'specs.closing.reopened', plan_id: params.planId })
        return done
      },
    },
    'specs.closing.addDate': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.addDate(tx, sctx, actor, params.projectId, params.planId, body)) },
    'specs.closing.updateDate': { ...keep, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.updateDate(tx, sctx, actor, params.projectId, params.planId, params.dateId, body)) },
    'specs.closing.deleteDate': { ...keep, handle: (ctx, { params }) => change(ctx, params, (tx, sctx, actor) => service.deleteDate(tx, sctx, actor, params.projectId, params.planId, params.dateId)) },
    'specs.closing.doneDate': { ...keep, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.doneDate(tx, sctx, actor, params.projectId, params.planId, params.dateId, body)) },
    'specs.closing.confirmDate': { ...keep, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.confirmDate(tx, sctx, actor, params.projectId, params.planId, params.dateId, body.version)) },
  }
}
