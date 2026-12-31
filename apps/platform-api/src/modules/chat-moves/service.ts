/**
 * What happens to a chat that a person sends into a workspace (CLI-5, docs/cloud/move-a-chat.md). The file comes in parts through this
 * service, as a folder of code does (`specs/code-imports/uploads.ts`); a job then asks the workspace's runner to make the
 * chat. The runner reads the file piece by piece from here (`runner-routes.ts`), and makes a chat once for each move, however
 * often it is asked: so the job may run again after everything that breaks.
 *
 * The person's right is asked again at each step, also in the job: whoever may no longer work in the workspace sends nothing
 * more into it. What the file holds is never read here, and no line of a log and no row says what the chat is called.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { CHAT_MOVE_LIMITS, CHAT_MOVE_PART_TYPE, chatMoveParts, mayThere, worksThere, type ChatMove, type ChatMoveAskAnswer, type ChatMoveFailure, type ChatMoveFolder } from '@nexgile/platform-client'
import { ChatMovesDropResult, ChatMovesPrepareResult, ChatMovesTakeResult } from '@nexgile/platform-client/internal'
import { createHash } from 'node:crypto'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditEventInput } from '../../audit/sink.ts'
import { AuthzRefusal } from '../../authz/authorize.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobContext } from '../../jobs/registry.ts'
import { placeFor } from '../runners/access.ts'
import { RunnerCallError } from '../runners/call-runner.ts'
import { getWorkspace } from '../runners/store.ts'
import { bodyBytesMoved } from '../storage/body-gc.ts'
import { MultipartIncompleteError, PartLengthError } from '../storage/object-store.ts'
import type { ServerUploadRef } from '../storage/objects-service.ts'
import { CHAT_MOVE_CLASS } from './object-class.ts'
import { dropMoveOut } from './out.ts'
import { findMove, insertMove, lockMover, moveAgain, moveArrived, moveDropped, moveFailed, moveHanded, movesUnderWay, moveTaken, partArrived, type MoveRow } from './store.ts'

export const CHAT_MOVES_FLAG = 'cloud.handoff'
export const TAKE_JOB = 'chat_moves.take'
export const TAKE_ATTEMPTS = 6

/** How long one question may keep a person waiting; a workspace that needs longer to wake up is asked again. */
export const ASK_MS = 20_000
export const ASK_STARTING_MS = 15_000
/** A workspace that begins to run gets its repositories first. */
const STARTING_MS = 600_000
const TAKE_MS = 600_000

export type MovesDeps = Pick<AppDeps, 'auditSink' | 'db' | 'flags' | 'logger' | 'now' | 'objects' | 'rateLimitStore' | 'runnerCalls'>

export interface Mover {
  userId: string
  actor: AuditEventInput['actor']
  requestId?: string
  ip?: string | null
  userAgent?: string | null
}

export interface MoveAddress { orgId: string; workspaceId: string; moveId: string }

