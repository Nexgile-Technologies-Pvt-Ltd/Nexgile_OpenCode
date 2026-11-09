/**
 * Search view handlers (E2-3, KR-11): find and replace in the files of a session's folder.
 *
 * Both run the bundled ripgrep on the workspace server, in a folder the code editor may open
 * files from (getWorkbenchAllowedDirs). A new search from a client cancels its running one.
 */

import {
  RPC_CHANNELS,
  type WorkbenchReplaceRequest,
  type WorkbenchReplaceResult,
  type WorkbenchSearchQuery,
  type WorkbenchSearchResult,
} from '@nexgile/shared/protocol'
import { resolveBackendHostTooling } from '@nexgile/shared/agent/backend'
import { existsSync } from 'fs'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import type { RequestContext as HandlerContext } from '../../transport/types'
import { getWorkbenchAllowedDirs } from './workbench'
import { replaceTextInRoots, resolveSearchRoot, searchTextInRoots } from '../../services/text-search'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.workbench.SEARCH_TEXT,
  RPC_CHANNELS.workbench.REPLACE_TEXT,
] as const

const runningSearches = new Map<string, AbortController>()

export function cleanupWorkbenchSearchForClient(clientId: string): void {
  runningSearches.get(clientId)?.abort()
  runningSearches.delete(clientId)
}

function callerWorkspaceId(ctx: HandlerContext, deps: HandlerDeps): string | null | undefined {
  return ctx.workspaceId ?? (ctx.webContentsId != null ? deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId) : undefined)
}

/**
 * The folders to search: `root`, and in a multi-root session (E2-10) the other folders in
 * `roots`. Each must be one the editor may open files from; repeats are dropped.
 */
async function resolveSearchRoots(query: { root: string; roots?: unknown }, allowedDirs: string[]): Promise<string[]> {
  const wanted = [query.root, ...(Array.isArray(query.roots) ? query.roots.filter((r): r is string => typeof r === 'string') : [])]
  const resolved: string[] = []
  for (const root of wanted) {
    const safe = await resolveSearchRoot(root, allowedDirs)
    if (!resolved.includes(safe)) resolved.push(safe)
  }
  return resolved
}

function ripgrepPath(deps: HandlerDeps): string {
  const { ripgrepPath: path } = resolveBackendHostTooling({
    hostRuntime: {
      appRootPath: deps.platform.appRootPath,
      resourcesPath: deps.platform.resourcesPath,
      isPackaged: deps.platform.isPackaged,
    },
  })
  if (!path || !existsSync(path)) throw new Error('Search is unavailable: ripgrep was not found')
  return path
}

export function registerWorkbenchSearchHandlers(server: RpcServer, deps: HandlerDeps): void {
  const log = deps.platform.logger

  server.handle(RPC_CHANNELS.workbench.SEARCH_TEXT, async (ctx, query: WorkbenchSearchQuery): Promise<WorkbenchSearchResult> => {
    // A newer search (or an emptied box) from the same window replaces the running one
    runningSearches.get(ctx.clientId)?.abort()
    runningSearches.delete(ctx.clientId)
    if (!query || typeof query.query !== 'string' || !query.query) return { files: [], totalMatches: 0 }
    const roots = await resolveSearchRoots(query, getWorkbenchAllowedDirs(deps, callerWorkspaceId(ctx, deps)))
    const controller = new AbortController()
    runningSearches.set(ctx.clientId, controller)
    try {
      return await searchTextInRoots(ripgrepPath(deps), { ...query, root: roots[0]! }, roots, { signal: controller.signal })
    } finally {
      if (runningSearches.get(ctx.clientId) === controller) runningSearches.delete(ctx.clientId)
    }
  })

  server.handle(RPC_CHANNELS.workbench.REPLACE_TEXT, async (ctx, request: WorkbenchReplaceRequest): Promise<WorkbenchReplaceResult> => {
    if (!request || typeof request.query !== 'string' || typeof request.replacement !== 'string') {
      throw new Error('Nothing to replace')
    }
    const roots = await resolveSearchRoots(request, getWorkbenchAllowedDirs(deps, callerWorkspaceId(ctx, deps)))
    const result = await replaceTextInRoots(ripgrepPath(deps), { ...request, root: roots[0]! }, roots)
    if (!request.dryRun && result.totalReplacements > 0) {
      log.info('[workbench] replaced', result.totalReplacements, 'matches in', result.files.length, 'files under', roots.join(', '))
    }
    return result
  })
}
