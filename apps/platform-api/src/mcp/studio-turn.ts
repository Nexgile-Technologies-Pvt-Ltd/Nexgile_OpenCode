/**
 * STU-3: what an answer of Studio's assistant may do through the Specs MCP server (studio/assistant/turns.ts starts it,
 * docs/agents/assistant.md).
 *
 * Its token is one of the first-party client `nexgile-specs-agent` for the person of the chat, bound to the chat and the answer as a
 * test agent turn's is to its execution (test-turn.ts). With it `tools/list` holds the assistant's own tools and `ask_questions`
 * (`SPECS_STUDIO_TOOLS`) and nothing else, and no other token lists or calls the five. Every call is for the one project of the
 * chat, and is refused once the answer has ended or while Studio is turned off.
 */
import type { StudioTurnRef } from '../studio/assistant/tools.ts'
import { McpToolFailure } from './errors.ts'
import type { McpToolContext, McpToolDeps } from './tools/define.ts'

export type { StudioTurnRef }

/** `sourceRef` of what an answer does. */
export const studioSourceRef = (turn: Pick<StudioTurnRef, 'chatId'>): string => `studio-chat:${turn.chatId}`

/** What the limits of an answer are keyed by. */
export const studioTurnKeyOf = (turn: Pick<StudioTurnRef, 'messageId'>): { messageId: string } => ({ messageId: `studio-${turn.messageId}` })

export function requireStudioTurn(deps: McpToolDeps, ctx: McpToolContext): StudioTurnRef {
  const turn = ctx.studioTurn
  if (!turn || turn.userId !== ctx.principal.userId) throw new McpToolFailure('forbidden', "This tool belongs to an answer of Studio's assistant.")
  if (!deps.app.flags.isEnabled('studio.enabled', { orgId: turn.orgId, userId: turn.userId })) throw new McpToolFailure('forbidden', 'Studio is turned off for this organisation. Stop here.')
  ctx.scope.orgId = turn.orgId
  return turn
}
