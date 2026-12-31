/**
 * AUT-2: which run of a task did something in Specs. The workspace says from which start a run came with each call to our own MCP server
 * (`TASK_START_HEADER`), and what the call changes keeps it as `cowork-start:<id>` (`mcp/actor.ts`). So the guard against loops knows the task, and
 * how long the chain is that led there. The header can only stop a task from starting, so nobody gains by making one up; an id that this
 * organisation does not have says nothing.
 */
import type { OrgTx } from '@nexgile/db'
import type { TaskKey } from '../task-starts/store.ts'

const PREFIX = 'cowork-start:'
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** What an actor's `sourceRef` says of a run of a task; null for a header that is none. */
export const refOfStart = (startId: string | null | undefined): string | null => (startId && UUID.test(startId) ? `${PREFIX}${startId.toLowerCase()}` : null)
/** The start that a `sourceRef` names. */
export const startIn = (sourceRef: string | null | undefined): string | null => {
  const id = sourceRef?.startsWith(PREFIX) ? sourceRef.slice(PREFIX.length) : ''
  return UUID.test(id) ? id : null
}

/** The task that a start belongs to, and how many tasks and automations led to it. */
export async function taskOfStart(tx: OrgTx, startId: string): Promise<{ task: TaskKey; chainDepth: number } | null> {
  const [row] = await tx.named('cowork.task_of_start')<TaskKey & { chainDepth: number }>`
    select workspace_id as "workspaceId", task_id as "taskId", chain_depth as "chainDepth" from cowork_task_messages where org_id = ${tx.orgId} and id = ${startId}`
  return row ? { task: { workspaceId: row.workspaceId, taskId: row.taskId }, chainDepth: row.chainDepth } : null
}
