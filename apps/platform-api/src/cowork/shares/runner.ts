/**
 * What the runner of a workspace sends of its shared chats (SHW-4; the contract is `internal/shared-chats.ts` of the platform client). The workspace
 * comes from the runner's credential: a shared chat of another one is not found.
 */
import type { OrgTx } from '@nexgile/db'
import { SHARED_CHAT_LIMITS } from '@nexgile/platform-client'
import { type RunnerSharedChatCopy, type RunnerSharedChatFileTaken, type RunnerSharedChats, type RunnerSharedChatTell, type RunnerSharedChatTold, type SharedChatTaken, type SharedChatWords, TRANSFER_CONTENT_TYPE } from '@nexgile/platform-client/internal'
import { createHash } from 'node:crypto'
import { ApiError } from '../../http/errors.ts'
import { bodyBytesMoved } from '../../modules/storage/body-gc.ts'
import { SHARED_CHAT_FILE_CLASS } from './object-class.ts'
import { SHARED_CHATS_FLAG, type SharesDeps, SWEEP, wordsTaken, writesNow } from './service.ts'
import { chatsOfWorkspace, copyForRunner, countFiles, deleteChats, dropFiles, findOne, insertFile, type SharedChatRow, takeCopy, tellReaders, waitingWords } from './store.ts'

interface Teller { orgId: string; workspaceId: string }
/** A file comes before the entry that shows it. */
const FILE_WAITS_MS = 10 * 60_000

const isOn = (deps: Pick<SharesDeps, 'flags'>, { orgId }: Teller) => deps.flags.isEnabled(SHARED_CHATS_FLAG, { orgId })

async function own(tx: OrgTx, runner: Teller, id: string, isLocked = false): Promise<SharedChatRow> {
  const chat = await findOne(tx, id, isLocked)
  if (!chat || chat.workspaceId !== runner.workspaceId) throw new ApiError('not_found', 'This chat is not shared, or not any more.')
  return chat
}

/** The shared chats, and the messages that wait for them. While the switch is off there are none, and the runner sends nothing. */
export async function listForRunner(deps: SharesDeps, runner: Teller): Promise<RunnerSharedChats> {
  if (!isOn(deps, runner)) return { chats: [], words: [] }
  const { chats, waiting } = await deps.db.withOrg(runner.orgId, async (tx) => ({
    chats: [...(await chatsOfWorkspace(tx, runner.workspaceId, new Date(deps.now())))],
    waiting: await waitingWords(tx, deps.keys, runner),
  }), { name: 'shared_chats.runner_list' })
  if (waiting.length === 0) return { chats, words: [] }
  // The message may have waited for days: whoever may not write there any more is asked for again here, as at the door (`opened`), and so is the Git host (CTL-5)
  for (const userId of new Set(waiting.map((one) => one.userId))) await deps.rights.beforeWork({ orgId: runner.orgId, userId }, { workspaceId: runner.workspaceId })
  const words = await deps.db.withOrg(runner.orgId, async (tx) => {
    const go: SharedChatWords[] = []
    for (const { id, sharedChatId, chatId, userId, name, text } of waiting) {
      const place = await writesNow(deps, tx, { sharedChatId, workspaceId: runner.workspaceId, userId })
      if (place) go.push({ id, sharedChatId, chatId, text, from: { id: userId, name: name ?? '' }, mayChange: place.mayChange })
    }
    return go
  }, { name: 'shared_chats.runner_words' })
  return { chats, words }
}

export async function copyFor(deps: SharesDeps, runner: Teller, id: string): Promise<RunnerSharedChatCopy> {
  if (!isOn(deps, runner)) throw new ApiError('feature_disabled')
  return deps.db.withOrg(runner.orgId, async (tx) => {
    const { n } = await own(tx, runner, id, true)
    return { n, ...(await copyForRunner(tx, id)) }
  }, { name: 'shared_chats.runner_copy' })
}