export const conflict = (reason: string, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
export const GONE = () => conflict('upload_gone', 'What was sent of this chat is gone. Start again.')

export function moveJson(move: MoveRow): ChatMove {
  return {
    id: move.id, state: move.state, sizeBytes: move.sizeBytes, partBytes: CHAT_MOVE_LIMITS.partBytes, parts: chatMoveParts(move.sizeBytes), arrived: move.arrived,
    failure: move.failure, chatId: move.chatId, branchRenamed: move.branchRenamed, differs: move.differs, createdAt: move.createdAt.toISOString(), finishedAt: move.finishedAt?.toISOString() ?? null,
  }
}

/**
 * Refuses whoever is not on the workspace's access list (404: it is not theirs to see), whoever may only look, and whoever has an own role that does not start
 * work or change files there (CTL-3): a chat comes with its folder and goes on.
 */
export async function mayMoveInto(tx: OrgTx, workspaceId: string, userId: string): Promise<void> {
  const place = await placeFor(tx, workspaceId, userId)
  const target = { workspace_id: workspaceId }
  if (place === null) throw new AuthzRefusal('workspace.connect', 'not_workspace_member', 'not_found', { target })
  if (!worksThere(place)) throw new AuthzRefusal('workspace.connect', 'workspace_viewer', 'forbidden', { target, message: 'You may only look at this workspace. Ask its owner to let you work in it.' })
  if (!mayThere(place, 'cowork.threads.start') || !mayThere(place, 'cowork.files.change')) throw new AuthzRefusal('workspace.connect', 'workspace_viewer', 'forbidden', { target, message: 'Your roles do not let you start threads and change files in this workspace. Ask whoever gives the roles.' })
  const workspace = await getWorkspace(tx, workspaceId)
  if (!workspace || workspace.state === 'deleted' || workspace.state === 'deleting' || workspace.desiredState === 'deleted') throw new ApiError('not_found')
}

/** The person's own move with this workspace. Somebody else's is not there, and neither is one of the other way. */
export async function ownMove(tx: OrgTx, at: MoveAddress, userId: string, { lock = false, way = 'to_cloud' }: Parameters<typeof findMove>[2] = {}): Promise<MoveRow> {
  await mayMoveInto(tx, at.workspaceId, userId)
  const move = await findMove(tx, at.moveId, { lock, way })
  if (!move || move.workspaceId !== at.workspaceId || move.createdBy !== userId) throw new ApiError('not_found')
  return move
}

// ── before sending ──────────────────────────────────────────────────────────

/** Asks the workspace what it has of the folders. It wakes up for this. */
export async function askWorkspace(deps: MovesDeps, at: Omit<MoveAddress, 'moveId'>, by: Mover, folders: readonly ChatMoveFolder[]): Promise<ChatMoveAskAnswer> {
  await deps.db.withOrg(at.orgId, (tx) => mayMoveInto(tx, at.workspaceId, by.userId), { userId: by.userId, name: 'chat_moves.ask_check' })
  let said: unknown
  try {
    said = await deps.runnerCalls.callRunner(at, 'chatMoves:prepare', [{ folders }], { service: 'chat-moves', actingFor: { userId: by.userId }, timeoutMs: ASK_MS, startingMs: ASK_STARTING_MS })
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    if (isOutdated(err)) throw conflict('workspace_outdated', 'This workspace runs an older version, which can not take a chat. Stop it and start it again.')
    if (isStillStarting(err)) return { state: 'starting' }
    if (err.reason === 'workspace_unavailable') throw conflict('workspace_unavailable', 'This workspace can not be started now.', { why: err.detail })
    throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: `runner_${err.reason}` } })
  }
  const answer = ChatMovesPrepareResult.safeParse(said)
  if (!answer.success || answer.data.has.length !== folders.length || answer.data.known.length !== folders.length) throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: 'runner_answer_invalid' } })
  return { state: 'ready', ...answer.data }
}

/** What a runner from before CLI-5 or CLI-6 says: it knows neither the service nor the channel, or a list of channels in which this one is not offered. */
const NOT_KNOWN: ReadonlySet<string | null> = new Set(['handshake_refused', 'CHANNEL_NOT_FOUND', 'NOT_OFFERED_IN_CLOUD'])
export const isOutdated = (err: RunnerCallError) => err.reason === 'refused' && NOT_KNOWN.has(err.detail)
export const isStillStarting = (err: RunnerCallError) => err.reason === 'timeout' || err.reason === 'disconnected' || (err.reason === 'workspace_unavailable' && (err.detail === 'timeout' || err.detail === 'starting' || err.detail === 'not_running'))

// ── the file ────────────────────────────────────────────────────────────────

