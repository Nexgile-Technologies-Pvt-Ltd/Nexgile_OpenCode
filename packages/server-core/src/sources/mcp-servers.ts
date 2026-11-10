/**
 * The MCP Servers page's server side (MCP-04).
 *
 * Every MCP server is a workspace source of type `mcp`. Sessions run the servers they use in
 * their own MCP pools; this service watches all pools (the pool observer) to know which
 * servers run, what they listed (cached to `sources/<slug>/mcp-cache.json`) and how they last
 * failed. Start and Retry run a server in the page's own pool, one per workspace, which keeps
 * it running until it is switched off, deleted, refreshed or MCP is turned off.
 *
 * Rows: status, tool and prompt counts, the declaring file. Actions: Start / Retry, the switch
 * (source `enabled`, plus clearing `"disabled": true` in an editable file when switched on),
 * Delete (from the file that declares it, as a marketplace uninstall when it was installed from
 * the marketplace), Refresh and the app-wide Enable MCP Servers switch.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  McpClientPool,
  setMcpPoolObserver,
  type McpPoolObserver,
} from '@nexgile/shared/mcp'
import {
  getUserMcpConfigPath,
  getWorkspaceMcpConfigPath,
  removeServerFromMcpConfig,
  setServerDisabledInMcpConfig,
  syncMcpJsonSources,
  isSourceForProject,
} from '@nexgile/shared/mcp-config'
import {
  carryProjectMcpApproval,
  getProjectMcpConfigPath,
  isProjectMcpApproved,
  readProjectMcpState,
} from '@nexgile/shared/mcp-config/project-files'
import { readMarketplaceInstalls, uninstallMarketplaceServer } from '@nexgile/shared/mcp-config/marketplace'
import { isMcpServersEnabled, MCP_SERVERS_DISABLED_MESSAGE } from '@nexgile/shared/mcp-config/servers-enabled'
import { readMcpServerCache, writeMcpServerCache } from '@nexgile/shared/mcp-config/server-cache'
import type { McpServerActionResult, McpServerOrigin, McpServerRow, McpServerStatus, McpServersView } from '@nexgile/shared/mcp-config/servers'
import { setMcpServersEnabled } from '@nexgile/shared/config/storage'
import { getCredentialManager } from '@nexgile/shared/credentials'
import {
  deleteSource,
  loadSource,
  loadWorkspaceSources,
  saveSourceConfig,
  type LoadedSource,
} from '@nexgile/shared/sources'
import { CONSOLE_LOGGER, createScopedLogger, type Logger } from '@nexgile/server-core/runtime'
import { buildServersFromSources } from './build-servers'

export interface McpServersServiceOptions {
  log?: Logger
  /** A server of this workspace changed state (push to the page). */
  onChanged?: (workspaceRootPath: string) => void
  /** Sessions must pick up a changed source list (the switch, Delete, Enable MCP Servers). */
  reloadSessions?: (workspaceRootPath: string | null) => Promise<void>
}

const key = (root: string, slug: string) => `${root}\u0000${slug}`

/** The error a server needing sign-in reports before it even connects (read by MCP-06 as a 401). */
export const MCP_AUTH_REQUIRED_ERROR = 'HTTP 401 Unauthorized: authentication required. Sign in to use this server.'

function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' || process.platform === 'darwin' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function originOf(source: LoadedSource): { origin: McpServerOrigin; detail?: string; tool?: string; readOnly: boolean; deletable: boolean } {
  const config = source.config
  if (config.mcpJson) {
    const workspace = config.mcpJson.scope === 'workspace'
    return {
      origin: workspace ? 'workspace' : 'user',
      detail: workspace ? getWorkspaceMcpConfigPath(source.workspaceRootPath) : getUserMcpConfigPath(),
      readOnly: false,
      deletable: true,
    }
  }
  if (config.projectMcp) {
    return {
      origin: 'project',
      detail: config.projectMcp.file,
      tool: config.projectMcp.tool,
      readOnly: config.projectMcp.readOnly,
      deletable: !config.projectMcp.readOnly,
    }
  }
  if (config.plugin) return { origin: 'plugin', detail: config.plugin, readOnly: true, deletable: false }
  if (config.claudeCode) return { origin: 'claude-code', detail: config.claudeCode, readOnly: true, deletable: false }
  return { origin: 'source', readOnly: false, deletable: true }
}

