/**
 * Sub-agents read their parent's memory but never change it (KR-106).
 *
 * Two kinds of sub-agent exist: a session spawned with spawn_session (a separate session,
 * marked `memoryReadOnly`, see SessionMemoryPolicy) and a Claude SDK Agent-tool worker,
 * which runs inside the parent session and shares its tools. The latter is recognised by
 * the `agent_id` the SDK puts on its PreToolUse hook input.
 */

import { MEMORY_WRITE_TOOLS } from '@nexgile/session-tools-core';

/** Strip the MCP prefix (mcp__session__name -> name). */
function bareToolName(toolName: string): string {
  const match = /^mcp__session__(.+)$/.exec(toolName);
  return match ? match[1]! : toolName;
}

/**
 * The reason to refuse `toolName` when a sub-agent (`agentId` set) calls it, or null when
 * the call may go ahead.
 */
export function memoryWriteBlockedForSubagent(toolName: string, agentId: string | undefined): string | null {
  if (!agentId) return null;
  if (!MEMORY_WRITE_TOOLS.has(bareToolName(toolName))) return null;
  return 'Sub-agents can read the parent session\'s memory (memory_read) but cannot change it. Report what should be remembered to the parent instead.';
}
