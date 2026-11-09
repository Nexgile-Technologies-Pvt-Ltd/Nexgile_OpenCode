/**
 * mcp.json files and install links (#69, KR-110 / KR-116): open the user or workspace
 * mcp.json, preview the server an install link asks for, and add it after the user confirms.
 * The servers become workspace sources (see @nexgile/shared/mcp-config).
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import {
  addServerToMcpConfig,
  ensureMcpConfigFile,
  getMcpConfigPath,
  getUserMcpConfigPath,
  getWorkspaceMcpConfigPath,
  parseInstallLinkConfig,
  readMcpConfig,
  serializeServerEntry,
  syncMcpJsonSources,
  type McpConfigScope,
  type McpInstallPreview,
  type McpInstallResult,
} from '@nexgile/shared/mcp-config'
import { scanMcpServer } from '@nexgile/shared/security-scan'
import { loadSourceConfig, loadWorkspaceSources } from '@nexgile/shared/sources'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.mcpConfig.OPEN_FILE,
  RPC_CHANNELS.mcpConfig.PREVIEW_INSTALL,
  RPC_CHANNELS.mcpConfig.INSTALL,
] as const

function asScope(value: unknown): McpConfigScope {
  if (value === 'user' || value === 'workspace') return value
  throw new Error(`Unknown mcp.json scope: ${String(value)}`)
}

function requireWorkspace(workspaceId: unknown) {
  const workspace = typeof workspaceId === 'string' ? getWorkspaceByNameOrId(workspaceId) : null
  if (!workspace) throw new Error('Workspace not found')
  return workspace
}

const text = (value: unknown) => (typeof value === 'string' ? value : undefined)

export function registerMcpConfigHandlers(server: RpcServer, deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.mcpConfig.OPEN_FILE, async (_ctx, workspaceId: string, scope: McpConfigScope): Promise<string> => {
    const workspace = requireWorkspace(workspaceId)
    return ensureMcpConfigFile(getMcpConfigPath(asScope(scope), workspace.rootPath))
  })

  server.handle(RPC_CHANNELS.mcpConfig.PREVIEW_INSTALL, async (_ctx, workspaceId: string, name?: string, config?: string): Promise<McpInstallPreview> => {
    const workspace = requireWorkspace(workspaceId)
    const parsed = parseInstallLinkConfig(text(name), text(config))
    if (!parsed.ok) return { ok: false, error: parsed.error }
    const { server: mcpServer } = parsed
    const { entry } = mcpServer
    const userPath = getUserMcpConfigPath()
    const workspacePath = getWorkspaceMcpConfigPath(workspace.rootPath)
    const existsIn = ([['user', userPath], ['workspace', workspacePath]] as const)
      .filter(([, path]) => readMcpConfig(path).servers.some(s => s.name === mcpServer.name))
      .map(([scope]) => scope)
    const findings = scanMcpServer(mcpServer.name, entry, 'install link', workspace.rootPath)
      .map(f => ({ severity: f.severity, message: f.message, excerpt: f.excerpt }))
    return {
      ok: true,
      name: mcpServer.name,
      kind: entry.command ? 'local' : 'remote',
      ...(entry.command
        ? { command: entry.command, args: entry.args ?? [], envNames: Object.keys(entry.env ?? {}) }
        : { url: entry.url, transport: entry.type === 'sse' ? 'sse' as const : 'http' as const, headerNames: Object.keys(entry.headers ?? {}) }),
      json: JSON.stringify(serializeServerEntry(entry), null, 2),
      existsIn,
      findings,
      userPath,
      workspacePath,
    }
  })

  server.handle(RPC_CHANNELS.mcpConfig.INSTALL, async (_ctx, workspaceId: string, scope: McpConfigScope, name?: string, config?: string): Promise<McpInstallResult> => {
    const workspace = requireWorkspace(workspaceId)
    const target = asScope(scope)
    const parsed = parseInstallLinkConfig(text(name), text(config))
    if (!parsed.ok) return { ok: false, error: parsed.error }
    const path = getMcpConfigPath(target, workspace.rootPath)
    let replaced: boolean
    try {
      replaced = addServerToMcpConfig(path, parsed.server).replaced
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
    // Sync now rather than wait for the file watcher, so the source is there when the dialog closes.
    const result = syncMcpJsonSources(workspace.rootPath)
    deps.platform.logger?.info(`MCP_INSTALL: "${parsed.server.name}" → ${target} mcp.json (${replaced ? 'replaced' : 'added'})`)
    if (result.changed) {
      pushTyped(server, RPC_CHANNELS.sources.CHANGED, { to: 'workspace', workspaceId: workspace.id }, workspace.id, loadWorkspaceSources(workspace.rootPath))
    }
    const sourceSlug = loadWorkspaceSources(workspace.rootPath)
      .map(source => source.config.slug)
      .find(slug => loadSourceConfig(workspace.rootPath, slug)?.mcpJson?.name === parsed.server.name)
    return { ok: true, scope: target, path, replaced, ...(sourceSlug ? { sourceSlug } : {}) }
  })
}
