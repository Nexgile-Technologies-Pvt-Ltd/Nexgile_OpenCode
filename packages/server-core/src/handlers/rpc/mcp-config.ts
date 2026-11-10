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
  getProjectMcpConfigPath,
  listProjectMcpSources,
  type ProjectMcpState,
} from '@nexgile/shared/mcp-config'
import type { ProjectMcpReview, ProjectMcpReviewServer } from '@nexgile/shared/mcp-config/types'
import { scanMcpServer } from '@nexgile/shared/security-scan'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import { loadSourceConfig, loadWorkspaceSources } from '@nexgile/shared/sources'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.mcpConfig.OPEN_FILE,
  RPC_CHANNELS.mcpConfig.PREVIEW_INSTALL,
  RPC_CHANNELS.mcpConfig.INSTALL,
  RPC_CHANNELS.mcpConfig.PROJECT_LIST,
  RPC_CHANNELS.mcpConfig.PROJECT_DECIDE,
] as const

/** A folder's state as the review dialog shows it: what each server runs or connects to, never secret values. */
export function toProjectMcpReview(state: ProjectMcpState, workspaceRootPath: string): ProjectMcpReview {
  const sources = listProjectMcpSources(workspaceRootPath)
  return {
    projectRoot: state.projectRoot,
    status: state.status,
    hash: state.hash,
    editablePath: getProjectMcpConfigPath(state.projectRoot),
    errors: state.files.flatMap(f => f.errors.map(e => `${f.path}: ${e}`)),
    servers: state.servers.map((s): ProjectMcpReviewServer => {
      const sourceSlug = sources.find(c => c.projectMcp!.name === s.name && c.projectMcp!.projectRoot === state.projectRoot)?.slug
      return {
        name: s.name,
        file: s.file,
        tool: s.tool,
        readOnly: s.readOnly,
        kind: s.entry.command ? 'local' : 'remote',
        ...(s.entry.command
          ? { command: s.entry.command, args: s.entry.args ?? [], envNames: Object.keys(s.entry.env ?? {}) }
          : { url: s.entry.url, transport: s.entry.type === 'sse' ? 'sse' as const : 'http' as const, headerNames: Object.keys(s.entry.headers ?? {}) }),
        ...(s.alwaysAllow?.length ? { alwaysAllow: s.alwaysAllow } : {}),
        ...(s.disabled ? { disabled: true } : {}),
        ...(sourceSlug ? { sourceSlug } : {}),
      }
    }),
  }
}

function asScope(value: unknown): McpConfigScope {
  if (value === 'user' || value === 'workspace') return value
  throw new Error(`Unknown mcp.json scope: ${String(value)}`)
}

/** The project folder a request means: the session's folder, else the workspace's default one. */
function projectRootFor(deps: HandlerDeps, workspaceRootPath: string, sessionId: unknown): string {
  const fromSession = typeof sessionId === 'string' && sessionId ? deps.sessionManager.getSessionProjectRoot(sessionId) : null
  return fromSession ?? resolveNexgileProjectRoot({ workspaceRootPath })
}

function requireWorkspace(workspaceId: unknown) {
  const workspace = typeof workspaceId === 'string' ? getWorkspaceByNameOrId(workspaceId) : null
  if (!workspace) throw new Error('Workspace not found')
  return workspace
}

const text = (value: unknown) => (typeof value === 'string' ? value : undefined)

export function registerMcpConfigHandlers(server: RpcServer, deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.mcpConfig.OPEN_FILE, async (_ctx, workspaceId: string, scope: McpConfigScope | 'project', sessionId?: string): Promise<string> => {
    const workspace = requireWorkspace(workspaceId)
    if (scope === 'project') {
      // Edit Project MCP (MCP-03): the folder's .nexgile/mcp.json. Its edits in the app keep the approval.
      const projectRoot = projectRootFor(deps, workspace.rootPath, sessionId)
      const path = ensureMcpConfigFile(getProjectMcpConfigPath(projectRoot))
      deps.sessionManager.watchProjectMcp(workspace.id, workspace.rootPath, projectRoot)
      return path
    }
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

  // Project MCP files (MCP-03): folders that declare servers, and Approve / Keep disabled.
  server.handle(RPC_CHANNELS.mcpConfig.PROJECT_LIST, async (_ctx, workspaceId: string): Promise<ProjectMcpReview[]> => {
    const workspace = requireWorkspace(workspaceId)
    return deps.sessionManager.listProjectMcpStates(workspace.id, workspace.rootPath).map(state => toProjectMcpReview(state, workspace.rootPath))
  })

  server.handle(RPC_CHANNELS.mcpConfig.PROJECT_DECIDE, async (_ctx, workspaceId: string, projectRoot: string, decision: 'approve' | 'disable'): Promise<ProjectMcpReview> => {
    const workspace = requireWorkspace(workspaceId)
    if (typeof projectRoot !== 'string' || !projectRoot) throw new Error('A project folder is required')
    if (decision !== 'approve' && decision !== 'disable') throw new Error(`Unknown decision: ${String(decision)}`)
    // Only folders the workspace already knows declare servers: a client cannot approve an arbitrary path.
    const known = deps.sessionManager.listProjectMcpStates(workspace.id, workspace.rootPath).find(s => s.projectRoot === projectRoot)
    if (!known) throw new Error('That folder declares no MCP servers')
    const state = await deps.sessionManager.decideProjectMcp(workspace.id, workspace.rootPath, projectRoot, decision)
    deps.platform.logger?.info(`MCP_PROJECT: ${decision} ${projectRoot}`)
    return toProjectMcpReview(state, workspace.rootPath)
  })
}
