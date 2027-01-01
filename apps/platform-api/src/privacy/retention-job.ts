/**
 * The retention job (OPS-07 step 2): `privacy.retention`, hourly, on the privacy clock (clock.ts). It enforces the
 * periods of docs/privacy/data-inventory.md that no other job does:
 *
 * - invitations 7 days after they expired, were revoked or were accepted (PLT-04's `invitations.cleanup` keeps 30), and
 *   handed-over steps of a setup and requests to be let in or for a role 7 days after they ended;
 * - used or expired sign-in state 7 days after it ended: `sign_in_attempts` (PLT-03 deletes them after a day) and
 *   `git_install_attempts` (PLT-05), and `user_git_link_attempts` (BRN-4's "Link your GitHub account");
 * - what it takes to undo a decision on suggestions (`spec_decision_undos`, LIV-5) a day after it;
 * - threads from outside the app 180 days after they ended (`cowork_threads`, DOR-1), with their states and messages; the thread itself
 *   stays in its workspace;
 * - commands in comments of pull requests that started no thread 180 days after they were written (`comment_commands`, DOR-9); the others go with their thread;
 * - webhook payloads after 7 days (`webhook_deliveries.payload`; the row stays for PLT-05's 14-day replay check);
 * - waitlist entries after 12 months (OPS-16);
 * - workspaces nobody opened for 90 days: their owner is warned at 60 and 83 days (`workspace.retention_warning`,
 *   once each), and at 90 days the workspace is deleted with a deletion request, so its volume and snapshots go; the
 *   repository on GitHub is not touched. Project agent workspaces (SAG-01), and the workspaces of a suspended or
 *   deleted organisation, are left alone;
 * - deletion requests not done 25 days after they were made: logged once as `privacy.deletion.overdue` (a ticket) and
 *   counted (`updateGauges`, which the deletion sweep also runs);
 * - data exports (exports.ts): a `ready` export whose archive's 7 days are over is marked `expired` (PLT-17's
 *   `storage.sweep` deletes the archive itself), an export still not finished a day after it was asked for is marked
 *   `failed` (its job died), and a row is deleted 30 days after it was made.
 *
 * The audit log goes through PLT-10's `audit.retention`; logs, traces, metrics and error events in their stores
 * (data-inventory.md says where).
 */
import type { Db } from '@nexgile/db'
import type { PlatformConfig } from '../config.ts'
import type { AuditSink } from '../audit/sink.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import type { Logger } from '../observability/logger.ts'
import type { RunnerServices } from '../modules/runners/index.ts'
import { getWorkspace, lockWorkspace, setDesiredState } from '../modules/runners/store.ts'
import { UNDO_KEPT_MS } from '../specs/decision-undos.ts'
import type { Notifier } from '../notifications/notify.ts'
import { privacyClock } from './clock.ts'
import { updateGauges } from './deletion-job.ts'
import type { PrivacyMetrics } from './metrics.ts'
import { EXPORT_ROW_RETENTION_DAYS } from './exports.ts'
import { createWorkspaceDeletionRequest, DAY_MS } from './requests.ts'

export const RETENTION_JOB = 'privacy.retention'
export const RETENTION_EVERY_SECONDS = 3600
/** Expired invitations, used sign-in state and webhook payloads. */
export const SHORT_RETENTION_DAYS = 7
export const WAITLIST_RETENTION_DAYS = 365
/** Threads from outside, after they ended. */
export const COWORK_THREADS_RETENTION_DAYS = 180
/** A workspace's owner is warned after this many days without it being opened. */
export const WORKSPACE_WARNING_DAYS = [60, 83] as const
/** And it is deleted after this many. */
export const WORKSPACE_UNUSED_DAYS = 90
/** An export not finished this long after it was asked for is `failed`: its job died. */
export const EXPORT_ABANDONED_MS = DAY_MS
export const EXPORT_ABANDONED_REASON = 'The export did not finish; ask for a new one.'

/** The actor of the rows the job writes. */
export const RETENTION_ACTOR = { type: 'system' as const, id: RETENTION_JOB }

