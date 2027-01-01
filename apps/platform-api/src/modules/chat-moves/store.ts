/** The rows of `chat_moves` (migrations 0685 and 0714): every query of the module. Each runs in the organisation (`Db.withOrg`), except the sweep's. */
import type { OrgTx, Tx } from '@nexgile/db'
import type { ChatMoveFailure, ChatMoveState } from '@nexgile/platform-client'

export type MoveWay = 'to_cloud' | 'to_computer'

export interface MoveRow {
  id: string
  orgId: string
  workspaceId: string
  createdBy: string
  way: MoveWay
  state: ChatMoveState
  /** 0 until the workspace made the file of a chat that goes to a computer. */
  sizeBytes: number
  arrived: number[]
  /** The file while its parts arrive. */
  upload: { objectId: string; uploadId: string } | null
  /** The whole file, until the chat is there. */
  objectId: string | null
  tries: number
  /** When the runner was asked to make the chat: from then on it can not be stopped. */
  handedAt: Date | null
  failure: ChatMoveFailure | null
  chatId: string | null
  /** The chat in the workspace, of one that goes to a computer. */
  fromChatId: string | null
  branchRenamed: boolean
  differs: number
  createdAt: Date
  finishedAt: Date | null
}

/** What was sent and is not a chat after this time is thrown away. */
export const MOVE_LIFETIME_MS = 86_400_000
/** A move whose last part came at the end of its day still gets the time in which a workspace makes a chat, with every try. */
const TAKING_MS = 3 * 3_600_000
/** That there was a move is kept so long. */
const ROW_RETENTION_MS = 30 * 86_400_000

type Raw = Record<string, unknown>
const date = (value: unknown): Date => (value instanceof Date ? value : new Date(String(value)))
const dateOrNull = (value: unknown): Date | null => (value === null || value === undefined ? null : date(value))

const columns = (tx: Tx) => tx.fragment`id, org_id, workspace_id, created_by, way, state, size_bytes::text as size_bytes, array_to_json(arrived) as arrived,
  upload_object_id, upload_id, object_id, tries, handed_at, failure, chat_id, from_chat_id, branch_renamed, differs, created_at, finished_at`

function moveFrom(r: Raw): MoveRow {
  return {
    id: r.id as string, orgId: r.org_id as string, workspaceId: r.workspace_id as string, createdBy: r.created_by as string,
    way: r.way as MoveWay, state: r.state as ChatMoveState, sizeBytes: Number(r.size_bytes ?? 0),
    arrived: (typeof r.arrived === 'string' ? (JSON.parse(r.arrived) as number[]) : ((r.arrived as number[] | null) ?? [])).toSorted((a, b) => a - b),
    upload: r.upload_id ? { objectId: r.upload_object_id as string, uploadId: r.upload_id as string } : null,
    objectId: (r.object_id as string | null) ?? null, tries: Number(r.tries), handedAt: dateOrNull(r.handed_at),
    failure: (r.failure as ChatMoveFailure | null) ?? null, chatId: (r.chat_id as string | null) ?? null, fromChatId: (r.from_chat_id as string | null) ?? null, branchRenamed: r.branch_renamed as boolean, differs: Number(r.differs),
    createdAt: date(r.created_at), finishedAt: dateOrNull(r.finished_at),
  }
}

const one = (rows: unknown): MoveRow | null => {
  const row = (rows as Raw[])[0]
  return row ? moveFrom(row) : null
}

/** One person begins one move after the other: two requests at the same moment see each other. */
export async function lockMover(tx: OrgTx, userId: string): Promise<void> {
  await tx.named('chat_moves.lock_person')`select pg_advisory_xact_lock(hashtextextended(${`chat_moves:${userId}`}, 0))`
}

/** `way`: of the other way it is not there. */
export async function findMove(tx: OrgTx, id: string, { lock = false, way = 'to_cloud' }: { lock?: boolean; way?: MoveWay | 'any' } = {}): Promise<MoveRow | null> {
  const move = one(lock
    ? await tx.named('chat_moves.lock')`select ${columns(tx)} from chat_moves where org_id = ${tx.orgId} and id = ${id} for update`
    : await tx.named('chat_moves.find')`select ${columns(tx)} from chat_moves where org_id = ${tx.orgId} and id = ${id}`)
  return way === 'any' || move?.way === way ? move : null
}

