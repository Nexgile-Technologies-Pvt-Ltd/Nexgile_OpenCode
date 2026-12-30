/**
 * Which commits changed the lines a rule rests on (DBR-3.2): `codeHistory:lines` (workspaceId, `CodeHistoryRequest`) →
 * `CodeHistoryAnswer`, and what was merged into a repository's default branch (PAS-1): `codeHistory:merged` (workspaceId,
 * `MergedWorkRequest`) → `MergedWorkAnswer`. Both are registered by the cloud runner only and called by platform-api's
 * `specs-agent` service only, which has checked that the person who asks may read the repository.
 *
 * The request is checked before anything runs. A repository that this workspace does not have is `unknown_repository`;
 * that lines have no history is an answer.
 */
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { checkCodeHistoryRequest, checkMergedWorkRequest, CodedError, CodeIndexRequestError, RPC_CHANNELS, type CodeHistoryAnswer, type CodeHistoryRequest, type MergedWorkAnswer, type MergedWorkRequest } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'

export const HANDLED_CHANNELS = [RPC_CHANNELS.codeHistory.LINES, RPC_CHANNELS.codeHistory.MERGED] as const

/** What the handler uses of the runner's repositories. */
export interface CodeHistorySource {
  /** Null for a repository that this workspace neither has nor can open. */
  lines(request: CodeHistoryRequest, workspaceRootPath: string): Promise<CodeHistoryAnswer | null>
  /** The same for what was merged into its default branch. */
  merged(request: MergedWorkRequest, workspaceRootPath: string): Promise<MergedWorkAnswer | null>
}

const refusal = (reason: string, message: string) => new CodedError('HANDLER_ERROR', `${reason}: ${message}`, { reason })

export function registerCodeHistoryHandlers(server: RpcServer, source: CodeHistorySource | null): void {
  const answers = <Q, A>(channel: string, check: (raw: unknown) => Q, ask: (source: CodeHistorySource, request: Q, workspaceRootPath: string) => Promise<A | null>) =>
    server.handle(channel, async (_ctx, workspaceId: unknown, raw: unknown): Promise<A> => {
      const workspace = typeof workspaceId === 'string' ? getWorkspaceByNameOrId(workspaceId) : null
      if (!workspace) throw refusal('unknown_workspace', 'Workspace not found.')
      let request
      try {
        request = check(raw)
      } catch (error) {
        if (error instanceof CodeIndexRequestError) throw refusal(error.code, error.message)
        throw error
      }
      const answer = source && (await ask(source, request, workspace.rootPath))
      if (!answer) throw refusal('unknown_repository', 'The repository is not one of this workspace.')
      return answer
    })
  answers(RPC_CHANNELS.codeHistory.LINES, checkCodeHistoryRequest, (from, request, root) => from.lines(request, root))
  answers(RPC_CHANNELS.codeHistory.MERGED, checkMergedWorkRequest, (from, request, root) => from.merged(request, root))
}
