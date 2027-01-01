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
  syncProjectMcpSources,
  projectSourceFor,
  readMcpConfig,
  readRawServerEntry,
  updateServerEntryInMcpConfig,
} from '@nexgile/shared/mcp-config'
import {
  carryProjectMcpApproval,
  getProjectMcpConfigPath,
  isProjectMcpApproved,
  readProjectMcpState,
} from '@nexgile/shared/mcp-config/project-files'
import { readMarketplaceInstalls, uninstallMarketplaceServer } from '@nexgile/shared/mcp-config/marketplace'
import { isMcpServersEnabled, MCP_SERVERS_DISABLED_MESSAGE } from '@nexgile/shared/mcp-config/servers-enabled'
import { readMcpServerCache, writeMcpServerCache, type CachedMcpResource } from '@nexgile/shared/mcp-config/server-cache'
import {
  MCP_DEFAULT_TIMEOUT_SECONDS,
  MCP_TIMEOUT_OPTIONS,
  type McpServerActionResult,
  type McpServerDetail,
  type McpServerLogEntry,
  type McpServerOrigin,
  type McpServerResource,
  type McpServerRow,
  type McpServerSignIn,
  type McpServerStatus,
  type McpServersView,
} from '@nexgile/shared/mcp-config/servers'
import { NO_SIGN_IN_FOUND } from '@nexgile/shared/mcp-config/server-error'
import { resetMcpServerSettingsCache } from '@nexgile/shared/mcp-config/server-settings'
import { loadRawSourcePermissions, setConnectorToolRule } from '@nexgile/shared/agent'
import { getOutputLogStore } from '@nexgile/shared/output-logs'
import { setMcpServersEnabled, setMcpToolSettings } from '@nexgile/shared/config/storage'
import { getMcpToolSettings, type McpToolSettings } from '@nexgile/shared/mcp-config/tool-settings'
import { getCredentialManager } from '@nexgile/shared/credentials'
import {
  deleteSource,
  loadSource,
  loadWorkspaceSources,
  saveSourceConfig,
  adoptServerSignIn,
  getSourceCredentialManager,
  isRefreshableSource,
  SERVER_BUILD_ERRORS,
  TokenRefreshManager,
  type LoadedSource,
  type McpServerSettings,
} from '@nexgile/shared/sources'
import { ownSignInRuleOf } from '@nexgile/shared/sources/own-sign-ins'
import { CONSOLE_LOGGER, createScopedLogger, type Logger } from '@nexgile/server-core/runtime'
import { buildServersFromSources } from './build-servers'
import { clearSourceFailure } from './test-source'

export interface McpServersServiceOptions {
  log?: Logger
  /** A server of this workspace changed state (push to the page). */
  onChanged?: (workspaceRootPath: string) => void
  /** Sessions must pick up a changed source list (the switch, Delete, Enable MCP Servers). */
  reloadSessions?: (workspaceRootPath: string | null) => Promise<void>
  /** How long Start and Refresh wait for a server before they answer (tests shorten it). */
  answerWithinMs?: number
}

const key = (root: string, slug: string) => `${root}\u0000${slug}`

/** The error a server needing sign-in reports before it even connects (read by MCP-06 as a 401). */
export const MCP_AUTH_REQUIRED_ERROR = 'HTTP 401 Unauthorized: authentication required. Sign in to use this server.'

/**
 * How Authenticate signs in to a server (MCP-06): a bearer server asks for its token; any other
 * remote server runs the source's OAuth sign-in (discovered from the server when not declared).
 * A stdio server or `authType: none` has nothing to sign in to.
 */
export function signInOf(transport: 'stdio' | 'http' | 'sse', authType: string | undefined): McpServerSignIn | undefined {
  if (transport === 'stdio' || authType === 'none') return undefined
  return authType === 'bearer' ? 'token' : 'oauth'
}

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

