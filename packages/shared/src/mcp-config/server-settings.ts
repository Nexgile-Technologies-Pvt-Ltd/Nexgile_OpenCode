/**
 * Reads a source's MCP-05 settings (`mcpSettings` in `sources/<slug>/config.json`) for the MCP
 * pool: which tools stay out of the prompt, the Network Timeout, and whether its tools are always declared. Read on every tool listing and
 * call, so the file is parsed again only when it changed. No sources imports (the pool uses it).
 */

import { readFileSync, statSync } from '../utils/guarded-fs.ts'
import { join } from 'node:path'
import type { McpServerSettings } from '../sources/types.ts'

const cache = new Map<string, { mtimeMs: number; size: number; settings: McpServerSettings | null }>()

export function readMcpServerSettings(workspaceRootPath: string, slug: string): McpServerSettings | null {
  const path = join(workspaceRootPath, 'sources', slug, 'config.json')
  let stat: { mtimeMs: number; size: number }
  try {
    stat = statSync(path)
  } catch {
    cache.delete(path)
    return null
  }
  const hit = cache.get(path)
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.settings
  let settings: McpServerSettings | null = null
  try {
    const raw = JSON.parse(readFileSync(path, 'utf-8')) as { mcpSettings?: McpServerSettings }
    const value = raw.mcpSettings
    if (value && typeof value === 'object') {
      settings = {
        ...(Array.isArray(value.disabledTools) ? { disabledTools: value.disabledTools.filter((t): t is string => typeof t === 'string') } : {}),
        ...(typeof value.timeoutSeconds === 'number' && value.timeoutSeconds > 0 ? { timeoutSeconds: value.timeoutSeconds } : {}),
        ...(value.alwaysLoad === true ? { alwaysLoad: true } : {}),
      }
    }
  } catch {
    // A config being written or broken: no settings until it reads again
  }
  cache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, settings })
  return settings
}

/** Forget what was read (a write within the same mtime tick). */
export function resetMcpServerSettingsCache(): void {
  cache.clear()
}
