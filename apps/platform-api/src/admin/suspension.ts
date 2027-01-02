/**
 * Suspension (OPS-13 step 7): what `bun run admin suspend|unsuspend` (cli.ts) does to a person, an organisation or a
 * workspace. Each change is one transaction with the operator's `admin.suspended` / `admin.unsuspended` audit row
 * (actor type operator; in the organisation's own audit log for an organisation or a workspace, since it is written in
 * the organisation's transaction, and without an organisation for a person); nothing is deleted (deletion is OPS-07's).
 *
 * - **Organisation.** It takes the organisation's limit lock first (the lock every start and create takes before it
 *   reads the suspension, runners/index.ts), so a start either sees the suspension or commits before it and is
 *   stopped here. It sets `suspended_*`, asks every workspace that should run to stop (reason `suspended`, each with
 *   its `workspace.stopped` row and a `runner.reconcile` job in the same transaction, so the worker stops the runner
 *   within seconds of the commit), tells every gateway instance to close the organisation's connections (4106
 *   `org_suspended`, over `membership_changed`) and sends `org.suspended` to the owners (mandatory email). From then
 *   on every route of the organisation answers 403 `org_suspended` (authz/authorize.ts) and nothing of it starts, also
 *   nothing that the platform does for it by the clock (authz/halted.ts).
 * - **Workspace.** Under the workspace's lock: `suspended_*`, and a stop (reason `suspended`) when it should run; its
 *   start and wake answer 403 `workspace_suspended` (the gateway closes 4102 `workspace_suspended`).
 * - **Person.** `suspended_*` and every open session revoked (identity/store.ts `setSuspended`); the next sign-in ends
 *   at `account_suspended` without a session. No door starts a thread for them (chat, comment, ticket, token), and the
 *   threads from outside that work for them stop with the next job of the worker.
 *
 * Asking for the state a target is already in changes and writes nothing (`changed: false`; the CLI prints "already
 * suspended" or "not suspended" and exits 0). Unsuspending clears the columns: the organisation's routes answer again
 * and its workspaces start on the next connection or start; stopped runners are not restarted.
 */
import { createJobQueue, type Db, type JobQueue, type OrgTx, type Tx } from '@nexgile/db'
import type { WorkspaceState } from '@nexgile/platform-client'
import type { AuditSink } from '../audit/sink.ts'
import { orgOwners } from '../authz/own-roles.ts'
import { orgIdForSlug } from '../beta/allowlist.ts'
import type { IdentityConfig } from '../config.ts'
import { endThreadsOfPerson } from '../cowork/threads/person-off.ts'
import { cut, IdentityStore } from '../modules/identity/store.ts'
import { MEMBERSHIP_CHANGED_CHANNEL } from '../modules/orgs/store.ts'
import { RECONCILE_JOB } from '../modules/runners/reconciler.ts'
import { getWorkspace, lockOrgLimits, lockWorkspace, setDesiredState } from '../modules/runners/store.ts'
import type { Notifier } from '../notifications/notify.ts'
import type { Logger } from '../observability/logger.ts'

export type SuspensionTarget = { kind: 'org'; slug: string } | { kind: 'workspace'; id: string } | { kind: 'user'; email: string }
export type SuspensionTargetKind = 'user' | 'organization' | 'workspace'

export interface SuspensionChange {
  suspend: boolean
  reason: string
  /**
   * The operator's email address (kept in `suspended_by` and as the audit event's actor), or the system job's name when
   * `actor` is `system` (the abuse detector, `abuse.detect`).
   */
  operator: string
  /** Who acts: an operator (the CLI; the default) or a system job (the abuse detector suspends a workspace itself). */
  actor?: 'operator' | 'system'
}

export interface SuspensionDeps {
  db: Db
  audit: AuditSink
  notifier: Notifier
  identity: IdentityConfig
  logger: Logger
  now?: () => number
  /** The jobs queue the reconcile jobs go to (the worker's); `createJobQueue(db)` by default. */
  queue?: JobQueue
}