/** The mcp.json a server is written in, when the app may edit that file. */
function editableFileOf(source: LoadedSource): { path: string; name: string; projectRoot?: string } | null {
  const config = source.config
  if (config.mcpJson) {
    const path = config.mcpJson.scope === 'workspace' ? getWorkspaceMcpConfigPath(source.workspaceRootPath) : getUserMcpConfigPath()
    return { path, name: config.mcpJson.name }
  }
  if (config.projectMcp && !config.projectMcp.readOnly) {
    return {
      path: join(config.projectMcp.projectRoot, ...config.projectMcp.file.split('/')),
      name: config.projectMcp.name,
      projectRoot: config.projectMcp.projectRoot,
    }
  }
  return null
}

export class McpServersService {
  private readonly log: Logger
  private readonly onChanged: (workspaceRootPath: string) => void
  private readonly reloadSessions: (workspaceRootPath: string | null) => Promise<void>
  /** Session pools running each server. */
  private readonly running = new Map<string, Set<McpClientPool>>()
  private readonly errors = new Map<string, string>()
  private readonly starting = new Set<string>()
  /** The page's own pool per workspace (Start / Retry). */
  private readonly ownPools = new Map<string, McpClientPool>()
  private previousObserver: McpPoolObserver | null = null
  private installed = false

  constructor(options: McpServersServiceOptions = {}) {
    this.log = options.log ?? createScopedLogger(CONSOLE_LOGGER, 'mcp-servers')
    this.onChanged = options.onChanged ?? (() => {})
    this.reloadSessions = options.reloadSessions ?? (async () => {})
  }

  /** Start watching every MCP pool of this process. */
  install(): void {
    if (this.installed) return
    this.installed = true
    this.previousObserver = setMcpPoolObserver({
      connected: ({ pool, workspaceRootPath, slug, tools }) => {
        if (!workspaceRootPath) return
        const k = key(workspaceRootPath, slug)
        let pools = this.running.get(k)
        if (!pools) this.running.set(k, pools = new Set())
        pools.add(pool)
        this.errors.delete(k)
        writeMcpServerCache(workspaceRootPath, slug, {
          tools: tools.map(t => ({ name: t.name, ...(t.description ? { description: t.description } : {}), inputSchema: t.inputSchema as Record<string, unknown> })),
        })
        this.onChanged(workspaceRootPath)
      },
      features: ({ workspaceRootPath, slug, features }) => {
        if (!workspaceRootPath) return
        writeMcpServerCache(workspaceRootPath, slug, {
          promptCount: features?.prompts?.count ?? 0,
          resourceCount: features?.resources?.count ?? 0,
          resourceTemplateCount: features?.resourceTemplates?.count ?? 0,
          ...(features?.instructions ? { instructions: features.instructions } : {}),
        })
        this.onChanged(workspaceRootPath)
      },
      disconnected: ({ pool, workspaceRootPath, slug }) => {
        if (!workspaceRootPath) return
        const k = key(workspaceRootPath, slug)
        const pools = this.running.get(k)
        pools?.delete(pool)
        if (pools && pools.size === 0) this.running.delete(k)
        this.onChanged(workspaceRootPath)
      },
      failed: ({ workspaceRootPath, slug, error }) => {
        if (!workspaceRootPath) return
        this.errors.set(key(workspaceRootPath, slug), error)
        this.onChanged(workspaceRootPath)
      },
    })
  }

  /** Stop watching and stop every server the page started. */
  async dispose(): Promise<void> {
    if (this.installed) setMcpPoolObserver(this.previousObserver)
    this.installed = false
    await Promise.all([...this.ownPools.values()].map(pool => pool.disconnectAll().catch(() => {})))
    this.ownPools.clear()
  }

  private ownPool(workspaceRootPath: string): McpClientPool {
    let pool = this.ownPools.get(workspaceRootPath)
    if (!pool) {
      pool = new McpClientPool({ workspaceRootPath, debug: (msg) => this.log.debug(msg) })
      this.ownPools.set(workspaceRootPath, pool)
    }
    return pool
  }

  /** A live pool running the server (the page's own first), for its tools and features. */
  livePool(workspaceRootPath: string, slug: string): McpClientPool | null {
    const own = this.ownPools.get(workspaceRootPath)
    if (own?.isConnected(slug)) return own
    for (const pool of this.running.get(key(workspaceRootPath, slug)) ?? []) {
      if (pool.isConnected(slug)) return pool
    }
    return null
  }

  private sessionCount(workspaceRootPath: string, slug: string): number {
    const own = this.ownPools.get(workspaceRootPath)
    return [...(this.running.get(key(workspaceRootPath, slug)) ?? [])].filter(pool => pool !== own).length
  }

