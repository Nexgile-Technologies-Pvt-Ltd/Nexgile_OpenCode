/**
 * Deleting your account and restoring a deleted organisation (OPS-07 step 3).
 *
 * DELETE /api/v1/me                    me.delete      session, a sign-in within 5 minutes
 * POST   /api/v1/orgs/:orgId/restore   orgs.restore   org.restore (owner), a sign-in within 5 minutes
 *
 * `DELETE /api/v1/me` answers 409 `sole_owner` (with the organisations) while the person is the only owner of an
 * organisation that has other members. Otherwise `requestAccountDeletion` (account.ts) runs at once: every
 * organisation where they are the only member is deleted (with its own request), the person is marked deleted, their
 * request is made, and they are disabled (every session ends; their API tokens are refused from then on), so the answer
 * is their last signed-in one. The `privacy.deletion` job deletes the data after `hardDeleteAfter`.
 *
 * `POST /api/v1/orgs/:orgId/restore` is the one route of a deleted organisation (the authorizer lets `org.restore`
 * through): before `hardDeleteAfter` it cancels the request, clears `deleted_at` and brings back the workspaces the
 * deletion stopped, with their volumes; after it, or once the job started, 410 `gone`. What PLT-04's deletion hooks
 * ended stays ended: API tokens, the Git connections and the subscription are set up again by an owner.
 */