export interface RetentionDeps {
  db: Db
  config: Pick<PlatformConfig, 'env' | 'privacyClockOffsetDays'>
  auditSink: AuditSink
  notifier: Notifier
  runners: Pick<RunnerServices, 'kick'>
  metrics: PrivacyMetrics
}

export interface RetentionSummary {
  invitations: number
  setupHandovers: number
  joinRequests: number
  roleRequests: number
  signInAttempts: number
  installAttempts: number
  gitLinkAttempts: number
  decisionUndos: number
  coworkThreads: number
  commentCommands: number
  webhookPayloads: number
  waitlist: number
  workspacesWarned: number
  workspacesDeleted: number
  overdueRequests: number
  exportsExpired: number
  exportsAbandoned: number
  exportsDeleted: number
}

interface IdleWorkspace {
  id: string
  org_id: string
  name: string
  owner_user_id: string
  last_opened: Date
}

/** What the retention job does about a workspace last opened at `lastOpened`: nothing, a warning, or deletion. */
export type IdleDecision = { kind: 'none' } | { kind: 'warn'; threshold: (typeof WORKSPACE_WARNING_DAYS)[number]; deleteAfter: Date; dedupeKey: string } | { kind: 'delete' }

export function idleDecision(workspaceId: string, lastOpened: Date, now: Date): IdleDecision {
  const days = Math.floor((now.getTime() - lastOpened.getTime()) / DAY_MS)
  if (days >= WORKSPACE_UNUSED_DAYS) return { kind: 'delete' }
  const threshold = [...WORKSPACE_WARNING_DAYS].reverse().find((d) => days >= d)
  if (!threshold) return { kind: 'none' }
  return {
    kind: 'warn',
    threshold,
    deleteAfter: new Date(lastOpened.getTime() + WORKSPACE_UNUSED_DAYS * DAY_MS),
    // Once per warning and idle period: a workspace opened again and left again is warned again.
    dedupeKey: `workspace.retention_warning:${workspaceId}:${threshold}:${lastOpened.getTime()}`,
  }
}

