/**
 * The MCP Servers page (MCP-04): list the workspace's MCP servers with their status, Start /
 * Retry, the row switch, Delete, Refresh MCP Servers and Enable MCP Servers. The state lives in
 * McpServersService (server-core/sources/mcp-servers.ts), which watches every session's pool.
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId, getWorkspaces } from '@nexgile/shared/config'
import type { McpServerActionResult, McpServerDetail, McpServersView } from '@nexgile/shared/mcp-config/servers'
import { isMcpToolSearchMode, type McpToolSettings } from '@nexgile/shared/mcp-config/tool-settings'
import { loadWorkspaceSources } from '@nexgile/shared/sources'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { McpServersService } from '../../sources/mcp-servers'
import { projectRootFor } from './mcp-config'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.mcpConfig.SERVERS_LIST,
  RPC_CHANNELS.mcpConfig.SERVERS_SET_ENABLED,
  RPC_CHANNELS.mcpConfig.SERVERS_SET_TOOL_SETTINGS,
  RPC_CHANNELS.mcpConfig.SERVERS_REFRESH,
  RPC_CHANNELS.mcpConfig.SERVER_START,
  RPC_CHANNELS.mcpConfig.SERVER_SET_ENABLED,
  RPC_CHANNELS.mcpConfig.SERVER_DELETE,
  RPC_CHANNELS.mcpConfig.SERVER_DETAIL,
  RPC_CHANNELS.mcpConfig.SERVER_SET_TOOL_ENABLED,
  RPC_CHANNELS.mcpConfig.SERVER_SET_TOOL_ALWAYS_ALLOW,
  RPC_CHANNELS.mcpConfig.SERVER_SET_TIMEOUT,
] as const

let service: McpServersService | null = null

/** The process's MCP servers service (created by the handlers; null before). */
export function getMcpServersService(): McpServersService | null {
  return service
}

function requireWorkspace(workspaceId: unknown) {
  const workspace = typeof workspaceId === 'string' ? getWorkspaceByNameOrId(workspaceId) : null
  if (!workspace) throw new Error('Workspace not found')
  return workspace
}

function requireTool(tool: unknown): string {
  if (typeof tool !== 'string' || !tool || tool.length > 256 || /[\s*?]/.test(tool)) throw new Error('Invalid tool')
  return tool
}

function requireSlug(slug: unknown): string {
  if (typeof slug !== 'string' || !/^[\w.-]+$/.test(slug)) throw new Error('Invalid server')
  return slug
}

