/**
 * Source → server-config builder, shared by session startup and the pages
 * action executor.
 *
 * Turns LoadedSources into connectable MCP / in-process API server configs
 * with credentials resolved at build time and refresh wired for OAuth /
 * renew-endpoint sources. Extracted verbatim from SessionManager so pages
 * (which have no session) reuse the exact same credential path — one
 * implementation, no drift.
 */

import { createScopedLogger, CONSOLE_LOGGER, type Logger } from '@nexgile/server-core/runtime'
import {
  getSourceCredentialManager,
  getSourceServerBuilder,
  isApiOAuthProvider,
  hasRenewEndpoint,
  isRefreshableSource,
  loadSource,
  SERVER_BUILD_ERRORS,
  TokenRefreshManager,
  createTokenGetter,
  type LoadedSource,
  type SourceWithCredential,
  type SummarizeCallback,
} from '@nexgile/shared/sources'
import { ownSignInRuleOf, ownSignInsFor, ownSignInWords, type SourceTurn } from '@nexgile/shared/sources/own-sign-ins'
import { perf } from '@nexgile/shared/utils'
import { isProjectMcpApproved } from '@nexgile/shared/mcp-config/project-files'
import { withMarketplaceSecrets } from '@nexgile/shared/mcp-config/marketplace'
import { OUTSIDE_THREAD_HEADER } from '@nexgile/shared/threads/outside'
import { TASK_START_HEADER } from '@nexgile/shared/threads/task-starts'
import { getCredentialManager } from '@nexgile/shared/credentials'
import { fetchWithNewestKey } from './newest-key'

/** What only we may say to the platform: from which thread (DOR-3) and which run of a task (AUT-2) a call comes. */
const HEADERS_OF_OURS: ReadonlySet<string> = new Set([OUTSIDE_THREAD_HEADER, TASK_START_HEADER])

const NOBODYS_TURN: SourceTurn = { who: () => ({ kind: 'nobody' }), signInNeeded: ({ rule }) => ownSignInWords.page(rule) }

const defaultLog = createScopedLogger(CONSOLE_LOGGER, 'sources')

