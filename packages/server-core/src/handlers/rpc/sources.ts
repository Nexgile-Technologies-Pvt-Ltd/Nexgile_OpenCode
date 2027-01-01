import { existsSync } from '@nexgile/shared/utils/guarded-fs'
import { isProjectMcpApproved } from '@nexgile/shared/mcp-config/project-files'
import { withMarketplaceSecrets } from '@nexgile/shared/mcp-config/marketplace'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { isSignInError, NO_SIGN_IN_FOUND, summariseServerError } from '@nexgile/shared/mcp-config/server-error'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { adoptServerSignIn, expandSourceMcpEnv, getSourceCredentialManager, getSourceServerBuilder, loadWorkspaceSources, TokenRefreshManager, type LoadedSource } from '@nexgile/shared/sources'
import { ownSignInRuleOf, personsTurn } from '@nexgile/shared/sources/own-sign-ins'
import { safeJsonParse } from '@nexgile/shared/utils/files'
import { getCredentialManager } from '@nexgile/shared/credentials'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { buildServersFromSources } from '../../sources/build-servers'
import { testSource } from '../../sources/test-source'
import { authorOf } from '../message-author'
import { getMcpServersService } from './mcp-servers'

/** What the source's page looks for: it then offers the sign-in instead of an error. */
const SOURCE_NEEDS_SIGN_IN = 'Source requires authentication'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.sources.GET,
  RPC_CHANNELS.sources.CREATE,
  RPC_CHANNELS.sources.DELETE,
  RPC_CHANNELS.sources.START_OAUTH,
  RPC_CHANNELS.sources.SAVE_CREDENTIALS,
  RPC_CHANNELS.sources.GET_PERMISSIONS,
  RPC_CHANNELS.workspace.GET_PERMISSIONS,
  RPC_CHANNELS.permissions.GET_DEFAULTS,
  RPC_CHANNELS.sources.GET_MCP_TOOLS,
  RPC_CHANNELS.sources.SET_TOOL_PERMISSION,
  RPC_CHANNELS.sources.TEST,
  RPC_CHANNELS.permissions.SET_PRESET,
  RPC_CHANNELS.permissions.REMOVE_RULE,
  RPC_CHANNELS.trust.LIST,
  RPC_CHANNELS.trust.ADD,
  RPC_CHANNELS.trust.REMOVE,
  RPC_CHANNELS.trust.CHECK,
  RPC_CHANNELS.trust.REFUSAL,
] as const