  /** The MCP servers of a workspace (project servers of `projectRoot` only). */
  list(workspaceRootPath: string, projectRoot: string): McpServersView {
    const mcpOn = isMcpServersEnabled()
    const sources = loadWorkspaceSources(workspaceRootPath)
      .filter(s => s.config.type === 'mcp' && isSourceForProject(s, projectRoot))
    const servers = sources.map(source => this.row(source, mcpOn))
    servers.sort((a, b) => a.name.localeCompare(b.name))
    return {
      enabled: mcpOn,
      servers,
      userConfigPath: getUserMcpConfigPath(),
      projectRoot,
      projectConfigPath: getProjectMcpConfigPath(projectRoot),
    }
  }

  row(source: LoadedSource, mcpOn: boolean = isMcpServersEnabled()): McpServerRow {
    const root = source.workspaceRootPath
    const { slug, name } = source.config
    const k = key(root, slug)
    const origin = originOf(source)
    const live = this.livePool(root, slug)
    const cache = readMcpServerCache(root, slug)
    const pendingApproval = !!source.config.projectMcp && !isProjectMcpApproved(source.config.projectMcp.projectRoot)
    const needsAuth = this.needsSignIn(source)
    const error = this.errors.get(k)
      ?? (needsAuth ? MCP_AUTH_REQUIRED_ERROR : undefined)
      ?? (source.config.connectionStatus === 'failed' ? source.config.connectionError || undefined : undefined)

    let status: McpServerStatus
    if (!mcpOn) status = 'mcp-off'
    else if (pendingApproval) status = 'pending-approval'
    else if (!source.config.enabled) status = 'disabled'
    else if (this.starting.has(k)) status = 'connecting'
    else if (live) status = 'connected'
    else if (error) status = 'disconnected'
    else if (cache) status = 'cached'
    else status = 'not-started'

    const tools = live?.getTools(slug)
    const features = live?.getSourceFeatures(slug)
    const mcp = source.config.mcp
    return {
      slug,
      name,
      origin: origin.origin,
      ...(origin.detail ? { originDetail: origin.detail } : {}),
      ...(origin.tool ? { originTool: origin.tool } : {}),
      ...(source.config.projectMcp ? { projectRoot: source.config.projectMcp.projectRoot } : {}),
      readOnly: origin.readOnly,
      deletable: origin.deletable,
      enabled: source.config.enabled,
      status,
      transport: mcp?.transport ?? (mcp?.url ? 'http' : 'stdio'),
      toolCount: tools ? tools.length : cache?.tools.length ?? 0,
      promptCount: features?.prompts?.count ?? cache?.promptCount ?? 0,
      ...(status === 'disconnected' && error ? { error } : {}),
      sessionCount: this.sessionCount(root, slug),
      ...(cache ? { cachedAt: cache.cachedAt } : {}),
    }
  }

  /** An OAuth or bearer server that has no credential yet: starting it would only be refused. */
  private needsSignIn(source: LoadedSource): boolean {
    const authType = source.config.mcp?.authType
    if (source.config.connectionStatus === 'needs_auth') return true
    if (authType !== 'oauth' && authType !== 'bearer') return false
    return source.config.isAuthenticated !== true
  }

  private refuseStart(source: LoadedSource | null): string | null {
    if (!source || source.config.type !== 'mcp') return 'This MCP server no longer exists.'
    if (!isMcpServersEnabled()) return MCP_SERVERS_DISABLED_MESSAGE
    if (!source.config.enabled) return `"${source.config.name}" is switched off.`
    if (source.config.projectMcp && !isProjectMcpApproved(source.config.projectMcp.projectRoot)) {
      return `The MCP servers of ${source.config.projectMcp.projectRoot} are waiting for your approval.`
    }
    return null
  }

  /**
   * Start (or restart, for Retry) a server in the page's pool and list its tools. The failure,
   * if any, is kept for the row and returned.
   */
  async start(workspaceRootPath: string, slug: string): Promise<McpServerActionResult> {
    const source = loadSource(workspaceRootPath, slug)
    const refused = this.refuseStart(source)
    if (refused) return { ok: false, error: refused }
    const k = key(workspaceRootPath, slug)
    this.starting.add(k)
    this.errors.delete(k)
    this.onChanged(workspaceRootPath)
    const pool = this.ownPool(workspaceRootPath)
    try {
      if (this.needsSignIn(source!)) throw new Error(MCP_AUTH_REQUIRED_ERROR)
      const { mcpServers, errors } = await buildServersFromSources([source!], undefined, undefined, undefined, this.log)
      const config = mcpServers[slug]
      if (!config) {
        const reason = errors.find(e => e.sourceSlug === slug)?.error
        throw new Error(reason === 'Authentication required' ? MCP_AUTH_REQUIRED_ERROR : reason ?? 'The server could not be built from its configuration.')
      }
      await pool.disconnect(slug)
      await pool.ensureConnected(slug, config)
      await pool.whenFeaturesProbed(slug)
      return { ok: true }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.errors.set(k, message)
      this.log.warn(`Could not start MCP server "${slug}": ${message}`)
      return { ok: false, error: message }
    } finally {
      this.starting.delete(k)
      this.onChanged(workspaceRootPath)
    }
  }

