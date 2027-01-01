/**
 * What happens to a chat of a workspace that a person brings to their computer (CLI-6, docs/cloud/move-a-chat.md). The desktop app drives it: it
 * asks what the chat is (`chatMoves.look`), then has the workspace's runner make the file (`chatMoves.out`), again and again until
 * that is stored, reads it piece by piece, makes the chat on the computer, and says so (`chatMoves.arrived`).
 *
 * The same people may do it as the other way (`mayMoveInto`): whoever may work in the workspace. Their right and the switch are asked at
 * each step, also when the runner stores the file, since that can be minutes later. Nothing of a chat is read here, and no line of a log and
 * no row says what it is called.
 */
import type { OrgTx } from '@nexgile/db'
import {
  CHAT_MOVE_LIMITS, CHAT_MOVE_PART_TYPE, chatMoveParts,
  type ChatMoveArrivedAnswer, type ChatMoveFailure, type ChatMoveLookAnswer, type ChatMoveOutAnswer, type ChatMoveOutRequest,
} from '@nexgile/platform-client'
import { ChatMovesGiveResult, ChatMovesGoneResult, ChatMovesLookResult } from '@nexgile/platform-client/internal'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { ApiError } from '../../http/errors.ts'
import { RunnerCallError } from '../runners/call-runner.ts'
import { MultipartIncompleteError } from '../storage/object-store.ts'
import { CHAT_MOVE_CLASS } from './object-class.ts'
import {
  ASK_MS, ASK_STARTING_MS, assertMayBegin, CHAT_MOVES_FLAG, conflict, GONE, isOutdated, isStillStarting, mayMoveInto, moveJson, ownMove, record, storePart, uploadRef,
  type MoveAddress, type Mover, type MovesDeps, type PartInput,
} from './service.ts'
import { findMove, insertMoveOut, lockMover, moveDropped, moveOutAgain, moveOutArrived, moveOutBegun, moveOutFailed, moveOutReady, type MoveRow } from './store.ts'

type Workspace = Omit<MoveAddress, 'moveId'>
/** The runner that asks: its session names its workspace and its organisation. */
interface RunnerOf { orgId: string; workspaceId: string }

const asked = (by: Mover) => ({ service: 'chat-moves', actingFor: { userId: by.userId }, timeoutMs: ASK_MS, startingMs: ASK_STARTING_MS }) as const
const noAnswer = (reason: string) => new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason } })

/** What would come of a chat. The workspace wakes up for this. */
export async function lookOut(deps: MovesDeps, at: Workspace, by: Mover, chatId: string): Promise<ChatMoveLookAnswer> {
  await deps.db.withOrg(at.orgId, (tx) => mayMoveInto(tx, at.workspaceId, by.userId), { userId: by.userId, name: 'chat_moves.look_check' })
  let said: unknown
  try {
    said = await deps.runnerCalls.callRunner(at, 'chatMoves:look', [{ chatId }], asked(by))
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    if (isOutdated(err)) throw conflict('workspace_outdated', 'This workspace runs an older version, which can not give a chat away. Stop it and start it again.')
    if (isStillStarting(err)) return { state: 'starting' }
    if (err.reason === 'workspace_unavailable') throw conflict('workspace_unavailable', 'This workspace can not be started now.', { why: err.detail })
    throw noAnswer(`runner_${err.reason}`)
  }
  const answer = ChatMovesLookResult.safeParse(said)
  if (!answer.success) throw noAnswer('runner_answer_invalid')
  if (!answer.data.look) throw new ApiError('not_found', 'This chat is not in the workspace.', { details: { reason: 'no_chat' } })
  return { state: 'ready', look: answer.data.look }
}