export async function buildServersFromSources(
  sources: LoadedSource[],
  sessionPath?: string,
  tokenRefreshManager?: TokenRefreshManager,
  summarize?: SummarizeCallback,
  log: Logger = defaultLog,
  /** For whom: a source that people sign in to themselves (CTL-7) is asked with their account. Without it, nobody known asks. */
  turn: SourceTurn = NOBODYS_TURN
) {
  // A server a project folder declares is never built (so never started) until the user
  // approved that folder's MCP files as they are now (MCP-03).
  sources = sources.filter((source) => {
    if (!source.config.projectMcp || isProjectMcpApproved(source.config.projectMcp.projectRoot)) return true
    log.info(`Not starting "${source.config.slug}": ${source.config.projectMcp.file} in ${source.config.projectMcp.projectRoot} is not approved`)
    return false
  })
  // Secret values of servers installed from the marketplace (MCP-02) live in the credential
  // store, never in mcp.json: add them to the server's environment or headers in memory.
  const withSecrets = async (source: LoadedSource): Promise<LoadedSource> => {
    if (!source.config.mcp || (!source.config.mcpJson && !source.config.projectMcp)) return source
    const mcp = await withMarketplaceSecrets(getCredentialManager(), source.config, source.config.mcp)
    return mcp === source.config.mcp ? source : { ...source, config: { ...source.config, mcp } }
  }
  const asKept = new Map(sources.map((source) => [source.config.slug, source]))
  sources = await Promise.all(sources.map(withSecrets))
  const span = perf.span('sources.buildServers', { count: sources.length })
  const credManager = getSourceCredentialManager()
  const serverBuilder = getSourceServerBuilder()

  // What people sign in to themselves (CTL-7). An API's tool asks with each call instead.
  const rules = new Map(sources.flatMap((source) => {
    const rule = ownSignInRuleOf(source)
    return rule ? [[source, rule] as const] : []
  }))
  const signIns = await ownSignInsFor([...rules.values()], turn)

  // Load credentials for all sources
  const sourcesWithCreds: SourceWithCredential[] = await Promise.all(
    sources.map(async (source) => {
      const rule = rules.get(source)
      const own = rule && { rule, signIn: signIns.get(rule.slug)!, turn }
      if (rule?.mode === 'own') return { source, own }
      return {
        source,
        token: await credManager.getToken(source),
        credential: await credManager.getApiCredential(source),
        ...(own ? { own } : {}),
      }
    })
  )
  span.mark('credentials.loaded')

  // Build token getter for refreshable sources (OAuth + renew-endpoint)
  // Uses TokenRefreshManager for unified refresh logic (DRY principle)
  const getTokenForSource = (source: LoadedSource) => {
    const provider = source.config.provider
    // Provider-specific OAuth (Google, Slack, Microsoft) or generic OAuth (authType: 'oauth')
    if (isApiOAuthProvider(provider) || source.config.api?.authType === 'oauth') {
      const manager = tokenRefreshManager ?? new TokenRefreshManager(credManager, {
        log: (msg) => log.debug(msg),
      })
      return createTokenGetter(manager, source)
    }
    // API renew endpoint — non-OAuth token refresh
    if (hasRenewEndpoint(source)) {
      const manager = tokenRefreshManager ?? new TokenRefreshManager(credManager, {
        log: (msg) => log.debug(msg),
      })
      return createTokenGetter(manager, source)
    }
    return undefined
  }

  // Per-request credential getter for non-OAuth / non-renew API sources
  // (bearer / header / query / basic auth).
  //
  // Without this, the in-process API tool captures the credential as a static
  // string at build time and keeps using it forever — meaning a fresh JWT
  // entered via source_credential_prompt is ignored until session restart.
  //
  // With this getter, every API call reads the latest credential from the
  // vault, so credential updates take effect on the next call. OAuth and
  // renew-endpoint sources have their own refresh logic via TokenRefreshManager
  // and are skipped here.
  const getCredentialForSource = (source: LoadedSource) => {
    if (source.config.type !== 'api') return undefined
    if (source.config.api?.authType === 'none') return undefined
    if (isApiOAuthProvider(source.config.provider)) return undefined
    if (source.config.api?.authType === 'oauth') return undefined
    if (hasRenewEndpoint(source)) return undefined
    return async () => credManager.getApiCredential(source)
  }

  // Pass sessionPath to enable saving large API responses to session folder
  const result = await serverBuilder.buildAll(
    sourcesWithCreds,
    getTokenForSource,
    sessionPath,
    summarize,
    getCredentialForSource,
  )
  // LST: a key that somebody replaces, or a sign-in that is renewed, while the agent works
  for (const [slug, server] of Object.entries(result.mcpServers)) {
    const kept = asKept.get(slug)
    if (!kept || server.type === 'stdio' || server.fetch) continue
    server.fetch = fetchWithNewestKey({
      used: server.headers ?? {},
      now: async (refused) => {
        // One of an mcp.json is kept there, and no folder of its own has it
        const there = kept.config.mcpJson || kept.config.projectMcp ? kept : loadSource(kept.workspaceRootPath, slug)
        if (!there || ownSignInRuleOf(there)?.mode === 'own') return null
        const source = await withSecrets(there)
        let token = await credManager.getToken(source)
        if (isRefreshableSource(source)) {
          const manager = tokenRefreshManager ?? new TokenRefreshManager(credManager, { log: (msg) => log.debug(msg) })
          token = (await manager.ensureFreshToken(source, refused?.Authorization?.replace(/^Bearer /, ''))).token ?? null
        }
        const now = serverBuilder.buildMcpServer(source, token, await credManager.getApiCredential(source))
        if (!now || now.type === 'stdio' || now.url !== server.url) return null
        return Object.fromEntries(Object.entries(now.headers ?? {}).filter(([name]) => !HEADERS_OF_OURS.has(name.toLowerCase())))
      },
    })
  }
  if (turn.headersFor) {
    for (const server of Object.values(result.mcpServers)) {
      if (server.type === 'stdio') continue
      const ours = await turn.headersFor(server.url)
      // The source's own words for a header of ours do not count, also where we have nothing to say
      const kept = Object.entries(server.headers ?? {}).filter(([name]) => !HEADERS_OF_OURS.has(name.toLowerCase()))
      if (Object.keys(ours).length > 0 || kept.length < Object.keys(server.headers ?? {}).length) server.headers = { ...Object.fromEntries(kept), ...ours }
    }
  }
  span.mark('servers.built')
  span.setMetadata('mcpCount', Object.keys(result.mcpServers).length)
  span.setMetadata('apiCount', Object.keys(result.apiServers).length)

  // Update source configs for auth errors so UI reflects actual state.
  // Re-classify AUTH_REQUIRED → TOKEN_EXPIRED when the credential is merely
  // expired-but-refreshable; in that case the refresh cycle handles recovery
  // and we must NOT prematurely mark the source as needing re-auth (#710).
  for (const error of result.errors) {
    if (error.error !== SERVER_BUILD_ERRORS.AUTH_REQUIRED) continue
    const source = sources.find(s => s.config.slug === error.sourceSlug)
    if (!source) continue

    const cred = await credManager.load(source)
    const isExpiredRefreshable =
      cred &&
      (credManager.isExpired(cred) || credManager.needsRefresh(cred)) &&
      (cred.refreshToken || hasRenewEndpoint(source))

    if (isExpiredRefreshable) {
      error.error = SERVER_BUILD_ERRORS.TOKEN_EXPIRED
      log.debug(`Source ${error.sourceSlug}: TOKEN_EXPIRED — refresh cycle will handle`)
      continue
    }

    credManager.markSourceNeedsReauth(source, 'Token missing or expired')
    log.info(`Marked source ${error.sourceSlug} as needing re-auth`)
  }

  // ${VAR} references that did not expand (issue #17). The Output panel already has each one.
  for (const warning of result.warnings ?? []) {
    log.warn(warning.message)
  }

  span.end()
  return result
}
