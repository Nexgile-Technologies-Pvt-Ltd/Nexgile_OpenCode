/**
 * A chat that moves from a person's computer into a workspace (CLI-5). The desktop app makes one file of it
 * (`packages/server-core/src/chat-moves`), asks here what the workspace has already, sends the file in parts, and the
 * workspace's runner makes the chat from it. What was sent is deleted as soon as the chat is there, at the latest after a day.
 *
 * POST   /api/v1/orgs/:orgId/chat-moves/targets                                       chatMoves.targets where the chat can go in this organisation
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/chat-moves/ask                   chatMoves.ask     which commits and sources the workspace has
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/chat-moves                       chatMoves.begin   a move, or what arrived of it before
 * PUT    /api/v1/orgs/:orgId/workspaces/:workspaceId/chat-moves/:moveId/parts/:part   chatMoves.part    one part of the file
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/chat-moves/:moveId/finish        chatMoves.finish  every part is there: the workspace takes the chat
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/chat-moves/:moveId               chatMoves.get     how far it is
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/chat-moves/:moveId               chatMoves.drop    thrown away, without a rest
 *
 * All but the first are for the workspace's owner and its editors, and one move is only there for the person who began it. The
 * number of a move comes from whoever sends: the same number again is the same move, however often it is asked.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { Sha256Hex } from './file-transfers.ts'
import { WORKSPACE_STATES } from './workspaces.ts'

const MiB = 1024 * 1024

export const CHAT_MOVE_LIMITS = {
  /** What one move may weigh (`CHAT_MOVE_MAX_BYTES` of `@nexgile/shared/chat-moves/types`). */
  bytes: 500 * MiB,
  /** Every part but the last is this long (S3's smallest). */
  partBytes: 5 * MiB,
  folders: 50,
  remotes: 50,
  commits: 400,
  /** Moves of one person that are under way at the same time. */
  underWay: 3,
  /** Moves that one person begins in an hour. */
  hourly: 30,
} as const

export const CHAT_MOVE_PART_TYPE = 'application/octet-stream'
export const chatMoveParts = (sizeBytes: number): number => Math.ceil(sizeBytes / CHAT_MOVE_LIMITS.partBytes)

/**
 * - `uploading`: the parts are on their way;
 * - `taking`: every part is there, and the workspace makes the chat;
 * - `taken`: the chat is there (`chatId`);
 * - `failed`: the workspace could not make it (`failure`); `chatMoves.finish` tries again with what is stored;
 * - `dropped`: thrown away; `expired`: a day passed before it was there.
 */
export const CHAT_MOVE_STATES = ['uploading', 'taking', 'taken', 'failed', 'dropped', 'expired'] as const
export type ChatMoveState = (typeof CHAT_MOVE_STATES)[number]

/**
 * - `no_room`: the disk of the workspace is full;
 * - `outdated`: the workspace runs an older version, which can not read the file;
 * - `damaged`: the file does not hold what it says;
 * - `workspace`: the workspace could not be started;
 * - `failed`: anything else.
 */
export const CHAT_MOVE_FAILURES = ['no_room', 'outdated', 'damaged', 'workspace', 'failed'] as const
export type ChatMoveFailure = (typeof CHAT_MOVE_FAILURES)[number]

const WorkspaceParams = z.strictObject({ orgId: Id, workspaceId: Id })
const MoveParams = WorkspaceParams.extend({ moveId: Id })

export const ChatMoveTargetsRequest = z.strictObject({
  /** The addresses of the Git hosts that the chat's folder has, without names and passwords. */
  remotes: z.array(z.string().min(1).max(2048)).max(CHAT_MOVE_LIMITS.remotes),
})
export type ChatMoveTargetsRequest = z.infer<typeof ChatMoveTargetsRequest>

export const ChatMoveTargets = z.object({
  /** The workspaces in which the person may work: those with the repository first, then the one that was used last. */
  workspaces: z.array(z.object({ id: Id, name: z.string(), state: z.enum(WORKSPACE_STATES), hasRepository: z.boolean() })),
  /** The chat's repository, when the organisation connected it: a new workspace can have it. */
  repository: z.object({ id: Id, fullName: z.string() }).nullable(),
  /** Whether the person may make a workspace. They make it in the web app: the desktop app's sign-in opens workspaces only. */
  mayCreate: z.boolean(),
})
export type ChatMoveTargets = z.infer<typeof ChatMoveTargets>

export const ChatMoveFolder = z.strictObject({
  name: z.string().min(1).max(255),
  /** A folder inside of the folder with this number (a submodule), and its place there. */
  inside: z.number().int().min(0).max(CHAT_MOVE_LIMITS.folders - 1).optional(),
  at: z.string().min(1).max(4096).optional(),
  /** Its Git hosts, without names and passwords. */
  remotes: z.array(z.strictObject({ name: z.string().min(1).max(255), url: z.string().min(1).max(2048) })).max(CHAT_MOVE_LIMITS.remotes),
  /** Commits that the workspace may have. */
  commits: z.array(z.string().regex(/^([0-9a-f]{40}|[0-9a-f]{64})$/, 'must be the number of a commit')).max(CHAT_MOVE_LIMITS.commits),
})
export type ChatMoveFolder = z.infer<typeof ChatMoveFolder>