/** Has the workspace make the file. Asked again with the same number it says how far that is, and after a failure it tries once more. */
export async function moveOut(deps: MovesDeps, at: Workspace, by: Mover, { id, chatId, has, stop }: ChatMoveOutRequest): Promise<ChatMoveOutAnswer> {
  const move = await deps.db.withOrg(at.orgId, async (tx) => {
    await mayMoveInto(tx, at.workspaceId, by.userId)
    await lockMover(tx, by.userId)
    const before = await findMove(tx, id, { way: 'any' })
    if (before) {
      if (before.way !== 'to_computer' || before.workspaceId !== at.workspaceId || before.createdBy !== by.userId || before.fromChatId !== chatId) throw conflict('other_move', 'Another move has this number. Take a new one.')
      return before.state === 'failed' ? (await moveOutAgain(tx, id))! : before
    }
    const now = new Date(deps.now())
    await assertMayBegin(deps, tx, at.orgId, by.userId, now)
    const begun = await insertMoveOut(tx, { id, workspaceId: at.workspaceId, createdBy: by.userId, fromChatId: chatId, at: now })
    await record(deps, tx, by, begun, 'chat_move.out_begun', { workspace_id: at.workspaceId, chat_id: chatId })
    return begun
  }, { userId: by.userId, name: 'chat_moves.out' })
  if (move.state !== 'packing') return { move: moveJson(move), doing: null }

  const failed = async (failure: ChatMoveFailure): Promise<ChatMoveOutAnswer> => ({ move: moveJson(await failOut(deps, move, by, failure)), doing: null })
  let said: unknown
  try {
    said = await deps.runnerCalls.callRunner(at, 'chatMoves:give', [{ moveId: id, chatId, has, stop }], asked(by))
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    if (isOutdated(err)) return failed('outdated')
    if (isStillStarting(err)) return { move: moveJson(move), doing: 'starting' }
    if (err.reason === 'workspace_unavailable') return failed('workspace')
    throw noAnswer(`runner_${err.reason}`)
  }
  const answer = ChatMovesGiveResult.safeParse(said)
  if (!answer.success) throw noAnswer('runner_answer_invalid')
  if (answer.data.state === 'failed') return failed(answer.data.failure)
  const now = await deps.db.withOrg(at.orgId, (tx) => ownMove(tx, { ...at, moveId: id }, by.userId, { way: 'to_computer' }), { userId: by.userId, name: 'chat_moves.out_read' })
  return { move: moveJson(now), doing: now.state !== 'packing' ? null : answer.data.state === 'ending_step' ? 'ending_step' : 'packing' }
}

async function failOut(deps: MovesDeps, move: MoveRow, by: Mover, failure: ChatMoveFailure): Promise<MoveRow> {
  const { now, failed } = await deps.db.withOrg(move.orgId, async (tx) => {
    const before = (await findMove(tx, move.id, { lock: true, way: 'to_computer' })) ?? move
    const failed = await moveOutFailed(tx, move.id, failure, new Date(deps.now()))
    if (failed) await record(deps, tx, by, failed, 'chat_move.out_failed', { workspace_id: failed.workspaceId, failure })
    return { now: failed ?? before, failed: failed && before }
  }, { userId: by.userId, name: 'chat_moves.out_failed' })
  if (failed) await forgetParts(deps, failed)
  return now
}

/** What the storage does not hear now it throws away by itself after a day. */
async function forgetParts(deps: MovesDeps, move: MoveRow): Promise<void> {
  if (move.upload) await deps.objects.abortServerUpload({ orgId: move.orgId, class: CHAT_MOVE_CLASS, ...move.upload }).catch(() => {})
}

/** The move of which the computer reads the file now. */
export async function readyMove(deps: MovesDeps, at: MoveAddress, by: Mover): Promise<MoveRow & { objectId: string }> {
  const move = await deps.db.withOrg(at.orgId, (tx) => ownMove(tx, at, by.userId, { way: 'to_computer' }), { userId: by.userId, name: 'chat_moves.out_content' })
  if (move.state !== 'ready' || !move.objectId) throw conflict(move.state === 'packing' ? 'not_ready' : 'move_over', 'There is nothing to read of this move now.', { state: move.state })
  return { ...move, objectId: move.objectId }
}

/** The chat is on the computer: what was stored of it goes, and the workspace writes it into its chat. */
export async function moveIsThere(deps: MovesDeps, at: MoveAddress, by: Mover, chatId: string): Promise<ChatMoveArrivedAnswer> {
  const move = await deps.db.withOrg(at.orgId, async (tx) => {
    const before = await ownMove(tx, at, by.userId, { lock: true, way: 'to_computer' })
    if (before.state === 'taken') return before
    if (before.state !== 'ready') throw conflict('move_over', 'This move is over.', { state: before.state })
    const after = (await moveOutArrived(tx, before.id, chatId, new Date(deps.now())))!
    if (before.objectId) await deps.objects.delete(tx, at.orgId, before.objectId)
    await record(deps, tx, by, after, 'chat_move.out_taken', { workspace_id: after.workspaceId, size_bytes: after.sizeBytes, chat_id: after.fromChatId! })
    return after
  }, { userId: by.userId, name: 'chat_moves.out_arrived' })
  return { move: moveJson(move), isTold: await tell(deps, at, by, 'chatMoves:gone', { moveId: at.moveId, chatId: move.chatId! }) }
}

/** Null-safe: a workspace that does not answer is told another time. */
async function tell(deps: MovesDeps, at: Workspace, by: Mover, channel: 'chatMoves:gone' | 'chatMoves:drop', args: Record<string, string>): Promise<boolean> {
  try {
    const said = await deps.runnerCalls.callRunner({ orgId: at.orgId, workspaceId: at.workspaceId }, channel, [args], { ...asked(by), ...(channel === 'chatMoves:drop' ? { wake: false } : {}) })
    return channel === 'chatMoves:drop' || ChatMovesGoneResult.safeParse(said).success
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    // It will never say it: then nobody has to ask again
    return isOutdated(err)
  }
}

