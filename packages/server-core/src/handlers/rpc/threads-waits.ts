/**
 * EVR-1: a thread's question on a person's phone. Only platform-api's `push` service calls these (PLT-15's `callRunner`; the cloud
 * table marks both `callers: 'platform'`):
 *
 * - `threads:getWait` (workspaceId, project, threadId) → what the thread waits for now, or null. Asked when the message is sent, so
 *   that nobody hears of a question that was answered meanwhile, and the platform keeps no word of it.
 * - `threads:answerWait` (workspaceId, project, threadId, { waitId, answer, name }) → `taken`, or `over` when the thread waits for
 *   something else by then. The answer is the place of one of the question's own suggestions: a command, a file or a secret is
 *   never allowed this way.
 *
 * Logs carry ids only, never a question or an answer.
 */
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import type { ThreadWaitNow } from '@nexgile/shared/threads/approvals'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { personBehind } from '../message-author'
import { getThreadsService } from '../../threads/service'

export const HANDLED_CHANNELS = [RPC_CHANNELS.threads.GET_WAIT, RPC_CHANNELS.threads.ANSWER_WAIT] as const

const workspaceOf = (workspaceId: string) => {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
  return workspace.id
}

export function registerThreadsWaitHandlers(server: RpcServer, _deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.threads.GET_WAIT, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<ThreadWaitNow | null> => getThreadsService().waitOf(workspaceOf(workspaceId), String(projectIdOrSlug), String(threadId)))

  server.handle(RPC_CHANNELS.threads.ANSWER_WAIT, async (ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, input: unknown): Promise<{ result: 'taken' | 'over' }> => {
    const { waitId, answer, name } = (input ?? {}) as { waitId?: unknown; answer?: unknown; name?: unknown }
    if (typeof waitId !== 'string' || !Number.isInteger(answer)) throw new Error('An answer needs the wait and which answer it is.')
    const person = personBehind(ctx.principal)
    const author = person ? { id: person, name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 200) : person } : undefined
    return { result: await getThreadsService().answerWait(workspaceOf(workspaceId), String(projectIdOrSlug), String(threadId), waitId, answer as number, author) }
  })
}
