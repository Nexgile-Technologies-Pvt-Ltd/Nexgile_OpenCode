/**
 * How a workspace's runner sends the copy of a chat that is shared alone (SHW-4, docs/cloud/share-a-chat.md):
 *
 * GET  /internal/v1/runner/shared-chats                           runner.sharedChats.list    the shared chats of this workspace, and messages for them
 * GET  /internal/v1/runner/shared-chats/:sharedChatId             runner.sharedChats.copy    what platform-api has of one
 * POST /internal/v1/runner/shared-chats/:sharedChatId             runner.sharedChats.tell    what changed since
 * PUT  /internal/v1/runner/shared-chats/:sharedChatId/files/:key  runner.sharedChats.file    a picture, a file, a film or a creation of it
 * POST /internal/v1/runner/shared-chats/:sharedChatId/gone        runner.sharedChats.gone    the chat was deleted
 * POST /internal/v1/runner/shared-chats/words/:wordsId/taken      runner.sharedChats.taken   a message is in the chat
 *
 * platform-api has the truth of what is shared and what of it is there. The runner compares that with the chat, entry by entry, and sends those
 * that differ. Each call names the state that it goes on from (`after`); when that is not the one that platform-api has, the runner asks for it and
 * compares again. So nothing is lost and nothing comes twice, wherever one of the two is killed.
 *
 * Everything is masked and left out in the workspace, before it is sent. platform-api calls the runner by these channels (`shared-chats` of
 * `PLATFORM_SERVICES`):
 *
 * `sharedChats:follow` ()                      what is shared has changed: ask for the list now
 * `sharedChats:look`   (SharedChatAskedLook)   → SharedChatLooked: what would leave the workspace
 * `sharedChats:say`    (SharedChatWords)       → SharedChatTaken; the token names the one chat (`packages/protocol/src/one-chat.ts`)
 * `sharedChats:answer` (SharedChatRunnerAnswer) → SharedChatAnswerResult; the same
 *
 * Browser-safe: zod only.
 */
import { z } from 'zod'
import { Id } from '../schemas/common.ts'
import { SHARED_CHAT_LIMITS, SharedChatAnswerRequest, SharedChatEntry, SharedChatFileKey, SharedChatHides, SharedChatLook, SharedChatNow, SharedChatOf } from '../schemas/shared-chats.ts'

/** The parts of the routes after `/internal/v1/runner/`. */
export const SHARED_CHATS_ROUTE = 'shared-chats'
/** Entries in one call. A call holds fewer when they are long: it has to fit into `SHARED_CHAT_TELL_BYTES`. */
export const SHARED_CHAT_PER_CALL = 100
export const SHARED_CHAT_TELL_BYTES = 1024 * 1024
export const SHARED_CHAT_FILE_BYTES = SHARED_CHAT_LIMITS.fileBytes

/** A message of somebody with whom the chat is shared, on its way there. */
export const SharedChatWords = z.object({
  /** Made by their page: the same message comes into the chat once. */
  id: Id,
  sharedChatId: Id,
  chatId: SharedChatOf,
  text: z.string().min(1).max(SHARED_CHAT_LIMITS.message),
  from: z.object({ id: Id, name: z.string().max(200) }),
  /** They may have files changed that this chat changed already (`cowork.files.change` of their roles). */
  mayChange: z.boolean(),
})
export type SharedChatWords = z.infer<typeof SharedChatWords>
export const SharedChatTaken = z.object({ result: z.enum(['taken', 'gone']) })
export type SharedChatTaken = z.infer<typeof SharedChatTaken>

export const RunnerSharedChat = z.object({ id: Id, chatId: SharedChatOf, hides: SharedChatHides, revision: z.number().int().min(1) })
export type RunnerSharedChat = z.infer<typeof RunnerSharedChat>
export const RunnerSharedChats = z.object({ chats: z.array(RunnerSharedChat), words: z.array(SharedChatWords) })
export type RunnerSharedChats = z.infer<typeof RunnerSharedChats>

export const SharedChatParams = z.strictObject({ sharedChatId: Id })
export const SharedChatFileParams = SharedChatParams.extend({ key: SharedChatFileKey })
export const SharedChatWordsParams = z.strictObject({ wordsId: Id })
export const SharedChatGone = z.object({ isOver: z.boolean() })
export const SharedChatWordsKnown = z.object({ isKnown: z.boolean() })

const Digest = z.string().min(8).max(64)

export const RunnerSharedChatCopy = z.object({
  n: z.number().int().min(0),
  /** `entries[i]` is the one at place i. */
  entries: z.array(z.object({ id: z.string(), digest: Digest })),
  /** The files that are there. */
  files: z.array(SharedChatFileKey),
})
export type RunnerSharedChatCopy = z.infer<typeof RunnerSharedChatCopy>

export const RunnerSharedChatTell = z.strictObject({
  after: z.number().int().min(0),
  /** The `revision` whose `hides` were left out: a copy made with older ones is not taken. */
  revision: z.number().int().min(1),
  title: z.string().max(SHARED_CHAT_LIMITS.title),
  /** So many entries has the copy now; those from there on are over. */
  total: z.number().int().min(0).max(SHARED_CHAT_LIMITS.entries),
  now: SharedChatNow,
  changes: z.array(z.strictObject({ place: z.number().int().min(0).max(SHARED_CHAT_LIMITS.entries - 1), digest: Digest, entry: SharedChatEntry })).max(SHARED_CHAT_PER_CALL),
})
export type RunnerSharedChatTell = z.infer<typeof RunnerSharedChatTell>

/** `again`: the copy or what is left out is another one than the call says. */
export const RunnerSharedChatTold = z.object({ result: z.enum(['taken', 'again']), n: z.number().int().min(0) })
export type RunnerSharedChatTold = z.infer<typeof RunnerSharedChatTold>

/** `no_room`: the organisation's storage is full, or the chat has as many files as one may have. */
export const RunnerSharedChatFileTaken = z.object({ result: z.enum(['taken', 'no_room']) })
export type RunnerSharedChatFileTaken = z.infer<typeof RunnerSharedChatFileTaken>

export const SharedChatAskedLook = z.object({ chatId: SharedChatOf, hides: SharedChatHides })
export type SharedChatAskedLook = z.infer<typeof SharedChatAskedLook>
/** `gone`: the workspace has no such chat. `starting`: its chats, or the rules of the organisation, are not known there yet. */
export const SharedChatLooked = z.discriminatedUnion('result', [z.object({ result: z.literal('seen'), look: SharedChatLook }), z.object({ result: z.enum(['gone', 'starting']) })])
export type SharedChatLooked = z.infer<typeof SharedChatLooked>

export const SharedChatRunnerAnswer = SharedChatAnswerRequest.extend({ chatId: SharedChatOf, from: z.object({ id: Id, name: z.string().max(200) }), mayChange: z.boolean() })
export type SharedChatRunnerAnswer = z.infer<typeof SharedChatRunnerAnswer>
