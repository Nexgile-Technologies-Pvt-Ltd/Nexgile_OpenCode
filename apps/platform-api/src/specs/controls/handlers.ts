/**
 * The routes of the controls of a regulation (SCP-7): packages/platform-client/src/schemas/specs-controls.ts. Kill switch
 * `specs.controls`, and `specs.demands`, whose lists they are part of. A project's routes take only a project of people:
 * the organisation's own lists have no proofs of their own, and their states are read by the organisation's routes.
 */
import type { SPECS_CONTROL_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberStanding } from '../../authz/own-roles.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { managesProjects } from '../authz.ts'
import { DEMANDS_FLAG, demandsOn, SOURCE_READS } from '../demands/handlers.ts'
import { listJson, requireList } from '../demands/store.ts'
import type { ConnectedReader } from '../feature-connected.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { dayOf } from './chain.ts'
import { createOrgList, deleteOrgList, leaveList, orgControlPage, orgLists, takeUpList } from './org-lists.ts'
import { askBeforeShowing, askEnv } from '../restricted/ways-out.ts'
import { controlPage, oneControl } from './page.ts'
import { addProof, changeProof, checkControl, deleteProof, type ControlPlace } from './proofs.ts'
import { controlsOff, controlsOn } from './switch.ts'

export function controlHandlers(deps: AppDeps): Handlers<typeof SPECS_CONTROL_ROUTES> {
  const isOn = (orgId: string, userId: string) => demandsOn(deps.flags, orgId, userId) && controlsOn(deps.flags, orgId, userId)
  const requireOn = (orgId: string, userId: string) => {
    if (!demandsOn(deps.flags, orgId, userId)) throw new ApiError('feature_disabled', 'Lists of demands are turned off at the moment.', { details: { flag: DEMANDS_FLAG } })
    if (!controlsOn(deps.flags, orgId, userId)) throw controlsOff()
  }
  const today = () => dayOf(new Date(deps.now()))
  const readerOf = (ctx: RequestContext, orgId: string): ConnectedReader => {
    const { userId } = actorOf(ctx)
    return { userId, principal: ctx.principal, testsOn: deps.flags.isEnabled('specs.tests', { orgId, userId }) }
  }
  /** The control after a change. */
  const answer = async (ctx: RequestContext, orgId: string, { projectId, listId, demandId }: ControlPlace) => {
    const { tx } = orgScope(ctx)
    return oneControl(tx, readerOf(ctx, orgId), await requireList(tx, projectId, listId), demandId, today())
  }

  return {
    'specs.controls.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const reader = readerOf(ctx, params.orgId)
        return controlPage(tx, reader, await requireList(tx, params.projectId, params.listId), query, { today: today(), enabled: isOn(params.orgId, reader.userId) })
      },
    },

    'specs.controls.check': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        await checkControl(orgScope(ctx).tx, specsContext(deps, ctx), actor, params)
        return answer(ctx, params.orgId, params)
      },
    },

    'specs.controlProofs.create': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        const proofId = await addProof(orgScope(ctx).tx, specsContext(deps, ctx), actor, params, body)
        ctx.log.info('Proof of a control added', { event: 'specs.control_proof.added', project_id: params.projectId, list_id: params.listId, kind: body.kind })
        return { proofId, control: await answer(ctx, params.orgId, params) }
      },
    },

    'specs.controlProofs.update': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        await changeProof(orgScope(ctx).tx, specsContext(deps, ctx), actor, params, params.proofId, body)
        return answer(ctx, params.orgId, params)
      },
    },

    'specs.controlProofs.delete': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        await deleteProof(orgScope(ctx).tx, specsContext(deps, ctx), actor, params, params.proofId)
        return answer(ctx, params.orgId, params)
      },
    },

    'specs.controlLists.use': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        await takeUpList(tx, specsContext(deps, ctx), actor, params.projectId, body.listId)
        ctx.log.info('List of controls used', { event: 'specs.demand_list.taken_up', project_id: params.projectId, list_id: body.listId })
        return (await listJson(tx, actor.userId, params.projectId, body.listId))[0]!
      },
    },

    'specs.controlLists.leave': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        await leaveList(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, params.listId)
        ctx.log.info('List of controls left', { event: 'specs.demand_list.left', project_id: params.projectId, list_id: params.listId })
        return undefined
      },
    },

    'specs.controlLists.list': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const { userId } = actorOf(ctx)
        const who = await memberStanding(tx, userId)
        return { enabled: isOn(params.orgId, userId), mayEdit: managesProjects(who), ...(await orgLists(tx, userId, who)) }
      },
    },

    'specs.controlLists.create': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: SOURCE_READS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        const { acceptRestricted, ...wanted } = body
        const { tx } = orgScope(ctx)
        const list = await createOrgList(tx, specsContext(deps, ctx), actor, wanted)
        // TRC-9: everybody of the organisation reads it
        await askBeforeShowing(tx, askEnv(deps), actor, 'demands', null, wanted.fileIds, acceptRestricted)
        ctx.log.info('List of controls made', { event: 'specs.demand_list.created', list_id: list.id })
        return list
      },
    },

    'specs.controlLists.delete': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        await deleteOrgList(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.listId)
        ctx.log.info('List of controls deleted', { event: 'specs.demand_list.deleted', list_id: params.listId })
        return undefined
      },
    },

    'specs.controlLists.controls': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const { userId } = actorOf(ctx)
        return orgControlPage(tx, userId, await memberStanding(tx, userId), params.listId, query, today())
      },
    },
  }
}
