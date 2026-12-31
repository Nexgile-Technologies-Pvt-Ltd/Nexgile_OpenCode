/** Chats of this computer that go on in the cloud (CLI-5): whether it is offered, the ones under way, and the chat whose panel is open. */
import { atom } from 'jotai'
import type { MoveOverview, MoveUnderWay } from '@nexgile/shared/chat-moves/to-cloud'

export const chatsToCloudAtom = atom<MoveOverview>({ isOffered: false, moves: [] })

/** The chat beside which the panel "Go on in the cloud" is open. */
export const chatToCloudPaneAtom = atom<string | null>(null)

/** The last move of a chat, also one that is over. */
export const moveOfChat = (overview: MoveOverview, sessionId: string): MoveUnderWay | undefined =>
  overview.moves.findLast(move => move.sessionId === sessionId)

export const isUnderWay = (move: MoveUnderWay | undefined): move is MoveUnderWay => !!move && move.step !== 'done' && move.step !== 'failed' && move.step !== 'stopped'
