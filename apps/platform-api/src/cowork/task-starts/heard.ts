/**
 * How the runs stand (AUT-1): the runner event `task_start.changed`. The message is found by the id that the workspace got with it, in the
 * workspace that the credential names, so one workspace cannot say anything about another's. When the runs of a task continue one thread, the
 * thread stands for the messages before it too: they take its state, and what the thread has spent since goes to the newest.
 *
 * An event can come before the answer of the call that started the run, and long after a call whose answer was lost: both times it says that
 * the run is there, so the message is not handed over again.
 */
import type { OrgTx } from '@nexgile/db'
import type { TaskStartChangedData } from '@nexgile/platform-client/internal'
import type { z } from 'zod'
import { registerRunnerEventSink } from '../../modules/runners/event-sinks.ts'
import type { TaskStartsEnv } from './env.ts'
import { runStarted } from './started.ts'
import { isOver } from './states.ts'
import { dropOldContents } from './store.ts'

export type TaskRunHeard = z.infer<typeof TaskStartChangedData>

/** False: no such message, or it is over the thirty days. */
export async function heardOfRun(tx: OrgTx, env: Pick<TaskStartsEnv, 'audit' | 'metrics'>, workspaceId: string, run: TaskRunHeard, now: Date): Promise<boolean> {
  // the messages before it in the same thread end with it: taken in the one order in which everybody takes them (`lockMessages`)
  if (run.threadId) {
    await tx.named('cowork.task_run_lock')`
      select 1 from cowork_task_messages where org_id = ${tx.orgId} and (id = ${run.startId} or (workspace_id = ${workspaceId} and task_id = ${run.taskId} and thread_id = ${run.threadId} and taken_at is not null and ended_at is null))
      order by id for update`
  }
  await runStarted(tx, env, workspaceId, run.startId, run, now)
  const over = isOver(run.state) ? now : null
  const thread = run.threadId ?? null
  const [message] = await tx.named('cowork.task_run_heard')<{ taskId: string; number: number }>`
    update cowork_task_messages m set state = ${run.state}, reason = null, detail = null, nothing_new = ${run.nothingNew === true}, heard_at = ${now},
      ended_at = case when ${over}::timestamptz is null then null else coalesce(ended_at, ${over}) end,
      thread_id = coalesce(${thread}::text, thread_id), project_id = coalesce(${run.projectId ?? null}::text, project_id), session_id = coalesce(${run.sessionId ?? null}::text, session_id),
      spent_usd = least(999999, greatest(0, ${run.spentUsd}::numeric - coalesce((
        select sum(o.spent_usd) from cowork_task_messages o where ${thread}::text is not null and o.org_id = m.org_id and o.workspace_id = m.workspace_id and o.thread_id = ${thread} and o.id <> m.id), 0)))
    where m.org_id = ${tx.orgId} and m.id = ${run.startId} and m.workspace_id = ${workspaceId} and m.task_id = ${run.taskId} and m.number is not null
    returning m.task_id as "taskId", m.number`
  if (!message) return false
  if (thread !== null) {
    await tx.named('cowork.task_runs_before')`
      update cowork_task_messages set state = ${run.state}, nothing_new = ${run.nothingNew === true}, heard_at = ${now}, ended_at = ${over}
      where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${message.taskId} and thread_id = ${thread} and number < ${message.number} and taken_at is not null and ended_at is null`
  }
  if (over) await dropOldContents(tx, workspaceId, [message.taskId])
  return true
}

export function registerTaskStartSink(envOf: () => Pick<TaskStartsEnv, 'audit' | 'metrics' | 'now'>): () => void {
  return registerRunnerEventSink(['task_start.changed'], async (event, ctx) => {
    const env = envOf()
    await heardOfRun(ctx.tx, env, ctx.workspaceId, event.data as unknown as TaskRunHeard, new Date(env.now()))
  })
}