/** Begins a move. The same number again answers how far it is, so that whoever was cut off sends only what is missing. */
export async function beginMove(deps: MovesDeps, at: MoveAddress, by: Mover, sizeBytes: number): Promise<MoveRow> {
  return deps.db.withOrg(at.orgId, async (tx) => {
    await mayMoveInto(tx, at.workspaceId, by.userId)
    await lockMover(tx, by.userId)
    const before = await findMove(tx, at.moveId, { way: 'any' })
    if (before) {
      if (before.way !== 'to_cloud' || before.workspaceId !== at.workspaceId || before.createdBy !== by.userId || before.sizeBytes !== sizeBytes) throw conflict('other_move', 'Another move has this number. Take a new one.')
      return before
    }
    const now = new Date(deps.now())
    await assertMayBegin(deps, tx, at.orgId, by.userId, now)
    const upload = await deps.objects.beginServerUpload({ orgId: at.orgId, class: CHAT_MOVE_CLASS, contentType: CHAT_MOVE_PART_TYPE })
    const move = await insertMove(tx, { id: at.moveId, workspaceId: at.workspaceId, createdBy: by.userId, sizeBytes, upload, at: now })
    await record(deps, tx, by, move, 'chat_move.begun', { workspace_id: move.workspaceId, size_bytes: sizeBytes })
    return move
  }, { userId: by.userId, name: 'chat_moves.begin' })
}

/** Three at the same time and thirty in an hour, whichever way they go. */
export async function assertMayBegin(deps: Pick<MovesDeps, 'now' | 'rateLimitStore'>, tx: OrgTx, orgId: string, userId: string, now: Date): Promise<void> {
  if ((await movesUnderWay(tx, userId, now)) >= CHAT_MOVE_LIMITS.underWay) throw tooMany(`${CHAT_MOVE_LIMITS.underWay} chats of yours are on their way. Wait until one is there, or stop one.`, 'too_many_under_way', 30)
  const hour = await deps.rateLimitStore.hit(`chat_moves.begin:${orgId}:${userId}`, CHAT_MOVE_LIMITS.hourly, 3600)
  if (!hour.allowed) throw tooMany(`You moved ${CHAT_MOVE_LIMITS.hourly} chats in the last hour. Try again later.`, 'hourly', Math.max(1, Math.ceil((hour.resetAt - deps.now()) / 1000)))
}

const tooMany = (message: string, reason: string, retryAfter: number) => new ApiError('rate_limited', message, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter, reason } })

type MoveAction = Extract<Parameters<MovesDeps['auditSink']['record']>[0]['action'], `chat_move.${string}`>
const FAILURES = new Set<MoveAction>(['chat_move.failed', 'chat_move.out_failed'])

export const record = <A extends MoveAction>(deps: Pick<MovesDeps, 'auditSink'>, tx: OrgTx, by: Mover, move: MoveRow, action: A, details: AuditDetailsOf<A>) =>
  deps.auditSink.record(
    { orgId: tx.orgId, actor: by.actor, action, target: { type: 'chat_move', id: move.id }, outcome: FAILURES.has(action) ? 'failure' : 'success', details, requestId: by.requestId ?? null, ip: by.ip ?? null, userAgent: by.userAgent ?? null },
    tx,
  )

export const uploadRef = (move: MoveRow): ServerUploadRef => {
  if ((move.state !== 'uploading' && move.state !== 'packing') || !move.upload) throw conflict('not_uploading', 'Nothing is being sent for this move.', { state: move.state })
  return { orgId: move.orgId, class: CHAT_MOVE_CLASS, ...move.upload }
}

export interface PartInput {
  part: number
  sha256: string
  declaredLength: string | null
  body: ReadableStream<Uint8Array> | undefined
}

/** Takes one part, streamed into storage; the same part again replaces it. Without a transaction: it can take minutes. */
export async function putPart(deps: MovesDeps, at: MoveAddress, by: Mover, p: PartInput): Promise<{ part: number; sizeBytes: number }> {
  const move = await deps.db.withOrg(at.orgId, (tx) => ownMove(tx, at, by.userId), { userId: by.userId, name: 'chat_moves.part' })
  return storePart(deps, move, p)
}