export async function movesUnderWay(tx: OrgTx, userId: string, now: Date): Promise<number> {
  const rows = await tx.named('chat_moves.under_way')<{ n: number }>`
    select count(*)::int as n from chat_moves
    where org_id = ${tx.orgId} and created_by = ${userId} and state in ('uploading', 'taking', 'packing', 'ready') and created_at > ${new Date(now.getTime() - MOVE_LIFETIME_MS)}`
  return rows[0]!.n
}

export async function insertMove(tx: OrgTx, move: { id: string; workspaceId: string; createdBy: string; sizeBytes: number; upload: { objectId: string; uploadId: string }; at: Date }): Promise<MoveRow> {
  return one(await tx.named('chat_moves.insert')`
    insert into chat_moves (org_id, id, workspace_id, created_by, way, state, size_bytes, upload_object_id, upload_id, created_at)
    values (${tx.orgId}, ${move.id}, ${move.workspaceId}, ${move.createdBy}, 'to_cloud', 'uploading', ${move.sizeBytes}, ${move.upload.objectId}, ${move.upload.uploadId}, ${move.at})
    returning ${columns(tx)}`)!
}

export async function partArrived(tx: OrgTx, id: string, part: number): Promise<void> {
  await tx.named('chat_moves.part_arrived')`
    update chat_moves set arrived = arrived || ${part}::smallint
    where org_id = ${tx.orgId} and id = ${id} and state in ('uploading', 'packing') and not (arrived @> array[${part}::smallint])`
}

/** The whole file is stored: the workspace's turn. Null when the move is not `uploading` any more. */
export async function moveArrived(tx: OrgTx, id: string, objectId: string): Promise<MoveRow | null> {
  return one(await tx.named('chat_moves.arrived')`
    update chat_moves set state = 'taking', object_id = ${objectId}, upload_object_id = null, upload_id = null, tries = tries + 1
    where org_id = ${tx.orgId} and id = ${id} and state = 'uploading' returning ${columns(tx)}`)
}

/** Once more, with what is stored. */
export async function moveAgain(tx: OrgTx, id: string): Promise<MoveRow | null> {
  return one(await tx.named('chat_moves.again')`
    update chat_moves set state = 'taking', failure = null, finished_at = null, handed_at = null, tries = tries + 1
    where org_id = ${tx.orgId} and id = ${id} and state = 'failed' and object_id is not null returning ${columns(tx)}`)
}

/** The runner is asked now. Null when somebody threw the move away meanwhile. */
export async function moveHanded(tx: OrgTx, id: string, at: Date): Promise<MoveRow | null> {
  return one(await tx.named('chat_moves.handed')`
    update chat_moves set handed_at = coalesce(handed_at, ${at}) where org_id = ${tx.orgId} and id = ${id} and state = 'taking' returning ${columns(tx)}`)
}

export async function moveTaken(tx: OrgTx, id: string, taken: { chatId: string; branchRenamed: boolean; differs: number }, at: Date): Promise<MoveRow | null> {
  return one(await tx.named('chat_moves.taken')`
    update chat_moves set state = 'taken', chat_id = ${taken.chatId}, branch_renamed = ${taken.branchRenamed}, differs = ${taken.differs}, object_id = null, finished_at = ${at}
    where org_id = ${tx.orgId} and id = ${id} and state = 'taking' returning ${columns(tx)}`)
}

/** What is stored stays for another try, until the day is over. */
export async function moveFailed(tx: OrgTx, id: string, failure: ChatMoveFailure, at: Date): Promise<MoveRow | null> {
  return one(await tx.named('chat_moves.failed')`
    update chat_moves set state = 'failed', failure = ${failure}, finished_at = ${at} where org_id = ${tx.orgId} and id = ${id} and state = 'taking' returning ${columns(tx)}`)
}

// ── to a computer (CLI-6) ───────────────────────────────────────────────────

export async function insertMoveOut(tx: OrgTx, move: { id: string; workspaceId: string; createdBy: string; fromChatId: string; at: Date }): Promise<MoveRow> {
  return one(await tx.named('chat_moves.insert_out')`
    insert into chat_moves (org_id, id, workspace_id, created_by, way, state, from_chat_id, created_at)
    values (${tx.orgId}, ${move.id}, ${move.workspaceId}, ${move.createdBy}, 'to_computer', 'packing', ${move.fromChatId}, ${move.at})
    returning ${columns(tx)}`)!
}