export function registerMcpServersHandlers(server: RpcServer, deps: HandlerDeps): void {
  const log = deps.platform.logger
  // Pushes are coalesced: a refresh starts many servers, each reporting several state changes.
  const pending = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | null = null
  const flush = () => {
    timer = null
    for (const root of pending) {
      const workspace = getWorkspaces().find(w => w.rootPath === root)
      if (workspace) pushTyped(server, RPC_CHANNELS.mcpConfig.SERVERS_CHANGED, { to: 'workspace', workspaceId: workspace.id }, workspace.id)
    }
    pending.clear()
  }
  const reloadSessions = async (workspaceRootPath: string | null) => {
    const roots = workspaceRootPath ? [workspaceRootPath] : getWorkspaces().map(w => w.rootPath)
    for (const root of roots) {
      await deps.sessionManager.reloadSourcesForWorkspace(root).catch(error => log.warn(`Could not reload sources of ${root}: ${error instanceof Error ? error.message : String(error)}`))
      const workspace = getWorkspaces().find(w => w.rootPath === root)
      if (workspace) pushTyped(server, RPC_CHANNELS.sources.CHANGED, { to: 'workspace', workspaceId: workspace.id }, workspace.id, loadWorkspaceSources(root))
    }
  }

  void service?.dispose()
  service = new McpServersService({
    log,
    onChanged: (root) => {
      pending.add(root)
      if (!timer) timer = setTimeout(flush, 100)
    },
    reloadSessions,
  })
  service.install()
  const svc = service

  server.handle(RPC_CHANNELS.mcpConfig.SERVERS_LIST, async (_ctx, workspaceId: string, sessionId?: string): Promise<McpServersView> => {
    const workspace = requireWorkspace(workspaceId)
    return svc.list(workspace.rootPath, projectRootFor(deps, workspace.rootPath, sessionId))
  })

  server.handle(RPC_CHANNELS.mcpConfig.SERVERS_SET_ENABLED, async (_ctx, _workspaceId: string, enabled: boolean): Promise<void> => {
    if (typeof enabled !== 'boolean') throw new Error('enabled must be true or false')
    log.info(`Enable MCP Servers: ${enabled ? 'on' : 'off'}`)
    await svc.setMcpEnabled(enabled)
  })

  server.handle(RPC_CHANNELS.mcpConfig.SERVERS_SET_TOOL_SETTINGS, async (_ctx, _workspaceId: string, patch: unknown): Promise<McpToolSettings> => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Invalid MCP tool settings')
    const { toolSearch, toolScripting, serverCreation } = patch as Record<string, unknown>
    if (toolSearch !== undefined && !isMcpToolSearchMode(toolSearch)) throw new Error('toolSearch must be auto, on or off')
    if (toolScripting !== undefined && typeof toolScripting !== 'boolean') throw new Error('toolScripting must be true or false')
    if (serverCreation !== undefined && typeof serverCreation !== 'boolean') throw new Error('serverCreation must be true or false')
    const next = svc.setToolSettings({
      ...(toolSearch !== undefined ? { toolSearch } : {}),
      ...(toolScripting !== undefined ? { toolScripting } : {}),
      ...(serverCreation !== undefined ? { serverCreation } : {}),
    })
    log.info(`MCP tool settings: load tools when needed ${next.toolSearch}, call as code ${next.toolScripting ? 'on' : 'off'}, server creation ${next.serverCreation ? 'on' : 'off'}`)
    return next
  })

  server.handle(RPC_CHANNELS.mcpConfig.SERVERS_REFRESH, async (_ctx, workspaceId: string, sessionId?: string): Promise<void> => {
    const workspace = requireWorkspace(workspaceId)
    const projectRoot = projectRootFor(deps, workspace.rootPath, sessionId)
    deps.sessionManager.watchProjectMcp(workspace.id, workspace.rootPath, projectRoot)
    await svc.refresh(workspace.rootPath, projectRoot)
  })

  server.handle(RPC_CHANNELS.mcpConfig.SERVER_START, async (_ctx, workspaceId: string, slug: string): Promise<McpServerActionResult> => {
    const workspace = requireWorkspace(workspaceId)
    return svc.startForRow(workspace.rootPath, requireSlug(slug))
  })

  server.handle(RPC_CHANNELS.mcpConfig.SERVER_SET_ENABLED, async (_ctx, workspaceId: string, slug: string, enabled: boolean): Promise<McpServerActionResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (typeof enabled !== 'boolean') return { ok: false, error: 'enabled must be true or false' }
    const result = await svc.setServerEnabled(workspace.rootPath, requireSlug(slug), enabled)
    log.info(`MCP server ${slug}: ${enabled ? 'on' : 'off'}${result.ok ? '' : ` failed: ${result.error}`}`)
    return result
  })

  server.handle(RPC_CHANNELS.mcpConfig.SERVER_DELETE, async (_ctx, workspaceId: string, slug: string): Promise<McpServerActionResult> => {
    const workspace = requireWorkspace(workspaceId)
    const result = await svc.deleteServer(workspace.rootPath, requireSlug(slug))
    log.info(`MCP server ${slug} deleted${result.ok ? '' : ` failed: ${result.error}`}`)
    if (result.ok) pushTyped(server, RPC_CHANNELS.sources.CHANGED, { to: 'workspace', workspaceId: workspace.id }, workspace.id, loadWorkspaceSources(workspace.rootPath))
    return result
  })

  server.handle(RPC_CHANNELS.mcpConfig.SERVER_DETAIL, async (_ctx, workspaceId: string, slug: string): Promise<McpServerDetail> => {
    const workspace = requireWorkspace(workspaceId)
    return svc.detail(workspace.rootPath, requireSlug(slug))
  })

  server.handle(RPC_CHANNELS.mcpConfig.SERVER_SET_TOOL_ENABLED, async (_ctx, workspaceId: string, slug: string, tool: string, enabled: boolean): Promise<McpServerActionResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (typeof enabled !== 'boolean') return { ok: false, error: 'enabled must be true or false' }
    const result = await svc.setToolEnabled(workspace.rootPath, requireSlug(slug), requireTool(tool), enabled)
    log.info(`MCP tool ${slug}/${tool}: ${enabled ? 'in' : 'left out of'} the prompt${result.ok ? '' : ` failed: ${result.error}`}`)
    return result
  })

  server.handle(RPC_CHANNELS.mcpConfig.SERVER_SET_TOOL_ALWAYS_ALLOW, async (_ctx, workspaceId: string, slug: string, tool: string, allow: boolean): Promise<McpServerActionResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (typeof allow !== 'boolean') return { ok: false, error: 'allow must be true or false' }
    const result = await svc.setToolAlwaysAllow(workspace.rootPath, requireSlug(slug), requireTool(tool), allow)
    log.info(`MCP tool ${slug}/${tool}: always allow ${allow ? 'on' : 'off'}${result.ok ? '' : ` failed: ${result.error}`}`)
    return result
  })

  server.handle(RPC_CHANNELS.mcpConfig.SERVER_SET_TIMEOUT, async (_ctx, workspaceId: string, slug: string, seconds: number): Promise<McpServerActionResult> => {
    const workspace = requireWorkspace(workspaceId)
    if (typeof seconds !== 'number') return { ok: false, error: 'seconds must be a number' }
    const result = await svc.setTimeoutSeconds(workspace.rootPath, requireSlug(slug), seconds)
    log.info(`MCP server ${slug}: network timeout ${seconds} s${result.ok ? '' : ` failed: ${result.error}`}`)
    return result
  })
}
