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
import { replaceText, resolveSearchRoot, searchText } from '../../services/text-search'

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
    const root = await resolveSearchRoot(query.root, getWorkbenchAllowedDirs(deps, callerWorkspaceId(ctx, deps)))
    const controller = new AbortController()
    runningSearches.set(ctx.clientId, controller)
    try {
      return await searchText(ripgrepPath(deps), { ...query, root }, { signal: controller.signal })
    } finally {
      if (runningSearches.get(ctx.clientId) === controller) runningSearches.delete(ctx.clientId)
    }
  })

  server.handle(RPC_CHANNELS.workbench.REPLACE_TEXT, async (ctx, request: WorkbenchReplaceRequest): Promise<WorkbenchReplaceResult> => {
    if (!request || typeof request.query !== 'string' || typeof request.replacement !== 'string') {
      throw new Error('Nothing to replace')
    }
    const root = await resolveSearchRoot(request.root, getWorkbenchAllowedDirs(deps, callerWorkspaceId(ctx, deps)))
    const result = await replaceText(ripgrepPath(deps), { ...request, root })
    if (!request.dryRun && result.totalReplacements > 0) {
      log.info('[workbench] replaced', result.totalReplacements, 'matches in', result.files.length, 'files under', root)
    }
    return result
  })
}
