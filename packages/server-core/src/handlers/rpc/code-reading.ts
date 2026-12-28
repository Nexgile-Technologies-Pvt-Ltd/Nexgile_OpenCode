/**
 * The channels of the repositories an agent opens on demand (RPO-5.1, protocol/code-reading.ts), registered by the cloud
 * runner only. platform-api's `specs-agent` service is the only caller (the cloud table marks them
 * `callers: 'platform'`): it has checked who asks and which repositories that person may read.
 *
 * - `codeReading:open` (workspaceId, `CodeReadingOpenRequest`) → `CodeReadingOpened`, at once: the clone and the index
 *   are made behind it;
 * - `codeReading:status` (workspaceId, `{ session? }`) → `CodeReadingStatus`;
 * - `codeReading:search` (workspaceId, `CodeReadingSearchRequest`) → `CodeReadingSearchResult` (RPO-5.2);
 * - `codeReading:again` (workspaceId, `CodeReadingAgainRequest`) → nothing, at once: a repository that could not be read, a main
 *   one too, is fetched and indexed once more behind it (HLP-4).
 *
 * Refusals are `HANDLER_ERROR` whose message starts with the code and whose `data.reason` is it: `unknown_workspace`,
 * `invalid_argument`, `unknown_repository` (not one of the workspace's repositories to open, also on a runner without
 * any).
 */
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import {
  checkCodeReadingAgainRequest,
  checkCodeReadingOpenRequest,
  checkCodeReadingSearchRequest,
  CODE_READING_SESSION_RE,
  CodedError,
  RPC_CHANNELS,
  type CodeReadingOpened,
  type CodeReadingSearchRequest,
  type CodeReadingSearchResult,
  type CodeReadingStatus,
} from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.codeReading.OPEN,
  RPC_CHANNELS.codeReading.STATUS,
  RPC_CHANNELS.codeReading.SEARCH,
  RPC_CHANNELS.codeReading.AGAIN,
] as const

/** What the handlers use of the runner's reading repositories. */
export interface CodeReading {
  /** Rejects with an error named `UnknownReadingRepository` for a repository that cannot be opened here. */
  open(repositoryId: string, session: string): Promise<CodeReadingOpened>
  status(session: string | null): CodeReadingStatus
  search(request: Required<CodeReadingSearchRequest>): Promise<CodeReadingSearchResult>
  /** Rejects as `open` does. */
  again(repositoryId: string): Promise<void>
}

const refusal = (reason: string, message: string) => new CodedError('HANDLER_ERROR', `${reason}: ${message}`, { reason })

function checkWorkspace(workspaceId: unknown): void {
  if (typeof workspaceId !== 'string' || !getWorkspaceByNameOrId(workspaceId)) throw refusal('unknown_workspace', 'Workspace not found.')
}

/** Asks `reading` about one repository; one that it does not have is a refusal. */
async function ofRepository<T>(reading: CodeReading | null, ask: (reading: CodeReading) => Promise<T>): Promise<T> {
  const unknown = () => refusal('unknown_repository', 'The repository is not one this workspace can open.')
  if (!reading) throw unknown()
  try {
    return await ask(reading)
  } catch (error) {
    if (error instanceof Error && error.name === 'UnknownReadingRepository') throw unknown()
    throw error
  }
}

export function registerCodeReadingHandlers(server: RpcServer, reading: CodeReading | null): void {
  server.handle(RPC_CHANNELS.codeReading.OPEN, async (_ctx, workspaceId: unknown, raw: unknown): Promise<CodeReadingOpened> => {
    checkWorkspace(workspaceId)
    let request
    try {
      request = checkCodeReadingOpenRequest(raw)
    } catch (error) {
      throw refusal('invalid_argument', error instanceof Error ? error.message : 'The request is not valid.')
    }
    return ofRepository(reading, r => r.open(request.repositoryId, request.session))
  })

  server.handle(RPC_CHANNELS.codeReading.STATUS, async (_ctx, workspaceId: unknown, raw: unknown): Promise<CodeReadingStatus> => {
    checkWorkspace(workspaceId)
    const session = raw && typeof raw === 'object' ? (raw as { session?: unknown }).session : undefined
    if (session !== undefined && (typeof session !== 'string' || !CODE_READING_SESSION_RE.test(session))) throw refusal('invalid_argument', 'session is not a chat or a job')
    return reading?.status(session ?? null) ?? { repositories: [], bytes: 0, limitBytes: 0, freeBytes: null }
  })

  server.handle(RPC_CHANNELS.codeReading.SEARCH, async (_ctx, workspaceId: unknown, raw: unknown): Promise<CodeReadingSearchResult> => {
    checkWorkspace(workspaceId)
    let request
    try {
      request = checkCodeReadingSearchRequest(raw)
    } catch (error) {
      throw refusal('invalid_argument', error instanceof Error ? error.message : 'The request is not valid.')
    }
    return reading ? reading.search(request) : { words: 0, hits: [], repositories: [] }
  })

  server.handle(RPC_CHANNELS.codeReading.AGAIN, async (_ctx, workspaceId: unknown, raw: unknown): Promise<void> => {
    checkWorkspace(workspaceId)
    let request
    try {
      request = checkCodeReadingAgainRequest(raw)
    } catch (error) {
      throw refusal('invalid_argument', error instanceof Error ? error.message : 'The request is not valid.')
    }
    await ofRepository(reading, r => r.again(request.repositoryId))
  })
}
