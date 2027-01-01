import { createHash } from 'node:crypto'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getArtifactService } from '../../artifacts/service'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import type { PageActionRequest } from '@nexgile/shared/pages'
import type { PageActionBroker, PageActionExecutors } from '@nexgile/shared/pages'
import { ownApiSend, ownSignInRuleOf } from '@nexgile/shared/sources/own-sign-ins'
import { assertPageSourceUsable, pageTurn } from '../../pages/source-gate'
import { authorOf, personBehind } from '../message-author'
import { fromPerson } from '../../sessions/session-manager/turn-persons'
import { sharingRefusal } from '@nexgile/shared/rule-sets/in-force'
import { claudeArtifactKeyGrant } from './claude-artifact-key-grant'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.pages.GET,
  RPC_CHANNELS.pages.GET_ONE,
  RPC_CHANNELS.pages.CREATE,
  RPC_CHANNELS.pages.UPDATE,
  RPC_CHANNELS.pages.DELETE,
  RPC_CHANNELS.pages.GET_CONTENT,
  RPC_CHANNELS.pages.SET_CONTENT,
  RPC_CHANNELS.pages.GET_DATA,
  RPC_CHANNELS.pages.LIST_GRANTS,
  RPC_CHANNELS.pages.ISSUE_GRANT,
  RPC_CHANNELS.pages.REVOKE_GRANT,
  RPC_CHANNELS.pages.CREATE_LEASE,
  RPC_CHANNELS.pages.RELEASE_LEASE,
  RPC_CHANNELS.pages.EXECUTE_ACTION,
  RPC_CHANNELS.pages.CANCEL_ACTION,
  RPC_CHANNELS.pages.EXPORT_HTML,
  RPC_CHANNELS.pages.PUBLISH_CLAUDE_ARTIFACT,
  RPC_CHANNELS.pages.GET_THUMBNAIL,
  RPC_CHANNELS.pages.REGENERATE_THUMBNAIL,
] as const

/** Cap on action response bodies returned to the renderer */
const ACTION_BODY_MAX_CHARS = 512 * 1024

/**
 * Options for the MCP pool a workspace's Pages actions use. Page actions start local (stdio) MCP
 * servers too, so they follow Settings > Sandbox like a session's pool (issue #11), with the
 * workspace folder as their writable directory.
 */
export function pagesMcpPoolOptions(workspaceRootPath: string, debug?: (msg: string) => void) {
  return {
    ...(debug ? { debug } : {}),
    workspaceRootPath,
    sandbox: { sessionId: `pages-${createHash('sha256').update(workspaceRootPath).digest('hex').slice(0, 12)}` },
  }
}

