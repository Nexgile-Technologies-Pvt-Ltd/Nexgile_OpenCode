/**
 * What the runners module does when other modules change things under it (PLT-07 step 10), registered once per
 * process by `registerRunnerHooks` (main.ts, every role: a member is removed by the API role's request):
 *
 * - PLT-04 `onOrgDeleted` (`runners.workspaces`, in the `org.on_deleted` job): every workspace of the organisation
 *   gets `desired_state = deleted` (`workspace.deleted` per workspace); the reconciler removes the runners at once and
 *   the volumes after the retention time. Safe to run again: deleted ones are left alone.
 * - PLT-04 `onMemberRemoved` (`runners.workspace_access`, in the removal's transaction): the person's access rows go
 *   (`workspace.access_revoked`, reason `left_organization`, and a `workspace_access` notification, so PLT-08 closes
 *   their connections); the workspaces they owned are stopped (`workspace.stopped`, reason `owner_left`) and stay
 *   stopped until an admin transfers them (`POST …/transfer`). A reconcile is queued in the same transaction. The machines of the organisation
 *   that they were trusted with (MCH-9) forget them.
 * - PLT-05 "repositories removed" (`runners.workspaces`, after the rows are marked removed): every running workspace
 *   that uses one of them is stopped (`workspace.stopped`, reason `repository_removed`). It may be started again: its
 *   runner then gets tokens for the repositories that are still reachable (PLT-15), and the removed ones show
 *   `removed: true`.
 */
