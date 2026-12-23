/**
 * What uses a piece of code or data, for people (DBR-4): `codeGraph:uses` (workspaceId, `CodeUsesRequest`) →
 * `CodeUsesAnswer`, registered by the cloud runner only and called by platform-api's `code-index` service only.
 *
 * The request is checked before anything runs, as the code index's are (`codebase-index.ts`): a repository that is not
 * connected is `unknown_repository`, a value out of range `invalid_argument`. That there is no graph is an answer.
 */
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { checkCodeUsesRequest, CodedError, CodeIndexRequestError, RPC_CHANNELS, type CodeUsesAnswer } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { CodeUsesQuestion } from '../../services/code-graph'

export const HANDLED_CHANNELS = [RPC_CHANNELS.codeGraph.USES] as const

/** What the handler uses of the runner's code graphs. */
export interface CodeUsesSource {
  /** The connected repositories, `owner/name`. */
  repositories(): readonly string[]
  uses(request: CodeUsesQuestion['request'], workspaceRootPath: string): Promise<CodeUsesAnswer>
}

export function registerCodeGraphHandlers(server: RpcServer, source: CodeUsesSource | null): void {
  server.handle(RPC_CHANNELS.codeGraph.USES, async (_ctx, workspaceId: unknown, raw: unknown): Promise<CodeUsesAnswer> => {
    const workspace = typeof workspaceId === 'string' ? getWorkspaceByNameOrId(workspaceId) : null
    if (!workspace) throw new CodedError('HANDLER_ERROR', 'unknown_workspace: Workspace not found.', { reason: 'unknown_workspace' })
    let request
    try {
      request = checkCodeUsesRequest(raw, source?.repositories() ?? [])
    } catch (error) {
      if (error instanceof CodeIndexRequestError) throw new CodedError('HANDLER_ERROR', `${error.code}: ${error.message}`, { reason: error.code })
      throw error
    }
    return source!.uses(request, workspace.rootPath)
  })
}
