import type { McpToolWithPermission } from '../../../shared/types'
import type { ToolRow } from './ToolsDataTable'

/** What a tool's rule says of it, in the words of the tools table */
const ACCESS_OF_RULE = { allow: 'allowed', ask: 'requires-permission', deny: 'blocked' } as const

/**
 * Convert MCP tools to ToolRow[]. The rule that decides a tool comes first (the one Settings →
 * Permissions shows: Always allow, Always ask, Blocked); a tool without one is allowed when it only reads.
 */
export function buildToolsData(tools: McpToolWithPermission[], leftOut: readonly string[] = []): ToolRow[] {
  return tools.map((tool) => {
    const rule = tool.effectiveRule?.effect ?? tool.rule
    return {
      name: tool.name,
      description: tool.description || '',
      permission: rule ? ACCESS_OF_RULE[rule] : tool.allowed ? 'allowed' : 'requires-permission',
      ...(leftOut.includes(tool.name) ? { leftOut: true } : {}),
    }
  })
}