/** One run at `now` (the privacy clock). */
export async function runRetention(deps: RetentionDeps, now: Date, log: Logger): Promise<RetentionSummary> {
  const short = new Date(now.getTime() - SHORT_RETENTION_DAYS * DAY_MS)
  const waitlistBefore = new Date(now.getTime() - WAITLIST_RETENTION_DAYS * DAY_MS)
  const firstWarning = new Date(now.getTime() - WORKSPACE_WARNING_DAYS[0] * DAY_MS)
  const deleted = await deps.db.system(
    'privacy.retention',
    async (tx) => {
      const invitations = await tx.named('privacy.retention_invitations')`
        delete from invitations where expires_at < ${short} or revoked_at < ${short} or accepted_at < ${short} returning id`
      const handovers = await tx.named('privacy.retention_setup_handovers')`
        delete from setup_handovers where expires_at < ${short} or revoked_at < ${short} returning id`
      const joins = await tx.named('privacy.retention_join_requests')`
        delete from join_requests where expires_at < ${short} or decided_at < ${short} returning id`
      const roles = await tx.named('privacy.retention_role_requests')`
        delete from role_requests where expires_at < ${short} or decided_at < ${short} returning id`
      const signIns = await tx.named('privacy.retention_sign_ins')`
        delete from sign_in_attempts where coalesce(consumed_at, expires_at) < ${short} or expires_at < ${short} returning id`
      const installs = await tx.named('privacy.retention_install_attempts')`
        delete from git_install_attempts where coalesce(consumed_at, expires_at) < ${short} or expires_at < ${short} returning state_hash`
      const links = await tx.named('privacy.retention_git_link_attempts')`
        delete from user_git_link_attempts where coalesce(consumed_at, expires_at) < ${short} or expires_at < ${short} returning state_hash`
      const undos = await tx.named('privacy.retention_decision_undos')`
        delete from spec_decision_undos where decided_at < ${new Date(now.getTime() - UNDO_KEPT_MS)} returning id`
      const threads = await tx.named('privacy.retention_cowork_threads')`
        delete from cowork_threads where ended_at < ${new Date(now.getTime() - COWORK_THREADS_RETENTION_DAYS * DAY_MS)} returning id`
      // the command that started a thread goes with it
      const commands = await tx.named('privacy.retention_comment_commands')`
        delete from comment_commands where thread_id is null and created_at < ${new Date(now.getTime() - COWORK_THREADS_RETENTION_DAYS * DAY_MS)} returning id`
      const payloads = await tx.named('privacy.retention_webhook_payloads')`
        update webhook_deliveries set payload = null where payload is not null and received_at < ${short} returning delivery_id`
      const waitlist = await tx.named('privacy.retention_waitlist')`delete from waitlist where created_at < ${waitlistBefore} returning id`
      const exportsExpired = await tx.named('privacy.retention_exports_expired')`
        update data_exports set status = 'expired', object_id = null where status = 'ready' and expires_at <= ${now} returning id`
      const exportsAbandoned = await tx.named('privacy.retention_exports_abandoned')`
        update data_exports set status = 'failed', error = ${EXPORT_ABANDONED_REASON}, finished_at = ${now}
        where status in ('queued', 'running') and created_at < ${new Date(now.getTime() - EXPORT_ABANDONED_MS)} returning id`
      const exportsDeleted = await tx.named('privacy.retention_exports_deleted')`
        delete from data_exports where created_at < ${new Date(now.getTime() - EXPORT_ROW_RETENTION_DAYS * DAY_MS)} returning id`
      const idle = await tx.named('privacy.retention_idle_workspaces')<IdleWorkspace>`
        select w.id, w.org_id, w.name, w.owner_user_id, coalesce(w.last_active_at, w.created_at) as last_opened
        from workspaces w join organizations o on o.id = w.org_id
        where w.kind = 'interactive' and w.desired_state <> 'deleted' and w.state <> 'deleted' and w.suspended_at is null
          and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and coalesce(w.last_active_at, w.created_at) <= ${firstWarning}
        order by w.org_id, w.id`
      return {
        invitations: invitations.length,
        handovers: handovers.length,
        joins: joins.length,
        roles: roles.length,
        signIns: signIns.length,
        installs: installs.length,
        links: links.length,
        undos: undos.length,
        threads: threads.length,
        commands: commands.length,
        payloads: payloads.length,
        waitlist: waitlist.length,
        exportsExpired: exportsExpired.length,
        exportsAbandoned: exportsAbandoned.length,
        exportsDeleted: exportsDeleted.length,
        idle,
      }
    },
    { name: 'privacy.retention' },
  )
  const count = (data: string, n: number) => {
    if (n > 0) deps.metrics.retentionDeleted.inc({ data }, n)
  }
  count('invitations', deleted.invitations)
  count('setup_handovers', deleted.handovers)
  count('join_requests', deleted.joins)
  count('role_requests', deleted.roles)
  count('sign_in_attempts', deleted.signIns)
  count('git_install_attempts', deleted.installs)
  count('git_link_attempts', deleted.links)
  count('decision_undos', deleted.undos)
  count('cowork_threads', deleted.threads)
  count('comment_commands', deleted.commands)
  count('webhook_payloads', deleted.payloads)
  count('waitlist', deleted.waitlist)
  count('exports_expired', deleted.exportsExpired)
  count('exports_abandoned', deleted.exportsAbandoned)
  count('exports', deleted.exportsDeleted)

  let warned = 0
  let removed = 0
  for (const ws of deleted.idle) {
    const decision = idleDecision(ws.id, new Date(ws.last_opened), now)
    if (decision.kind === 'delete') {
      if (await deleteUnused(deps, ws, now)) {
        removed++
        await deps.runners.kick(ws.org_id, ws.id)
      }
    } else if (decision.kind === 'warn' && (await warnUnused(deps, ws, decision))) warned++
  }
  count('workspaces', removed)

  const { overdue } = await updateGauges(deps, now, log)
  const summary: RetentionSummary = {
    invitations: deleted.invitations,
    setupHandovers: deleted.handovers,
    joinRequests: deleted.joins,
    roleRequests: deleted.roles,
    signInAttempts: deleted.signIns,
    installAttempts: deleted.installs,
    gitLinkAttempts: deleted.links,
    decisionUndos: deleted.undos,
    coworkThreads: deleted.threads,
    commentCommands: deleted.commands,
    webhookPayloads: deleted.payloads,
    waitlist: deleted.waitlist,
    workspacesWarned: warned,
    workspacesDeleted: removed,
    overdueRequests: overdue,
    exportsExpired: deleted.exportsExpired,
    exportsAbandoned: deleted.exportsAbandoned,
    exportsDeleted: deleted.exportsDeleted,
  }
  log.info('Retention run done', {
    event: 'privacy_retention',
    invitations_deleted: summary.invitations,
    setup_handovers_deleted: summary.setupHandovers,
    join_requests_deleted: summary.joinRequests,
    role_requests_deleted: summary.roleRequests,
    sign_in_attempts_deleted: summary.signInAttempts,
    install_attempts_deleted: summary.installAttempts,
    git_link_attempts_deleted: summary.gitLinkAttempts,
    decision_undos_deleted: summary.decisionUndos,
    cowork_threads_deleted: summary.coworkThreads,
    comment_commands_deleted: summary.commentCommands,
    webhook_payloads_emptied: summary.webhookPayloads,
    waitlist_deleted: summary.waitlist,
    workspaces_warned: warned,
    workspaces_deleted: removed,
    overdue_requests: overdue,
    exports_expired: deleted.exportsExpired,
    exports_abandoned: deleted.exportsAbandoned,
    exports_deleted: deleted.exportsDeleted,
  })
  return summary
}

