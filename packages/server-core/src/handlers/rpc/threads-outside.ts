/**
 * DOR-1 (#2306): `threads:startOutsideThread` (workspaceId, StartOutsideThreadRequest) → StartOutsideThreadResult and
 * `threads:sendToOutsideThread` (workspaceId, SendToOutsideThreadRequest) → SendToOutsideThreadResult. DOR-2 (#2307):
 * `threads:readOutsideThread` (workspaceId, ReadOutsideThreadRequest) → ReadOutsideThreadResult. DOR-4 (#2309):
 * `threads:answerOutsideAsk` (workspaceId, AnswerOutsideAskRequest) → AnswerOutsideAskResult, from its `cowork-chat` service. AUT-8 (#2355):
 * `threads:outsideWorkstream` (workspaceId, WorkstreamCall) → WorkstreamAnswer, from its `cowork-workstreams` service.
 *
 * Only platform-api's services call them (the cloud table marks them `callers: 'platform'`), acting for the person who wrote
 * outside the app. Refusals come back as `{ ok: false, code, message }`; the same thread or message again gets the answer of the first.
 * Logs carry ids, doors and codes, never what somebody wrote.
 */
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import type { SendToOutsideThreadResult, StartOutsideThreadResult } from '@nexgile/shared/threads/outside'
import type { AnswerOutsideAskResult } from '@nexgile/shared/threads/outside-asks'
import type { ReadOutsideThreadResult } from '@nexgile/shared/threads/outside-read'
import type { WorkstreamAnswer } from '@nexgile/shared/threads/outside-workstream'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { getThreadsService } from '../../threads/service'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.threads.START_OUTSIDE_THREAD,
  RPC_CHANNELS.threads.SEND_TO_OUTSIDE_THREAD,
  RPC_CHANNELS.threads.READ_OUTSIDE_THREAD,
  RPC_CHANNELS.threads.ANSWER_OUTSIDE_ASK,
  RPC_CHANNELS.threads.OUTSIDE_WORKSTREAM,
] as const

function workspaceOf(nameOrId: string): string {
  const workspace = getWorkspaceByNameOrId(nameOrId)
  if (!workspace) throw new Error(`Workspace not found: ${nameOrId}`)
  return workspace.id
}

export function registerThreadsOutsideHandlers(server: RpcServer, _deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.threads.START_OUTSIDE_THREAD, async (_ctx, workspaceId: string, request: unknown): Promise<StartOutsideThreadResult> =>
    getThreadsService().outside.start(workspaceOf(workspaceId), request))
  server.handle(RPC_CHANNELS.threads.SEND_TO_OUTSIDE_THREAD, async (_ctx, workspaceId: string, request: unknown): Promise<SendToOutsideThreadResult> =>
    getThreadsService().outside.send(workspaceOf(workspaceId), request))
  server.handle(RPC_CHANNELS.threads.READ_OUTSIDE_THREAD, async (_ctx, workspaceId: string, request: unknown): Promise<ReadOutsideThreadResult> =>
    getThreadsService().outside.read(workspaceOf(workspaceId), request))
  server.handle(RPC_CHANNELS.threads.ANSWER_OUTSIDE_ASK, async (_ctx, workspaceId: string, request: unknown): Promise<AnswerOutsideAskResult> =>
    getThreadsService().outside.answer(workspaceOf(workspaceId), request))
  server.handle(RPC_CHANNELS.threads.OUTSIDE_WORKSTREAM, async (_ctx, workspaceId: string, request: unknown): Promise<WorkstreamAnswer> =>
    getThreadsService().inChannels?.call(workspaceOf(workspaceId), request) ?? { ok: false, code: 'feature_disabled', message: 'No workstream lives in a channel here.' })
}
