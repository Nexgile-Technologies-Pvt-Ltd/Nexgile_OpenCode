/**
 * The names a mode's `allowedMcpServers` may give a source's MCP server (MCP-10), besides its
 * slug: its name in the mcp.json that declares it (`mcpJson.name`, `projectMcp.name`: the names
 * the Coding Agent's modes use, e.g. `playwright`) and its display name. A slug can differ from
 * the server's name (`My Server` → `my-server`, or `playwright-2` beside another `playwright`).
 */

import type { McpServerNamesLookup } from '../modes/tool-groups.ts';
import { loadSourceConfig } from './storage.ts';

/** The names of a source's server, read from its config.json (none when it has none). */
export function mcpServerNamesOf(workspaceRootPath: string, slug: string): string[] {
  const config = loadSourceConfig(workspaceRootPath, slug);
  if (!config) return [];
  return [config.name, config.mcpJson?.name, config.projectMcp?.name].filter((name): name is string => !!name?.trim());
}

/** A lookup for one pass (a turn's tool list): each source's config is read once. */
export function mcpServerNamesLookup(workspaceRootPath: string): McpServerNamesLookup {
  const cache = new Map<string, string[]>();
  return (slug) => {
    let names = cache.get(slug);
    if (!names) {
      names = mcpServerNamesOf(workspaceRootPath, slug);
      cache.set(slug, names);
    }
    return names;
  };
}
