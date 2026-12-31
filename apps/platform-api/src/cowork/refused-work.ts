/**
 * What the agents, the terminals and the schedules of a workspace were kept from (LST-3, docs/cloud/rule-sets.md "Who tried it"): the runner event
 * `work.refused` as the audit row `workspace.work_refused`. What the platform itself refuses at a door has rows of its own (`threads/refused.ts`, `authz`).
 */
import type { RunnerEventData } from '@nexgile/platform-client/internal'
import type { AuditSink } from '../audit/sink.ts'
import { registerRunnerEventSink } from '../modules/runners/event-sinks.ts'

export function registerRefusedWorkSink({ auditSink }: { auditSink: AuditSink }): () => void {
  return registerRunnerEventSink(['work.refused'], async (event, { orgId, workspaceId, runnerInstanceId, tx }) => {
    await auditSink.record({
      action: 'workspace.work_refused',
      orgId,
      actor: { type: 'runner', id: event.userId ?? null },
      target: { type: 'workspace', id: workspaceId },
      outcome: 'denied',
      details: {
        runner_event_id: event.id,
        runner_instance_id: runnerInstanceId,
        ...(event.data as RunnerEventData<'work.refused'>),
        ...(event.sessionId && { session_id: event.sessionId }),
      },
    }, tx)
  })
}
