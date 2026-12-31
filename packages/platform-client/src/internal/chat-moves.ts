/**
 * How a workspace's runner takes a chat that a person sends (CLI-5, docs/cloud/move-a-chat.md). platform-api calls the
 * runner's channels as the service `chat-moves`, for the person who sends; the runner reads the file over the internal listener:
 *
 * GET /internal/v1/runner/chat-moves/:moveId/content?offset=<n>   runner.chatMoves.content   a piece of the file, at most `TRANSFER_PART_BYTES`
 *
 * Browser-safe: zod only.
 */
import { z } from 'zod'
import { CHAT_MOVE_FAILURES, CHAT_MOVE_LIMITS, ChatMoveFolder } from '../schemas/chat-moves.ts'

/** `chatMoves:prepare`: what the workspace has of the folders. Without folders it only says that the workspace is there. */
export const ChatMovesPrepareArgs = z.strictObject({ folders: z.array(ChatMoveFolder).max(CHAT_MOVE_LIMITS.folders) })
export type ChatMovesPrepareArgs = z.infer<typeof ChatMovesPrepareArgs>
export const ChatMovesPrepareResult = z.object({ has: z.array(z.array(z.string())), known: z.array(z.boolean()), sources: z.array(z.string()) })
export type ChatMovesPrepareResult = z.infer<typeof ChatMovesPrepareResult>

/** `chatMoves:take`: makes the chat, once for each move. Asked again it answers the same. */
export const ChatMovesTakeArgs = z.strictObject({ moveId: z.uuid(), sizeBytes: z.number().int().min(1).max(CHAT_MOVE_LIMITS.bytes) })
export type ChatMovesTakeArgs = z.infer<typeof ChatMovesTakeArgs>
export const ChatMovesTakeResult = z.discriminatedUnion('state', [
  z.object({ state: z.literal('taken'), chatId: z.string().min(1).max(200), branchRenamed: z.boolean(), differs: z.number().int().min(0) }),
  z.object({ state: z.literal('failed'), failure: z.enum(CHAT_MOVE_FAILURES) }),
])
export type ChatMovesTakeResult = z.infer<typeof ChatMovesTakeResult>

/** `chatMoves:drop`: takes away what a move that did not end has made. `chatId`: the chat is there, and stays. */
export const ChatMovesDropArgs = z.strictObject({ moveId: z.uuid() })
export type ChatMovesDropArgs = z.infer<typeof ChatMovesDropArgs>
export const ChatMovesDropResult = z.object({ chatId: z.string().nullable() })
export type ChatMovesDropResult = z.infer<typeof ChatMovesDropResult>

export const RunnerChatMoveParams = z.strictObject({ moveId: z.uuid() })
export const RunnerChatMoveContentQuery = z.strictObject({ offset: z.coerce.number().int().min(0).max(CHAT_MOVE_LIMITS.bytes).default(0) })
