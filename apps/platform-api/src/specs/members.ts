/**
 * Members of a spec project (SPC-01 step 4): list, add or change a role (PUT), remove. Who is added hears of it (`member-notice.ts`).
 *
 * Only members of the organisation can be added (422 `not_org_member`). The project keeps at least one owner: a
 * change that would leave none answers 409 `last_owner` (the deferred trigger of migration 0012 decides, so two
 * owners demoting each other at once leave one). Giving or taking the `owner` role is for project owners only (403).
 * A change that leaves someone unable to approve withdraws their open approvals (SPC-07's `withdrawStaleApprovals`).
 * A person who may no longer write test cases there stops being their default assignee (TST-1), and one who may no
 * longer triage the project's feedback the assignee of its themes (FB-2).
 * Removing a person (`endRole`) first writes down what they looked after there and no longer can (SGN-9), then unassigns
 * them from their open work items (SPC-10's `unassignRemovedMember`) and forgets them as an approver.
 * Whoever leaves the organisation loses their roles on its projects (`startProjectMembers`).
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import { guestsOfDocument, guestsReach, guestsWithRole } from '../authz/guest.ts'
import { type Standing, standingOfRow } from '../authz/own-roles.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { recordDeparture } from '../handover/service.ts'
import { registerOnMemberRemoved } from '../modules/orgs/hooks.ts'
import { createSpecsNotifier } from '../notifications/producers.ts'
import type { SpecsEventContext } from './activity.ts'
import { forgetApprover, holdSpecsOfLeaver, withdrawStaleApprovals } from './approvals.ts'
import { combineRoles, lowerRole, type SpecsRole, writesWorkItems } from './authz.ts'
import { areasOn } from './areas/reach.ts'
import { peopleWithParts } from './areas/store.ts'
import { actorOf, memberJson, noteLastOwner, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from './http.ts'
import { closeNamedAccess } from './leavers-access.ts'
import { tellAddedMember } from './member-notice.ts'
import { getMember, listMembers, type MemberView } from './reads.ts'
import { putMember, removeMember, removeOrgMember } from './store.ts'
import { workItemsContext } from './work-items/routes.ts'
import { unassignRemovedMember } from './work-items/service.ts'
import { clearDefaultAssigneeUnlessWriter } from '../testing/service.ts'
import { unassignThemesUnlessTriager } from '../feedback/service.ts'

type R = typeof SPECS_ROUTES
type MemberRoutes = 'specs.members.list' | 'specs.members.put' | 'specs.members.remove'

/** main.ts: who leaves the organisation loses their roles on its projects, and what was open to them by name. Returns a function that removes the hook (tests). */
export function startProjectMembers(events: () => Pick<SpecsEventContext, 'onActivityJob'>): () => void {
  return registerOnMemberRemoved('specs.project_members', async (tx, e) => {
    await removeOrgMember(tx, { ...events(), audit: e.audit }, e)
    await closeNamedAccess(tx, { ...events(), audit: e.audit }, e)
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
        const at = new Date(deps.now())
        // SGN-9: what a lower role does not let them look after any more has nobody, as when somebody leaves
        const before = await getMember(tx, params.projectId, params.userId)
        if (before && before.role !== body.role && lowerRole(before.role, body.role) === body.role) await rememberLeft(deps, tx, params.projectId, params.userId, at, body.role)
        const put = await putMember(tx, sctx, actorOf(ctx), params.projectId, params.userId, body.role, body.was).catch(noteLastOwner(ctx, params.projectId))
        // SPC-07: a person whose new role no longer lets them approve loses their open approvals
        await withdrawStaleApprovals(tx, sctx, { projectId: params.projectId }, at)
        // TST-1: a person who may no longer write test cases stops being their default assignee
        await clearDefaultAssigneeUnlessWriter(tx, { now: deps.now }, params.projectId, params.userId)
        // FB-2: a person who may no longer triage feedback stops owning its themes
        await unassignThemesUnlessTriager(tx, at, params.projectId, params.userId)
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
        await takeOutOfProject(deps, ctx, params.projectId, params.userId)
        return undefined
      },
    },
  }
}

/** Writes down, before their role on a project becomes `role`, what a member can look after no longer. Their role there from then on. */
async function rememberLeft(deps: AppDeps, tx: OrgTx, projectId: string, userId: string, at: Date, role: SpecsRole | null): Promise<SpecsRole | null> {
  const [who] = await tx.named('specs.member.leaving')<{ name: string | null; who: Standing; visibility: 'private' | 'organisation' }>`
    select left(u.display_name, 200) as name, ${standingOfRow(tx)} as who, p.visibility from memberships m join users u on u.id = m.user_id
    join spec_projects p on p.org_id = m.org_id and p.id = ${projectId} where m.org_id = ${tx.orgId} and m.user_id = ${userId}::uuid`
  if (!who) return null
  // what the organisation lets them do there counts too
  const still = combineRoles(who.who, role, who.visibility)
  if (deps.flags.isEnabled('specs.handover', { orgId: tx.orgId })) await recordDeparture(tx, { userId, name: who.name, at, projectId, still: { who: who.who, projectRole: still } })
  return still
}

/** Takes a person out of a project, in the request's transaction. */
export async function takeOutOfProject(deps: AppDeps, ctx: RequestContext, projectId: string, userId: string): Promise<void> {
  await endRole(deps, ctx, projectId, userId, () => removeMember(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), projectId, userId).catch(noteLastOwner(ctx, projectId)))
}

/**
 * Ends the role that somebody has on a project, or on parts of it (SGN-7): what they looked after there and can no longer is
 * written down first, for its Owners and Admins to pass on (SGN-9), as when somebody leaves the organisation.
 */
export async function endRole(deps: AppDeps, ctx: RequestContext, projectId: string, userId: string, end: () => Promise<void>): Promise<void> {
  const { tx } = orgScope(ctx)
  const at = new Date(deps.now())
  const still = await rememberLeft(deps, tx, projectId, userId, at, null)
  await end()
  await holdSpecsOfLeaver(tx, userId, projectId)
  const writes = writesWorkItems(still)
  // SPC-10: and is unassigned from their open work items there (history source `system`, no notification)
  if (!writes) await unassignRemovedMember(tx, workItemsContext(deps, ctx), projectId, userId)
  // TST-1: and stops being the default assignee of test cases, unless the organisation still gives them a writer's role
  await clearDefaultAssigneeUnlessWriter(tx, { now: deps.now }, projectId, userId)
  // FB-2: and stops owning its feedback themes, unless the organisation still lets them triage
  await unassignThemesUnlessTriager(tx, at, projectId, userId)
  // SPC-07: a person who left the project loses their open approvals, and nobody is asked to wait for one of them
  await withdrawStaleApprovals(tx, specsContext(deps, ctx), { projectId }, at)
  if (!writes) await forgetApprover(tx, userId, projectId)
}
