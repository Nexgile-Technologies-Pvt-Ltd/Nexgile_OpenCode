/**
 * Enable MCP Servers (MCP-04): the app-wide switch of the MCP Servers page.
 *
 * Stored as `mcpEnabled` in config.json (default on). Off leaves every MCP server
 * (sources of type `mcp`) out of both backends: `isSourceUsable` refuses them, sessions
 * drop them from their source list and pool, and the pool's call guard refuses a call
 * made anyway. API sources and the app's own session tools are not MCP servers and stay.
 *
 * Read on hot paths (every source check), so the value is cached until config.json's
 * modification time changes. The setter lives in config/storage/preferences.ts
 * (`setMcpServersEnabled`), so this module does not import the config store.
 */

import { readFileSync, statSync } from '../utils/guarded-fs.ts'
import { join } from 'node:path'
import { resolveConfigDir } from '../config/paths.ts'

let cache: { path: string; mtimeMs: number; size: number; enabled: boolean } | null = null

/** Whether MCP servers may run (config.json `mcpEnabled`, default true). */
export function isMcpServersEnabled(configDir: string = resolveConfigDir()): boolean {
  const path = join(configDir, 'config.json')
  let stat: { mtimeMs: number; size: number }
  try {
    stat = statSync(path)
  } catch {
    return true
  }
  if (cache && cache.path === path && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) return cache.enabled
  let enabled = true
  try {
    const raw = JSON.parse(readFileSync(path, 'utf-8')) as { mcpEnabled?: unknown }
    enabled = raw.mcpEnabled !== false
  } catch {
    // A config.json being written or broken keeps MCP on (the default)
  }
  cache = { path, mtimeMs: stat.mtimeMs, size: stat.size, enabled }
  return enabled
}

/** Forget the cached value (after this process wrote config.json within the same mtime tick). */
export function resetMcpServersEnabledCache(): void {
  cache = null
}

/** The message a refused MCP call or start gets while the switch is off. */
export const MCP_SERVERS_DISABLED_MESSAGE = 'MCP servers are turned off (Settings → MCP Servers → Enable MCP Servers).'
