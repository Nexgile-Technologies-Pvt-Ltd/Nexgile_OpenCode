/**
 * A chat of a cloud workspace that comes to this computer (CLI-6, docs/cloud/move-a-chat.md): the `chatToComputer:*` channels, all
 * local only, so that a window of the cloud workspace has them too. The work is in `chat-moves/to-computer.ts`; here it gets this
 * computer's cloud account, its workspaces with their chats and folders, and its windows.
 *
 * Only the desktop app has it (`deps.chatsToCloud`): on every other server the channels are there and offer nothing.
 */
import { join } from 'node:path'
import { z } from 'zod'
import { getWorkspaceByNameOrId, getWorkspaces } from '@nexgile/shared/config'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { FolderAnswer, ToComputerAnswer, ToComputerOverview } from '@nexgile/shared/chat-moves/to-computer'
import { generateSessionId } from '@nexgile/shared/sessions'
import { isSourceUsable, loadWorkspaceSources } from '@nexgile/shared/sources'
import { expandPath } from '@nexgile/shared/utils'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { MoveOffer } from '../../chat-moves/offer'
import { ChatsToComputer, type ToComputerChats } from '../../chat-moves/to-computer'
import type { NexgileCloudAccount } from '../../cloud/cloud-account'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.chatToComputer.GET_OVERVIEW,
  RPC_CHANNELS.chatToComputer.LOOK,
  RPC_CHANNELS.chatToComputer.FOLDER,
  RPC_CHANNELS.chatToComputer.BRING,
  RPC_CHANNELS.chatToComputer.GO_ON,
  RPC_CHANNELS.chatToComputer.STOP_STEP,
  RPC_CHANNELS.chatToComputer.STOP,
] as const

const Name = z.string().min(1).max(200)
const Folder = z.string().min(1).max(4096)
const Chat = z.strictObject({ address: z.url({ protocol: /^https?$/ }).max(300), organisation: Name, workspaceId: z.uuid(), chatId: Name })
const Request = z.strictObject({ chat: Chat, spaceId: Name, place: z.strictObject({ kind: z.enum(['beside', 'in', 'new']), at: Folder }).nullable() })

const NOT_OFFERED: ToComputerOverview = { offeredBy: [], coming: [] }

/** The workspaces of this computer with their chats. One that is opened from the cloud is none of them. */
export function chatsOfThisComputer(chats: HandlerDeps['sessionManager']): ToComputerChats {
  const rootOf = (spaceId: string): string => {
    const workspace = getWorkspaceByNameOrId(spaceId)
    if (!workspace || workspace.cloud) throw new Error('This workspace is not on this computer.')
    return workspace.rootPath
  }
  return {
    waitForInit: () => chats.waitForInit(),
    spaces: () => getWorkspaces().filter(workspace => !workspace.cloud).toSorted((a, b) => (b.lastAccessedAt ?? 0) - (a.lastAccessedAt ?? 0)).map(({ id, name, rootPath }) => {
      const codeFolder = loadWorkspaceConfig(rootPath)?.defaults?.workingDirectory
      return { id, name, folder: expandPath(rootPath), ...(codeFolder ? { codeFolder: expandPath(codeFolder) } : {}) }
    }),
    foldersOfChats: () => {
      const last = chats.getSessions().toSorted((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))
      return [...new Set(last.map(chat => chat.workingDirectory).filter(folder => folder !== undefined))]
    },
    foldersOfChat: (sessionId, spaceId) => chats.foldersOfChat(sessionId, spaceId),
    nameOf: sessionId => chats.getSessions().find(chat => chat.id === sessionId)?.name ?? '',
    newId: spaceId => generateSessionId(rootOf(spaceId)),
    sources: spaceId => loadWorkspaceSources(rootOf(spaceId)).filter(isSourceUsable).map(source => source.config.slug),
    hasMovedChat: (sessionId, moveId) => chats.hasMovedChat(sessionId, moveId),
    makeMovedChat: async (spaceId, chat) => {
      rootOf(spaceId)
      await chats.makeMovedChat(spaceId, chat)
    },
    deleteSession: sessionId => chats.deleteSession(sessionId),
    partnerOfMoves: (spaceId, moves) => chats.partnerOfMoves(spaceId, moves),
    joinMovedChat: (spaceId, chat) => chats.joinMovedChat(spaceId, chat),
    forgetMove: (sessionId, moveId) => chats.forgetMove(sessionId, moveId),
    tellBeside: (sessionId, mark) => chats.tellBeside(sessionId, mark),
  }
}

/** With the account and the offer of the other way: there is one of each for the whole program. */
export function makeChatsToComputer(server: RpcServer, deps: HandlerDeps, account: Pick<NexgileCloudAccount, 'getApiToken' | 'getProfile'>, address: () => string | null, offer: MoveOffer): ChatsToComputer {
  const { logger } = deps.platform
  return new ChatsToComputer({
    folder: join(CONFIG_DIR, 'chats-from-cloud'),
    account: { address, token: at => account.getApiToken(at), organisations: async at => (await account.getProfile(at))?.organisations ?? null },
    chats: chatsOfThisComputer(deps.sessionManager),
    offer,
    changed: overview => pushTyped(server, RPC_CHANNELS.chatToComputer.CHANGED, { to: 'all' }, overview),
    log: { info: message => logger.info(message), warn: message => logger.warn(message) },
  })
}

export function registerChatToComputerHandlers(server: RpcServer, moves: ChatsToComputer | null): void {
  const { chatToComputer } = RPC_CHANNELS
  server.handle(chatToComputer.GET_OVERVIEW, async (): Promise<ToComputerOverview> => (await moves?.overview()) ?? NOT_OFFERED)
  server.handle(chatToComputer.LOOK, async (_ctx, chat: unknown): Promise<ToComputerAnswer> => (await moves?.look(Chat.parse(chat))) ?? { state: 'problem', problem: 'off' })
  server.handle(chatToComputer.FOLDER, async (_ctx, chat: unknown, folder: unknown): Promise<FolderAnswer> => (await moves?.folder(Chat.parse(chat), Folder.parse(folder))) ?? { places: [] })
  server.handle(chatToComputer.BRING, async (_ctx, request: unknown) => {
    if (!moves) throw new Error('Chats do not come to this computer from here.')
    return moves.bring(Request.parse(request))
  })
  server.handle(chatToComputer.GO_ON, async (_ctx, id: unknown) => (await moves?.goOn(Name.parse(id))) ?? null)
  server.handle(chatToComputer.STOP_STEP, async (_ctx, id: unknown) => (await moves?.stopStep(Name.parse(id))) ?? null)
  server.handle(chatToComputer.STOP, async (_ctx, id: unknown) => (await moves?.stop(Name.parse(id))) ?? null)
}