export interface SuspensionResult {
  /** False when the target already was (suspend) or was not (unsuspend) suspended: nothing changed or was written. */
  changed: boolean
  targetKind: SuspensionTargetKind
  targetId: string
  /** The organisation of an organisation or a workspace. */
  orgId: string | null
  /** Workspaces asked to stop. */
  runnersStopped: number
  /** Sessions of the person ended. */
  sessionsEnded: number
}

/** The target does not exist (or is deleted); nothing was changed. */
export class SuspensionTargetNotFound extends Error {
  override readonly name = 'SuspensionTargetNotFound'
}

/** The longest reason kept (`suspended_reason`, the log line). */
export const SUSPENSION_REASON_MAX = 500
/** The audit event's details keep the reason's first 200 characters, as every audit string (catalogue.ts). */
const AUDIT_REASON_MAX = 200

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Find the target's ids (the system task `suspension`: an operator names it by slug, id or email). */
async function resolveTarget(db: Db, target: SuspensionTarget): Promise<{ kind: SuspensionTargetKind; id: string; orgId: string | null }> {
  const found = await db.system(
    'suspension',
    async (tx: Tx) => {
      if (target.kind === 'org') {
        const id = UUID.test(target.slug) ? target.slug.toLowerCase() : await orgIdForSlug(tx, target.slug)
        if (!id) return null
        const rows = await tx.named('suspension.org')<{ id: string }>`select id from organizations where id = ${id} and deleted_at is null`
        return rows[0] ? { kind: 'organization' as const, id: rows[0].id, orgId: rows[0].id } : null
      }
      if (target.kind === 'workspace') {
        if (!UUID.test(target.id)) return null
        const rows = await tx.named('suspension.workspace')<{ id: string; org_id: string }>`
          select id, org_id from workspaces where id = ${target.id.toLowerCase()} and desired_state <> 'deleted' and state <> 'deleted'`
        return rows[0] ? { kind: 'workspace' as const, id: rows[0].id, orgId: rows[0].org_id } : null
      }
      const rows = await tx.named('suspension.user')<{ id: string }>`
        select id from users where lower(primary_email::text) = lower(${target.email.trim()}) and deleted_at is null order by created_at limit 2`
      // Two accounts with one address (a case difference made by hand) are not guessed between.
      return rows.length === 1 ? { kind: 'user' as const, id: rows[0]!.id, orgId: null } : null
    },
    { name: 'suspension.resolve' },
  )
  if (!found) {
    const what = target.kind === 'org' ? `organisation "${target.slug.slice(0, 63)}"` : target.kind === 'workspace' ? `workspace ${target.id.slice(0, 36)}` : 'person with that email address'
    throw new SuspensionTargetNotFound(`no ${what}`)
  }
  return found
}

function auditRow(change: SuspensionChange, kind: SuspensionTargetKind, id: string, orgId: string | null, counts: { runnersStopped: number; sessionsEnded: number }) {
  const reason = cut(change.reason, AUDIT_REASON_MAX) ?? ''
  const common = { target_kind: kind, ...(orgId ? { org_id: orgId } : {}), reason }
  return {
    action: change.suspend ? ('admin.suspended' as const) : ('admin.unsuspended' as const),
    orgId,
    actor: { type: change.actor ?? ('operator' as const), id: change.operator },
    target: { type: kind, id },
    outcome: 'success' as const,
    details: change.suspend ? { ...common, runners_stopped: counts.runnersStopped, sessions_ended: counts.sessionsEnded } : common,
  }
}

/** Stop `ws` (it should run): reason `suspended`, its `workspace.stopped` row, and a reconcile job for the worker. */
async function stopForSuspension(tx: OrgTx, deps: Pick<SuspensionDeps, 'audit'>, queue: JobQueue, ws: { id: string; state: WorkspaceState }, change: SuspensionChange, at: Date): Promise<void> {
  await setDesiredState(tx, ws.id, 'stopped', 'suspended')
  await deps.audit.record(
    {
      action: 'workspace.stopped',
      orgId: tx.orgId,
      actor: { type: change.actor ?? 'operator', id: change.operator },
      target: { type: 'workspace', id: ws.id },
      outcome: 'success',
      details: { reason: 'suspended', from_state: ws.state },
    },
    tx,
  )
  await queue.enqueue({ kind: RECONCILE_JOB, orgId: tx.orgId, payload: { workspace_id: ws.id }, dedupeKey: `${RECONCILE_JOB}:${ws.id}:suspended:${at.getTime()}` }, tx)
}