export function registerPagesHandlers(server: RpcServer, deps: HandlerDeps): void {
  const log = deps.platform.logger

  // One broker per workspace: render leases and in-flight actions are
  // in-memory state scoped to the hosting process.
  const brokers = new Map<string, PageActionBroker>()

  // One MCP client pool per workspace, shared by all of its pages and
  // independent of session pools. Clients live until the process exits
  // (same lifetime as the brokers above).
  const mcpPools = new Map<string, import('@nexgile/shared/mcp').McpClientPool>()

  /** ART-10: a page is an html artifact; after a page write through this RPC its artifact follows. */
  async function artifactFollows(workspaceId: string, workspaceRootPath: string, pageSlug: string, deleted = false): Promise<void> {
    const workspace = { id: workspaceId, rootPath: workspaceRootPath }
    try {
      if (deleted) getArtifactService().pageDeleted(workspace, pageSlug)
      else await getArtifactService().syncPage(workspace, pageSlug, { kind: 'user' })
    } catch (error) {
      log.warn(`The artifact of page ${pageSlug} did not follow: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  async function broadcastChanged(workspaceId: string, workspaceRootPath: string): Promise<void> {
    const { loadWorkspacePages } = await import('@nexgile/shared/pages')
    const pages = loadWorkspacePages(workspaceRootPath)
    pushTyped(server, RPC_CHANNELS.pages.CHANGED, { to: 'workspace', workspaceId }, workspaceId, pages)
  }

  /**
   * API executor for the action bridge. Resolves the source + credential
   * lazily per call (same seams sessions use), so tokens refresh correctly
   * and never leave the host process.
   */
  function buildApiExecutor(workspaceRootPath: string): NonNullable<PageActionExecutors['executeApi']> {
    // One refresh manager per workspace executor so failed-refresh cooldowns
    // survive across calls instead of resetting on every action.
    let refreshManager: import('@nexgile/shared/sources').TokenRefreshManager | undefined
    return async (invocation, { signal, by }) => {
      const {
        loadSource,
        getSourceCredentialManager,
        getSourceServerBuilder,
        isApiOAuthProvider,
        hasRenewEndpoint,
        TokenRefreshManager,
        createTokenGetter,
        executeApiRequest,
      } = await import('@nexgile/shared/sources')

      const source = loadSource(workspaceRootPath, invocation.sourceSlug)
      if (!source || source.config.type !== 'api') {
        throw new Error(`API source not found: ${invocation.sourceSlug}`)
      }
      // Fail fast with the stable source-auth-required error instead of
      // letting the request die on a 401 or a refresh timeout downstream.
      assertPageSourceUsable(source)

      const credManager = getSourceCredentialManager()
      const apiConfig = getSourceServerBuilder().buildApiConfig(source)
      const rule = ownSignInRuleOf(source)
      const send = rule ? ownApiSend(rule, pageTurn(by), () => source.config.isAuthenticated === true) : undefined

      // Credential resolution mirrors SessionManager.buildServersFromSources:
      // refreshable sources get a TokenRefreshManager-backed getter, plain
      // API sources read the vault per request, 'none' uses no credential.
      let credentialSource: import('@nexgile/shared/sources').ApiCredentialSource
      if (isApiOAuthProvider(source.config.provider) || source.config.api?.authType === 'oauth' || hasRenewEndpoint(source)) {
        refreshManager ??= new TokenRefreshManager(credManager, { log: (msg: string) => log.info(msg) })
        credentialSource = createTokenGetter(refreshManager, source)
      } else if (source.config.api?.authType === 'none' || !source.config.api?.authType) {
        credentialSource = ''
      } else {
        credentialSource = async () => credManager.getApiCredential(source)
      }

      let outcome: Awaited<ReturnType<typeof executeApiRequest>>
      try {
        outcome = await executeApiRequest(
          apiConfig,
          credentialSource,
          { path: invocation.path, method: invocation.method, params: invocation.params },
          { signal, send },
        )
      } catch (err) {
        // A failed token refresh inside the request marks the source
        // needs_auth — reload and surface the stable auth error so this
        // very call already tells the page (and matches the banner).
        const fresh = loadSource(workspaceRootPath, invocation.sourceSlug)
        if (fresh) assertPageSourceUsable(fresh)
        throw err
      }

      // Shape the body for the renderer: parse JSON when it is JSON, cap size.
      let text = outcome.buffer.toString('utf-8')
      const truncated = text.length > ACTION_BODY_MAX_CHARS
      if (truncated) {
        text = `${text.slice(0, ACTION_BODY_MAX_CHARS)}…[truncated]`
      }
      let body: unknown = text
      if (!truncated && outcome.contentType?.toLowerCase().includes('json')) {
        try { body = JSON.parse(text) } catch { /* leave as text */ }
      }
      return { status: outcome.status, ok: outcome.ok, body }
    }
  }

  async function getBroker(workspaceId: string, workspaceRootPath: string): Promise<PageActionBroker> {
    const existing = brokers.get(workspaceRootPath)
    if (existing) return existing

    const { PageActionBroker } = await import('@nexgile/shared/pages')
    const { loadWorkspaceSources } = await import('@nexgile/shared/sources')

    let activeSourceSlugs: string[] = []
    try {
      activeSourceSlugs = loadWorkspaceSources(workspaceRootPath).map((source) => source.config.slug)
    } catch {
      // Policy annotation degrades gracefully without per-source permissions
    }

    const { McpClientPool } = await import('@nexgile/shared/mcp')
    const { createPagesMcpExecutor } = await import('../../pages/mcp-executor')
    const { createPagesScriptExecutor } = await import('../../pages/script-executor-bridge')
    let mcpPool = mcpPools.get(workspaceRootPath)
    if (!mcpPool) {
      mcpPool = new McpClientPool(pagesMcpPoolOptions(workspaceRootPath, (msg) => log.debug(`[pages] ${msg}`)))
      mcpPools.set(workspaceRootPath, mcpPool)
    }

    const broker = new PageActionBroker({
      executors: {
        executeApi: buildApiExecutor(workspaceRootPath),
        executeMcp: createPagesMcpExecutor({ workspaceRootPath, pool: mcpPool, personPool: () => new McpClientPool(pagesMcpPoolOptions(workspaceRootPath)), log }),
        executeScript: createPagesScriptExecutor({ workspaceRootPath, log }),
      },
      permissionsContext: { workspaceRootPath, activeSourceSlugs },
    })
    brokers.set(workspaceRootPath, broker)
    log.info(`Created page action broker for workspace ${workspaceId}`)
    return broker
  }

  // List all pages for a workspace
  server.handle(RPC_CHANNELS.pages.GET, async (_ctx, workspaceId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) {
      log.error(`PAGES_GET: Workspace not found: ${workspaceId}`)
      return []
    }
    const { loadWorkspacePages } = await import('@nexgile/shared/pages')
    return loadWorkspacePages(workspace.rootPath)
  })

  // Get one page (by slug or id)
  server.handle(RPC_CHANNELS.pages.GET_ONE, async (_ctx, workspaceId: string, pageIdOrSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return null
    const { loadPage, loadPageById } = await import('@nexgile/shared/pages')
    return loadPage(workspace.rootPath, pageIdOrSlug)
      ?? loadPageById(workspace.rootPath, pageIdOrSlug)
  })

  // Create a new page
  server.handle(RPC_CHANNELS.pages.CREATE, async (_ctx, workspaceId: string, input: import('@nexgile/shared/pages').CreatePageInput) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    // ART-37: a page is an html artifact; none is made while the policy does not allow one
    const { getArtifactsPolicyState } = await import('@nexgile/shared/config/storage')
    const { artifactTypeRefusal } = await import('@nexgile/shared/artifacts/policy')
    const refusal = artifactTypeRefusal(getArtifactsPolicyState(), 'html')
    if (refusal) throw new Error(refusal)
    const { createPage } = await import('@nexgile/shared/pages')
    const page = createPage(workspace.rootPath, {
      name: input.name?.trim() || 'New Page',
      description: input.description,
      kind: input.kind,
      projectId: input.projectId,
      content: input.content,
      refresh: input.refresh,
    })
    await artifactFollows(workspace.id, workspace.rootPath, page.slug)
    deps.sessionManager.notifyConfigFileChange(workspace.rootPath, `artifacts/${page.slug}/page.json`)
    await broadcastChanged(workspaceId, workspace.rootPath)
    // A page created with inline content gets a poster; empty pages wait for content.
    if (input.content !== undefined) {
      deps.sessionManager.enqueuePageThumbnail(workspaceId, workspace.rootPath, page.slug)
    }
    log.info(`Created page: ${page.slug}`)
    return page
  })

  // Update page metadata/refresh spec (managed fields excluded). Slug stays stable.
  server.handle(RPC_CHANNELS.pages.UPDATE, async (
    _ctx,
    workspaceId: string,
    pageSlug: string,
    patch: import('@nexgile/shared/pages').UpdatePagePatch,
  ) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { updatePage } = await import('@nexgile/shared/pages')
    const updated = updatePage(workspace.rootPath, pageSlug, patch)
    await artifactFollows(workspace.id, workspace.rootPath, pageSlug)
    deps.sessionManager.notifyConfigFileChange(workspace.rootPath, `artifacts/${pageSlug}/page.json`)
    await broadcastChanged(workspaceId, workspace.rootPath)
    return updated
  })

  // Delete a page (content, data, and grants go with the folder). Shared with
  // the delete_page session tool.
  server.handle(RPC_CHANNELS.pages.DELETE, async (_ctx, workspaceId: string, pageSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { deleteLocalPage } = await import('@nexgile/shared/pages')
    const { publicCopyMayRemain } = await deleteLocalPage(workspace.rootPath, pageSlug)
    await artifactFollows(workspace.id, workspace.rootPath, pageSlug, true)
    deps.sessionManager.notifyConfigFileChange(workspace.rootPath, `artifacts/${pageSlug}/page.json`)
    await broadcastChanged(workspaceId, workspace.rootPath)
    log.info(`Deleted page ${pageSlug}`)
    return { publicCopyMayRemain }
  })

  // Read page content (for editing/inspection — rendering should use CREATE_LEASE)
  server.handle(RPC_CHANNELS.pages.GET_CONTENT, async (_ctx, workspaceId: string, pageSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return { content: null }
    const { loadPageContent, loadPageConfig } = await import('@nexgile/shared/pages')
    return {
      content: loadPageContent(workspace.rootPath, pageSlug),
      contentDigest: loadPageConfig(workspace.rootPath, pageSlug)?.contentDigest,
    }
  })

  // Write page content (updates contentDigest; existing grants go stale by design)
  server.handle(RPC_CHANNELS.pages.SET_CONTENT, async (_ctx, workspaceId: string, pageSlug: string, content: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { savePageContent } = await import('@nexgile/shared/pages')
    const updated = savePageContent(workspace.rootPath, pageSlug, content)
    await artifactFollows(workspace.id, workspace.rootPath, pageSlug)
    deps.sessionManager.notifyConfigFileChange(workspace.rootPath, `artifacts/${pageSlug}/page.json`)
    await broadcastChanged(workspaceId, workspace.rootPath)
    deps.sessionManager.enqueuePageThumbnail(workspaceId, workspace.rootPath, pageSlug)
    return updated
  })

  // Read the page's data snapshot (cross-process contract written by refresh scripts)
  server.handle(RPC_CHANNELS.pages.GET_DATA, async (_ctx, workspaceId: string, pageSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return null
    const { readPageDataSnapshot } = await import('@nexgile/shared/pages')
    return readPageDataSnapshot(workspace.rootPath, pageSlug)
  })

  // List persisted grants (validity — digest/expiry — is enforced at execution time)
  server.handle(RPC_CHANNELS.pages.LIST_GRANTS, async (_ctx, workspaceId: string, pageSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return []
    const { loadPageConfig } = await import('@nexgile/shared/pages')
    return loadPageConfig(workspace.rootPath, pageSlug)?.grants ?? []
  })

  // Persist a user-approved grant (approval UX happens in the caller)
  server.handle(RPC_CHANNELS.pages.ISSUE_GRANT, async (
    _ctx,
    workspaceId: string,
    pageSlug: string,
    input: import('@nexgile/shared/pages').AddPageGrantInput,
  ) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { addPageGrant } = await import('@nexgile/shared/pages')
    const grant = addPageGrant(workspace.rootPath, pageSlug, input)
    deps.sessionManager.notifyConfigFileChange(workspace.rootPath, `artifacts/${pageSlug}/page.json`)
    await broadcastChanged(workspaceId, workspace.rootPath)
    const target = grant.action.kind === 'script' ? grant.action.script : grant.action.sourceSlug
    log.info(`Issued page grant ${grant.id} on ${pageSlug} (${grant.action.kind}:${target})`)
    return grant
  })

  // Revoke a grant
  server.handle(RPC_CHANNELS.pages.REVOKE_GRANT, async (_ctx, workspaceId: string, pageSlug: string, grantId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { revokePageGrant } = await import('@nexgile/shared/pages')
    const removed = revokePageGrant(workspace.rootPath, pageSlug, grantId)
    if (removed) {
      deps.sessionManager.notifyConfigFileChange(workspace.rootPath, `artifacts/${pageSlug}/page.json`)
      await broadcastChanged(workspaceId, workspace.rootPath)
      log.info(`Revoked page grant ${grantId} on ${pageSlug}`)
    }
    return removed
  })

  // Issue a render lease. Returns the lease AND the exact content it is bound
  // to — the renderer must render THIS content string (not a separately
  // fetched copy), closing the read/lease race.
  server.handle(RPC_CHANNELS.pages.CREATE_LEASE, async (_ctx, workspaceId: string, pageSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { loadPageContent, computePageContentDigest } = await import('@nexgile/shared/pages')

    const content = loadPageContent(workspace.rootPath, pageSlug)
    if (content === null) throw new Error(`Page has no content: ${pageSlug}`)

    const broker = await getBroker(workspaceId, workspace.rootPath)
    const lease = broker.createLease({ pageSlug, contentDigest: computePageContentDigest(content) })
    return { lease, content }
  })

  // Release a render lease (page unmounted)
  server.handle(RPC_CHANNELS.pages.RELEASE_LEASE, async (_ctx, workspaceId: string, leaseId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return
    const broker = await getBroker(workspaceId, workspace.rootPath)
    broker.releaseLease(leaseId)
  })

  // Execute a granted source action. Page config is re-read from disk per
  // request so revocations and content changes apply immediately.
  server.handle(RPC_CHANNELS.pages.EXECUTE_ACTION, async (ctx, workspaceId: string, request: PageActionRequest) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { loadPageConfig } = await import('@nexgile/shared/pages')

    const page = loadPageConfig(workspace.rootPath, request.pageSlug)
    if (!page) throw new Error(`Page not found: ${request.pageSlug}`)

    const broker = await getBroker(workspaceId, workspace.rootPath)
    return broker.executeAction(page, request, authorOf(ctx.principal)?.id)
  })

  // Cancel an in-flight action
  server.handle(RPC_CHANNELS.pages.CANCEL_ACTION, async (_ctx, workspaceId: string, requestId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return false
    const broker = await getBroker(workspaceId, workspace.rootPath)
    return broker.cancelAction(requestId)
  })

  // ------------------------------------------------------------------
  // Export (pages are not published online: issue #4)
  // ------------------------------------------------------------------

  // Export a page as one offline HTML file (issue #4, CW-21): the page with its
  // current data snapshot and a stand-in for the host bridge. The desktop app
  // saves it, or prints it to PDF, where the user picks.
  server.handle(RPC_CHANNELS.pages.EXPORT_HTML, async (_ctx, workspaceId: string, pageSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { loadPageConfig, loadPageContent, readPageDataSnapshot } = await import('@nexgile/shared/pages')
    const config = loadPageConfig(workspace.rootPath, pageSlug)
    if (!config) throw new Error(`Page not found: ${pageSlug}`)
    const content = loadPageContent(workspace.rootPath, pageSlug)
    if (content === null) throw new Error(`Page ${pageSlug} has no content yet`)
    const { buildPageExportHtml } = await import('@nexgile/shared/export')
    // The kit files the page names go into the file itself, so the export works offline anywhere (ART-09)
    const { bundledArtifactKitStore, inlineArtifactKit, kitReaderOf } = await import('@nexgile/shared/artifacts/kit')
    const withKit = await inlineArtifactKit(content, kitReaderOf(bundledArtifactKitStore(), failure => log.warn(`[pages] export of ${pageSlug}: ${failure.message}`)))
    return buildPageExportHtml({
      slug: config.slug,
      title: config.name,
      kind: config.kind,
      content: withKit,
      snapshot: config.kind === 'static' ? null : readPageDataSnapshot(workspace.rootPath, pageSlug),
    })
  })

  // Publish (or update) the page as a claude.ai artifact through Claude Code's
  // Artifact tool, authenticated with the Claude account connection the
  // renderer's button is gated on (same credential resolution as chats).
  server.handle(RPC_CHANNELS.pages.PUBLISH_CLAUDE_ARTIFACT, async (ctx, workspaceId: string, pageSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { getLlmConnections, getDefaultLlmConnection, getMiniModel, getDefaultSummarizationModel, findClaudeArtifactConnection, resolveAuthEnvVars } =
      await import('@nexgile/shared/config')
    const { CLAUDE_ARTIFACT_AUTH_REQUIRED_MESSAGE, ClaudeArtifactError, publishPageAsClaudeArtifact } =
      await import('@nexgile/shared/pages/claude-artifact')
    // ART-37: the organisation may keep pages from being published to claude.ai
    const { getArtifactsPolicyState } = await import('@nexgile/shared/config/storage')
    if (!getArtifactsPolicyState().publishToClaude) {
      throw new ClaudeArtifactError('ARTIFACT_UNAVAILABLE', getArtifactsPolicyState().enabled
        ? 'Your organisation does not allow publishing pages to claude.ai.'
        : 'Artifacts are turned off, so pages cannot be published to claude.ai.')
    }
    // CTL-6: how far the sets of rules let this person share
    const refused = sharingRefusal(fromPerson(personBehind(ctx.principal)), 'public')
    if (refused) throw new ClaudeArtifactError('ARTIFACT_UNAVAILABLE', refused)
    const connection = findClaudeArtifactConnection(getLlmConnections(), getDefaultLlmConnection())
    if (!connection) {
      throw new ClaudeArtifactError('ARTIFACT_UNAVAILABLE', 'Connect a Claude account in Settings → AI to publish artifacts.')
    }
    const { getCredentialManager } = await import('@nexgile/shared/credentials')
    const { getValidClaudeOAuthToken } = await import('@nexgile/shared/auth')
    const auth = await resolveAuthEnvVars(connection, connection.slug, getCredentialManager(), getValidClaudeOAuthToken)
    if (!auth.success) {
      log.warn(`[pages] Claude artifact auth for ${connection.slug} failed: ${auth.warning}`)
      throw new ClaudeArtifactError('ARTIFACT_AUTH_REQUIRED', CLAUDE_ARTIFACT_AUTH_REQUIRED_MESSAGE)
    }
    // In the cloud runner the CLI gets the key proxy and a token, revoked when the publish ends (RUN-20)
    const authEnv = { ...auth.envVars }
    const releaseKeyGrant = await claudeArtifactKeyGrant(authEnv, 'pages', connection.slug)
    let updated: Awaited<ReturnType<typeof publishPageAsClaudeArtifact>>
    try {
      updated = await publishPageAsClaudeArtifact({
        workspaceRootPath: workspace.rootPath,
        pageSlug,
        model: getMiniModel(connection) ?? getDefaultSummarizationModel(),
        authEnv,
      })
    } finally {
      releaseKeyGrant()
    }
    log.info(`[pages] published ${pageSlug} as Claude artifact ${updated.claudeArtifact?.url}`)
    deps.sessionManager.notifyConfigFileChange(workspace.rootPath, `artifacts/${pageSlug}/page.json`)
    await broadcastChanged(workspaceId, workspace.rootPath)
    return updated
  })

  // ------------------------------------------------------------------
  // Thumbnails (cached poster). Generation is Electron-main-only; these
  // handlers serve the stored file and enqueue regeneration (a no-op on hosts
  // without an injected capturer).
  // ------------------------------------------------------------------

  // Read a page's poster as a data URL, but ONLY when it is fresh (the stored
  // digest matches the current content). Stale/missing → null → tile falls back.
  server.handle(RPC_CHANNELS.pages.GET_THUMBNAIL, async (_ctx, workspaceId: string, pageSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return null
    const { loadPageConfig, getPageThumbnailPath, isThumbnailFresh } = await import('@nexgile/shared/pages')
    const config = loadPageConfig(workspace.rootPath, pageSlug)
    if (!config || !isThumbnailFresh(config)) return null
    const path = getPageThumbnailPath(workspace.rootPath, pageSlug)
    const { readFileSync, existsSync } = await import('@nexgile/shared/utils/guarded-fs')
    if (!existsSync(path)) return null
    try {
      const b64 = readFileSync(path).toString('base64')
      return { dataUrl: `data:image/jpeg;base64,${b64}`, digest: config.contentDigest! }
    } catch {
      return null
    }
  })

  // Manually request a (re)capture (e.g. an agent/user "refresh preview").
  server.handle(RPC_CHANNELS.pages.REGENERATE_THUMBNAIL, async (_ctx, workspaceId: string, pageSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return false
    deps.sessionManager.enqueuePageThumbnail(workspaceId, workspace.rootPath, pageSlug)
    return true
  })
}
