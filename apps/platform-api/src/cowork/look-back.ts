/**
 * WIS-6: what people decide about the proposals of a look back at a chat, for the audit log (docs/cloud/look-back.md). The proposals are in the workspace; the
 * runner tells of each act (`look_back.changed`) with the place and the chat, never with a word of the proposal.
 */
import type { z } from 'zod'
import type { LookBackChangedData } from '@nexgile/platform-client/internal'
import type { AuditSink } from '../audit/sink.ts'
import { registerRunnerEventSink } from '../modules/runners/event-sinks.ts'

export function registerLookBackSink(audit: Pick<AuditSink, 'record'>): () => void {
  return registerRunnerEventSink(['look_back.changed'], async (event, { tx, orgId, workspaceId, runnerInstanceId }) => {
    const { change, target, sessionId } = event.data as z.infer<typeof LookBackChangedData>
    await audit.record(
      {
        action: 'workspace.look_back_changed',
        orgId,
        actor: { type: 'runner', id: event.userId ?? null },
        target: { type: 'workspace', id: workspaceId },
        outcome: 'success',
        details: { runner_event_id: event.id, runner_instance_id: runnerInstanceId, change, target: target ?? null, session_id: sessionId ?? null },
      },
      tx,
    )
  })
}