/** Once more: the workspace makes the file anew. */
export async function moveOutAgain(tx: OrgTx, id: string): Promise<MoveRow | null> {
  return one(await tx.named('chat_moves.out_again')`
    update chat_moves set state = 'packing', failure = null, finished_at = null, tries = tries + 1
    where org_id = ${tx.orgId} and id = ${id} and way = 'to_computer' and state = 'failed' returning ${columns(tx)}`)
}

/** The file is made, and its parts come now. What was stored of an earlier one does not count. */
export async function moveOutBegun(tx: OrgTx, id: string, sizeBytes: number, upload: { objectId: string; uploadId: string }): Promise<void> {
  await tx.named('chat_moves.out_begun')`
    update chat_moves set size_bytes = ${sizeBytes}, arrived = '{}', upload_object_id = ${upload.objectId}, upload_id = ${upload.uploadId}
    where org_id = ${tx.orgId} and id = ${id} and way = 'to_computer' and state = 'packing'`
}

/** The whole file is stored: the computer's turn. */
export async function moveOutReady(tx: OrgTx, id: string, objectId: string): Promise<MoveRow | null> {
  return one(await tx.named('chat_moves.out_ready')`
    update chat_moves set state = 'ready', object_id = ${objectId}, upload_object_id = null, upload_id = null
    where org_id = ${tx.orgId} and id = ${id} and way = 'to_computer' and state = 'packing' returning ${columns(tx)}`)
}

export async function moveOutArrived(tx: OrgTx, id: string, chatId: string, at: Date): Promise<MoveRow | null> {
  return one(await tx.named('chat_moves.out_arrived')`
    update chat_moves set state = 'taken', chat_id = ${chatId}, object_id = null, finished_at = ${at}
    where org_id = ${tx.orgId} and id = ${id} and way = 'to_computer' and state = 'ready' returning ${columns(tx)}`)
}

export async function moveOutFailed(tx: OrgTx, id: string, failure: ChatMoveFailure, at: Date): Promise<MoveRow | null> {
  return one(await tx.named('chat_moves.out_failed')`
    update chat_moves set state = 'failed', failure = ${failure}, finished_at = ${at}, upload_object_id = null, upload_id = null
    where org_id = ${tx.orgId} and id = ${id} and way = 'to_computer' and state = 'packing' returning ${columns(tx)}`)
}

export async function moveDropped(tx: OrgTx, id: string, at: Date): Promise<MoveRow> {
  return one(await tx.named('chat_moves.dropped')`
    update chat_moves set state = 'dropped', failure = null, object_id = null, upload_object_id = null, upload_id = null, finished_at = ${at}
    where org_id = ${tx.orgId} and id = ${id} returning ${columns(tx)}`)!
}

export interface SweptMoves {
  expired: number
  deleted: number
  /** Files of which some parts are stored. */
  uploads: Array<{ orgId: string; objectId: string; uploadId: string }>
  objects: Array<{ orgId: string; objectId: string }>
}

/** Across organisations (`chat_moves.sweep`): moves whose day is over, and rows that are old. */
export async function sweepMoves(tx: Tx, now: Date, batch = 1000): Promise<SweptMoves> {
  const over = (await tx.named('chat_moves.sweep_expire')`
    with old as materialized (
          select org_id, id, upload_object_id, upload_id, object_id from chat_moves
          where (state in ('uploading', 'failed', 'packing', 'ready') and created_at <= ${new Date(now.getTime() - MOVE_LIFETIME_MS)})
             or (state = 'taking' and created_at <= ${new Date(now.getTime() - MOVE_LIFETIME_MS - TAKING_MS)}) limit ${batch} for update)
    update chat_moves m set state = 'expired', failure = null, finished_at = ${now}, upload_object_id = null, upload_id = null, object_id = null from old
    where m.org_id = old.org_id and m.id = old.id
    returning m.org_id, old.upload_object_id, old.upload_id, old.object_id`) as Raw[]
  const old = await tx.named('chat_moves.sweep_delete')`
    delete from chat_moves where (org_id, id) in (select org_id, id from chat_moves where created_at < ${new Date(now.getTime() - ROW_RETENTION_MS)} limit ${batch}) returning id`
  return {
    expired: over.length, deleted: old.length,
    uploads: over.filter((r) => r.upload_id).map((r) => ({ orgId: r.org_id as string, objectId: r.upload_object_id as string, uploadId: r.upload_id as string })),
    objects: over.filter((r) => r.object_id).map((r) => ({ orgId: r.org_id as string, objectId: r.object_id as string })),
  }
}
