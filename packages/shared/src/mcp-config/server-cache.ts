/**
 * The tool list an MCP server gave the last time it ran (MCP-04), kept next to its source as
 * `sources/<slug>/mcp-cache.json`. The MCP Servers page counts tools and prompts from it while
 * the server is not running ("Tools cached; starts on first use"). The config watcher ignores
 * the file, and deleting the source deletes it.
 */

import { existsSync, readFileSync, rmSync } from '../utils/guarded-fs.ts'
import { join } from 'node:path'
import { getSourcePath } from '../sources/storage.ts'
import { atomicWriteFileSync } from '../utils/files.ts'

export const MCP_SERVER_CACHE_FILE = 'mcp-cache.json'

export interface CachedMcpTool {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

/** A resource (`uri`) or resource template (`uriTemplate`) the server listed (MCP-05). */
export interface CachedMcpResource {
  uri?: string
  uriTemplate?: string
  name?: string
  description?: string
  mimeType?: string
}

export interface McpServerCache {
  tools: CachedMcpTool[]
  /** Resource templates then resources, from the last time the Resources tab listed them. */
  resources?: CachedMcpResource[]
  /** First-page counts from the server's feature probe (absent when unknown). */
  promptCount?: number
  resourceCount?: number
  resourceTemplateCount?: number
  instructions?: string
  cachedAt: number
}

export function getMcpServerCachePath(workspaceRoot: string, slug: string): string {
  return join(getSourcePath(workspaceRoot, slug), MCP_SERVER_CACHE_FILE)
}

export function readMcpServerCache(workspaceRoot: string, slug: string): McpServerCache | null {
  const path = getMcpServerCachePath(workspaceRoot, slug)
  if (!existsSync(path)) return null
  try {
    const raw = JSON.parse(readFileSync(path, 'utf-8')) as Partial<McpServerCache>
    if (!Array.isArray(raw.tools)) return null
    return {
      tools: raw.tools.filter((t): t is CachedMcpTool => !!t && typeof t.name === 'string'),
      ...(typeof raw.promptCount === 'number' ? { promptCount: raw.promptCount } : {}),
      ...(typeof raw.resourceCount === 'number' ? { resourceCount: raw.resourceCount } : {}),
      ...(typeof raw.resourceTemplateCount === 'number' ? { resourceTemplateCount: raw.resourceTemplateCount } : {}),
      ...(typeof raw.instructions === 'string' ? { instructions: raw.instructions } : {}),
      ...(Array.isArray(raw.resources) ? { resources: raw.resources.filter((r): r is CachedMcpResource => !!r && (typeof r.uri === 'string' || typeof r.uriTemplate === 'string')) } : {}),
      cachedAt: typeof raw.cachedAt === 'number' ? raw.cachedAt : 0,
    }
  } catch {
    return null
  }
}

/** Merge `update` into the cache (tools replace, counts update). No-op when the source folder is gone. */
export function writeMcpServerCache(workspaceRoot: string, slug: string, update: Partial<McpServerCache>): McpServerCache | null {
  if (!existsSync(getSourcePath(workspaceRoot, slug))) return null
  const current = readMcpServerCache(workspaceRoot, slug)
  const next: McpServerCache = {
    ...(current ?? { tools: [] }),
    ...update,
    tools: (update.tools ?? current?.tools ?? []).map(t => ({
      name: t.name,
      ...(t.description ? { description: t.description } : {}),
      ...(t.inputSchema ? { inputSchema: t.inputSchema } : {}),
    })),
    cachedAt: update.cachedAt ?? Date.now(),
  }
  try {
    atomicWriteFileSync(getMcpServerCachePath(workspaceRoot, slug), `${JSON.stringify(next, null, 2)}\n`)
  } catch {
    return null
  }
  return next
}

export function clearMcpServerCache(workspaceRoot: string, slug: string): void {
  rmSync(getMcpServerCachePath(workspaceRoot, slug), { force: true })
}