async function setOrg(deps: SuspensionDeps, queue: JobQueue, orgId: string, change: SuspensionChange, at: Date): Promise<SuspensionResult> {
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      const base: SuspensionResult = { changed: false, targetKind: 'organization', targetId: orgId, orgId, runnersStopped: 0, sessionsEnded: 0 }
      // First the limit lock every start and create takes before it reads the suspension (see the header).
      await lockOrgLimits(tx)
      const rows = await tx.named('suspension.org_lock')<{ suspended: boolean }>`
        select suspended_at is not null as suspended from organizations where id = ${orgId} and deleted_at is null for update`
      if (!rows[0]) throw new SuspensionTargetNotFound('no such organisation')
      if (rows[0].suspended === change.suspend) return base
      if (!change.suspend) {
        await tx.named('suspension.org_clear')`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${orgId}`
        await deps.audit.record(auditRow(change, 'organization', orgId, orgId, { runnersStopped: 0, sessionsEnded: 0 }), tx)
        return { ...base, changed: true }
      }
      await tx.named('suspension.org_set')`
        update organizations set suspended_at = ${at}, suspended_reason = ${cut(change.reason, SUSPENSION_REASON_MAX)}, suspended_by = ${change.operator}
        where id = ${orgId}`
      const running = await tx.named('suspension.org_running')<{ id: string; state: WorkspaceState }>`
        select id, state from workspaces where org_id = ${orgId} and desired_state = 'running' order by id`
      for (const ws of running) await stopForSuspension(tx, deps, queue, ws, change, at)
      // Every gateway instance closes the organisation's connections (4106 org_suspended) when this commits.
      await tx.named('suspension.org_notify')`select pg_notify(${MEMBERSHIP_CHANGED_CHANNEL}, ${JSON.stringify({ org_id: orgId, user_id: null, reason: 'org_suspended' })})`
      await deps.notifier.notify(tx, {
        type: 'org.suspended',
        orgId,
        recipients: await orgOwners(tx, orgId),
        payload: { suspendedAt: at.toISOString() },
        dedupeKey: `org.suspended:${orgId}:${at.getTime()}`,
      })
      await deps.audit.record(auditRow(change, 'organization', orgId, orgId, { runnersStopped: running.length, sessionsEnded: 0 }), tx)
      return { ...base, changed: true, runnersStopped: running.length }
    },
    { name: change.suspend ? 'suspension.org_suspend' : 'suspension.org_unsuspend' },
  )
}

/**
 * Suspend a workspace in its organisation's transaction, after `lockWorkspace` and `getWorkspace(…, { forUpdate: true })`
 * found it not suspended: `suspended_*`, a stop when it should run (reason `suspended`), the same stop for the machines of
 * its threads (MCH-1; none of them starts while it is suspended), and the `admin.suspended` row. Returns the runners asked to
 * stop. The abuse detector calls it with `actor: 'system'`, so the
 * suspension and its signal are one transaction.
 */
export async function suspendLockedWorkspace(
  tx: OrgTx,
  deps: Pick<SuspensionDeps, 'audit'>,
  queue: JobQueue,
  ws: { id: string; state: WorkspaceState; desiredState: string },
  change: SuspensionChange,
  at: Date,
): Promise<number> {
  await tx.named('suspension.workspace_set')`
    update workspaces set suspended_at = ${at}, suspended_reason = ${cut(change.reason, SUSPENSION_REASON_MAX)}, suspended_by = ${change.operator}
    where id = ${ws.id}`
  let runnersStopped = 0
  const threads = await tx.named('suspension.workspace_threads')<{ id: string }>`select id from workspaces where org_id = ${tx.orgId} and thread_of = ${ws.id} and desired_state = 'running' order by id`
  for (const { id } of [{ id: ws.id }, ...threads]) {
    // The lock every start and stop of a machine takes first.
    if (id !== ws.id) await lockWorkspace(tx, id)
    const machine = id === ws.id ? ws : await getWorkspace(tx, id, { forUpdate: true })
    if (machine?.desiredState !== 'running') continue
    await stopForSuspension(tx, deps, queue, machine, change, at)
    runnersStopped++
  }
  await deps.audit.record(auditRow(change, 'workspace', ws.id, tx.orgId, { runnersStopped, sessionsEnded: 0 }), tx)
  return runnersStopped
}

