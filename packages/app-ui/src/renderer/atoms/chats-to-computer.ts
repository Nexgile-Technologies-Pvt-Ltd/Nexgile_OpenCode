/** Chats of the cloud that come to this computer (CLI-6): the organisations that have it, the chats under way, and the question that is open. */
import { atom } from 'jotai'
import type { CloudChat, ComingChat, ToComputerOverview } from '@nexgile/shared/chat-moves/to-computer'

export const chatsToComputerAtom = atom<ToComputerOverview>({ offeredBy: [], coming: [] })

/** The chat about which "Go on on my computer" asks: by its address, or in the web app by its number in the workspace that is open. */
export type AskedChat = { chat: CloudChat } | { sessionId: string }
export const askedChatAtom = atom<AskedChat | null>(null)

export const isComing = ({ step }: ComingChat): boolean => step !== 'done' && step !== 'failed' && step !== 'stopped'

/** The last one of this chat. A link names an organisation by its short name, a window by its number: the workspace's number is enough. */
export const comingOf = (overview: ToComputerOverview, { address, workspaceId, chatId }: CloudChat): ComingChat | undefined =>
  overview.coming.findLast(({ chat }) => chat.chatId === chatId && chat.workspaceId === workspaceId && chat.address === address)
