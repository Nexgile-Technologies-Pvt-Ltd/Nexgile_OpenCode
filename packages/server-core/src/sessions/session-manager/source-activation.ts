/**
 * Turning a source on in a running session (#1184). An MCP server or an API is on when its server was built, and its tools
 * are there from the next turn. A folder has no server and no tools: the agent reads it with its own, so it is on at once.
 */
import type { LoadedSource } from '@nexgile/shared/sources'

const isFolder = (source: Pick<LoadedSource, 'config'> | undefined) => source?.config.type === 'local'

export function sourceIsOn(source: Pick<LoadedSource, 'config'>, built: { mcpServers: object; apiServers: object }): boolean {
  const { slug } = source.config
  return isFolder(source) || slug in built.mcpServers || slug in built.apiServers
}

export function toolsAvailable(source: Pick<LoadedSource, 'config'> | undefined): 'immediate' | 'next-turn' {
  return isFolder(source) ? 'immediate' : 'next-turn'
}