import type { OrgTx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { Logger } from '../../observability/logger.ts'
import { registerRepositoriesRemovedHook } from '../git/hooks.ts'
import { auditActorOf, registerOnMemberRemoved, registerOnOrgDeleted } from '../orgs/hooks.ts'
import { closedPlacesOf } from '../repository-rights/places.ts'
import { accessOfUser, deleteAccess, notifyAccess, isOwnersRole } from './access.ts'
import type { RunnerServices } from './index.ts'
import { RECONCILE_JOB } from './reconciler.ts'
import { getWorkspace, lockWorkspace, setDesiredState, type WorkspaceRow } from './store.ts'
import { ownsIt } from '@nexgile/platform-client'

/** The actor of the rows these hooks write when no person did it. */
export const RUNNER_HOOKS_ACTOR = { type: 'system' as const, id: 'runners.hooks' }

export interface RunnerHookDeps {
  runners: RunnerServices
  auditSink: AuditSink
  logger: Logger
}

/** Queue a reconcile of the workspace in `tx` (it exists only if the change commits). */
async function queueReconcile(runners: RunnerServices, tx: OrgTx, ws: WorkspaceRow, at: Date): Promise<void> {
  if (!runners.providerOf(ws)) return
  await runners.queue.enqueue({ kind: RECONCILE_JOB, payload: { workspace_id: ws.id }, dedupeKey: `${RECONCILE_JOB}:${ws.id}:${at.getTime()}` }, tx)
}

async function lockedWorkspaces(tx: OrgTx, ids: readonly string[]): Promise<WorkspaceRow[]> {
  const out: WorkspaceRow[] = []
  for (const id of [...new Set(ids)].sort()) {
    await lockWorkspace(tx, id)
    const ws = await getWorkspace(tx, id, { forUpdate: true })
    if (ws) out.push(ws)
  }
  return out
}

let remover: (() => void) | null = null

/** Register the three hooks (once per process; a second call replaces the first). Returns their remover (tests). */
export function registerRunnerHooks(deps: RunnerHookDeps): () => void {
  remover?.()
  const { runners, auditSink, logger } = deps

  const removeOrg = registerOnOrgDeleted('runners.workspaces', async (orgId, ctx) => {
    const at = ctx.now()
    const ids = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const rows = await tx.named('runners.org_deleted_workspaces')<{ id: string }>`
          select id from workspaces where org_id = ${tx.orgId} and desired_state <> 'deleted' and state <> 'deleted' order by id`
        const changed: string[] = []
        for (const ws of await lockedWorkspaces(
          tx,
          rows.map((r) => r.id),
        )) {
          if (ws.desiredState === 'deleted' || ws.state === 'deleted') continue
          await setDesiredState(tx, ws.id, 'deleted', 'org_deleted')
          await auditSink.record(
            {
              action: 'workspace.deleted',
              orgId,
              actor: { type: 'system', id: 'org.on_deleted' },
              target: { type: 'workspace', id: ws.id },
              outcome: 'success',
              details: { from_state: ws.state, volume_retention_days: runners.config.volumeRetentionDays },
            },
            tx,
          )
          changed.push(ws.id)
        }
        return changed
      },
      { name: 'runners.org_deleted' },
    )
    for (const id of ids) await runners.kick(orgId, id)
    if (ids.length > 0) ctx.log.info("A deleted organisation's workspaces are being deleted", { event: 'runner_org_deleted', org_id: orgId, workspaces: ids.length, at: at.toISOString() })
  })

  const removeMember = registerOnMemberRemoved('runners.workspace_access', async (tx, event) => {
    const actor = auditActorOf(event)
    const request = { requestId: event.actor.requestId, ip: event.actor.ip, userAgent: event.actor.userAgent }
    const base = (workspaceId: string) => ({ orgId: tx.orgId, actor, target: { type: 'workspace', id: workspaceId }, outcome: 'success' as const, ...request })
    // The removal holds the membership row, so no access row or owned workspace of theirs can appear meanwhile
    // (access.ts, lockMembership); the workspaces are locked before their rows change, as the routes do.
    const candidates = await tx.named('runners.member_workspaces')<{ id: string }>`
      select workspace_id as id from workspace_access where org_id = ${tx.orgId} and user_id = ${event.userId}
      union
      select id from workspaces where org_id = ${tx.orgId} and owner_user_id = ${event.userId} and desired_state <> 'deleted' and state <> 'deleted'`
    const workspaces = await lockedWorkspaces(
      tx,
      candidates.map((r) => r.id),
    )
    // MCH-9: nor are they trusted with a machine of the organisation any more
    await tx.named('runners.member_machines')`delete from own_machine_people where org_id = ${tx.orgId} and user_id = ${event.userId}`
    await tx.named('runners.member_machine_pools')`delete from own_machine_pool_people where org_id = ${tx.orgId} and user_id = ${event.userId}`
    const access = await accessOfUser(tx, event.userId)
    for (const row of access) {
      await deleteAccess(tx, row.workspaceId, event.userId)
      await notifyAccess(tx, row.workspaceId, event.userId, null)
      if (!isOwnersRole(row.role)) {
        await event.audit.record({ ...base(row.workspaceId), action: 'workspace.access_revoked', details: { user_id: event.userId, role: row.role, reason: 'left_organization' } }, tx)
      }
    }
    // CTL-5: those that are closed for them now; their rows go with the membership
    for (const row of await closedPlacesOf(tx, event.userId)) {
      if (!isOwnersRole(row.role)) await event.audit.record({ ...base(row.workspaceId), action: 'workspace.access_revoked', details: { user_id: event.userId, role: row.role, reason: 'left_organization' } }, tx)
    }
    const owned = workspaces.filter((ws) => ws.ownerUserId === event.userId && ws.desiredState !== 'deleted' && ws.state !== 'deleted')
    let stopped = 0
    for (const ws of owned) {
      if (await runners.requestStop(tx, ws, 'owner_left')) {
        await event.audit.record({ ...base(ws.id), action: 'workspace.stopped', details: { reason: 'owner_left', from_state: ws.state } }, tx)
        await queueReconcile(runners, tx, ws, event.at)
        stopped++
      }
    }
    if (access.length > 0 || owned.length > 0) {
      logger.info("A member's workspace access was removed with their membership", {
        event: 'workspace_member_removed',
        org_id: tx.orgId,
        user_id: event.userId,
        access_removed: access.length,
        owned_workspaces: owned.length,
        stopped,
      })
    }
  })

  const removeRepositories = registerRepositoriesRemovedHook('runners.workspaces', async (event, ctx) => {
    const ids = await ctx.db.withOrg(
      event.orgId,
      async (tx) => {
        const rows = await tx.named('runners.workspaces_using_repositories')<{ id: string }>`
          select distinct w.id from workspaces w join workspace_repositories wr on wr.workspace_id = case when w.thread_of is null then w.id else w.thread_of end
          where w.org_id = ${tx.orgId} and wr.repository_id in ${tx.sql([...event.repositoryIds])} and w.desired_state = 'running' and w.state <> 'deleted'
          order by w.id`
        const changed: string[] = []
        for (const ws of await lockedWorkspaces(
          tx,
          rows.map((r) => r.id),
        )) {
          if (!(await runners.requestStop(tx, ws, 'repository_removed'))) continue
          await auditSink.record(
            { action: 'workspace.stopped', orgId: event.orgId, actor: RUNNER_HOOKS_ACTOR, target: { type: 'workspace', id: ws.id }, outcome: 'success', details: { reason: 'repository_removed', from_state: ws.state } },
            tx,
          )
          changed.push(ws.id)
        }
        return changed
      },
      { name: 'runners.repositories_removed' },
    )
    for (const id of ids) await runners.kick(event.orgId, id)
    if (ids.length > 0) ctx.log.info('Workspaces using removed repositories were stopped', { event: 'runner_repositories_removed', org_id: event.orgId, workspaces: ids.length, reason: event.reason })
  })

  remover = () => {
    removeOrg()
    removeMember()
    removeRepositories()
    remover = null
  }
  return remover
}
