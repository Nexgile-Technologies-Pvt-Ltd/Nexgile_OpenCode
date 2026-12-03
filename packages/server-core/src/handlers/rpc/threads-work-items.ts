/**
 * HND-02 step 3: `threads:startWorkItemThread` (workspaceId, StartWorkItemThreadRequest) → StartWorkItemThreadResult.
 *
 * In the cloud only platform-api's `handoff` service calls it (PLT-15's `callRunner`, acting for the person who
 * pressed **Run in cloud**: the cloud table marks it `callers: 'platform'`, and RUN-03's override keeps its folder
 * inside the checkouts folder). On the desktop, HND-03 calls the same start. The thread is "NEX-12: <title>" in a
 * worktree of its own, with the item on its record; refusals come back as `{ ok: false, code, message }`
 * (`WORK_ITEM_THREAD_REFUSALS`), so the caller can word them. The same run id again answers the first thread.
 *
 * Logs carry the run id, project and thread ids and refusal codes; never the brief or the criteria.
 */
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import type { StartWorkItemThreadRequest, StartWorkItemThreadResult } from '@nexgile/shared/threads/work-items'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { getThreadsService } from '../../threads/service'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.threads.START_WORK_ITEM_THREAD,
] as const

export function registerThreadsWorkItemHandlers(server: RpcServer, _deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.threads.START_WORK_ITEM_THREAD, async (_ctx, workspaceId: string, request: unknown): Promise<StartWorkItemThreadResult> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      return { ok: false, code: 'invalid_input', message: 'A work item thread needs a request.' }
    }
    return getThreadsService().startWorkItemThread(workspace.id, request as StartWorkItemThreadRequest)
  })
}
