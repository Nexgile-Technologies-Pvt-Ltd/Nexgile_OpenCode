/** AUT-4: who has the messages of a task looked after that wait for the answer of its check. Its own file, because whoever takes messages needs it. */
import type { OrgTx } from '@nexgile/db'
import type { TaskStartsEnv } from '../task-starts/env.ts'
import type { TaskKey } from '../task-starts/store.ts'

export const CHECK_JOB = 'cowork.check_messages'

/**
 * Has the check asked now, in the transaction that wrote the messages, after all of its other rows. Not while a server is at it: that one looks again before it
 * lets go, and waits for this transaction then. Nor while its model does not answer: the next try has its job already.
 */
export async function planChecks(tx: OrgTx, env: Pick<TaskStartsEnv, 'queue'>, { workspaceId, taskId }: TaskKey, now: Date): Promise<void> {
  const [row] = await tx.named('cowork.task_check_wanted')<{ isFree: boolean }>`
    update cowork_task_checks set updated_at = ${now} where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId}
    returning (held_until is null or held_until <= ${now}) and (next_at is null or next_at <= ${now}) as "isFree"`
  if (row?.isFree) await env.queue.enqueue({ kind: CHECK_JOB, payload: { workspaceId, taskId }, runAt: now, maxAttempts: 5 }, tx)
}
