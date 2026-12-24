import type { McpApprovedEnvVarSettings } from '../../shared/types'

/** Fired on window after the approved list for MCP config variables changed, so open pages refresh their warnings. */
export const MCP_APPROVED_ENV_VARS_CHANGED = 'nexgile:mcp-approved-env-vars-changed'

export function notifyMcpApprovedEnvVarsChanged(settings: McpApprovedEnvVarSettings): void {
  window.dispatchEvent(new CustomEvent(MCP_APPROVED_ENV_VARS_CHANGED, { detail: settings }))
}
