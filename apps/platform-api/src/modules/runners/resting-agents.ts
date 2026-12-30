/**
 * Room for one more runner. The workspaces of the project's agents (`specs_agent`) and of Studio's assistant count
 * toward the plan's `runners.running.max`, but they are left out of the list under Agents, so nobody can stop one that
 * rests. When a create or a start would pass the limit, the agent that rests longest is stopped in the same
 * transaction, as the idle stop would do later (reason `idle`); its next question starts it again. An agent rests when
 * nobody is connected to its runner, the runner says it is not busy, and nothing used it for `AGENT_REST_MINUTES`
 * (`ensureRunning` notes each use, so a question that only just arrived keeps it). People's workspaces are never
 * stopped for this.
 *
 * A runner gets the organisation's list of allowed hosts when it starts. A person stops and starts their own workspace
 * after a change; nobody can do that with an agent's. So an agent's workspace that has an old list is stopped as soon as
 * it rests for `AGENT_NETWORK_REST_MINUTES`: by the idle check, and by `renewAgentNetwork` before a test run opens an
 * address (testing/agent-run.ts), which could be the one that was just allowed.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import { AGENT_NETWORK_REST_MINUTES, idleVerdict, workspaceActivitySource, type WorkspaceActivitySource } from './idle.ts'
import type { RunnerQuota } from './quota.ts'
import { RECONCILE_JOB, RECONCILER_ACTOR } from './reconciler.ts'
import { getWorkspace, hasOldNetwork, lockWorkspace, setDesiredState } from './store.ts'

/** How long an agent's workspace has to be unused before another one may take its place. */
export const AGENT_REST_MINUTES = 2

export interface RestingAgentsDeps {
  now(): number
  auditSink: AuditSink
  queue: Pick<JobQueue, 'enqueue'>
  /** Tests; by default the registered one. */
  activity?: WorkspaceActivitySource
}

/** Asks the agent's workspace that rests longest to stop; false when none does. */
export async function stopRestingAgent(tx: OrgTx, deps: RestingAgentsDeps): Promise<boolean> {
  const now = new Date(deps.now())
  const source = deps.activity ?? workspaceActivitySource()
  const rows = await tx.named('runners.resting_agents')<{ id: string; last_active_at: Date | string | null; state_changed_at: Date | string; next_wake_at: Date | string | null }>`
    select id, last_active_at, state_changed_at, next_wake_at from workspaces
    where org_id = ${tx.orgId} and kind in ('specs_agent', 'studio_agent') and state = 'running' and desired_state = 'running'
      and greatest(last_active_at, state_changed_at) <= ${new Date(now.getTime() - AGENT_REST_MINUTES * 60_000)}
    order by greatest(last_active_at, state_changed_at), id
    limit 20
    for update skip locked`
  for (const row of rows) {
    const [openConnections, busy] = await Promise.all([source.openConnections(row.id, tx.orgId, tx), source.runnerBusy(row.id, tx.orgId, tx)])
    const verdict = idleVerdict({
      openConnections,
      busy,
      lastActiveAt: row.last_active_at === null ? null : new Date(row.last_active_at),
      runningSince: new Date(row.state_changed_at),
      idleStopMinutes: AGENT_REST_MINUTES,
      nextWakeAt: row.next_wake_at === null ? null : new Date(row.next_wake_at),
      now,
    })
    if (verdict !== 'idle') continue
    await askToStop(tx, deps, row.id, 'room')
    return true
  }
  return false
}

export async function askToStop(tx: OrgTx, deps: RestingAgentsDeps, workspaceId: string, why: 'room' | 'network'): Promise<void> {
  await setDesiredState(tx, workspaceId, 'stopped', 'idle')
  await deps.auditSink.record(
    { action: 'workspace.stopped', orgId: tx.orgId, actor: RECONCILER_ACTOR, target: { type: 'workspace', id: workspaceId }, outcome: 'success', details: { reason: 'idle', from_state: 'running' } },
    tx,
  )
  await deps.queue.enqueue({ kind: RECONCILE_JOB, payload: { workspace_id: workspaceId }, dedupeKey: `${RECONCILE_JOB}:${workspaceId}:${why}:${deps.now()}` }, tx)
}

/**
 * Asks an agent's workspace to stop when its runner has an old list of allowed hosts and rests; its next use starts it
 * with the list of now. `current`: that next use gets the list of now anyway. `in_use`: somebody's work goes on in it, or
 * it only just ended. `stopping`: it was asked to stop, and its runner still runs.
 */
export async function stopOldNetwork(tx: OrgTx, deps: RestingAgentsDeps, workspaceId: string): Promise<'current' | 'in_use' | 'stopping'> {
  if (!(await hasOldNetwork(tx, workspaceId))) return 'current'
  await lockWorkspace(tx, workspaceId)
  const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
  if (!ws || !['provisioning', 'starting', 'running'].includes(ws.state)) return 'current'
  if (ws.desiredState !== 'running') return 'stopping'
  if (ws.state !== 'running') return 'in_use'
  const source = deps.activity ?? workspaceActivitySource()
  const [openConnections, busy] = await Promise.all([source.openConnections(ws.id, tx.orgId, tx), source.runnerBusy(ws.id, tx.orgId, tx)])
  const verdict = idleVerdict({ openConnections, busy, lastActiveAt: ws.lastActiveAt, runningSince: ws.stateChangedAt, idleStopMinutes: AGENT_NETWORK_REST_MINUTES, nextWakeAt: ws.nextWakeAt, now: new Date(deps.now()) })
  if (verdict !== 'idle') return 'in_use'
  await askToStop(tx, deps, ws.id, 'network')
  return 'stopping'
}

/** `quota`, whose limit of running workspaces first takes the place of an agent that rests. */
export function makingRoom(quota: RunnerQuota, stopOne: (tx: OrgTx) => Promise<boolean>): RunnerQuota {
  const room = async (tx: OrgTx, except: string | null) => {
    if (!(await quota.mayRun(tx, except))) await stopOne(tx)
  }
  return {
    ...quota,
    async beforeCreate(tx, resourceClass, start = true) {
      if (!start) return quota.beforeCreate(tx, resourceClass, false)
      await room(tx, null)
      await quota.beforeCreate(tx, resourceClass)
    },
    async beforeRun(tx, ws) {
      await room(tx, ws.id)
      await quota.beforeRun(tx, ws)
    },
  }
}
