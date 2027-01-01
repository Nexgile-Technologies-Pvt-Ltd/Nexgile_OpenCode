/**
 * A message became a run (AUT-1): said by the answer of the call that handed it over (start.ts) or by the first event of the run (heard.ts),
 * whichever comes first. Written once: the audit row names the run and the person whose rights it has.
 */
import type { OrgTx } from '@nexgile/db'
import type { TaskCheckAnswer } from '@nexgile/platform-client'
import type { TaskStartsEnv } from './env.ts'

export const TASK_STARTS_SERVICE = 'task-starts'

export interface Run {
  threadId?: string | undefined
  projectId?: string | undefined
  sessionId?: string | undefined
}
/** An id as a workspace gives it: it goes into a column and an audit row, so never more than it may be. */
const id = (value: unknown): string | null => (typeof value === 'string' && value ? value.slice(0, 200) : null)

/** False: it was known already, or there is no such message. */
export async function runStarted(tx: OrgTx, env: Pick<TaskStartsEnv, 'audit' | 'metrics'>, workspaceId: string, messageId: string, run: Run, now: Date): Promise<boolean> {
  const [thread, project, session] = [id(run.threadId), id(run.projectId), id(run.sessionId)]
  const [m] = await tx.named('cowork.task_message_started')<{ taskId: string; number: number; receivedAt: Date; inNameOf: string | null; againOf: number | null; startId: string | null; event: string | null; check: TaskCheckAnswer | null }>`
    update cowork_task_messages set state = 'working', reason = null, detail = null, taken_at = ${now}, heard_at = ${now}, ended_at = null, thread_id = ${thread}, project_id = ${project}, session_id = ${session}
    where org_id = ${tx.orgId} and id = ${messageId} and workspace_id = ${workspaceId} and number is not null and taken_at is null
    returning task_id as "taskId", number, received_at as "receivedAt", in_name_of as "inNameOf", again_of as "againOf", start_id as "startId", event, check_answer as "check"`
  if (!m) return false
  env.metrics.taskStartSeconds.observe({}, Math.max(0, now.getTime() - new Date(m.receivedAt).getTime()) / 1000)
  env.metrics.taskMessages.inc({ outcome: 'started' })
  await env.audit.record(
    {
      action: 'workspace.task_started',
      orgId: tx.orgId,
      actor: { type: 'system', id: `platform:${TASK_STARTS_SERVICE}` },
      target: { type: 'workspace', id: workspaceId },
      outcome: 'success',
      details: { task_id: m.taskId, message_id: messageId, number: m.number, ...(m.inNameOf ? { for_user_id: m.inNameOf } : {}), ...(m.againOf === null ? {} : { again_of: m.againOf }), ...(m.startId ? { trigger_id: m.startId } : {}), ...(m.event ? { trigger: m.event } : {}), ...(m.check ? { check: m.check } : {}), ...(thread ? { thread_id: thread } : {}), ...(session ? { session_id: session } : {}) },
    },
    tx,
  )
  return true
}
