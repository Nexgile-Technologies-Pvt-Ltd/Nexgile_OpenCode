/**
 * "Test now" of a source's page (`sources:test`): the test the agent runs after it added a source (`source_test`),
 * without a chat. Its outcome is stored in the source, so an old failure (a host the organisation did not allow yet, a
 * server that was down) goes away once the source answers. It never switches a source on, and starts no server that a
 * chat would not start either.
 */
import { createClaudeContext } from '@nexgile/shared/agent/claude-context'
import { mcpServerNotAllowedMessage } from '@nexgile/shared/managed-settings/match'
import { getRuntimeManagedSettings } from '@nexgile/shared/managed-settings/runtime'
import { isProjectMcpApproved } from '@nexgile/shared/mcp-config/project-files'
import { isMcpServersEnabled, MCP_SERVERS_DISABLED_MESSAGE } from '@nexgile/shared/mcp-config/servers-enabled'
import type { SourceTestOutcome } from '@nexgile/shared/protocol'
import { loadSource, saveSourceConfig, type LoadedSource } from '@nexgile/shared/sources'
import { mcpSourceIdentity } from '@nexgile/shared/sources/managed-mcp'
import { networkProblemText, unreachableBehindProxy } from '@nexgile/shared/utils/network-refusal'
import { handleSourceTest } from '@nexgile/session-tools-core'

/** Why this source is not tested at all, or null. Nothing is stored then: it says nothing about the source. */
function refusal(source: LoadedSource): string | null {
  if (source.config.type !== 'mcp') return null
  if (!isMcpServersEnabled()) return MCP_SERVERS_DISABLED_MESSAGE
  if (source.config.projectMcp && !isProjectMcpApproved(source.config.projectMcp.projectRoot)) {
    return `The MCP servers of ${source.config.projectMcp.projectRoot} are waiting for your approval.`
  }
  return mcpServerNotAllowedMessage(getRuntimeManagedSettings(), mcpSourceIdentity(source))
}

export async function testSource(workspace: { id: string; rootPath: string }, slug: string): Promise<SourceTestOutcome> {
  const source = loadSource(workspace.rootPath, slug)
  if (!source) return { status: 'failed', error: 'This source no longer exists.' }
  const refused = refusal(source)
  if (refused) return { status: 'failed', error: refused }
  await handleSourceTest(createClaudeContext({
    sessionId: 'source-page',
    workspacePath: workspace.rootPath,
    workspaceId: workspace.id,
    onPlanSubmitted: () => {},
    onAuthRequest: () => {},
  }), { sourceSlug: slug, autoEnable: false })
  // What the test stored: read again, as the page will
  const tested = loadSource(workspace.rootPath, slug)?.config
  if (tested?.connectionStatus === 'connected') return { status: 'connected' }
  if (tested?.connectionStatus === 'needs_auth') return { status: 'needs_auth' }
  if (!tested?.connectionError) return { status: 'failed' }
  const url = tested.api?.baseUrl ?? tested.mcp?.url
  // Nobody at the source's address: the proxy's "502 Bad Gateway" reads as an answer of the source, here and on its page
  const unreachable = url && unreachableBehindProxy(tested.connectionError) ? networkProblemText(tested.connectionError, url) : null
  if (unreachable) saveSourceConfig(workspace.rootPath, { ...tested, connectionError: unreachable })
  return { status: 'failed', error: unreachable ?? tested.connectionError }
}

/** A server that a chat or Settings > MCP Servers reached answers now: a failure an earlier test stored is over. */
export function clearSourceFailure(workspaceRootPath: string, slug: string): void {
  const source = loadSource(workspaceRootPath, slug)
  if (source?.config.connectionStatus !== 'failed') return
  saveSourceConfig(workspaceRootPath, { ...source.config, connectionStatus: 'connected', connectionError: undefined, lastTestedAt: Date.now() })
}
