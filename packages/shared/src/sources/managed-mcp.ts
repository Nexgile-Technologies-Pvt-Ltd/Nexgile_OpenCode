/**
 * What an organization's MCP server allow-list (managed settings, issue #79)
 * is matched against for a source. Browser-safe: the Sources list uses it to
 * mark blocked sources, the server builder to skip them.
 */

import type { McpServerIdentity } from '../managed-settings/match.ts';
import type { FolderSourceConfig } from './types.ts';

export function mcpSourceIdentity(source: { config: Pick<FolderSourceConfig, 'slug' | 'name' | 'mcp'> }): McpServerIdentity {
  const { slug, name, mcp } = source.config;
  if (mcp?.transport === 'stdio') {
    return { slug, name, command: mcp.command, args: mcp.args ?? [] };
  }
  return { slug, name, url: mcp?.url };
}
