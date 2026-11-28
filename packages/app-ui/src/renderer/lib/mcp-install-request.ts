/**
 * nexgilecode://mcp/install links (#69): the deep-link listener hands the link's parameters to
 * the install dialog through this event (McpInstallHost listens). Nothing is installed until the
 * user confirms in the dialog.
 *
 * A link that launches the app can arrive before the host has mounted, so the latest request is
 * also kept until the host takes it.
 */

export const MCP_INSTALL_ACTION = 'install-mcp'
export const MCP_INSTALL_REQUEST_EVENT = 'nexgile:mcp-install-request'

export interface McpInstallRequest {
  name?: string
  config?: string
}

let pending: McpInstallRequest | null = null

export function requestMcpInstall(request: McpInstallRequest): void {
  pending = request
  window.dispatchEvent(new CustomEvent<McpInstallRequest>(MCP_INSTALL_REQUEST_EVENT, { detail: request }))
}

/** The request that arrived last and is not yet shown, cleared as it is taken. */
export function takePendingMcpInstall(): McpInstallRequest | null {
  const request = pending
  pending = null
  return request
}