export async function takeTold(deps: SharesDeps, runner: Teller, id: string, told: RunnerSharedChatTell): Promise<RunnerSharedChatTold> {
  if (!isOn(deps, runner)) throw new ApiError('feature_disabled')
  return deps.db.withOrg(runner.orgId, async (tx) => {
    const at = new Date(deps.now())
    const chat = await own(tx, runner, id, true)
    if (!(await takeCopy(tx, deps.keys, chat, told, at))) return { result: 'again' as const, n: chat.n }
    await dropFiles(tx, deps.objects, id, new Date(at.getTime() - FILE_WAITS_MS))
    await tellReaders(tx, id)
    return { result: 'taken' as const, n: chat.n + 1 }
  }, { name: 'shared_chats.runner_tell' })
}

const isFull = (err: unknown): boolean => err instanceof ApiError && err.code === 'quota_exceeded'

/** One file, found by its SHA-256, which is checked: what is not whole is not kept. The same one again is taken without being stored twice. */
export async function takeFile(deps: SharesDeps, runner: Teller, { sharedChatId, key }: { sharedChatId: string; key: string }, body: ReadableStream<Uint8Array> | null): Promise<RunnerSharedChatFileTaken> {
  if (!isOn(deps, runner)) throw new ApiError('feature_disabled')
  const { count, isThere } = await deps.db.withOrg(runner.orgId, async (tx) => {
    await own(tx, runner, sharedChatId)
    return countFiles(tx, sharedChatId, key)
  }, { name: 'shared_chats.runner_file_check' })
  if (isThere) return { result: 'taken' }
  if (count >= SHARED_CHAT_LIMITS.files) return { result: 'no_room' }
  const hash = createHash('sha256')
  let size = 0
  const hashed = (body ?? new Response(new Uint8Array(0)).body!).pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      hash.update(chunk)
      size += chunk.byteLength
      controller.enqueue(chunk)
    },
  }))
  const known = new Error('the file is there')
  try {
    await deps.objects.putFromServer({ orgId: runner.orgId, class: SHARED_CHAT_FILE_CLASS, fileName: 'file', contentType: TRANSFER_CONTENT_TYPE, body: hashed, createdBy: null, ownerRef: `shared_chat:${sharedChatId}`, workspaceId: runner.workspaceId }, async (tx, row) => {
      if (hash.digest('hex') !== key) throw new ApiError('checksum_mismatch')
      // locked, so that a share that ends in this moment takes the file with it, or there is none
      await own(tx, runner, sharedChatId, true)
      if (!(await insertFile(tx, sharedChatId, key, row.id, new Date(deps.now())))) throw known
    })
  } catch (err) {
    if (err === known) return { result: 'taken' }
    if (isFull(err)) return { result: 'no_room' }
    throw err
  } finally {
    bodyBytesMoved(size)
  }
  return { result: 'taken' }
}

/** The chat was deleted in its workspace. */
export async function chatGone(deps: SharesDeps, runner: Teller, id: string): Promise<{ isOver: boolean }> {
  return deps.db.withOrg(runner.orgId, async (tx) => {
    const chat = await findOne(tx, id, true)
    if (!chat || chat.workspaceId !== runner.workspaceId || (await deleteChats(tx, deps.objects, [id])).length === 0) return { isOver: false }
    await deps.auditSink.record({
      action: 'shared_chat.ended', orgId: runner.orgId, actor: SWEEP.actor, target: { type: 'shared_chat', id }, outcome: 'success',
      details: { workspace_id: chat.workspaceId, chat_id: chat.chatId, reason: 'chat_deleted' },
    }, tx)
    return { isOver: true }
  }, { name: 'shared_chats.runner_gone' })
}

/** The message is in the chat, or the chat is gone: it waits no more either way. */
export const takenBy = async (deps: SharesDeps, runner: Teller, wordsId: string, _said: SharedChatTaken): Promise<{ isKnown: boolean }> => ({ isKnown: await wordsTaken(deps, runner, wordsId) })
