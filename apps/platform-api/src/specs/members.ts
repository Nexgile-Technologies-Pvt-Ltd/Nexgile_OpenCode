/**
 * Members of a spec project (SPC-01 step 4): list, add or change a role (PUT), remove.
 *
 * Only members of the organisation can be added (422 `not_org_member`). The project keeps at least one owner: a
 * change that would leave none answers 409 `last_owner` (the deferred trigger of migration 0012 decides, so two
 * owners demoting each other at once leave one). Giving or taking the `owner` role is for project owners only (403).
 */
import type { SPECS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { actorOf, memberJson, noteLastOwner, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from './http.ts'
import { getMember, listMembers, type MemberView } from './reads.ts'
import { putMember, removeMember } from './store.ts'

type R = typeof SPECS_ROUTES
type MemberRoutes = 'specs.members.list' | 'specs.members.put' | 'specs.members.remove'

export function memberHandlers(deps: AppDeps): Pick<Handlers<R>, MemberRoutes> {
  return {
    'specs.members.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const page = await listMembers(orgScope(ctx).tx, params.projectId, query)
        return { items: page.items.map(memberJson), nextCursor: page.nextCursor }
      },
    },

    'specs.members.put': {
      authz: { action: 'specs.members.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await putMember(tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.userId, body.role).catch(noteLastOwner(ctx, params.projectId))
        return memberJson((await getMember(tx, params.projectId, params.userId)) as MemberView)
      },
    },

    'specs.members.remove': {
      authz: { action: 'specs.members.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await removeMember(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.userId).catch(noteLastOwner(ctx, params.projectId))
        return undefined
      },
    },
  }
}
