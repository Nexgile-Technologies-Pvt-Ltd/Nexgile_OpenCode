/**
 * Source Control view RPCs (gap analysis E2-4). They run on the workspace server, where the
 * session's repository is. Each takes the folder the session works in.
 */

import {
  RPC_CHANNELS,
  type SourceControlBranch,
  type SourceControlCommitMessageResult,
  type SourceControlCommitResult,
  type SourceControlFileDiff,
  type SourceControlStatusResult,
  type SourceControlSyncResult,
} from '@nexgile/shared/protocol'
import type { RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { personBehind } from '../message-author'
import { withGitEnv } from '../../services/source-control/git-exec'
import {
  commit,
  createBranch,
  discard,
  fetchRemotes,
  fileDiff,
  findRepoRoot,
  getStatus,
  initRepository,
  listBranches,
  pull,
  push,
  stage,
  stop,
  switchBranch,
  sync,
  unstage,
} from '../../services/source-control/operations'
import { buildCommitMessagePrompt, collectCommitContext, normalizeCommitMessage } from '../../services/source-control/commit-message'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.sourceControl.STATUS,
  RPC_CHANNELS.sourceControl.INIT,
  RPC_CHANNELS.sourceControl.STAGE,
  RPC_CHANNELS.sourceControl.UNSTAGE,
  RPC_CHANNELS.sourceControl.DISCARD,
  RPC_CHANNELS.sourceControl.FILE_DIFF,
  RPC_CHANNELS.sourceControl.COMMIT,
  RPC_CHANNELS.sourceControl.BRANCHES,
  RPC_CHANNELS.sourceControl.CREATE_BRANCH,
  RPC_CHANNELS.sourceControl.SWITCH_BRANCH,
  RPC_CHANNELS.sourceControl.FETCH,
  RPC_CHANNELS.sourceControl.PULL,
  RPC_CHANNELS.sourceControl.PUSH,
  RPC_CHANNELS.sourceControl.SYNC,
  RPC_CHANNELS.sourceControl.STOP,
  RPC_CHANNELS.sourceControl.GENERATE_COMMIT_MESSAGE,
] as const

type Paths = string[] | 'all'

export function registerSourceControlHandlers(server: RpcServer, deps: HandlerDeps): void {
  const sc = RPC_CHANNELS.sourceControl
  /** In a cloud workspace a commit and a push get the name that the organisation chose (PRQ-6), and a commit its signature (PRQ-7). */
  const inTheirName = async <T>(ctx: RequestContext, work: () => Promise<T>): Promise<T> => {
    const person = personBehind(ctx.principal)
    const host = deps.sessionManager.personGitHost
    return withGitEnv(await (person ? host?.handsOf(person) : host?.ownEnv(process.env)) ?? {}, work)
  }

  server.handle(sc.STATUS, async (_ctx, dir: string): Promise<SourceControlStatusResult> => getStatus(dir))
  server.handle(sc.INIT, async (_ctx, dir: string): Promise<SourceControlStatusResult> => initRepository(dir))
  server.handle(sc.STAGE, async (_ctx, dir: string, paths: Paths): Promise<void> => stage(dir, paths))
  server.handle(sc.UNSTAGE, async (_ctx, dir: string, paths: Paths): Promise<void> => unstage(dir, paths))
  server.handle(sc.DISCARD, async (_ctx, dir: string, paths: Paths | 'merge'): Promise<void> => discard(dir, paths))
  server.handle(sc.FILE_DIFF, async (_ctx, dir: string, path: string, staged: boolean, origPath?: string): Promise<SourceControlFileDiff> =>
    fileDiff(dir, path, !!staged, origPath))
  server.handle(sc.COMMIT, async (ctx, dir: string, message: string): Promise<SourceControlCommitResult> => inTheirName(ctx, () => commit(dir, message)))
  server.handle(sc.BRANCHES, async (_ctx, dir: string): Promise<SourceControlBranch[]> => listBranches(dir))
  server.handle(sc.CREATE_BRANCH, async (_ctx, dir: string, name: string, from?: string): Promise<void> => createBranch(dir, name, from))
  server.handle(sc.SWITCH_BRANCH, async (_ctx, dir: string, name: string, remote?: boolean): Promise<void> => switchBranch(dir, name, !!remote))
  server.handle(sc.FETCH, async (_ctx, dir: string): Promise<void> => fetchRemotes(dir))
  server.handle(sc.PULL, async (ctx, dir: string): Promise<void> => inTheirName(ctx, () => pull(dir)))
  server.handle(sc.PUSH, async (ctx, dir: string): Promise<{ published: boolean }> => inTheirName(ctx, () => push(dir)))
  server.handle(sc.SYNC, async (ctx, dir: string): Promise<SourceControlSyncResult> => inTheirName(ctx, () => sync(dir)))
  server.handle(sc.STOP, async (_ctx, dir: string): Promise<{ stopped: boolean }> => stop(dir))

  // The message comes from the session's own model connection (its mini model), as titles do
  server.handle(sc.GENERATE_COMMIT_MESSAGE, async (_ctx, sessionId: string, dir: string): Promise<SourceControlCommitMessageResult> => {
    const root = await findRepoRoot(dir)
    if (!root) throw new Error('The folder is not in a git repository')
    const prompt = buildCommitMessagePrompt(await collectCommitContext(root))
    const complete = deps.sessionManager.runSessionMiniCompletion
    if (!complete) throw new Error('AI commit messages are not available here')
    const message = normalizeCommitMessage(await complete.call(deps.sessionManager, sessionId, prompt, 'commit-message'))
    if (!message) throw new Error('The model returned no commit message')
    return { message }
  })
}
