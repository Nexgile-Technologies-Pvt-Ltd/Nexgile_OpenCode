/**
 * Members of a spec project (SPC-01 step 4): list, add or change a role (PUT), remove. Who is added hears of it (`member-notice.ts`).
 *
 * Only members of the organisation can be added (422 `not_org_member`). The project keeps at least one owner: a
 * change that would leave none answers 409 `last_owner` (the deferred trigger of migration 0012 decides, so two
 * owners demoting each other at once leave one). Giving or taking the `owner` role is for project owners only (403).
 * A change that leaves someone unable to approve withdraws their open approvals (SPC-07's `withdrawStaleApprovals`).
 * Removing a person unassigns them from their open work items in the project (SPC-10's `unassignRemovedMember`), and a
 * person who may no longer write test cases there stops being their default assignee (TST-1). A person who may no
 * longer triage the project's feedback stops being the assignee of its themes (FB-2).
 * Whoever leaves the organisation loses their roles on its projects (`startProjectMembers`).
 */
import type { SPECS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import { guestsOfDocument, guestsReach, guestsWithRole } from '../authz/guest.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { registerOnMemberRemoved } from '../modules/orgs/hooks.ts'
import { createSpecsNotifier } from '../notifications/producers.ts'
import type { SpecsEventContext } from './activity.ts'
import { withdrawStaleApprovals } from './approvals.ts'
import { areasOn } from './areas/reach.ts'
import { peopleWithParts } from './areas/store.ts'
import { actorOf, memberJson, noteLastOwner, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from './http.ts'
import { tellAddedMember } from './member-notice.ts'
import { getMember, listMembers, type MemberView } from './reads.ts'
import { putMember, removeMember, removeOrgMember } from './store.ts'
import { workItemsContext } from './work-items/routes.ts'
import { unassignRemovedMember } from './work-items/service.ts'
import { clearDefaultAssigneeUnlessWriter } from '../testing/service.ts'
import { unassignThemesUnlessTriager } from '../feedback/service.ts'

type R = typeof SPECS_ROUTES
type MemberRoutes = 'specs.members.list' | 'specs.members.put' | 'specs.members.remove'

/** main.ts: who leaves the organisation loses their roles on its projects. Returns a function that removes the hook (tests). */
export function startProjectMembers(events: () => Pick<SpecsEventContext, 'onActivityJob'>): () => void {
  return registerOnMemberRemoved('specs.project_members', async (tx, e) => {
    await removeOrgMember(tx, { ...events(), audit: e.audit }, e)
  })
}

export function memberHandlers(deps: AppDeps): Pick<Handlers<R>, MemberRoutes> {
  return {
    'specs.members.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx, projectGuest } = orgScope(ctx)
        const page = await listMembers(tx, params.projectId, query)
        const guests = query.cursor === undefined && deps.flags.isEnabled('specs.project_guests', { orgId: params.orgId, userId: actorOf(ctx).userId }) ? await guestsWithRole(tx, params.projectId) : []
        const documentGuests = query.cursor === undefined && query.documentId !== undefined && deps.flags.isEnabled('specs.guests', { orgId: params.orgId, userId: actorOf(ctx).userId }) ? await guestsOfDocument(tx, params.projectId, query.documentId) : []
        const reached = query.cursor === undefined && query.documentId !== undefined && !projectGuest && deps.flags.isEnabled('specs.guests', { orgId: params.orgId, userId: actorOf(ctx).userId }) && (await guestsReach(tx, params.projectId, query.documentId))
        const parts = query.cursor === undefined && areasOn(params.orgId, actorOf(ctx).userId) ? await peopleWithParts(tx, params.projectId) : []
        return { items: page.items.map(memberJson), nextCursor: page.nextCursor, ...(parts.length > 0 ? { parts } : {}), ...(guests.length > 0 ? { guests } : {}), ...(documentGuests.length > 0 ? { documentGuests } : {}), ...(reached ? { guestsReadDocument: true as const } : {}) }
      },
    },

    'specs.members.put': {
      authz: { action: 'specs.members.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const sctx = specsContext(deps, ctx)
        const put = await putMember(tx, sctx, actorOf(ctx), params.projectId, params.userId, body.role, body.was).catch(noteLastOwner(ctx, params.projectId))
        // SPC-07: a person whose new role no longer lets them approve loses their open approvals
        await withdrawStaleApprovals(tx, sctx, { projectId: params.projectId }, new Date(deps.now()))
        // TST-1: a person who may no longer write test cases stops being their default assignee
        await clearDefaultAssigneeUnlessWriter(tx, { now: deps.now }, params.projectId, params.userId)
        // FB-2: a person who may no longer triage feedback stops owning its themes
        await unassignThemesUnlessTriager(tx, new Date(deps.now()), params.projectId, params.userId)
        const member = (await getMember(tx, params.projectId, params.userId)) as MemberView
        if (put.change === 'added') await tellAddedMember(tx, createSpecsNotifier(deps.notifier), actorOf(ctx).userId, params.projectId, member)
        return memberJson(member)
      },
    },

    'specs.members.remove': {
      authz: { action: 'specs.members.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const sctx = specsContext(deps, ctx)
        await removeMember(tx, sctx, actorOf(ctx), params.projectId, params.userId).catch(noteLastOwner(ctx, params.projectId))
        // SPC-10: and is unassigned from their open work items there (history source `system`, no notification)
        await unassignRemovedMember(tx, workItemsContext(deps, ctx), params.projectId, params.userId)
        // TST-1: and stops being the default assignee of test cases, unless the organisation still gives them a writer's role
        await clearDefaultAssigneeUnlessWriter(tx, { now: deps.now }, params.projectId, params.userId)
        // FB-2: and stops owning its feedback themes, unless the organisation still lets them triage
        await unassignThemesUnlessTriager(tx, new Date(deps.now()), params.projectId, params.userId)
        // SPC-07: a person who left the project loses their open approvals
        await withdrawStaleApprovals(tx, sctx, { projectId: params.projectId }, new Date(deps.now()))
        return undefined
      },
    },
  }
}
