/**
 * Room for one more runner. The workspaces of the project's agents (`specs_agent`) and of Studio's assistant count
 * toward the plan's `runners.running.max`, but they are left out of the list under Agents, so nobody can stop one that
 * rests. When a create or a start would pass the limit, the agent that rests longest is stopped in the same
 * transaction, as the idle stop would do later (reason `idle`); its next question starts it again. An agent rests when
 * nobody is connected to its runner, the runner says it is not busy, and nothing used it for `AGENT_REST_MINUTES`
 * (`ensureRunning` notes each use, so a question that only just arrived keeps it). People's workspaces are never
 * stopped for this.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import { idleVerdict, workspaceActivitySource, type WorkspaceActivitySource } from './idle.ts'
import type { RunnerQuota } from './quota.ts'
import { RECONCILE_JOB, RECONCILER_ACTOR } from './reconciler.ts'
import { setDesiredState } from './store.ts'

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
    const [openConnections, busy] = await Promise.all([source.openConnections(row.id, tx.orgId), source.runnerBusy(row.id, tx.orgId)])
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
    await setDesiredState(tx, row.id, 'stopped', 'idle')
    await deps.auditSink.record(
      { action: 'workspace.stopped', orgId: tx.orgId, actor: RECONCILER_ACTOR, target: { type: 'workspace', id: row.id }, outcome: 'success', details: { reason: 'idle', from_state: 'running' } },
      tx,
    )
    await deps.queue.enqueue({ kind: RECONCILE_JOB, payload: { workspace_id: row.id }, dedupeKey: `${RECONCILE_JOB}:${row.id}:room:${now.getTime()}` }, tx)
    return true
  }
  return false
}

/** `quota`, whose limit of running workspaces first takes the place of an agent that rests. */
export function makingRoom(quota: RunnerQuota, stopOne: (tx: OrgTx) => Promise<boolean>): RunnerQuota {
  const room = async (tx: OrgTx, except: string | null) => {
    if (!(await quota.mayRun(tx, except))) await stopOne(tx)
  }
  return {
    ...quota,
    async beforeCreate(tx, resourceClass) {
      await room(tx, null)
      await quota.beforeCreate(tx, resourceClass)
    },
    async beforeRun(tx, ws) {
      await room(tx, ws.id)
      await quota.beforeRun(tx, ws)
    },
  }
}
