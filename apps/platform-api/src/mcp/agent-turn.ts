/**
 * AGT-2: what an Ask the agent turn may write through the Specs MCP server.
 *
 * With the kill switch `specs.agent_writes` on, a chat turn's token of the first-party client `nexgile-specs-agent`
 * carries `specs:write` and is bound to its turn (`issueInternalAgentToken`, stored with the token). A call with such a
 * token acts as the person who asked with source `agent` (actor.ts): its suggestions and comments carry the badge
 * **Spec agent** and the turn as their reference (`sourceRef.agentChatId`, `sourceRef.agentChatMessageId`). The tools
 * the client may call at all are on its allow-list (client-tools.ts); the person's role still decides each one.
 *
 * Before each write of a turn, `checkTurnWrite` refuses with `forbidden`:
 * - while `specs.agent_writes` is off for the organisation and person (a turn already running stops writing within the
 *   flag service's refresh, 10 seconds);
 * - once the turn's answer stopped streaming (it ended, was cancelled or the chat was deleted);
 * - anything outside the chat's own project (another project or organisation): the agent changes only the project the
 *   person asked in.
 */
import type { McpToolContext, McpToolDeps } from './tools/define.ts'
import { McpToolFailure } from './errors.ts'

/** The chat turn a token was issued for. */
export interface AgentTurnRef {
  orgId: string
  chatId: string
  messageId: string
}

/** `sourceRef` of a turn's actor (as SAG-09's applied proposals keep it). */
export const agentChatSourceRef = (turn: Pick<AgentTurnRef, 'chatId'>): string => `agent-chat:${turn.chatId}`

/** The idempotency owner of a call (idempotency.ts): a turn's `requestId`s are apart from every other turn's of the grant. */
export const turnCallerKey = (callerKey: string, turn: Pick<AgentTurnRef, 'messageId'> | null): string => (turn ? `${callerKey}:turn:${turn.messageId}` : callerKey)

/** The turn of the call: set only for a `nexgile-specs-agent` token bound to a turn (route.ts reads it). */
export function agentTurnOf(ctx: Pick<McpToolContext, 'agentTurn'>): AgentTurnRef | null {
  return ctx.agentTurn ?? null
}

/** Where a write of the turn lands: the organisation and the project of the document, item or proposal. */
export interface TurnWriteTarget {
  orgId: string
  projectId: string
}

/**
 * The checks before a write of a turn (nothing for any other caller): the kill switch, the answer still streaming, the
 * chat's project. Throws `forbidden` with a sentence the agent can pass on.
 */
export async function checkTurnWrite(deps: McpToolDeps, ctx: McpToolContext, target: TurnWriteTarget): Promise<void> {
  const turn = agentTurnOf(ctx)
  if (!turn) return
  if (!deps.app.flags.isEnabled('specs.agent_writes', { orgId: turn.orgId, userId: ctx.principal.userId })) {
    throw new McpToolFailure('forbidden', 'Changes by the agent are turned off for this organisation. Put the change in your answer for the person to make.')
  }
  if (target.orgId !== turn.orgId) throw new McpToolFailure('forbidden', 'You may change only the project of this chat.')
  const chat = await deps.app.db.withOrg(
    turn.orgId,
    async (tx) => {
      const rows = await tx.named('mcp.agent_turn.chat')<{ projectId: string; status: string }>`
        select c.project_id as "projectId", m.status
        from spec_agent_chat_messages m join spec_agent_chats c on c.id = m.chat_id and c.org_id = m.org_id
        where m.org_id = ${tx.orgId} and m.id = ${turn.messageId} and c.id = ${turn.chatId} and c.deleted_at is null`
      return rows[0] ?? null
    },
    { userId: ctx.principal.userId, name: 'mcp.agent_turn.chat' },
  )
  if (!chat || chat.status !== 'streaming') throw new McpToolFailure('forbidden', 'This answer has ended; nothing more can be changed from it.')
  if (chat.projectId !== target.projectId) throw new McpToolFailure('forbidden', 'You may change only the project of this chat.')
}
