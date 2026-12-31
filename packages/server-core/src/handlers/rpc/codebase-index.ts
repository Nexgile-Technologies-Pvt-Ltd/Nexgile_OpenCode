/**
 * The hosted code index's channels (SAG-07 step 2), registered by the cloud runner only (`registerRunnerHandlers`;
 * the desktop never calls this). platform-api's `code-index` service is the only caller (the cloud table marks the
 * channels `callers: 'platform'`):
 *
 * - `codebaseIndex:status` (workspaceId) → `CodeIndexRepoStatus[]`;
 * - `codebaseIndex:refresh` (workspaceId, `CodeIndexRefreshRequest`) → `CodeIndexRepoStatus` once the refresh ran
 *   (a refresh that failed answers its status with `lastError`, the previous index kept);
 * - `codebaseIndex:search` (workspaceId, `CodeIndexSearchRequest`) → `CodeIndexSearchResult`, hit texts masked;
 * - `codebaseIndex:apiCalls` (workspaceId, `ApiCallsRequest`) → `ApiCallsAnswer`: who calls the routes of an API in the
 *   repository's files (IMP-4), as places and names.
 * - `codebaseIndex:pack` (workspaceId, `CodePackRequest`) → `CodePackAnswer` and `codebaseIndex:packRead` (workspaceId,
 *   `CodePackReadRequest`) → `CodePackPiece`: the index or the code graph as one file that platform-api keeps (WIS-1).
 *
 * The arguments reach `git`, so they are checked before anything runs: `repository` must be one of the roots' names
 * exactly (`unknown_repository`, so no path is built from it), `commit` a full hex id (`invalid_commit`, never read as
 * an option), `query`, `maxHits`, `maxChars` and `paths` within their limits (`invalid_argument`). A refusal is a
 * `HANDLER_ERROR` whose message starts with the code and whose `data.reason` is the code.
 *
 * A runner without GitHub access has no index (`indexes` null): the status is empty and every refresh or search is
 * `unknown_repository`, since no repository is connected.
 *
 * `workspaceId` is the runner's one local workspace (SAG-01's `runnerWorkspaceId`); a runner serves one workspace, so
 * it only has to exist.
 */
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import {
  checkApiCallsRequest,
  checkCodeIndexRefreshRequest,
  checkCodeIndexSearchRequest,
  checkCodePackReadRequest,
  checkCodePackRequest,
  CodedError,
  CodeIndexRequestError,
  RPC_CHANNELS,
  type ApiCallsAnswer,
  type CodeIndexRepoStatus,
  type CodeIndexSearchResult,
  type CodePackAnswer,
  type CodePackPiece,
} from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { CodePackSource, RepoCodeIndexes } from '../../services/code-index'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.codebaseIndex.STATUS,
  RPC_CHANNELS.codebaseIndex.REFRESH,
  RPC_CHANNELS.codebaseIndex.SEARCH,
  RPC_CHANNELS.codebaseIndex.API_CALLS,
  RPC_CHANNELS.codebaseIndex.PACK,
  RPC_CHANNELS.codebaseIndex.PACK_READ,
] as const

/** What the handlers use of the runner's code indexes. */
export type CodebaseIndexes = Pick<RepoCodeIndexes, 'repositories' | 'status' | 'refresh' | 'search' | 'apiCalls'>

function refusal(error: unknown): unknown {
  if (error instanceof CodeIndexRequestError) return new CodedError('HANDLER_ERROR', `${error.code}: ${error.message}`, { reason: error.code })
  return error
}

function checkWorkspace(workspaceId: unknown): { rootPath: string } {
  const workspace = typeof workspaceId === 'string' ? getWorkspaceByNameOrId(workspaceId) : null
  if (!workspace) throw new CodedError('HANDLER_ERROR', 'unknown_workspace: Workspace not found.', { reason: 'unknown_workspace' })
  return workspace
}

export function registerCodebaseIndexHandlers(server: RpcServer, indexes: CodebaseIndexes | null, packs: CodePackSource | null = null): void {
  const repositories = () => indexes?.repositories() ?? []

  server.handle(RPC_CHANNELS.codebaseIndex.STATUS, async (_ctx, workspaceId: unknown): Promise<CodeIndexRepoStatus[]> => {
    checkWorkspace(workspaceId)
    return indexes?.status() ?? []
  })

  server.handle(RPC_CHANNELS.codebaseIndex.REFRESH, async (_ctx, workspaceId: unknown, raw: unknown): Promise<CodeIndexRepoStatus> => {
    checkWorkspace(workspaceId)
    let request
    try {
      request = checkCodeIndexRefreshRequest(raw, repositories())
    } catch (error) {
      throw refusal(error)
    }
    // repositories() is empty without indexes, so the check above has already refused
    return indexes!.refresh(request)
  })

  server.handle(RPC_CHANNELS.codebaseIndex.SEARCH, async (_ctx, workspaceId: unknown, raw: unknown): Promise<CodeIndexSearchResult> => {
    checkWorkspace(workspaceId)
    let request
    try {
      request = checkCodeIndexSearchRequest(raw, repositories())
    } catch (error) {
      throw refusal(error)
    }
    return indexes!.search(request)
  })

  server.handle(RPC_CHANNELS.codebaseIndex.API_CALLS, async (_ctx, workspaceId: unknown, raw: unknown): Promise<ApiCallsAnswer> => {
    checkWorkspace(workspaceId)
    let request
    try {
      request = checkApiCallsRequest(raw, repositories())
    } catch (error) {
      throw refusal(error)
    }
    return indexes!.apiCalls(request)
  })

  server.handle(RPC_CHANNELS.codebaseIndex.PACK, async (_ctx, workspaceId: unknown, raw: unknown): Promise<CodePackAnswer> => {
    const { rootPath } = checkWorkspace(workspaceId)
    try {
      const request = checkCodePackRequest(raw)
      return packs ? await packs.ask(request, rootPath) : { state: 'failed', code: 'unknown_repository' }
    } catch (error) {
      throw refusal(error)
    }
  })

  server.handle(RPC_CHANNELS.codebaseIndex.PACK_READ, async (_ctx, workspaceId: unknown, raw: unknown): Promise<CodePackPiece> => {
    checkWorkspace(workspaceId)
    try {
      const request = checkCodePackReadRequest(raw)
      return packs?.read(request) ?? { data: null }
    } catch (error) {
      throw refusal(error)
    }
  })
}