async function setWorkspace(deps: SuspensionDeps, queue: JobQueue, orgId: string, workspaceId: string, change: SuspensionChange, at: Date): Promise<SuspensionResult> {
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      const base: SuspensionResult = { changed: false, targetKind: 'workspace', targetId: workspaceId, orgId, runnersStopped: 0, sessionsEnded: 0 }
      // The lock every start and stop of the workspace takes first.
      await lockWorkspace(tx, workspaceId)
      const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
      if (!ws || ws.desiredState === 'deleted' || ws.state === 'deleted') throw new SuspensionTargetNotFound('no such workspace')
      if ((ws.suspendedAt !== null) === change.suspend) return base
      if (!change.suspend) {
        await tx.named('suspension.workspace_clear')`update workspaces set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${workspaceId}`
        await deps.audit.record(auditRow(change, 'workspace', workspaceId, orgId, { runnersStopped: 0, sessionsEnded: 0 }), tx)
        return { ...base, changed: true }
      }
      const runnersStopped = await suspendLockedWorkspace(tx, deps, queue, ws, change, at)
      return { ...base, changed: true, runnersStopped }
    },
    { name: change.suspend ? 'suspension.workspace_suspend' : 'suspension.workspace_unsuspend' },
  )
}

async function setUser(deps: SuspensionDeps, userId: string, change: SuspensionChange): Promise<SuspensionResult> {
  const now = deps.now ?? Date.now
  const store = new IdentityStore(deps.db, deps.identity, now, deps.logger, deps.audit)
  const r = await store.setSuspended(userId, change, (tx, sessionsEnded) => deps.audit.record(auditRow(change, 'user', userId, null, { runnersStopped: 0, sessionsEnded }), tx))
  if (!r) throw new SuspensionTargetNotFound('no such person')
  // also for somebody who was suspended before, so that the same command again does what a stop in between left
  if (change.suspend) await endThreadsOfPerson(deps.db, userId)
  return { changed: r.changed, targetKind: 'user', targetId: userId, orgId: null, runnersStopped: 0, sessionsEnded: r.sessionsEnded }
}

/**
 * Suspend or unsuspend `target`; logs `admin.suspended` / `admin.unsuspended` (the target, its organisation, the
 * reason and the counts; never the operator's email, which is in the audit event and `suspended_by`).
 */
export async function setSuspension(deps: SuspensionDeps, target: SuspensionTarget, change: SuspensionChange): Promise<SuspensionResult> {
  if (!change.reason.trim()) throw new TypeError('a suspension change needs a reason')
  const at = new Date((deps.now ?? Date.now)())
  const queue = deps.queue ?? createJobQueue(deps.db)
  const t = await resolveTarget(deps.db, target)
  const result =
    t.kind === 'organization'
      ? await setOrg(deps, queue, t.id, change, at)
      : t.kind === 'workspace'
        ? await setWorkspace(deps, queue, t.orgId as string, t.id, change, at)
        : await setUser(deps, t.id, change)
  if (result.changed) {
    deps.logger.warn(change.suspend ? 'An operator suspended a target' : 'An operator lifted a suspension', {
      event: change.suspend ? 'admin.suspended' : 'admin.unsuspended',
      target_kind: result.targetKind,
      target_id: result.targetId,
      ...(result.orgId ? { org_id: result.orgId } : {}),
      reason: cut(change.reason, SUSPENSION_REASON_MAX) ?? '',
      runners_stopped: result.runnersStopped,
      sessions_ended: result.sessionsEnded,
    })
  }
  return result
}