/** Stopped by the person. Not possible any more once the chat is on the computer. */
export async function dropMoveOut(deps: MovesDeps, at: MoveAddress, by: Mover): Promise<MoveRow> {
  const { before, after } = await deps.db.withOrg(at.orgId, async (tx) => {
    const before = await ownMove(tx, at, by.userId, { lock: true, way: 'to_computer' })
    if (before.state === 'dropped' || before.state === 'expired') return { before: null, after: before }
    if (before.state === 'taken') throw conflict('chat_is_there', 'The chat is on the computer already.', { chatId: before.chatId })
    if (before.objectId) await deps.objects.delete(tx, at.orgId, before.objectId)
    const after = await moveDropped(tx, before.id, new Date(deps.now()))
    await record(deps, tx, by, after, 'chat_move.out_dropped', { workspace_id: after.workspaceId })
    return { before, after }
  }, { userId: by.userId, name: 'chat_moves.out_drop' })
  if (before) {
    await forgetParts(deps, before)
    // The agent does not have to stop for it any more, and the file there goes
    if (before.state === 'packing') await tell(deps, at, by, 'chatMoves:drop', { moveId: at.moveId })
  }
  return after
}

// ── the runner stores the file ──────────────────────────────────────────────

/** The move whose file this runner makes, for a person who still may. */
async function packedMove(deps: MovesDeps, tx: OrgTx, runner: RunnerOf, moveId: string, lock = false): Promise<MoveRow> {
  const move = await findMove(tx, moveId, { lock, way: 'to_computer' })
  if (!move || move.workspaceId !== runner.workspaceId) throw new ApiError('not_found')
  const over = (why: string) => conflict('move_over', 'This move is over.', { state: move.state, why })
  if (move.state !== 'packing') throw over('state')
  if (!deps.flags.isEnabled(CHAT_MOVES_FLAG, { orgId: runner.orgId })) throw over('switched_off')
  try {
    await mayMoveInto(tx, move.workspaceId, move.createdBy)
  } catch (error) {
    if (error instanceof AuthzRefusal || error instanceof ApiError) throw over('not_allowed')
    throw error
  }
  return move
}

/** The file is made. What came of an earlier one is thrown away. */
export async function beginFile(deps: MovesDeps, runner: RunnerOf, moveId: string, sizeBytes: number): Promise<{ partBytes: number; parts: number }> {
  const before = await deps.db.withOrg(runner.orgId, async (tx) => {
    const move = await packedMove(deps, tx, runner, moveId, true)
    const upload = await deps.objects.beginServerUpload({ orgId: runner.orgId, class: CHAT_MOVE_CLASS, contentType: CHAT_MOVE_PART_TYPE })
    await moveOutBegun(tx, moveId, sizeBytes, upload)
    return move
  }, { name: 'chat_moves.out_file' })
  await forgetParts(deps, before)
  return { partBytes: CHAT_MOVE_LIMITS.partBytes, parts: chatMoveParts(sizeBytes) }
}

export async function storeFilePart(deps: MovesDeps, runner: RunnerOf, moveId: string, part: PartInput): Promise<{ part: number; sizeBytes: number }> {
  return storePart(deps, await deps.db.withOrg(runner.orgId, (tx) => packedMove(deps, tx, runner, moveId), { name: 'chat_moves.out_part' }), part)
}

export async function finishFile(deps: MovesDeps, runner: RunnerOf, moveId: string): Promise<{ state: 'ready' }> {
  const read = () => deps.db.withOrg(runner.orgId, async (tx) => {
    const now = await findMove(tx, moveId, { way: 'to_computer' })
    // Its answer was lost on the way, and the runner asks again
    return now?.workspaceId === runner.workspaceId && now.state === 'ready' ? null : packedMove(deps, tx, runner, moveId)
  }, { name: 'chat_moves.out_finish' })
  const move = await read()
  if (!move) return { state: 'ready' }
  const parts = chatMoveParts(move.sizeBytes)
  const missing = Array.from({ length: parts }, (_, i) => i + 1).filter((part) => !move.arrived.includes(part))
  if (missing.length) throw conflict('parts_missing', 'Send every part first.', { missing })
  try {
    await deps.objects.finishServerUpload(
      { ...uploadRef(move), partCount: parts, sizeBytes: move.sizeBytes, sha256: null, fileName: 'chat.move', contentType: CHAT_MOVE_PART_TYPE, createdBy: move.createdBy, workspaceId: move.workspaceId, ownerRef: `chat_move:${move.id}` },
      async (tx, object) => {
        await packedMove(deps, tx, runner, moveId, true)
        await moveOutReady(tx, moveId, object.id)
      },
    )
  } catch (error) {
    if (!(await read())) return { state: 'ready' }
    if (error instanceof MultipartIncompleteError) throw GONE()
    throw error
  }
  return { state: 'ready' }
}