/** The same for both ways: a computer sends it, or a runner. */
export async function storePart(deps: MovesDeps, move: MoveRow, p: PartInput): Promise<{ part: number; sizeBytes: number }> {
  const ref = uploadRef(move)
  const parts = chatMoveParts(move.sizeBytes)
  if (p.part > parts) throw new ApiError('bad_request', `This move has ${parts} parts.`, { details: { reason: 'part_number', parts } })
  const expected = p.part < parts ? CHAT_MOVE_LIMITS.partBytes : move.sizeBytes - (parts - 1) * CHAT_MOVE_LIMITS.partBytes
  const wrongSize = () => new ApiError('bad_request', `Part ${p.part} is ${expected} bytes long.`, { details: { reason: 'part_size', expectedBytes: expected } })
  if (p.declaredLength !== null && p.declaredLength !== String(expected)) throw wrongSize()
  const hash = createHash('sha256')
  const hashed = (p.body ?? new Response(new Uint8Array(0)).body!).pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      hash.update(chunk)
      controller.enqueue(chunk)
    },
  }))
  try {
    await deps.objects.putServerPart(ref, p.part, hashed, expected)
  } catch (error) {
    if (error instanceof PartLengthError) throw wrongSize()
    if (error instanceof MultipartIncompleteError) throw GONE()
    throw error
  }
  bodyBytesMoved(expected)
  // It counts as arrived only now: sent again it replaces what is stored
  if (hash.digest('hex') !== p.sha256) throw new ApiError('checksum_mismatch', `Part ${p.part} did not arrive as it was sent. Send it again.`)
  await deps.db.withOrg(move.orgId, (tx) => partArrived(tx, move.id, p.part), { userId: move.createdBy, name: 'chat_moves.part_arrived' })
  return { part: p.part, sizeBytes: expected }
}

const queues = new WeakMap<Db, ReturnType<typeof createJobQueue>>()
function queueOf(db: Db): ReturnType<typeof createJobQueue> {
  const queue = queues.get(db) ?? createJobQueue(db)
  queues.set(db, queue)
  return queue
}

const enqueue = (deps: Pick<MovesDeps, 'db'>, tx: OrgTx, move: MoveRow) =>
  queueOf(deps.db).enqueue({ kind: TAKE_JOB, orgId: move.orgId, payload: { orgId: move.orgId, moveId: move.id }, dedupeKey: `${TAKE_JOB}:${move.id}:${move.tries}`, maxAttempts: TAKE_ATTEMPTS }, tx)

/** Between the joined parts and the row that names them lie milliseconds; after these five seconds the other one is not there any more. */
const WRITTEN_DOWN_TURNS = 25
const WRITTEN_DOWN_PAUSE_MS = 200

/** All parts are there, or it is to be tried once more: the workspace takes the chat. Asked again, it answers how far that is. */
export async function finishMove(deps: MovesDeps, at: MoveAddress, by: Mover): Promise<MoveRow> {
  const move = await deps.db.withOrg(at.orgId, async (tx) => {
    const now = await ownMove(tx, at, by.userId, { lock: true })
    if (now.state !== 'failed') return now
    const again = await moveAgain(tx, now.id)
    if (!again) throw GONE()
    await enqueue(deps, tx, again)
    return again
  }, { userId: by.userId, name: 'chat_moves.finish_start' })
  if (move.state === 'taking' || move.state === 'taken') return move
  const ref = uploadRef(move)
  const parts = chatMoveParts(move.sizeBytes)
  const missing = Array.from({ length: parts }, (_, i) => i + 1).filter((part) => !move.arrived.includes(part))
  if (missing.length) throw conflict('parts_missing', 'Send every part first.', { missing })
  let taking: MoveRow | null = null
  try {
    await deps.objects.finishServerUpload(
      { ...ref, partCount: parts, sizeBytes: move.sizeBytes, sha256: null, fileName: 'chat.move', contentType: CHAT_MOVE_PART_TYPE, createdBy: by.userId, workspaceId: at.workspaceId, ownerRef: `chat_move:${move.id}` },
      async (tx, object) => {
        taking = await moveArrived(tx, move.id, object.id)
        if (!taking) throw conflict('not_uploading', 'The move was stopped.')
        await enqueue(deps, tx, taking)
      },
    )
  } catch (error) {
    // The same was asked twice at once, and the other one was faster: with its row when both joined the parts, or before that
    const read = () => deps.db.withOrg(at.orgId, (tx) => ownMove(tx, at, by.userId), { userId: by.userId, name: 'chat_moves.finish_again' })
    let after = await read()
    // The parts are joined, and the other one writes that down in this moment. Whoever heard "gone" now would send the chat once more.
    const isGone = error instanceof MultipartIncompleteError && error.reason === 'upload_gone'
    for (let turn = 0; isGone && after.state === 'uploading' && turn < WRITTEN_DOWN_TURNS; turn++) {
      await Bun.sleep(WRITTEN_DOWN_PAUSE_MS)
      after = await read()
    }
    if (after.state === 'taking' || after.state === 'taken') return after
    if (!(error instanceof MultipartIncompleteError)) throw error
    if (after.state !== 'uploading') return after
    if (!isGone) throw conflict('parts_missing', 'Send every part first.', {})
    throw GONE()
  }
  return taking!
}

