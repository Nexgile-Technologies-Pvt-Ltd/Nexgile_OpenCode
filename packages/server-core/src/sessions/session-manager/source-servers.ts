/**
 * Building MCP/API servers from sources, and refreshing expired source credentials.
 *
 * Split out of SessionManager.ts (issue #90); SessionManager.ts re-exports the public names.
 */

import { type LoadedSource, TokenRefreshManager } from '@nexgile/shared/sources'
import { buildServersFromSources as buildServersFromSourcesShared } from '../../sources/build-servers'
import type { SummarizeCallback } from '@nexgile/shared/sources'
import type { SourceTurn } from '@nexgile/shared/sources/own-sign-ins'
import { sessionLog } from './runtime'
import { projectSourceFor } from '@nexgile/shared/mcp-config'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import type { ManagedSession } from './managed-session'

/** The folder whose project MCP files a session uses (MCP-03): its working directory, else the workspace default. */
export function sessionProjectRoot(managed: Pick<ManagedSession, 'workspace' | 'workingDirectory'>): string {
  return resolveNexgileProjectRoot({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory })
}

/**
 * Drops servers other folders declare: a session only gets its own folder's project MCP servers, and in a worktree
 * those as the worktree declares them, run in it. Call it before `isSourceUsable`, which asks for that folder's approval.
 */
export function sourcesForSession<T extends LoadedSource>(managed: Pick<ManagedSession, 'workspace' | 'workingDirectory'>, sources: T[]): T[] {
  if (!sources.some(s => s.config.projectMcp)) return sources
  const root = sessionProjectRoot(managed)
  return sources.map(s => projectSourceFor(s, root)).filter(s => s !== null)
}

/**
 * Build MCP and API servers from sources using the new unified modules.
 * Handles credential loading and server building in one step.
 * When auth errors occur, updates source configs to reflect actual state.
 *
 * @param sources - Sources to build servers for
 * @param sessionPath - Optional path to session folder for saving large API responses
 * @param tokenRefreshManager - Optional TokenRefreshManager for OAuth token refresh
 */
/**
 * Session-flavored wrapper around the shared builder: keeps the ~7 existing
 * call sites unchanged while routing logs through sessionLog. The
 * implementation lives in ../sources/build-servers.ts so the pages action
 * executor uses the exact same credential path.
 */
export async function buildServersFromSources(
  sources: LoadedSource[],
  sessionPath?: string,
  tokenRefreshManager?: TokenRefreshManager,
  summarize?: SummarizeCallback,
  /** For whom (CTL-7). */
  turn?: SourceTurn
) {
  return buildServersFromSourcesShared(sources, sessionPath, tokenRefreshManager, summarize, sessionLog, turn)
}

/**
 * Result of expired-credential refresh.
 */
export interface RefreshExpiredCredentialsResult {
  /** Number of sources whose tokens were successfully refreshed */
  refreshedCount: number
  /** Sources that failed to refresh (for warning display) */
  failedSources: Array<{ slug: string; reason: string }>
}

/**
 * Refresh expired OAuth / renew-endpoint tokens for the given sources.
 *
 * Side effects (carried by `TokenRefreshManager.ensureFreshToken`):
 * - Success: source.config.isAuthenticated = true (in-memory + on disk).
 * - Failure: source.config.isAuthenticated = false + connectionStatus = 'needs_auth'
 *   (in-memory + on disk), so isSourceUsable() returns false and the source is
 *   excluded from intendedSlugs by callers.
 *
 * The caller is responsible for building servers AFTER this returns — that way
 * a single fresh build sees the correct credentials and the correct usable set.
 * Issue #710.
 */
export async function refreshExpiredCredentials(
  sources: LoadedSource[],
  tokenRefreshManager: TokenRefreshManager
): Promise<RefreshExpiredCredentialsResult> {
  sessionLog.debug('[OAuth] Checking if any tokens need refresh')

  const needRefresh = await tokenRefreshManager.getSourcesNeedingRefresh(sources)
  if (needRefresh.length === 0) {
    return { refreshedCount: 0, failedSources: [] }
  }

  sessionLog.debug(`[OAuth] Refreshing ${needRefresh.length} source(s): ${needRefresh.map(s => s.config.slug).join(', ')}`)

  const { refreshed, failed } = await tokenRefreshManager.refreshSources(needRefresh)

  const failedSources = failed.map(({ source, reason }) => ({
    slug: source.config.slug,
    reason,
  }))

  return { refreshedCount: refreshed.length, failedSources }
}
