/**
 * AUT-7: what people do with the goal of a workstream, for the audit log (docs/cloud/workstream-goals.md). The goal itself and its values are in the
 * workspace; the runner tells of each act (`workstream_goal.changed`) with ids and numbers, never with a word that somebody typed.
 */
import type { z } from 'zod'
import type { WorkstreamGoalChangedData } from '@nexgile/platform-client/internal'
import type { AuditSink } from '../audit/sink.ts'
import { registerRunnerEventSink } from '../modules/runners/event-sinks.ts'

export function registerWorkstreamGoalSink(audit: Pick<AuditSink, 'record'>): () => void {
  return registerRunnerEventSink(['workstream_goal.changed'], async (event, { tx, orgId, workspaceId, runnerInstanceId }) => {
    const { projectId, goalId, change, measure, target, weeklyUsd } = event.data as z.infer<typeof WorkstreamGoalChangedData>
    await audit.record(
      {
        action: 'workspace.workstream_goal_changed',
        orgId,
        actor: { type: 'runner', id: event.userId ?? null },
        target: { type: 'workspace', id: workspaceId },
        outcome: 'success',
        details: { runner_event_id: event.id, runner_instance_id: runnerInstanceId, project_id: projectId, goal_id: goalId, change, measure, target, weekly_usd: weeklyUsd },
      },
      tx,
    )
  })
}