export const readMove = (deps: MovesDeps, at: MoveAddress, by: Mover): Promise<MoveRow> => deps.db.withOrg(at.orgId, (tx) => ownMove(tx, at, by.userId, { way: 'any' }), { userId: by.userId, name: 'chat_moves.get' })

/** Throws away what was sent. Not possible any more once the workspace makes the chat: then it is there in a moment, and a chat like every other. */
export async function dropMove(deps: MovesDeps, at: MoveAddress, by: Mover): Promise<MoveRow> {
  const now = await readMove(deps, at, by)
  if (now.way === 'to_computer') return dropMoveOut(deps, at, by)
  // The workspace may have made the chat although its answer never came here. What does not reach it now goes when it starts again
  const there = now.state === 'failed' && now.handedAt ? await dropInWorkspace(deps, at, by) : null
  const { before, after } = await deps.db.withOrg(at.orgId, async (tx) => {
    const before = await ownMove(tx, at, by.userId, { lock: true })
    if (before.state === 'dropped' || before.state === 'expired') return { before, after: before }
    if (before.state === 'taken' || there) throw conflict('chat_is_there', 'The chat is in the workspace already.', { chatId: before.chatId ?? there })
    if (before.state === 'taking' && before.handedAt) throw conflict('being_taken', 'The workspace is making the chat already.')
    if (before.objectId) await deps.objects.delete(tx, at.orgId, before.objectId)
    const after = await moveDropped(tx, before.id, new Date(deps.now()))
    await record(deps, tx, by, after, 'chat_move.dropped', { workspace_id: after.workspaceId, arrived_parts: before.arrived.length, parts: chatMoveParts(before.sizeBytes) })
    return { before, after }
  }, { userId: by.userId, name: 'chat_moves.drop' })
  // What the storage does not hear now it throws away by itself after a day
  if (before.upload) await deps.objects.abortServerUpload({ orgId: at.orgId, class: CHAT_MOVE_CLASS, ...before.upload }).catch(() => {})
  return after
}

/** The chat that is there after all, or null. */
async function dropInWorkspace(deps: MovesDeps, at: MoveAddress, by: Mover): Promise<string | null> {
  try {
    const said = ChatMovesDropResult.safeParse(await deps.runnerCalls.callRunner(at, 'chatMoves:drop', [{ moveId: at.moveId }], { service: 'chat-moves', actingFor: { userId: by.userId }, timeoutMs: ASK_MS, wake: false }))
    return said.success ? said.data.chatId : null
  } catch (error) {
    if (!(error instanceof RunnerCallError)) throw error
    return null
  }
}

// ── the workspace's turn ────────────────────────────────────────────────────