import type { OrgTx } from '@nexgile/db'
import type { ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { clearSessionCookie, cookieNames } from '../modules/identity/cookie.ts'
import { requireRecentAuth } from '../modules/identity/recent-auth.ts'
import { cut } from '../modules/identity/store.ts'
import { RECENT_AUTH_SECONDS } from '../modules/orgs/handlers.ts'
import { insertEvent } from '../modules/runners/store.ts'
import { privacyClock } from './clock.ts'
import { requestAccountDeletion, SoleOwnerError } from './account.ts'
import { cancelRequest, openRequest, type RequestedBy } from './requests.ts'

type Routes = typeof ROUTES

const OWN_AUDIT = 'the privacy module writes privacy.deletion_requested and privacy.deletion_cancelled in the transaction of the change'

const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny') as 'allow' | 'deny'

function personOf(ctx: RequestContext): { userId: string; sessionId: string } {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return { userId: ctx.principal.userId, sessionId: ctx.principal.sessionId }
}

function whoOf(ctx: RequestContext, userId: string): RequestedBy {
  return { actor: { type: 'user', id: userId }, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
}

/**
 * Brings back the workspaces an organisation's deletion deleted (`desired_reason = 'org_deleted'`): those whose runner
 * is gone (`deleted`) become `stopped` again with their volume, which PLT-07's `runner.volume_delete` then keeps; the
 * others only want to be stopped. Each one gets a `workspace_events` row (`org_restored`). The machines of threads (MCH-1) are gone with
 * their disks by then, or on their way.
 */
async function restoreWorkspaces(tx: OrgTx, userId: string, at: Date): Promise<number> {
  const before = await tx.named('privacy.restore_workspaces_list')<{ id: string; state: string }>`
    select id, state from workspaces
    where org_id = ${tx.orgId} and desired_state = 'deleted' and desired_reason = 'org_deleted' and state <> 'deleting' and kind <> 'thread'
    order by id for update`
  for (const r of before) {
    const gone = r.state === 'deleted'
    await tx.named('privacy.restore_workspace')`
      update workspaces set desired_state = 'stopped', desired_reason = 'org_restored', deleted_at = null,
        state = ${gone ? 'stopped' : r.state}, state_reason = case when ${gone} then 'org_restored' else state_reason end,
        state_changed_at = case when ${gone} then ${at}::timestamptz else state_changed_at end,
        provider_ref = case when ${gone} then null else provider_ref end
      where id = ${r.id}`
    if (gone) await insertEvent(tx, r.id, 'deleted', 'stopped', 'org_restored', { type: 'user', id: userId }, at)
    await tx.named('privacy.restore_notify')`select pg_notify('workspace_state', ${JSON.stringify({ org_id: tx.orgId, workspace_id: r.id, state: gone ? 'stopped' : r.state })})`
  }
  return before.length
}

export function privacyHandlers(deps: AppDeps): {
  'me.delete': HandlerDef<Routes['me.delete']>
  'orgs.restore': HandlerDef<Routes['orgs.restore']>
} {
  // The restore deadline is read on the privacy clock, as the deletion job reads it (PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS).
  const privacyNow = () => new Date(privacyClock(deps.config, deps.now)())
  const names = cookieNames(deps.config)

  return {
    'me.delete': {
      authz: signedIn,
      rateLimit: { key: 'user', limit: 5, windowSeconds: 3600 },
      audit: { none: OWN_AUDIT },
      async handle(ctx) {
        const { userId } = personOf(ctx)
        requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        let made
        try {
          made = await requestAccountDeletion(deps, userId, {
            source: 'api',
            who: whoOf(ctx, userId),
            requestId: ctx.requestId,
            ip: ctx.clientIp,
            userAgent: cut(ctx.headers.get('user-agent'), 512),
          })
        } catch (e) {
          if (e instanceof SoleOwnerError) throw new ApiError('sole_owner', undefined, { details: { orgs: e.orgs } })
          throw e
        }
        ctx.responseHeaders.append('Set-Cookie', clearSessionCookie(names))
        ctx.log.info('Account deletion requested', { event: 'privacy.deletion_requested', deletion_request_id: made.request.id, subject_type: 'user', orgs_deleted: made.orgsDeleted })
        return { requestId: made.request.id, hardDeleteAfter: made.request.hardDeleteAfter.toISOString() }
      },
    },

    'orgs.restore': {
      authz: { action: 'org.restore', orgFrom: 'params.orgId' },
      rateLimit: { key: 'user', limit: 10, windowSeconds: 3600 },
      audit: { none: OWN_AUDIT },
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        const { userId } = personOf(ctx)
        requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        const rows = await tx.named('privacy.restore_org_lock')<{ deleted_at: Date | null; personal: boolean }>`
          select deleted_at, personal from organizations where id = ${tx.orgId} for update`
        if (!rows[0]) throw new ApiError('not_found')
        if (!rows[0].deleted_at) throw new ApiError('conflict', 'This organisation is not deleted.', { details: { reason: 'not_deleted' } })
        // ADR 0014: a person has one personal space. One deleted with their account does not come back beside another.
        if (rows[0].personal) {
          const other = await tx.named('privacy.restore_personal_other')`
            select 1 from memberships m join organizations o on o.id = m.org_id
            where m.user_id = ${userId} and o.personal and o.deleted_at is null and o.id <> ${tx.orgId}`
          if (other.length > 0) throw new ApiError('conflict', 'You already have a personal space.', { details: { reason: 'personal_space_exists' } })
        }
        const open = await openRequest(tx, 'org', tx.orgId)
        // After hardDeleteAfter, or once the job started deleting, there is nothing left to restore.
        if (!open || open.status !== 'scheduled' || privacyNow().getTime() >= open.hardDeleteAfter.getTime()) {
          throw new ApiError('gone', 'This organisation can no longer be restored: its data is being deleted.')
        }
        const at = new Date(deps.now())
        await cancelRequest(tx, 'org', tx.orgId, { at, audit: deps.auditSink, who: whoOf(ctx, userId) })
        await tx.named('privacy.restore_org')`update organizations set deleted_at = null where id = ${tx.orgId}`
        const workspaces = await restoreWorkspaces(tx, userId, at)
        ctx.log.info('Organisation restored', { event: 'privacy.deletion_cancelled', deletion_request_id: open.id, subject_type: 'org', org_id: tx.orgId, workspaces_restored: workspaces })
        return { orgId: tx.orgId, requestId: open.id }
      },
    },
  }
}
