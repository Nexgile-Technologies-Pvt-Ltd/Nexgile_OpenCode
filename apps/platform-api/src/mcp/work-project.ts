/**
 * The project that an agent of Nexgile works in when it calls a tool: of the chat that it answers in, or of its job. Any other
 * caller works in none.
 *
 * SRC-8: in a project only what is shared with it is there, also for the agent that works there. The agent has the rights of its
 * person, who may read a source in another project too, so a tool that takes the id of a file, or lists those of the
 * organisation, asks this besides.
 */
import type { OrgTx } from '@nexgile/db'
import { mayOnKnowledgeFile } from '../knowledge/authz.ts'
import { filesNotSharedWith } from '../knowledge/shared/rule.ts'
import type { McpToolContext } from './tools/define.ts'

type Caller = Pick<McpToolContext, 'agentTurn' | 'agentJob'>

export async function workProjectOf(tx: OrgTx, ctx: Caller): Promise<string | null> {
  const { agentTurn: turn, agentJob: job } = ctx
  if ((turn ?? job)?.orgId !== tx.orgId) return null
  const [row] = turn
    ? await tx.named('mcp.work_project.chat')<{ projectId: string | null }>`select project_id as "projectId" from spec_agent_chats where org_id = ${tx.orgId} and id = ${turn.chatId}`
    : await tx.named('mcp.work_project.job')<{ projectId: string | null }>`select project_id as "projectId" from agent_jobs where org_id = ${tx.orgId} and id = ${job!.jobId}`
  return row?.projectId ?? null
}

/** Whether the call may read the knowledge file: its person may, and the file counts in the project that the agent works in. */
export async function mayReadKnowledgeFile(tx: OrgTx, ctx: Caller & Pick<McpToolContext, 'principal'>, fileId: string): Promise<boolean> {
  if (!(await mayOnKnowledgeFile(tx, ctx.principal.userId, fileId, 'knowledge.read'))) return false
  const projectId = await workProjectOf(tx, ctx)
  return projectId === null || !(await filesNotSharedWith(tx, projectId, [fileId])).has(fileId.toLowerCase())
}