/** The job: wakes the workspace, asks its runner to make the chat, and writes down what came of it. */
export async function takeMove(deps: MovesDeps, orgId: string, moveId: string, job: Pick<JobContext, 'attempt' | 'maxAttempts' | 'log' | 'signal'>): Promise<void> {
  const move = await deps.db.withOrg(orgId, (tx) => findMove(tx, moveId), { name: 'chat_moves.take_read' })
  if (move?.state !== 'taking') return
  const started = performance.now()
  const target = { orgId, workspaceId: move.workspaceId }
  const by = { service: 'chat-moves', actingFor: { userId: move.createdBy } } as const
  const mover: Mover = { userId: move.createdBy, actor: { type: 'user', id: move.createdBy } }
  const fail = async (failure: ChatMoveFailure, reason: string) => {
    await deps.db.withOrg(orgId, async (tx) => {
      const failed = await moveFailed(tx, moveId, failure, new Date(deps.now()))
      if (failed) await record(deps, tx, mover, failed, 'chat_move.failed', { workspace_id: failed.workspaceId, failure })
    }, { name: 'chat_moves.failed' })
    job.log.warn('A chat could not be moved into a workspace', { event: 'chat_move_failed', move_id: moveId, org_id: orgId, workspace_id: move.workspaceId, failure, reason })
  }
  /** Whether the person may still do this, and wants to. */
  const goesOn = async (): Promise<boolean> => {
    if (!deps.flags.isEnabled(CHAT_MOVES_FLAG, { orgId })) {
      await fail('failed', 'switched_off')
      return false
    }
    try {
      await deps.db.withOrg(orgId, (tx) => mayMoveInto(tx, move.workspaceId, move.createdBy), { name: 'chat_moves.take_check' })
      return true
    } catch (error) {
      if (!(error instanceof AuthzRefusal) && !(error instanceof ApiError)) throw error
      await fail('failed', 'not_allowed')
      return false
    }
  }
  let said: unknown
  try {
    if (!(await goesOn())) return
    // Until the workspace is there the person can still stop it
    await deps.runnerCalls.callRunner(target, 'chatMoves:prepare', [{ folders: [] }], { ...by, startingMs: STARTING_MS, signal: job.signal })
    if (!(await goesOn())) return
    if (!(await deps.db.withOrg(orgId, (tx) => moveHanded(tx, moveId, new Date(deps.now())), { name: 'chat_moves.handed' }))) return
    said = await deps.runnerCalls.callRunner(target, 'chatMoves:take', [{ moveId, sizeBytes: move.sizeBytes }], { ...by, timeoutMs: TAKE_MS, signal: job.signal })
  } catch (error) {
    if (!(error instanceof RunnerCallError)) throw error
    if (isOutdated(error)) return fail('outdated', error.detail ?? error.reason)
    if (job.attempt >= job.maxAttempts) return fail(error.reason === 'workspace_unavailable' ? 'workspace' : 'failed', error.detail ?? error.reason)
    throw error
  }
  const answer = ChatMovesTakeResult.safeParse(said)
  if (!answer.success) return fail('failed', 'runner_answer_invalid')
  const { data } = answer
  if (data.state === 'failed') return fail(data.failure, 'runner')
  const taken = await deps.db.withOrg(orgId, async (tx) => {
    const before = await findMove(tx, moveId, { lock: true })
    const after = before && (await moveTaken(tx, moveId, data, new Date(deps.now())))
    if (!after) return null
    if (before.objectId) await deps.objects.delete(tx, orgId, before.objectId)
    await record(deps, tx, mover, after, 'chat_move.taken', { workspace_id: after.workspaceId, size_bytes: after.sizeBytes, chat_id: data.chatId })
    return after
  }, { name: 'chat_moves.taken' })
  if (taken) job.log.info('A chat moved into a workspace', { event: 'chat_moved', move_id: moveId, org_id: orgId, workspace_id: move.workspaceId, size_bytes: move.sizeBytes, differs: data.differs, attempt: job.attempt, ms: Math.round(performance.now() - started) })
}