/** A server may take a minute to start or to fail, and a request of the app ends after 30 seconds. */
const ANSWER_WITHIN_MS = 15_000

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
  private readonly answerWithinMs: number
  private readonly tokens: TokenRefreshManager

  constructor(options: McpServersServiceOptions = {}) {
    this.log = options.log ?? createScopedLogger(CONSOLE_LOGGER, 'mcp-servers')
    this.onChanged = options.onChanged ?? (() => {})
    this.reloadSessions = options.reloadSessions ?? (async () => {})
    this.answerWithinMs = options.answerWithinMs ?? ANSWER_WITHIN_MS
    this.tokens = new TokenRefreshManager(getSourceCredentialManager(), { log: message => this.log.debug(message) })
  }

  /** Start watching every MCP pool of this process. */
  install(): void {
    if (this.installed) return
    this.installed = true
    this.previousObserver = setMcpPoolObserver({
      connected: ({ pool, workspaceRootPath, slug, tools }) => {
        // A server a skill started (MCP-11) is no source: Started by skills lists it. One of an editor (CLI-3) is that chat's alone
        if (!workspaceRootPath || pool.isBroughtServer(slug)) return
        const k = key(workspaceRootPath, slug)
        let pools = this.running.get(k)
        if (!pools) this.running.set(k, pools = new Set())
        pools.add(pool)
        this.errors.delete(k)
        clearSourceFailure(workspaceRootPath, slug)
        writeMcpServerCache(workspaceRootPath, slug, {
          tools: tools.map(t => ({ name: t.name, ...(t.description ? { description: t.description } : {}), inputSchema: t.inputSchema as Record<string, unknown> })),
        })
        this.onChanged(workspaceRootPath)
      },
      features: ({ pool, workspaceRootPath, slug, features }) => {
        if (!workspaceRootPath || pool.isBroughtServer(slug)) return
        writeMcpServerCache(workspaceRootPath, slug, {
          promptCount: features?.prompts?.count ?? 0,
          resourceCount: features?.resources?.count ?? 0,
          resourceTemplateCount: features?.resourceTemplates?.count ?? 0,
          // what a server says to one person is not for everybody who opens its page
          ...(features?.instructions && !this.isOwn(workspaceRootPath, slug) ? { instructions: features.instructions } : {}),
        })
        this.onChanged(workspaceRootPath)
      },
      disconnected: ({ pool, workspaceRootPath, slug }) => {
        // A server a skill started (MCP-11) is no source: Started by skills lists it. One of an editor (CLI-3) is that chat's alone
        if (!workspaceRootPath || pool.isBroughtServer(slug)) return
        const k = key(workspaceRootPath, slug)
        const pools = this.running.get(k)
        pools?.delete(pool)
        if (pools && pools.size === 0) this.running.delete(k)
        this.onChanged(workspaceRootPath)
      },
      failed: ({ pool, workspaceRootPath, slug, error }) => {
        if (!workspaceRootPath || pool.isBroughtServer(slug)) return
        this.errors.set(key(workspaceRootPath, slug), error)
        this.onChanged(workspaceRootPath)
        void this.learnSignIn(workspaceRootPath, slug, error)
      },
    })
  }

  private isOwn(workspaceRootPath: string, slug: string): boolean {
    const source = loadSource(workspaceRootPath, slug)
    return source !== null && ownSignInRuleOf(source) !== null
  }

  /** A server from an mcp.json that refuses with a 401 may offer a sign-in: its source then needs it, here and in chats. */
  private async learnSignIn(workspaceRootPath: string, slug: string, error: string): Promise<void> {
    const source = loadSource(workspaceRootPath, slug)
    const offered = source ? await adoptServerSignIn(source, error) : null
    if (!offered) return
    if (offered === 'none') this.errors.set(key(workspaceRootPath, slug), `${error}\n${NO_SIGN_IN_FOUND}`)
    this.onChanged(workspaceRootPath)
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
      .map(s => (s.config.type === 'mcp' ? projectSourceFor(s, projectRoot) : null))
      .filter(s => s !== null)
    const servers = sources.map(source => this.row(source, mcpOn))
    servers.sort((a, b) => a.name.localeCompare(b.name))
    const files = [
      readMcpConfig(getUserMcpConfigPath()),
      readMcpConfig(getWorkspaceMcpConfigPath(workspaceRootPath)),
      ...readProjectMcpState(projectRoot).files,
    ]
    return {
      enabled: mcpOn,
      toolSettings: getMcpToolSettings(),
      servers,
      userConfigPath: getUserMcpConfigPath(),
      projectRoot,
      projectConfigPath: getProjectMcpConfigPath(projectRoot),
      fileErrors: files.flatMap(file => file.errors.map(error => `${file.path}: ${error}`)),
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
    const toolNames = tools ? tools.map(tool => tool.name) : cache?.tools.map(tool => tool.name) ?? []
    const disabledTools = new Set(source.config.mcpSettings?.disabledTools ?? [])
    const features = live?.getSourceFeatures(slug)
    const mcp = source.config.mcp
    const transport = mcp?.transport ?? (mcp?.url ? 'http' : 'stdio')
    const isOwnSignIn = ownSignInRuleOf(source)?.mode === 'own'
    const signIn = isOwnSignIn ? undefined : signInOf(transport, mcp?.authType)
    const host = transport !== 'stdio' && mcp?.url && URL.canParse(mcp.url) ? new URL(mcp.url).host : ''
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
      transport,
      ...(host ? { host } : {}),
      toolCount: toolNames.length,
      enabledToolCount: toolNames.filter(name => !disabledTools.has(name)).length,
      promptCount: features?.prompts?.count ?? cache?.promptCount ?? 0,
      ...(status === 'disconnected' && error ? { error } : {}),
      ...(signIn ? { signIn } : {}),
      ...(isOwnSignIn ? { isOwnSignIn } : {}),
      sessionCount: this.sessionCount(root, slug),
      ...(cache ? { cachedAt: cache.cachedAt } : {}),
    }
  }

  /** An OAuth or bearer server that has no credential yet: starting it would only be refused. */
  private needsSignIn(source: LoadedSource): boolean {
    if (ownSignInRuleOf(source)?.mode === 'own') return false
    const authType = source.config.mcp?.authType
    if (source.config.connectionStatus === 'needs_auth') return true
    if (authType !== 'oauth' && authType !== 'bearer') return false
    return source.config.isAuthenticated !== true
  }

  private refuseStart(source: LoadedSource | null): string | null {
    if (!source || source.config.type !== 'mcp') return 'This MCP server no longer exists.'
    if (!isMcpServersEnabled()) return MCP_SERVERS_DISABLED_MESSAGE
    if (!source.config.enabled) return `"${source.config.name}" is switched off.`
    if (ownSignInRuleOf(source)?.mode === 'own') return `Everybody signs in to "${source.config.name}" with their own account, so a chat connects it for the person who writes there.`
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
      // The access token of a sign-in lasts an hour or so. A chat renews it before it connects; so does this page.
      if (!this.needsSignIn(source!) && isRefreshableSource(source!)) await this.tokens.ensureFreshToken(source!)
      if (this.needsSignIn(source!)) {
        // A connection of before still holds the sign-in that is gone, and would keep the row at Connected
        await pool.disconnect(slug)
        throw new Error(MCP_AUTH_REQUIRED_ERROR)
      }
      const { mcpServers, errors } = await buildServersFromSources([source!], undefined, undefined, undefined, this.log)
      const config = mcpServers[slug]
      if (!config) {
        const reason = errors.find(e => e.sourceSlug === slug)?.error
        const signInGone = reason === SERVER_BUILD_ERRORS.AUTH_REQUIRED || reason === SERVER_BUILD_ERRORS.TOKEN_EXPIRED
        throw new Error(signInGone ? MCP_AUTH_REQUIRED_ERROR : reason ?? 'The server could not be built from its configuration.')
      }
      await pool.disconnect(slug)
      await pool.ensureConnected(slug, config)
      await pool.whenFeaturesProbed(slug)
      return { ok: true }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.errors.set(k, message)
      await this.learnSignIn(workspaceRootPath, slug, message)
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

  /** Somebody signed the server out (`oauth:revoke`): the page's own connection must not go on with the sign-in it had. */
  async signedOut(workspaceRootPath: string, slug: string): Promise<void> {
    await this.stop(workspaceRootPath, slug)
    this.onChanged(workspaceRootPath)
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
   * or failed. Servers that only have cached tools stay idle: they start on first use. A server
   * that takes long goes on starting, and its row says how that ends.
   */
  async refresh(workspaceRootPath: string, projectRoot: string): Promise<void> {
    syncMcpJsonSources(workspaceRootPath)
    const view = this.list(workspaceRootPath, projectRoot)
    const restart = view.servers.filter(s => s.status === 'connected' || s.status === 'disconnected')
    await this.answerSoon(Promise.all(restart.map(s => this.start(workspaceRootPath, s.slug))), [])
    this.onChanged(workspaceRootPath)
  }

  /** Start for the row's button: its failure, or `ok` while a slow server still starts ("Connecting" in its row). */
  startForRow(workspaceRootPath: string, slug: string): Promise<McpServerActionResult> {
    return this.answerSoon(this.start(workspaceRootPath, slug), { ok: true })
  }

  private answerSoon<T>(work: Promise<T>, meanwhile: T): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const soon = new Promise<T>(resolve => { timer = setTimeout(() => resolve(meanwhile), this.answerWithinMs) })
    return Promise.race([work, soon]).finally(() => clearTimeout(timer))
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

  /**
   * The MCP tool settings (MCP-09). Running sessions pick them up at their next turn (Pi: the next
   * prompt's tool set; Claude: its MCP servers per turn, tool search at the next query); the pages
   * showing the list are told.
   */
  setToolSettings(patch: Partial<McpToolSettings>): McpToolSettings {
    const settings = setMcpToolSettings(patch)
    for (const root of this.ownPools.keys()) this.onChanged(root)
    return settings
  }

  // ============================================================
  // Server detail (MCP-05): Tools, Resources, Logs, Network Timeout
  // ============================================================

  /** Whether nothing here may change the server's settings (another tool's file, a plugin, Claude Code). */
  private settingsReadOnly(source: LoadedSource): boolean {
    return originOf(source).readOnly
  }

  /** The Tools, Resources and Logs tabs and the Network Timeout of one server. */
  async detail(workspaceRootPath: string, slug: string): Promise<McpServerDetail> {
    const source = loadSource(workspaceRootPath, slug)
    if (!source || source.config.type !== 'mcp') throw new Error('This MCP server no longer exists.')
    const live = this.livePool(workspaceRootPath, slug)
    const cache = readMcpServerCache(workspaceRootPath, slug)
    const settings = source.config.mcpSettings
    const disabled = new Set(settings?.disabledTools ?? [])
    const rules = (() => {
      try { return loadRawSourcePermissions(workspaceRootPath, slug)?.rules ?? [] } catch { return [] }
    })()
    const allowed = (tool: string) => rules.some(r => r.capability === 'mcp' && r.match === tool && r.effect === 'allow')
    const listed = live
      ? live.getTools(slug).map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema as Record<string, unknown> | undefined }))
      : cache?.tools ?? []
    const tools = listed.map(t => ({
      name: t.name,
      ...(t.description ? { description: t.description } : {}),
      ...(t.inputSchema ? { inputSchema: t.inputSchema } : {}),
      enabledForPrompt: !disabled.has(t.name),
      alwaysAllow: allowed(t.name),
    }))

    // The connection may be another person's, with what only they may see (CTL-7)
    const isOwn = ownSignInRuleOf(source) !== null
    let resources: McpServerResource[] | null = isOwn ? [] : cache?.resources ?? null
    if (live && !isOwn && live.getSourceFeatures(slug) !== undefined) {
      try {
        const listing = await live.listResources(slug)
        const items: CachedMcpResource[] = [
          ...listing.resourceTemplates.map(r => ({ uriTemplate: r.uriTemplate, ...(r.name ? { name: r.name } : {}), ...(r.description ? { description: r.description } : {}), ...(r.mimeType ? { mimeType: r.mimeType } : {}) })),
          ...listing.resources.map(r => ({ uri: r.uri, ...(r.name ? { name: r.name } : {}), ...(r.description ? { description: r.description } : {}), ...(r.mimeType ? { mimeType: r.mimeType } : {}) })),
        ]
        resources = items
        writeMcpServerCache(workspaceRootPath, slug, { resources: items, cachedAt: cache?.cachedAt })
      } catch {
        // A server without resources (or one that refuses the list) has none to show
        resources = []
      }
    }

    const logs: McpServerLogEntry[] = getOutputLogStore().list('mcp')
      .filter(e => e.source === slug)
      .slice(-200)
      .reverse()
      .map(e => ({ timestamp: e.ts, level: e.level, message: e.message }))

    const instructions = isOwn ? undefined : live?.getSourceFeatures(slug)?.instructions ?? cache?.instructions
    return {
      slug,
      tools,
      resources,
      ...(instructions ? { instructions } : {}),
      logs,
      timeoutSeconds: settings?.timeoutSeconds ?? MCP_DEFAULT_TIMEOUT_SECONDS,
      settingsReadOnly: this.settingsReadOnly(source),
    }
  }

  /**
   * Store a server's settings: in the mcp.json that declares it (`disabledTools`, `timeout`, as
   * Roo and Cline write them), else in the source.
   */
  private writeSettings(source: LoadedSource, next: McpServerSettings): void {
    const root = source.workspaceRootPath
    const file = editableFileOf(source)
    const clean: McpServerSettings = {
      ...(next.disabledTools?.length ? { disabledTools: [...new Set(next.disabledTools)] } : {}),
      ...(next.timeoutSeconds !== undefined ? { timeoutSeconds: next.timeoutSeconds } : {}),
    }
    if (file) {
      const before = file.projectRoot ? readProjectMcpState(file.projectRoot) : null
      updateServerEntryInMcpConfig(file.path, file.name, { disabledTools: clean.disabledTools, timeout: clean.timeoutSeconds })
      if (before && file.projectRoot) carryProjectMcpApproval(file.projectRoot, before)
      if (file.projectRoot) syncProjectMcpSources(root, file.projectRoot)
      else syncMcpJsonSources(root)
    } else {
      saveSourceConfig(root, { ...source.config, mcpSettings: Object.keys(clean).length ? clean : undefined })
    }
    resetMcpServerSettingsCache()
  }

  private editableSource(workspaceRootPath: string, slug: string): LoadedSource {
    const source = loadSource(workspaceRootPath, slug)
    if (!source || source.config.type !== 'mcp') throw new Error('This MCP server no longer exists.')
    if (this.settingsReadOnly(source)) throw new Error(`"${source.config.name}" is declared by ${originOf(source).detail ?? 'another tool'}: change it there.`)
    return source
  }

  /** "Toggle inclusion in prompt": an excluded tool is not offered to the model and a call is refused. */
  async setToolEnabled(workspaceRootPath: string, slug: string, tool: string, enabled: boolean): Promise<McpServerActionResult> {
    try {
      const source = this.editableSource(workspaceRootPath, slug)
      const disabled = new Set(source.config.mcpSettings?.disabledTools ?? [])
      if (enabled) disabled.delete(tool)
      else disabled.add(tool)
      this.writeSettings(source, { ...source.config.mcpSettings, disabledTools: [...disabled] })
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    } finally {
      this.onChanged(workspaceRootPath)
    }
  }

  /** "Always allow": an allow rule for the tool (and `alwaysAllow` in a folder's own mcp.json). */
  async setToolAlwaysAllow(workspaceRootPath: string, slug: string, tool: string, allow: boolean): Promise<McpServerActionResult> {
    try {
      const source = this.editableSource(workspaceRootPath, slug)
      const projectMcp = source.config.projectMcp
      if (projectMcp && !projectMcp.readOnly) {
        // The folder's file lists it, so the folder's sync keeps the rule in line with the file
        const file = editableFileOf(source)!
        const listed = new Set((readRawServerEntry(file.path, file.name)?.alwaysAllow as string[] | undefined) ?? [])
        if (allow) listed.add(tool)
        else listed.delete(tool)
        const before = readProjectMcpState(projectMcp.projectRoot)
        updateServerEntryInMcpConfig(file.path, file.name, { alwaysAllow: listed.size ? [...listed] : undefined })
        carryProjectMcpApproval(projectMcp.projectRoot, before)
        syncProjectMcpSources(workspaceRootPath, projectMcp.projectRoot)
      }
      setConnectorToolRule(workspaceRootPath, slug, 'mcp', tool, allow ? 'allow' : null)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    } finally {
      this.onChanged(workspaceRootPath)
    }
  }

  /** Network Timeout: how long a tool call waits for the server (15 s to 60 min). */
  async setTimeoutSeconds(workspaceRootPath: string, slug: string, seconds: number): Promise<McpServerActionResult> {
    try {
      if (!(MCP_TIMEOUT_OPTIONS as readonly number[]).includes(seconds)) throw new Error('Choose a timeout from 15 seconds to 60 minutes.')
      const source = this.editableSource(workspaceRootPath, slug)
      this.writeSettings(source, { ...source.config.mcpSettings, timeoutSeconds: seconds })
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    } finally {
      this.onChanged(workspaceRootPath)
    }
  }
}
