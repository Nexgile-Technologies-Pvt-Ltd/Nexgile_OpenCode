/**
 * What uses a piece of code or data, for people (DBR-4): `codeGraph:uses` (workspaceId, `CodeUsesRequest`) →
 * `CodeUsesAnswer`; and what a change reaches (IMP-1): `codeGraph:reach` (workspaceId, `CodeReachRequest`) →
 * `CodeReachAnswer`. Registered by the cloud runner only and called by platform-api's `code-index` service only.
 *
 * The request is checked before anything runs, as the code index's are (`codebase-index.ts`): a repository that is not
 * connected is `unknown_repository`, a value out of range `invalid_argument`. That there is no graph is an answer.
 */
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { checkCodeReachRequest, checkCodeUsesRequest, CodedError, CodeIndexRequestError, RPC_CHANNELS, type CodeReachAnswer, type CodeReachRequest, type CodeUsesAnswer } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { CodeUsesQuestion } from '../../services/code-graph'

export const HANDLED_CHANNELS = [RPC_CHANNELS.codeGraph.USES, RPC_CHANNELS.codeGraph.REACH] as const

/** What the handler uses of the runner's code graphs. */
export interface CodeUsesSource {
  /** The connected repositories, `owner/name`. */
  repositories(): readonly string[]
  uses(request: CodeUsesQuestion['request'], workspaceRootPath: string): Promise<CodeUsesAnswer>
  reach(request: CodeReachRequest, workspaceRootPath: string): Promise<CodeReachAnswer>
}

/** The workspace of a call and its request, checked; what a check refuses is the runner's error with that word. */
function checked<T>(workspaceId: unknown, check: () => T): { request: T; rootPath: string } {
  const workspace = typeof workspaceId === 'string' ? getWorkspaceByNameOrId(workspaceId) : null
  if (!workspace) throw new CodedError('HANDLER_ERROR', 'unknown_workspace: Workspace not found.', { reason: 'unknown_workspace' })
  try {
    return { request: check(), rootPath: workspace.rootPath }
  } catch (error) {
    if (error instanceof CodeIndexRequestError) throw new CodedError('HANDLER_ERROR', `${error.code}: ${error.message}`, { reason: error.code })
    throw error
  }
}

export function registerCodeGraphHandlers(server: RpcServer, source: CodeUsesSource | null): void {
  server.handle(RPC_CHANNELS.codeGraph.USES, async (_ctx, workspaceId: unknown, raw: unknown): Promise<CodeUsesAnswer> => {
    const { request, rootPath } = checked(workspaceId, () => checkCodeUsesRequest(raw, source?.repositories() ?? []))
    return source!.uses(request, rootPath)
  })
  server.handle(RPC_CHANNELS.codeGraph.REACH, async (_ctx, workspaceId: unknown, raw: unknown): Promise<CodeReachAnswer> => {
    const { request, rootPath } = checked(workspaceId, () => checkCodeReachRequest(raw, source?.repositories() ?? []))
    return source!.reach(request, rootPath)
  })
}
