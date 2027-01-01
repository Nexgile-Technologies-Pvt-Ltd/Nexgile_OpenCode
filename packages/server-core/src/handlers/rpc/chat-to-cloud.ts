/**
 * A chat of this computer that goes on in the cloud (CLI-5, docs/cloud/move-a-chat.md): the `chatToCloud:*` channels, all
 * local only. The work is in `chat-moves/to-cloud.ts`; here it gets this computer's cloud account, its chats and its windows.
 *
 * Only the desktop app has it (`deps.chatsToCloud`): on every other server the channels are there and offer nothing.
 */
import { join } from 'node:path'
import { z } from 'zod'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { MoveOverview, MoveTargets } from '@nexgile/shared/chat-moves/to-cloud'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import { ChatsToCloud } from '../../chat-moves/to-cloud'
import type { NexgileCloudAccount } from '../../cloud/cloud-account'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.chatToCloud.GET_OVERVIEW,
  RPC_CHANNELS.chatToCloud.LOOK,
  RPC_CHANNELS.chatToCloud.GET_TARGETS,
  RPC_CHANNELS.chatToCloud.SEND,
  RPC_CHANNELS.chatToCloud.GO_ON,
  RPC_CHANNELS.chatToCloud.STOP,
] as const

const Name = z.string().min(1).max(200)
const Request = z.strictObject({
  workspaceId: Name,
  sessionId: Name,
  target: z.strictObject({ orgId: z.uuid(), orgSlug: Name, organisation: z.string().max(500), workspaceId: z.uuid(), workspace: z.string().max(500) }),
  answers: z.record(z.string().max(500), z.enum(['leave', 'send'])),
})

const NOT_OFFERED: MoveOverview = { isOffered: false, moves: [] }

/** With the account of `cloud-specs.ts`: there is one for the whole program. */
export function makeChatsToCloud(server: RpcServer, deps: HandlerDeps, account: Pick<NexgileCloudAccount, 'getApiToken' | 'getProfile'>, address: () => string | null): ChatsToCloud | null {
  const chats = deps.sessionManager
  if (deps.chatsToCloud !== 'account') return null
  const { logger } = deps.platform
  return new ChatsToCloud({
    folder: join(CONFIG_DIR, 'chat-moves'),
    account: {
      address,
      token: at => account.getApiToken(at),
      organisations: async at => (await account.getProfile(at))?.organisations ?? null,
    },
    chats: {
      chatToMove: async (sessionId, workspaceId) => {
        await chats.waitForInit()
        return chats.chatToMove(sessionId, workspaceId)
      },
      foldersOfChat: (sessionId, workspaceId) => chats.foldersOfChat(sessionId, workspaceId),
      markChatMoved: (sessionId, moveId, mark) => chats.markChatMoved(sessionId, moveId, mark),
    },
    changed: overview => pushTyped(server, RPC_CHANNELS.chatToCloud.CHANGED, { to: 'all' }, overview),
    log: { info: message => logger.info(message), warn: message => logger.warn(message) },
  })
}

export function registerChatToCloudHandlers(server: RpcServer, moves: ChatsToCloud | null): void {
  server.handle(RPC_CHANNELS.chatToCloud.GET_OVERVIEW, async (): Promise<MoveOverview> => (await moves?.overview()) ?? NOT_OFFERED)
  server.handle(RPC_CHANNELS.chatToCloud.LOOK, async (_ctx, workspaceId: unknown, sessionId: unknown) =>
    (await moves?.look(Name.parse(workspaceId), Name.parse(sessionId))) ?? { problem: 'off' as const })
  server.handle(RPC_CHANNELS.chatToCloud.GET_TARGETS, async (_ctx, workspaceId: unknown, sessionId: unknown): Promise<MoveTargets> =>
    (await moves?.targets(Name.parse(workspaceId), Name.parse(sessionId))) ?? { state: 'off' })
  server.handle(RPC_CHANNELS.chatToCloud.SEND, async (_ctx, request: unknown) => {
    if (!moves) throw new Error('Chats do not go to the cloud from here.')
    return moves.send(Request.parse(request))
  })
  server.handle(RPC_CHANNELS.chatToCloud.GO_ON, async (_ctx, id: unknown) => (await moves?.goOn(Name.parse(id))) ?? null)
  server.handle(RPC_CHANNELS.chatToCloud.STOP, async (_ctx, id: unknown) => (await moves?.stop(Name.parse(id))) ?? null)
}