/** Warns the owner at the warning the workspace has reached (60 or 83 days), once per warning and idle period. */
async function warnUnused(deps: RetentionDeps, ws: IdleWorkspace, d: Extract<IdleDecision, { kind: 'warn' }>): Promise<boolean> {
  const result = await deps.db.withOrg(
    ws.org_id,
    (tx) =>
      deps.notifier.notify(tx, {
        type: 'workspace.retention_warning',
        orgId: ws.org_id,
        recipients: [ws.owner_user_id],
        payload: { workspaceId: ws.id, workspaceName: ws.name.slice(0, 200), deleteAfter: d.deleteAfter.toISOString(), days: d.threshold },
        dedupeKey: d.dedupeKey,
      }),
    { name: 'privacy.retention_warn' },
  )
  return result.created + result.queuedEmails > 0
}

/** Deletes a workspace nobody opened for 90 days, with its deletion request due at once (its volume and snapshots go). */
async function deleteUnused(deps: RetentionDeps, ws: IdleWorkspace, now: Date): Promise<boolean> {
  return deps.db.withOrg(
    ws.org_id,
    async (tx) => {
      await lockWorkspace(tx, ws.id)
      const w = await getWorkspace(tx, ws.id, { forUpdate: true })
      // Opened, or deleted, since the list was read.
      if (!w || w.desiredState === 'deleted' || w.state === 'deleted') return false
      if ((w.lastActiveAt ?? w.createdAt).getTime() > now.getTime() - WORKSPACE_UNUSED_DAYS * DAY_MS) return false
      await setDesiredState(tx, w.id, 'deleted', 'retention')
      await deps.auditSink.record(
        { action: 'workspace.deleted', orgId: ws.org_id, actor: RETENTION_ACTOR, target: { type: 'workspace', id: w.id }, outcome: 'success', details: { from_state: w.state, volume_retention_days: 0 } },
        tx,
      )
      await createWorkspaceDeletionRequest(tx, w.id, { requestedBy: null, source: 'retention', at: now, hardDeleteAfter: now, audit: deps.auditSink, who: { actor: RETENTION_ACTOR } })
      return true
    },
    { name: 'privacy.retention_delete_workspace' },
  )
}

export function registerRetentionJob(registry: JobRegistry, deps: () => RetentionDeps): void {
  if (registry.has(RETENTION_JOB)) return
  registry.register(RETENTION_JOB, {
    samplePayload: {},
    schedule: { everySeconds: RETENTION_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const d = deps()
      const now = privacyClock(d.config, () => ctx.now().getTime())()
      await runRetention(d, new Date(now), ctx.log)
    },
  })
}
