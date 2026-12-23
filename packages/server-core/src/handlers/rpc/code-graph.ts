/**
 * What uses a piece of code or data, for people (DBR-4): `codeGraph:uses` (workspaceId, `CodeUsesRequest`) →
 * `CodeUsesAnswer`; what a change reaches (IMP-1): `codeGraph:reach` (workspaceId, `CodeReachRequest`) →
 * `CodeReachAnswer`; the tables that look like settings (DBR-2): `codeGraph:settingTables` (workspaceId,
 * `CodeSettingsRequest`) → `CodeSettingsAnswer`; where feature flags are read (DBR-5): `codeGraph:flagReads`
 * (workspaceId, `CodeFlagsRequest`) → `CodeFlagsAnswer`; and code that is probably never used (DBR-8): `codeGraph:unused`
 * (workspaceId, `CodeUnusedRequest`) → `CodeUnusedAnswer`; and the batch jobs with their files (DBR-6): `codeGraph:jobs`
 * (workspaceId, `CodeJobsRequest`) → `CodeJobsAnswer`. Registered by the cloud runner only and called by platform-api's `code-index` service only.
 *
 * The request is checked before anything runs, as the code index's are (`codebase-index.ts`): a repository that is not
 * connected is `unknown_repository`, a value out of range `invalid_argument`. That there is no graph is an answer.
 */
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { checkCodeFlagsRequest, checkCodeJobsRequest, checkCodeReachRequest, checkCodeSettingsRequest, checkCodeUnusedRequest, checkCodeUsesRequest, CodedError, CodeIndexRequestError, RPC_CHANNELS, type CodeFlagsAnswer, type CodeFlagsRequest, type CodeJobsAnswer, type CodeJobsRequest, type CodeReachAnswer, type CodeReachRequest, type CodeSettingsAnswer, type CodeSettingsRequest, type CodeUnusedAnswer, type CodeUnusedRequest, type CodeUsesAnswer } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { CodeUsesQuestion } from '../../services/code-graph'

export const HANDLED_CHANNELS = [RPC_CHANNELS.codeGraph.USES, RPC_CHANNELS.codeGraph.REACH, RPC_CHANNELS.codeGraph.SETTING_TABLES, RPC_CHANNELS.codeGraph.FLAG_READS, RPC_CHANNELS.codeGraph.UNUSED, RPC_CHANNELS.codeGraph.JOBS] as const

/** What the handler uses of the runner's code graphs. */
export interface CodeUsesSource {
  /** The connected repositories, `owner/name`. */
  repositories(): readonly string[]
  uses(request: CodeUsesQuestion['request'], workspaceRootPath: string): Promise<CodeUsesAnswer>
  reach(request: CodeReachRequest, workspaceRootPath: string): Promise<CodeReachAnswer>
  settings(request: CodeSettingsRequest, workspaceRootPath: string): Promise<CodeSettingsAnswer>
  flags(request: CodeFlagsRequest, workspaceRootPath: string): Promise<CodeFlagsAnswer>
  unused(request: CodeUnusedRequest, workspaceRootPath: string): Promise<CodeUnusedAnswer>
  jobs(request: CodeJobsRequest, workspaceRootPath: string): Promise<CodeJobsAnswer>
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
  server.handle(RPC_CHANNELS.codeGraph.SETTING_TABLES, async (_ctx, workspaceId: unknown, raw: unknown): Promise<CodeSettingsAnswer> => {
    const { request, rootPath } = checked(workspaceId, () => checkCodeSettingsRequest(raw, source?.repositories() ?? []))
    return source!.settings(request, rootPath)
  })
  server.handle(RPC_CHANNELS.codeGraph.FLAG_READS, async (_ctx, workspaceId: unknown, raw: unknown): Promise<CodeFlagsAnswer> => {
    const { request, rootPath } = checked(workspaceId, () => checkCodeFlagsRequest(raw, source?.repositories() ?? []))
    return source!.flags(request, rootPath)
  })
  server.handle(RPC_CHANNELS.codeGraph.UNUSED, async (_ctx, workspaceId: unknown, raw: unknown): Promise<CodeUnusedAnswer> => {
    const { request, rootPath } = checked(workspaceId, () => checkCodeUnusedRequest(raw, source?.repositories() ?? []))
    return source!.unused(request, rootPath)
  })
  server.handle(RPC_CHANNELS.codeGraph.JOBS, async (_ctx, workspaceId: unknown, raw: unknown): Promise<CodeJobsAnswer> => {
    const { request, rootPath } = checked(workspaceId, () => checkCodeJobsRequest(raw, source?.repositories() ?? []))
    return source!.jobs(request, rootPath)
  })
}
