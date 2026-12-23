/**
 * Which commits changed the lines a rule rests on (DBR-3.2): `codeHistory:lines` (workspaceId, `CodeHistoryRequest`) →
 * `CodeHistoryAnswer`, registered by the cloud runner only and called by platform-api's `specs-agent` service only, which
 * has checked that the person who asks may read the repository.
 *
 * The request is checked before anything runs. A repository that this workspace does not have is `unknown_repository`;
 * that lines have no history is an answer.
 */
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { checkCodeHistoryRequest, CodedError, CodeIndexRequestError, RPC_CHANNELS, type CodeHistoryAnswer, type CodeHistoryRequest } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'

export const HANDLED_CHANNELS = [RPC_CHANNELS.codeHistory.LINES] as const

/** What the handler uses of the runner's repositories. */
export interface CodeHistorySource {
  /** Null for a repository that this workspace neither has nor can open. */
  lines(request: CodeHistoryRequest, workspaceRootPath: string): Promise<CodeHistoryAnswer | null>
}

const refusal = (reason: string, message: string) => new CodedError('HANDLER_ERROR', `${reason}: ${message}`, { reason })

export function registerCodeHistoryHandlers(server: RpcServer, source: CodeHistorySource | null): void {
  server.handle(RPC_CHANNELS.codeHistory.LINES, async (_ctx, workspaceId: unknown, raw: unknown): Promise<CodeHistoryAnswer> => {
    const workspace = typeof workspaceId === 'string' ? getWorkspaceByNameOrId(workspaceId) : null
    if (!workspace) throw refusal('unknown_workspace', 'Workspace not found.')
    let request
    try {
      request = checkCodeHistoryRequest(raw)
    } catch (error) {
      if (error instanceof CodeIndexRequestError) throw refusal(error.code, error.message)
      throw error
    }
    const answer = await source?.lines(request, workspace.rootPath)
    if (!answer) throw refusal('unknown_repository', 'The repository is not one of this workspace.')
    return answer
  })
}
