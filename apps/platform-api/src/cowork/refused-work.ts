/**
 * What the agents, the terminals and the schedules of a workspace were kept from (LST-3, docs/cloud/rule-sets.md "Who tried it"): the runner event
 * `work.refused` as the audit row `workspace.work_refused`. What the platform itself refuses at a door has rows of its own (`threads/refused.ts`, `authz`).
 */
import type { OrgTx } from '@nexgile/db'
import type { RunnerEventData } from '@nexgile/platform-client/internal'
import type { AuditSink } from '../audit/sink.ts'
import { registerRunnerEventSink } from '../modules/runners/event-sinks.ts'

const ownerOf = async (tx: OrgTx, workspaceId: string): Promise<string | null> => {
  const [workspace] = await tx.named('cowork.refused_work_owner')<{ owner: string | null }>`select owner_user_id as owner from workspaces where id = ${workspaceId} and org_id = ${tx.orgId}`
  return workspace?.owner ?? null
}

export function registerRefusedWorkSink({ auditSink }: { auditSink: AuditSink }): () => void {
  return registerRunnerEventSink(['work.refused'], async (event, { orgId, workspaceId, runnerInstanceId, left, tx }) => {
    const data = event.data as RunnerEventData<'work.refused'>
    // a task that begins by itself works for whoever the workspace belongs to. Closed out of it themselves, they are in no list that the runner has, so it names nobody.
    const beginsByItself = data.by === 'right' && data.what === 'threads' && !data.typed && !event.sessionId
    await auditSink.record({
      action: 'workspace.work_refused',
      orgId,
      actor: { type: 'runner', id: event.userId ?? left ?? (beginsByItself ? await ownerOf(tx, workspaceId) : null) },
      target: { type: 'workspace', id: workspaceId },
      outcome: 'denied',
      details: {
        runner_event_id: event.id,
        runner_instance_id: runnerInstanceId,
        ...data,
        ...(event.sessionId && { session_id: event.sessionId }),
      },
    }, tx)
  })
}
