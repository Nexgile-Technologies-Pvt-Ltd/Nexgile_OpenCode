/**
 * The channels of the code of a project's releases (RPO-10, protocol/code-releases.ts), registered by the cloud runner
 * only. platform-api's `specs-agent` service is the only caller (the cloud table marks them `callers: 'platform'`): it has
 * checked who asks, that the release is one of the project's and that the person may read its repository.
 *
 * Refusals are `HANDLER_ERROR` whose message starts with the code and whose `data.reason` is it: `unknown_workspace`,
 * `invalid_argument`, `unknown_repository` (not one of the workspace's repositories, also on a runner without any).
 */
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import {
  checkCodeReleaseCompareRequest,
  checkCodeReleaseRequest,
  checkCodeReleaseSearchRequest,
  CODE_READING_SESSION_RE,
  CodedError,
  RPC_CHANNELS,
  type CodeReleaseCompareRequest,
  type CodeReleaseCompareResult,
  type CodeReleaseOpened,
  type CodeReleaseRequest,
  type CodeReleaseSearchRequest,
  type CodeReleaseSearchResult,
  type CodeReleaseStatus,
} from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.codeRelease.OPEN,
  RPC_CHANNELS.codeRelease.STATUS,
  RPC_CHANNELS.codeRelease.SEARCH,
  RPC_CHANNELS.codeRelease.COMPARE,
] as const

/** What the handlers use of the runner's releases. */
export interface CodeReleases {
  /** Rejects with an error named `UnknownReadingRepository` for a repository that is not connected here. */
  open(request: CodeReleaseRequest): Promise<CodeReleaseOpened>
  status(session: string): CodeReleaseStatus
  search(request: CodeReleaseSearchRequest): Promise<CodeReleaseSearchResult>
  compare(request: Required<CodeReleaseCompareRequest>, workspaceRootPath: string): Promise<CodeReleaseCompareResult>
}

const refusal = (reason: string, message: string) => new CodedError('HANDLER_ERROR', `${reason}: ${message}`, { reason })

function checked<T>(check: (raw: unknown) => T, raw: unknown): T {
  try {
    return check(raw)
  } catch (error) {
    throw refusal('invalid_argument', error instanceof Error ? error.message : 'The request is not valid.')
  }
}

export function registerCodeReleaseHandlers(server: RpcServer, releases: CodeReleases | null): void {
  /** `answer` for a workspace of this runner and a request that `check` lets through. */
  const handle = <Request, Answer>(channel: (typeof HANDLED_CHANNELS)[number], check: (raw: unknown) => Request, answer: (releases: CodeReleases, request: Request, workspaceRootPath: string) => Answer | Promise<Answer>) =>
    server.handle(channel, async (_ctx, workspaceId: unknown, raw: unknown): Promise<Answer> => {
      const workspace = typeof workspaceId === 'string' ? getWorkspaceByNameOrId(workspaceId) : null
      if (!workspace) throw refusal('unknown_workspace', 'Workspace not found.')
      const request = checked(check, raw)
      const unknown = () => refusal('unknown_repository', 'The repository is not one of this workspace.')
      if (!releases) throw unknown()
      try {
        return await answer(releases, request, workspace.rootPath)
      } catch (error) {
        if (error instanceof Error && error.name === 'UnknownReadingRepository') throw unknown()
        throw error
      }
    })

  handle(RPC_CHANNELS.codeRelease.OPEN, checkCodeReleaseRequest, (from, request) => from.open(request))
  handle(RPC_CHANNELS.codeRelease.STATUS, raw => {
    const session = raw && typeof raw === 'object' ? (raw as { session?: unknown }).session : undefined
    if (typeof session !== 'string' || !CODE_READING_SESSION_RE.test(session)) throw new TypeError('session is not a chat or a job')
    return session
  }, (from, session) => from.status(session))
  handle(RPC_CHANNELS.codeRelease.SEARCH, checkCodeReleaseSearchRequest, (from, request) => from.search(request))
  handle(RPC_CHANNELS.codeRelease.COMPARE, checkCodeReleaseCompareRequest, (from, request, workspaceRootPath) => from.compare(request, workspaceRootPath))
}
