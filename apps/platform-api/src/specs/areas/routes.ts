/** The routes of a role on a part of a project (`packages/platform-client/src/schemas/specs-areas.ts`, SGN-7). */
import type { SPECS_AREA_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { clearDefaultAssigneeUnlessWriter } from '../../testing/service.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { workItemsContext } from '../work-items/routes.ts'
import { unassignRemovedMember } from '../work-items/service.ts'
import { personSees } from './sees.ts'
import { areaMembers, putAreaMember, removeAreaMember } from './service.ts'
import { areaReaders } from './store.ts'

export function areaHandlers(deps: AppDeps): Handlers<typeof SPECS_AREA_ROUTES> {
  const manage = { action: 'specs.members.manage', orgFrom: 'params.orgId', resource: projectResource } as const
  return {
    'specs.areas.list': {
      authz: manage,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => areaMembers(orgScope(ctx).tx, params.projectId),
    },

    'specs.areas.put': {
      authz: manage,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const member = await putAreaMember(tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.userId, body)
        // nobody keeps an item to do that they no longer see, or may no longer change
        await unassignRemovedMember(tx, workItemsContext(deps, ctx), params.projectId, params.userId, { outside: member.role === 'editor' })
        return member
      },
    },

    'specs.areas.remove': {
      authz: manage,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        if (!(await removeAreaMember(tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.userId))) throw new ApiError('not_found')
        // as for somebody who leaves the project (`specs.members.remove`)
        await unassignRemovedMember(tx, workItemsContext(deps, ctx), params.projectId, params.userId)
        await clearDefaultAssigneeUnlessWriter(tx, { now: deps.now }, params.projectId, params.userId)
        return undefined
      },
    },

    // for the dialogs that change what belongs to an area: who moves a feature reads who gains and who loses it
    'specs.areas.readers': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const rows = await areaReaders(orgScope(ctx).tx, params.projectId, query.documentIds)
        return {
          items: query.documentIds.map((documentId) => ({
            documentId,
            readers: rows
              .filter((r) => r.documentId === documentId)
              .map((r) => ({ userId: r.userId, displayName: r.displayName, guestDomain: r.guestDomain, area: { documentId: r.areaId, title: r.areaTitle } })),
          })),
        }
      },
    },

    'specs.areas.sees': {
      authz: manage,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => personSees(orgScope(ctx).tx, params.projectId, params.userId),
    },
  }
}
