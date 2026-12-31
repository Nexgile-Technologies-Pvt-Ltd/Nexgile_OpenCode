/**
 * How a workspace's runner takes a chat that a person sends (CLI-5, docs/cloud/move-a-chat.md). platform-api calls the
 * runner's channels as the service `chat-moves`, for the person who sends; the runner reads the file over the internal listener:
 *
 * GET /internal/v1/runner/chat-moves/:moveId/content?offset=<n>   runner.chatMoves.content   a piece of the file, at most `TRANSFER_PART_BYTES`
 *
 * The other way (CLI-6) the service asks what a chat is (`chatMoves:look`), has the runner make the file (`chatMoves:give`, which
 * answers at once how far that is) and says when the chat is on the computer (`chatMoves:gone`). The runner stores the file in parts:
 *
 * POST /internal/v1/runner/chat-moves/:moveId/begin         runner.chatMoves.begin    the file is made, and weighs this much; asked again it begins anew
 * PUT  /internal/v1/runner/chat-moves/:moveId/parts/:part   runner.chatMoves.part     one part of `CHAT_MOVE_LIMITS.partBytes`
 * POST /internal/v1/runner/chat-moves/:moveId/finish        runner.chatMoves.finish   every part is there
 *
 * Browser-safe: zod only.
 */
import { z } from 'zod'
import { CHAT_MOVE_FAILURES, CHAT_MOVE_LIMITS, ChatMoveFolder, ChatMoveLookRequest, ChatMoveOutLook, ChatMoveOutRequest, ChatMovePartAnswer } from '../schemas/chat-moves.ts'
import { Sha256Hex } from '../schemas/file-transfers.ts'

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

/** `chatMoves:look`: what would come of a chat. `chat` null: it is not here. */
export const ChatMovesLookArgs = ChatMoveLookRequest
export type ChatMovesLookArgs = z.infer<typeof ChatMovesLookArgs>
export const ChatMovesLookResult = z.object({ look: ChatMoveOutLook.nullable() })
export type ChatMovesLookResult = z.infer<typeof ChatMovesLookResult>

/** `chatMoves:give`: makes the file and stores it. It answers at once, and asked again how far it is. */
export const ChatMovesGiveArgs = ChatMoveOutRequest.omit({ id: true }).extend({ moveId: z.uuid() })
export type ChatMovesGiveArgs = z.infer<typeof ChatMovesGiveArgs>
export const ChatMovesGiveResult = z.discriminatedUnion('state', [
  z.object({ state: z.enum(['ending_step', 'packing', 'stored']) }),
  z.object({ state: z.literal('failed'), failure: z.enum(CHAT_MOVE_FAILURES) }),
])
export type ChatMovesGiveResult = z.infer<typeof ChatMovesGiveResult>

/** `chatMoves:gone`: the chat is on the person's computer; the one here says so. */
export const ChatMovesGoneArgs = z.strictObject({ moveId: z.uuid(), chatId: z.string().min(1).max(200) })
export type ChatMovesGoneArgs = z.infer<typeof ChatMovesGoneArgs>
export const ChatMovesGoneResult = z.object({ /** False: nothing is known here of this move, or the chat is gone. */ isTold: z.boolean() })
export type ChatMovesGoneResult = z.infer<typeof ChatMovesGoneResult>

export const RunnerChatMoveBeginRequest = z.strictObject({ sizeBytes: z.number().int().min(1).max(CHAT_MOVE_LIMITS.bytes) })
export type RunnerChatMoveBeginRequest = z.infer<typeof RunnerChatMoveBeginRequest>
export const RunnerChatMoveBeginResponse = z.object({ partBytes: z.number().int().min(1), parts: z.number().int().min(1) })
export type RunnerChatMoveBeginResponse = z.infer<typeof RunnerChatMoveBeginResponse>
export const RunnerChatMovePartParams = z.strictObject({ moveId: z.uuid(), part: z.coerce.number().int().min(1).max(1_000) })
export const RunnerChatMovePartQuery = z.strictObject({ sha256: Sha256Hex })
export const RunnerChatMovePartResponse = ChatMovePartAnswer
export const RunnerChatMoveFinishResponse = z.object({ state: z.literal('ready') })

export const RunnerChatMoveParams = z.strictObject({ moveId: z.uuid() })
export const RunnerChatMoveContentQuery = z.strictObject({ offset: z.coerce.number().int().min(0).max(CHAT_MOVE_LIMITS.bytes).default(0) })
