/**
 * What happens to an organisation whose own key was taken away (CTL-9), or did not answer for ten minutes: nobody is let in any more, and nothing of it runs.
 *
 * One transaction sets `organizations.key_locked_at`, under the lock that each start of a machine takes first, stops what runs, and tells every copy of the
 * platform: open connections are closed, data keys in memory are dropped. From then on each route of the organisation answers 403 `own_key_refused`
 * (authz/authorize.ts), so does what shows something of several organisations (modules/address-lists), and its jobs wait (jobs/worker.ts). The owners get an
 * email. What is open still: looking at the key and checking it, and deleting the organisation.
 *
 * When the key works again, the lock goes, and the machines that were stopped for it are started again.
 */
import type { Db, JobQueue, OrgTx } from '@nexgile/db'
import type { WorkspaceState } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { orgOwners } from '../../authz/own-roles.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import { ADDRESS_LISTS_CHANNEL } from '../address-lists/address-lists.ts'
import { ORG_KEY_ROTATED } from '../keys/crypto.ts'
import { MEMBERSHIP_CHANGED_CHANNEL } from '../orgs/store.ts'
import { uuidArray } from '../storage/lifecycle.ts'
import { RECONCILE_JOB } from '../runners/reconciler.ts'
import type { RunnerServices } from '../runners/index.ts'
import { getWorkspace, lockOrgLimits, lockWorkspace, setDesiredState } from '../runners/store.ts'
import type { KeyTrouble } from './store.ts'

export const WATCHER = { type: 'system', id: 'customer_keys.watch' } as const
/** Why a machine was stopped, and why it was started again. */
const REASON = 'own_key'

export interface LockEnv {
  db: Db
  audit: AuditSink
  notifier: Notifier
  queue: JobQueue
  logger: Logger
  now(): number
  runners: Pick<RunnerServices, 'requestRunning'>
}

const reconcile = (env: LockEnv, tx: OrgTx, workspaceId: string, at: Date) =>
  env.queue.enqueue({ kind: RECONCILE_JOB, orgId: tx.orgId, payload: { workspace_id: workspaceId }, dedupeKey: `${RECONCILE_JOB}:${workspaceId}:${REASON}:${at.getTime()}` }, tx)

/** Everybody who keeps something of the organisation in memory hears of it when this commits. */
async function tellAll(tx: OrgTx, isLocked: boolean): Promise<void> {
  await tx.named('customer_keys.tell')`
    select pg_notify(${ORG_KEY_ROTATED}, ${tx.orgId}), pg_notify(${ADDRESS_LISTS_CHANNEL}, ${tx.orgId})`
  if (isLocked) await tx.named('customer_keys.tell_open')`select pg_notify(${MEMBERSHIP_CHANGED_CHANNEL}, ${JSON.stringify({ org_id: tx.orgId, user_id: null, reason: 'own_key_refused' })})`
}

/** Whether it is locked now and was not before. */
export async function lockOrg(env: LockEnv, orgId: string, trouble: KeyTrouble, since: Date): Promise<boolean> {
  const at = new Date(env.now())
  const stopped = await env.db.withOrg(orgId, async (tx) => {
    await lockOrgLimits(tx)
    const [org] = await tx.named('customer_keys.lock_org')<{ locked: boolean }>`
      select key_locked_at is not null as locked from organizations where id = ${orgId} and deleted_at is null for update`
    if (!org || org.locked) return null
    await tx.named('customer_keys.lock')`update organizations set key_locked_at = ${at} where id = ${orgId}`
    const running = await tx.named('customer_keys.running')<{ id: string; state: WorkspaceState }>`select id::text as id, state from workspaces where org_id = ${orgId} and desired_state = 'running' order by id`
    for (const { id, state } of running) {
      await setDesiredState(tx, id, 'stopped', REASON)
      await env.audit.record({ action: 'workspace.stopped', orgId, actor: WATCHER, target: { type: 'workspace', id }, outcome: 'success', details: { reason: REASON, from_state: state } }, tx)
      await reconcile(env, tx, id, at)
    }
    const ids = running.slice(0, 10_000).map(({ id }) => id)
    await tx.named('customer_keys.stopped')`update org_customer_keys set stopped = ${uuidArray(ids)}::uuid[] where org_id = ${orgId}`
    await env.notifier.notify(tx, {
      type: 'customer_key.locked', orgId, recipients: await orgOwners(tx, orgId), payload: { reason: trouble, since: since.toISOString(), lockedAt: at.toISOString() }, dedupeKey: `customer_key.locked:${orgId}:${at.getTime()}`,
    })
    await env.audit.record({ action: 'customer_key.locked', orgId, actor: WATCHER, target: { type: 'organization', id: orgId }, outcome: 'success', details: { reason: trouble, machines: running.length } }, tx)
    await tellAll(tx, true)
    return running.length
  }, { name: 'customer_keys.lock' })
  if (stopped === null) return false
  env.logger.warn('The own key of an organisation does not open its data any more, so nobody is let in', { event: 'customer_key_locked', org_id: orgId, reason: trouble, machines: stopped })
  return true
}

/** In a transaction of the caller, who saw the key work. Answers the machines that have to start again. */
export async function unlockIn(env: LockEnv, tx: OrgTx, actor: { type: 'system' | 'user'; id: string } = WATCHER): Promise<string[] | null> {
  await lockOrgLimits(tx)
  const [org] = await tx.named('customer_keys.unlock')<{ id: string }>`update organizations set key_locked_at = null where id = ${tx.orgId} and key_locked_at is not null returning id`
  if (!org) return null
  const [row] = await tx.named('customer_keys.stopped_ones')<{ stopped: string[] }>`
    with was as (select org_id, stopped::text[] as stopped from org_customer_keys where org_id = ${tx.orgId} for update)
    update org_customer_keys k set stopped = '{}' from was where k.org_id = was.org_id returning was.stopped`
  await env.audit.record({ action: 'customer_key.unlocked', orgId: tx.orgId, actor, target: { type: 'organization', id: tx.orgId }, outcome: 'success', details: { machines: row?.stopped.length ?? 0 } }, tx)
  await tellAll(tx, false)
  return row?.stopped ?? []
}

/** Starts again what ran when the key was taken away. Each for itself: one that has no place now stays stopped, and a person starts it. */
export async function startAgain(env: LockEnv, orgId: string, workspaceIds: readonly string[]): Promise<void> {
  const at = new Date(env.now())
  for (const id of workspaceIds) {
    try {
      await env.db.withOrg(orgId, async (tx) => {
        await lockWorkspace(tx, id)
        const ws = await getWorkspace(tx, id, { forUpdate: true })
        // somebody did something else with it meanwhile
        if (ws?.desiredState !== 'stopped' || ws.desiredReason !== REASON) return
        if (!(await env.runners.requestRunning(tx, ws, REASON))) return
        await env.audit.record({ action: 'workspace.started', orgId, actor: WATCHER, target: { type: 'workspace', id }, outcome: 'success', details: { reason: REASON, from_state: ws.state } }, tx)
        await reconcile(env, tx, id, at)
      }, { name: 'customer_keys.start_again' })
    } catch (err) {
      env.logger.warn('A machine that stopped when the key of its organisation was taken away could not be started again', { event: 'customer_key_start_failed', org_id: orgId, workspace_id: id, err })
    }
  }
}