export function registerSourcesHandlers(server: RpcServer, deps: HandlerDeps): void {
  const log = deps.platform.logger

  // Get all sources for a workspace
  server.handle(RPC_CHANNELS.sources.GET, async (_ctx, workspaceId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) {
      log.error(`SOURCES_GET: Workspace not found: ${workspaceId}`)
      return []
    }
    return loadWorkspaceSources(workspace.rootPath)
  })

  // Create a new source
  server.handle(RPC_CHANNELS.sources.CREATE, async (_ctx, workspaceId: string, config: Partial<import('@nexgile/shared/sources').CreateSourceInput>) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { createSource } = await import('@nexgile/shared/sources')
    return createSource(workspace.rootPath, {
      name: config.name || 'New Source',
      provider: config.provider || 'custom',
      type: config.type || 'mcp',
      enabled: config.enabled ?? true,
      mcp: config.mcp,
      api: config.api,
      local: config.local,
    })
  })

  // Delete a source
  server.handle(RPC_CHANNELS.sources.DELETE, async (_ctx, workspaceId: string, sourceSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { deleteSource } = await import('@nexgile/shared/sources')
    // The MCP Servers page's own connection and last error go with it: a new server of that name showed the old one's error
    await getMcpServersService()?.stop(workspace.rootPath, sourceSlug)
    deleteSource(workspace.rootPath, sourceSlug)

    // Clean up stale slug from workspace default sources
    const { loadWorkspaceConfig, saveWorkspaceConfig } = await import('@nexgile/shared/workspaces')
    const config = loadWorkspaceConfig(workspace.rootPath)
    if (config?.defaults?.enabledSourceSlugs?.includes(sourceSlug)) {
      config.defaults.enabledSourceSlugs = config.defaults.enabledSourceSlugs.filter(s => s !== sourceSlug)
      saveWorkspaceConfig(workspace.rootPath, config)
    }
  })

  // Start OAuth flow for a source (DEPRECATED — use oauth:start + performOAuth client-side)
  // Kept for backward compatibility with old IPC preload; WS clients use performOAuth().
  server.handle(RPC_CHANNELS.sources.START_OAUTH, async () => {
    return {
      success: false,
      error: 'Deprecated: use the client-side performOAuth() flow (oauth:start + oauth:complete) instead',
    }
  })

  // Save credentials for a source (bearer token or API key)
  server.handle(RPC_CHANNELS.sources.SAVE_CREDENTIALS, async (_ctx, workspaceId: string, sourceSlug: string, credential: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    // An empty key would replace the working one and show the source as signed in
    if (typeof credential !== 'string' || !credential.trim()) throw new Error('Enter the key or token to save')
    const { loadSource, getSourceCredentialManager, headerValueProblem, markSourceAuthenticated } = await import('@nexgile/shared/sources')

    const source = loadSource(workspace.rootPath, sourceSlug)
    if (!source) {
      throw new Error(`Source not found: ${sourceSlug}`)
    }
    // A name and password are encoded, and a key in the address is escaped: those may hold any character
    const authType = source.config.api?.authType
    const problem = authType === 'basic' || authType === 'query' ? null : headerValueProblem(credential)
    if (problem) throw new Error(problem)

    // SourceCredentialManager handles credential type resolution
    const credManager = getSourceCredentialManager()
    await credManager.save(source, { value: credential })

    // A fresh user-supplied credential clears needs_auth — save() alone only
    // writes the vault, so without this the UI would stay stuck on "needs
    // auth" until something else touches the config.
    markSourceAuthenticated(workspace.rootPath, sourceSlug)

    log.info(`Saved credentials for source: ${sourceSlug}`)
  })

  // Get permissions config for a source (raw format for UI display)
  server.handle(RPC_CHANNELS.sources.GET_PERMISSIONS, async (_ctx, workspaceId: string, sourceSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return null

    const { existsSync, readFileSync } = await import('@nexgile/shared/utils/guarded-fs')
    const { getSourcePermissionsPath } = await import('@nexgile/shared/agent')
    const path = getSourcePermissionsPath(workspace.rootPath, sourceSlug)

    if (!existsSync(path)) return null

    try {
      const content = readFileSync(path, 'utf-8')
      return safeJsonParse(content)
    } catch (error) {
      log.error('Error reading permissions config:', error)
      return null
    }
  })

  // Get permissions config for a workspace (raw format for UI display)
  server.handle(RPC_CHANNELS.workspace.GET_PERMISSIONS, async (_ctx, workspaceId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return null

    const { existsSync, readFileSync } = await import('@nexgile/shared/utils/guarded-fs')
    const { getWorkspacePermissionsPath } = await import('@nexgile/shared/agent')
    const path = getWorkspacePermissionsPath(workspace.rootPath)

    if (!existsSync(path)) return null

    try {
      const content = readFileSync(path, 'utf-8')
      return safeJsonParse(content)
    } catch (error) {
      log.error('Error reading workspace permissions config:', error)
      return null
    }
  })

  // Get default permissions from ~/.nexgile-opencode/permissions/default.json
  server.handle(RPC_CHANNELS.permissions.GET_DEFAULTS, async () => {
    const { existsSync, readFileSync } = await import('@nexgile/shared/utils/guarded-fs')
    const { getAppPermissionsDir } = await import('@nexgile/shared/agent')
    const { join } = await import('path')

    const defaultPath = join(getAppPermissionsDir(), 'default.json')
    if (!existsSync(defaultPath)) return { config: null, path: defaultPath }

    try {
      const content = readFileSync(defaultPath, 'utf-8')
      return { config: safeJsonParse(content), path: defaultPath }
    } catch (error) {
      log.error('Error reading default permissions config:', error)
      return { config: null, path: defaultPath }
    }
  })

  // "Test now" of a source's page: the agent's own test, its outcome stored in the source
  server.handle(RPC_CHANNELS.sources.TEST, async (ctx, workspaceId: string, sourceSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    return testSource(workspace, sourceSlug, authorOf(ctx.principal)?.id)
  })

  // Get MCP tools for a source with permission status
  server.handle(RPC_CHANNELS.sources.GET_MCP_TOOLS, async (ctx, workspaceId: string, sourceSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return { success: false, error: 'Workspace not found' }

    let envMessage = ''
    // The source whose own sign-in the request carries, once it does
    let signedInSource: LoadedSource | null = null
    // A source whose server may still say, with its 401, that it needs a sign-in
    let askedSource: LoadedSource | null = null
    try {
      const sources = await loadWorkspaceSources(workspace.rootPath)
      const source = sources.find(s => s.config.slug === sourceSlug)
      if (!source) return { success: false, error: 'Source not found' }
      if (source.config.type !== 'mcp') return { success: false, error: 'Source is not an MCP server' }
      if (!source.config.mcp) return { success: false, error: 'MCP config not found' }
      const { isNameOfOwnServer, ownServerNameRefusal, proxyToolName } = await import('@nexgile/shared/mcp')
      if (isNameOfOwnServer(sourceSlug)) return { success: false, error: ownServerNameRefusal(sourceSlug) }
      // A server a project folder declares never starts before the user approves it (MCP-03).
      if (source.config.projectMcp && !isProjectMcpApproved(source.config.projectMcp.projectRoot)) {
        return { success: false, error: `Waiting for approval: review the MCP servers of ${source.config.projectMcp.projectRoot} to see its tools.` }
      }

      const rule = ownSignInRuleOf(source)
      if (!rule && source.config.connectionStatus === 'needs_auth') {
        return { success: false, error: SOURCE_NEEDS_SIGN_IN }
      }
      if (!rule && source.config.connectionStatus === 'failed') {
        return { success: false, error: source.config.connectionError || 'Connection failed' }
      }
      if (!rule && source.config.connectionStatus === 'untested') {
        return { success: false, error: 'Source has not been tested yet' }
      }

      const { CraftMcpClient } = await import('@nexgile/shared/mcp')
      let client: InstanceType<typeof CraftMcpClient>
      // ${VAR} references expand for approved variables only (issue #17)
      // Secrets of a marketplace install (MCP-02) come from the credential store
      const withSecrets = await withMarketplaceSecrets(getCredentialManager(), source.config, source.config.mcp)
      const expansion = expandSourceMcpEnv(sourceSlug, withSecrets)
      envMessage = expansion.message
      const mcp = expansion.config

      if (rule) {
        // What whoever looks may use, with their own account (CTL-7)
        let isMissing = false
        const { mcpServers, errors } = await buildServersFromSources([source], undefined, undefined, undefined, log, {
          ...personsTurn(authorOf(ctx.principal)?.id),
          found: (_rule, { state }) => { isMissing = state === 'needed' || state === 'ended' },
        })
        const server = mcpServers[sourceSlug]
        if (!server || server.type === 'stdio') return { success: false, error: isMissing ? SOURCE_NEEDS_SIGN_IN : errors[0]?.error ?? SOURCE_NEEDS_SIGN_IN }
        client = new CraftMcpClient({ transport: 'http', url: server.url, headers: server.headers, ...(server.fetch ? { fetch: server.fetch } : {}) }, { logSource: sourceSlug, serverName: source.config.name })
      } else if (mcp.transport === 'stdio') {
        if (!mcp.command) {
          return { success: false, error: 'Stdio MCP source is missing required "command" field' }
        }
        log.info(`Fetching MCP tools via stdio: ${mcp.command}`)
        client = new CraftMcpClient({
          transport: 'stdio',
          command: mcp.command,
          args: mcp.args,
          env: mcp.env,
          ...(source.config.projectMcp ? { cwd: source.config.projectMcp.projectRoot } : {}),
        }, { logSource: sourceSlug, serverName: source.config.name })
      } else {
        if (!mcp.url) {
          return { success: false, error: 'MCP source URL is required for HTTP/SSE transport' }
        }

        let accessToken: string | null = null
        if (source.config.mcp.authType === 'oauth' || source.config.mcp.authType === 'bearer') {
          // Not signed in to this server (a token left from another one of its name is not for it)
          if (source.config.isAuthenticated !== true) return { success: false, error: SOURCE_NEEDS_SIGN_IN }
          // Renewed first when it ran out, as before a message in a chat
          const token = await new TokenRefreshManager(getSourceCredentialManager(), { log: message => log.debug(message) }).ensureFreshToken(source)
          if (!token.token) return { success: false, error: SOURCE_NEEDS_SIGN_IN }
          accessToken = token.token
          signedInSource = source
        } else {
          askedSource = source
        }

        log.info(`Fetching MCP tools from ${mcp.url}`)
        // As a chat asks it: with the headers of its file and its stored keys, beside the sign-in
        const server = getSourceServerBuilder().buildMcpServer(
          { ...source, config: { ...source.config, mcp: withSecrets } },
          accessToken,
          await getSourceCredentialManager().getApiCredential(source),
        )
        if (server?.type === 'stdio' || !server) return { success: false, error: SOURCE_NEEDS_SIGN_IN }
        client = new CraftMcpClient({
          transport: 'http',
          url: server.url,
          headers: server.headers,
        }, { logSource: sourceSlug, serverName: source.config.name })
      }

      const tools = await client.listTools()
      await client.close()

      const { loadSourcePermissionsConfig, permissionsConfigCache } = await import('@nexgile/shared/agent')
      const permissionsConfig = loadSourcePermissionsConfig(workspace.rootPath, sourceSlug)

      const mergedConfig = permissionsConfigCache.getMergedConfig({
        workspaceRootPath: workspace.rootPath,
        activeSourceSlugs: [sourceSlug],
      })

      const { evaluatePermissionRules, describePermissionRule, isReadOnlyMcpToolWithConfig, loadRawSourcePermissions, noteToolsThatChange, saysItChanges } = await import('@nexgile/shared/agent')
      const ownRules = (loadRawSourcePermissions(workspace.rootPath, sourceSlug)?.rules ?? [])
        .filter(rule => rule.capability === 'mcp' && (!rule.source || rule.source === sourceSlug))
      const toolsWithPermission = tools.map(tool => {
        const fullName = proxyToolName(sourceSlug, tool.name)
        // Before the agents are connected to it, nobody has heard yet what the server says itself
        if (saysItChanges(tool)) noteToolsThatChange([fullName])
        const allowed = isReadOnlyMcpToolWithConfig(fullName, mergedConfig)
        const own = ownRules.filter(rule => rule.match === tool.name).pop()
        const decision = evaluatePermissionRules(fullName, {}, mergedConfig.rules, { workingDirectory: workspace.rootPath, workspaceRootPath: workspace.rootPath })
        const decidedByOther = decision && !(own && decision.rule.rule.match === own.match && decision.rule.origin === 'source')
        return {
          name: tool.name,
          description: tool.description,
          allowed,
          ...(own ? { rule: own.effect } : {}),
          ...(decision && decidedByOther ? { effectiveRule: { effect: decision.effect, description: `${describePermissionRule(decision.rule.rule)}${decision.rule.origin === 'preset' ? ' (preset)' : ''}` } } : {}),
        }
      })

      return { success: true, tools: toolsWithPermission }
    } catch (error) {
      log.error('Failed to get MCP tools:', error)
      // A reference that did not expand is the likely cause, so say so first
      const withEnv = (message: string) => envMessage ? `${envMessage}\n\n${message}` : message
      const errorMessage = error instanceof Error ? error.message : 'Failed to fetch tools'
      // The network rules or the organisation's list refused it before the server was asked: the 403 in these words is
      // the proxy's, so a new sign-in would not help. The screens have a sentence for both.
      const refusedBefore = ['blockedByPolicy', 'notAllowed'].includes(summariseServerError(errorMessage)?.key ?? '')
      if (refusedBefore) return { success: false, error: withEnv(errorMessage) }
      if (errorMessage.includes('404')) {
        return { success: false, error: withEnv('MCP server endpoint not found. The server may be offline or the URL may be incorrect.') }
      }
      // The server does not take this sign-in any more: the source needs a new one, and its page and the chats say so
      if (signedInSource && isSignInError(errorMessage)) {
        getSourceCredentialManager().markSourceNeedsReauth(signedInSource, 'The server refused the sign-in')
        return { success: false, error: SOURCE_NEEDS_SIGN_IN }
      }
      // An mcp.json has no word for a sign-in: the server's refusal says that it needs one, and where
      const offered = askedSource ? await adoptServerSignIn(askedSource, errorMessage) : null
      if (offered === 'found') return { success: false, error: SOURCE_NEEDS_SIGN_IN }
      if (offered === 'none') return { success: false, error: withEnv(`${errorMessage}\n${NO_SIGN_IN_FOUND}`) }
      // A refused token often comes with the server's words alone: {"error":"invalid_token"}, without its 401
      if (isSignInError(errorMessage) || errorMessage.includes('403')) {
        return { success: false, error: withEnv('Authentication failed. Please re-authenticate with this source.') }
      }
      return { success: false, error: withEnv(errorMessage) }
    }
  })

  // Per-tool connector permission (issue #13, CW-35): Always allow / Needs approval / Blocked,
  // saved as an `mcp` rule in the source's permissions.json (null removes it).
  server.handle(RPC_CHANNELS.sources.SET_TOOL_PERMISSION, async (_ctx, workspaceId: string, sourceSlug: string, toolName: string, effect: 'allow' | 'ask' | 'deny' | null) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return { success: false, error: 'Workspace not found' }
    if (!/^[\w.-]+$/.test(sourceSlug) || !toolName || /[\s*?]/.test(toolName)) return { success: false, error: 'Invalid source or tool name' }
    if (effect !== null && effect !== 'allow' && effect !== 'ask' && effect !== 'deny') return { success: false, error: 'Invalid effect' }
    try {
      const { setConnectorToolRule } = await import('@nexgile/shared/agent')
      setConnectorToolRule(workspace.rootPath, sourceSlug, 'mcp', toolName, effect)
      if (effect !== 'allow') deps.sessionManager.forgetAllowedCalls(workspace.id)
      log.info(`Tool permission for ${sourceSlug}/${toolName}: ${effect ?? 'mode default'}`)
      return { success: true }
    } catch (error) {
      log.error('Failed to set tool permission:', error)
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  // Trusted folders (issue #15, KR-130 / CW-41)
  server.handle(RPC_CHANNELS.trust.LIST, async () => {
    const { listTrustedFolders } = await import('@nexgile/shared/config')
    return listTrustedFolders()
  })
  server.handle(RPC_CHANNELS.trust.ADD, async (_ctx, path: string) => {
    try {
      const { addTrustedFolder } = await import('@nexgile/shared/config')
      const folders = addTrustedFolder(path)
      log.info(`Trusted folder added: ${path}`)
      pushTyped(server, RPC_CHANNELS.trust.CHANGED, { to: 'all' })
      // The Queued threads of its projects waited for this
      const { scheduleThreadsInFolder } = await import('./threads')
      void scheduleThreadsInFolder(path).catch(error => log.warn('Could not start the threads that waited for the folder:', error))
      return { success: true, folders }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
  server.handle(RPC_CHANNELS.trust.REMOVE, async (_ctx, path: string) => {
    try {
      const { removeTrustedFolder } = await import('@nexgile/shared/config')
      const folders = removeTrustedFolder(path)
      log.info(`Trusted folder removed: ${path}`)
      pushTyped(server, RPC_CHANNELS.trust.CHANGED, { to: 'all' })
      return { success: true, folders }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
  server.handle(RPC_CHANNELS.trust.CHECK, async (_ctx, path: string) => {
    const { isFolderTrusted, isPathInside, resolveConfigDir } = await import('@nexgile/shared/config')
    // Only the pages ask this, to say that a folder is not trusted: a finished thread's worktree that was removed is no
    // folder to trust, and it is made again, with its checkout's trust, before the thread works on.
    return isFolderTrusted(path) || (isPathInside(resolveConfigDir(), path) && !existsSync(path))
  })
  // On the person's own computer any folder can be trusted; the cloud runner answers for its own (its trust overrides)
  server.handle(RPC_CHANNELS.trust.REFUSAL, async () => null)

  // Workspace permission preset (issue #13, KR-129)
  server.handle(RPC_CHANNELS.permissions.SET_PRESET, async (_ctx, workspaceId: string, preset: 'strict' | 'balanced' | 'trusted' | null) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return { success: false, error: 'Workspace not found' }
    if (preset !== null && preset !== 'strict' && preset !== 'balanced' && preset !== 'trusted') return { success: false, error: 'Invalid preset' }
    try {
      const { setWorkspacePermissionPreset } = await import('@nexgile/shared/agent')
      setWorkspacePermissionPreset(workspace.rootPath, preset)
      log.info(`Permission preset for ${workspace.rootPath}: ${preset ?? 'none'}`)
      return { success: true }
    } catch (error) {
      log.error('Failed to set permission preset:', error)
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  // Remove a saved rule (Settings → Permissions → Saved rules)
  server.handle(RPC_CHANNELS.permissions.REMOVE_RULE, async (_ctx, workspaceId: string, rule: import('@nexgile/shared/agent/modes').PermissionRule) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return { success: false, error: 'Workspace not found' }
    const { PermissionRuleSchema } = await import('@nexgile/shared/agent/modes')
    const parsed = PermissionRuleSchema.safeParse(rule)
    if (!parsed.success) return { success: false, error: 'Invalid rule' }
    try {
      const { removePermissionRule } = await import('@nexgile/shared/agent')
      const removed = removePermissionRule(workspace.rootPath, parsed.data)
      if (removed === false) return { success: false, error: 'Rule not found' }
      if (parsed.data.effect === 'allow') deps.sessionManager.forgetAllowedCalls(workspace.id)
      log.info(`Removed permission rule ${parsed.data.effect} ${parsed.data.capability} "${parsed.data.match}" from ${workspace.rootPath}`)
      return { success: true }
    } catch (error) {
      log.error('Failed to remove permission rule:', error)
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
}