  /** Stop the page's own connection to a server (sessions keep theirs until they reload). */
  async stop(workspaceRootPath: string, slug: string): Promise<void> {
    await this.ownPools.get(workspaceRootPath)?.disconnect(slug)
    this.errors.delete(key(workspaceRootPath, slug))
  }

  /** The row switch: the source's `enabled`, and `"disabled"` cleared from an editable file. */
  async setServerEnabled(workspaceRootPath: string, slug: string, enabled: boolean): Promise<McpServerActionResult> {
    const source = loadSource(workspaceRootPath, slug)
    if (!source || source.config.type !== 'mcp') return { ok: false, error: 'This MCP server no longer exists.' }
    try {
      const file = editableFileOf(source)
      const fileSaysDisabled = !!(source.config.mcpJson?.disabled || source.config.projectMcp?.disabled)
      if (file && (fileSaysDisabled || !enabled)) {
        const before = file.projectRoot ? readProjectMcpState(file.projectRoot) : null
        // Off writes `"disabled": true` so the file says so for every tool reading it; on clears it.
        setServerDisabledInMcpConfig(file.path, file.name, !enabled)
        if (before && file.projectRoot) carryProjectMcpApproval(file.projectRoot, before)
      }
      saveSourceConfig(workspaceRootPath, { ...source.config, enabled, ...(source.config.mcpJson ? { mcpJson: { ...source.config.mcpJson, ...(enabled ? { disabled: undefined } : { disabled: true }) } } : {}) })
      if (!enabled) await this.stop(workspaceRootPath, slug)
      if (source.config.mcpJson) syncMcpJsonSources(workspaceRootPath)
      await this.reloadSessions(workspaceRootPath)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    } finally {
      this.onChanged(workspaceRootPath)
    }
  }

  /** Delete: from the file that declares it (a marketplace uninstall when installed from there), else the source. */
  async deleteServer(workspaceRootPath: string, slug: string): Promise<McpServerActionResult> {
    const source = loadSource(workspaceRootPath, slug)
    if (!source || source.config.type !== 'mcp') return { ok: false, error: 'This MCP server no longer exists.' }
    const origin = originOf(source)
    if (!origin.deletable) {
      return { ok: false, error: `"${source.config.name}" is declared by ${origin.detail ?? 'another tool'}: remove it there.` }
    }
    try {
      await this.stop(workspaceRootPath, slug)
      const file = editableFileOf(source)
      if (file) {
        const install = readMarketplaceInstalls().find(i => samePath(i.configPath, file.path) && i.serverName === file.name)
        if (install) {
          await uninstallMarketplaceServer(install.id, { store: getCredentialManager() })
        } else if (existsSync(file.path)) {
          const before = file.projectRoot ? readProjectMcpState(file.projectRoot) : null
          removeServerFromMcpConfig(file.path, file.name)
          if (before && file.projectRoot) carryProjectMcpApproval(file.projectRoot, before)
        }
        if (source.config.mcpJson) syncMcpJsonSources(workspaceRootPath)
        // A project server's source goes when the folder's watcher syncs; remove it now as well
        if (loadSource(workspaceRootPath, slug)) deleteSource(workspaceRootPath, slug)
      } else {
        deleteSource(workspaceRootPath, slug)
      }
      await this.reloadSessions(workspaceRootPath)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    } finally {
      this.onChanged(workspaceRootPath)
    }
  }

  /**
   * Refresh MCP Servers: read the mcp.json files again and restart every server that is running
   * or failed. Servers that only have cached tools stay idle: they start on first use.
   */
  async refresh(workspaceRootPath: string, projectRoot: string): Promise<void> {
    syncMcpJsonSources(workspaceRootPath)
    const view = this.list(workspaceRootPath, projectRoot)
    const restart = view.servers.filter(s => s.status === 'connected' || s.status === 'disconnected')
    await Promise.all(restart.map(s => this.start(workspaceRootPath, s.slug)))
    this.onChanged(workspaceRootPath)
  }

  /** Enable MCP Servers: off stops the page's servers and drops every MCP server from sessions. */
  async setMcpEnabled(enabled: boolean): Promise<void> {
    setMcpServersEnabled(enabled)
    if (!enabled) {
      await Promise.all([...this.ownPools.values()].map(pool => pool.disconnectAll().catch(() => {})))
    }
    await this.reloadSessions(null)
    for (const root of this.ownPools.keys()) this.onChanged(root)
  }
}