export const ChatMoveAskRequest = z.strictObject({ folders: z.array(ChatMoveFolder).max(CHAT_MOVE_LIMITS.folders) })
export type ChatMoveAskRequest = z.infer<typeof ChatMoveAskRequest>

export const ChatMoveAskAnswer = z.discriminatedUnion('state', [
  /** The workspace is waking up, or still gets its repositories: ask again in a few seconds. */
  z.object({ state: z.literal('starting') }),
  z.object({
    state: z.literal('ready'),
    /** Of each folder, in the same order, the commits that the workspace has. */
    has: z.array(z.array(z.string())),
    /** Whether the workspace has the folder's repository. */
    known: z.array(z.boolean()),
    /** The sources that are connected in the workspace, by their short names. */
    sources: z.array(z.string()),
  }),
])
export type ChatMoveAskAnswer = z.infer<typeof ChatMoveAskAnswer>

export const ChatMoveBeginRequest = z.strictObject({
  /** Chosen by whoever sends, once for each move. */
  id: Id,
  sizeBytes: z.number().int().min(1).max(CHAT_MOVE_LIMITS.bytes),
})
export type ChatMoveBeginRequest = z.infer<typeof ChatMoveBeginRequest>

export const ChatMove = z.object({
  id: Id,
  state: z.enum(CHAT_MOVE_STATES),
  sizeBytes: z.number().int(),
  partBytes: z.number().int(),
  parts: z.number().int(),
  /** The numbers of the parts that are there, from 1. */
  arrived: z.array(z.number().int()),
  failure: z.enum(CHAT_MOVE_FAILURES).nullable(),
  /** The chat in the workspace, once it is there. */
  chatId: z.string().nullable(),
  /** Its branch has another name there, since the old one was taken. */
  branchRenamed: z.boolean(),
  /** Files that are not as they were. */
  differs: z.number().int(),
  createdAt: Timestamp,
  finishedAt: Timestamp.nullable(),
})
export type ChatMove = z.infer<typeof ChatMove>

export const ChatMoveAnswer = z.object({ move: ChatMove })
export type ChatMoveAnswer = z.infer<typeof ChatMoveAnswer>

export const ChatMovePartAnswer = z.object({ part: z.number().int(), sizeBytes: z.number().int() })
export type ChatMovePartAnswer = z.infer<typeof ChatMovePartAnswer>

/** The desktop app's sign-in holds `workspaces:connect`; a token of the API needs `workspaces:write`. */
const MAY = { auth: 'session_or_token', scope: 'org', scopes: ['workspaces:write', 'workspaces:connect'] } as const

export const CHAT_MOVE_ROUTES = {
  'chatMoves.targets': defineRoute({
    id: 'chatMoves.targets',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/chat-moves/targets',
    params: z.strictObject({ orgId: Id }),
    body: ChatMoveTargetsRequest,
    response: ChatMoveTargets,
    ...MAY,
  }),
  'chatMoves.ask': defineRoute({
    id: 'chatMoves.ask',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/chat-moves/ask',
    params: WorkspaceParams,
    body: ChatMoveAskRequest,
    response: ChatMoveAskAnswer,
    ...MAY,
    maxBodyBytes: 2 * MiB,
    answerSeconds: 45,
  }),
  'chatMoves.begin': defineRoute({
    id: 'chatMoves.begin',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/chat-moves',
    params: WorkspaceParams,
    body: ChatMoveBeginRequest,
    response: ChatMoveAnswer,
    ...MAY,
  }),
  'chatMoves.part': defineRoute({
    id: 'chatMoves.part',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/chat-moves/:moveId/parts/:part',
    params: MoveParams.extend({ part: z.coerce.number().int().min(1).max(1_000) }),
    /** Of the part. */
    query: z.strictObject({ sha256: Sha256Hex }),
    response: ChatMovePartAnswer,
    ...MAY,
    maxBodyBytes: CHAT_MOVE_LIMITS.partBytes,
    rawBody: { contentTypes: [CHAT_MOVE_PART_TYPE], timeoutSeconds: 600 },
  }),
  'chatMoves.finish': defineRoute({
    id: 'chatMoves.finish',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/chat-moves/:moveId/finish',
    params: MoveParams,
    response: ChatMoveAnswer,
    ...MAY,
  }),
  'chatMoves.get': defineRoute({
    id: 'chatMoves.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/chat-moves/:moveId',
    params: MoveParams,
    response: ChatMoveAnswer,
    ...MAY,
  }),
  /** 409 `chat_is_there` once the workspace has the chat, and `being_taken` while it makes it. */
  'chatMoves.drop': defineRoute({
    id: 'chatMoves.drop',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/chat-moves/:moveId',
    params: MoveParams,
    response: ChatMoveAnswer,
    ...MAY,
  }),
} as const
