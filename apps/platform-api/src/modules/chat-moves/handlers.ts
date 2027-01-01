/** The routes of moves (`packages/platform-client/src/schemas/chat-moves.ts`) and what a runner reads of one. What happens is in `service.ts`. */
import type { ROUTES } from '@nexgile/platform-client'
import { RUNNER_ROUTES, TRANSFER_CONTENT_TYPE, TRANSFER_PART_BYTES, TRANSFER_SIZE_HEADER } from '@nexgile/platform-client/internal'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import { orgScope } from '../../authz/authorize.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import { bodyBytesMoved } from '../storage/body-gc.ts'
import { beginFile, finishFile, lookOut, moveIsThere, moveOut, readyMove, storeFilePart } from './out.ts'
import { askWorkspace, beginMove, dropMove, finishMove, moveJson, putPart, readMove, type Mover } from './service.ts'
import { findMove, type MoveRow } from './store.ts'
import { moveTargets } from './targets.ts'

type Handled = 'chatMoves.targets' | 'chatMoves.ask' | 'chatMoves.begin' | 'chatMoves.part' | 'chatMoves.finish' | 'chatMoves.get' | 'chatMoves.drop'
  | 'chatMoves.look' | 'chatMoves.out' | 'chatMoves.content' | 'chatMoves.arrived'
type OfRunner = 'runner.chatMoves.content' | 'runner.chatMoves.begin' | 'runner.chatMoves.part' | 'runner.chatMoves.finish'

/** While a workspace wakes up it is asked every few seconds. */
const ASKS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** 500 MB are 100 parts, and a fast line sends several in a second. */
const PARTS: RateLimitRule = { key: 'user', limit: 1200, windowSeconds: 60 }
const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const PIECES: RateLimitRule = { key: 'runner', limit: 6000, windowSeconds: 60 }

/** A member of the organisation; their role in the workspace is asked in the transaction of the work (`mayMoveInto`). */
const member = { authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' } } as const
const OWN_AUDIT = 'the module writes its own audit rows (chat_move.*) in the transaction of the change'

/** The person that asks. */
export function moverOf(ctx: RequestContext, refusal = 'A chat belongs to a person, so a service token can not move one.'): Mover {
  const { principal } = ctx
  if (principal.kind === 'api_token' && principal.tokenKind === 'service') throw new ApiError('forbidden', refusal, { details: { reason: 'person_needed' } })
  return callerOf(ctx)
}

/** Who asks, a person or a token of the organisation. */
export function callerOf(ctx: RequestContext): Mover {
  const { principal } = ctx
  if (principal.kind !== 'user' && principal.kind !== 'oauth' && principal.kind !== 'api_token') throw new ApiError('unauthenticated')
  return {
    userId: principal.userId,
    actor: principal.kind === 'api_token' ? { type: 'api_token', id: principal.tokenId } : { type: 'user', id: principal.userId },
    requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null,
  }
}

export function chatMoveHandlers(deps: AppDeps): { [K in Handled]: HandlerDef<(typeof ROUTES)[K]> } & { [K in OfRunner]: HandlerDef<(typeof RUNNER_ROUTES)[K]> } {
  /** A piece of the file of a move, for whoever may read it now. */
  const piece = async (ctx: RequestContext, move: MoveRow & { objectId: string }, offset: number) => {
    if (offset >= move.sizeBytes) throw new ApiError('bad_request', 'The offset is past the end of the file.', { details: { reason: 'offset_out_of_range', sizeBytes: move.sizeBytes } })
    const length = Math.min(TRANSFER_PART_BYTES, move.sizeBytes - offset)
    const body = await deps.objects.read(move.orgId, move.objectId, { range: { offset, length } })
    ctx.responseHeaders.set('Content-Length', String(length))
    ctx.responseHeaders.set(TRANSFER_SIZE_HEADER, String(move.sizeBytes))
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    bodyBytesMoved(length)
    return { body, contentType: TRANSFER_CONTENT_TYPE }
  }

  return {
    'chatMoves.targets': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' }, rateLimit: ASKS,
      audit: { none: 'it reads which workspaces the person may work in, and changes nothing' },
      handle: (ctx, { params, body }) => {
        const { tx, standing } = orgScope(ctx)
        const by = moverOf(ctx)
        const mayMake = deps.flags.isEnabled('cloud.workspace.create', { orgId: params.orgId, userId: by.userId })
        return moveTargets(tx, { userId: by.userId, standing }, body.remotes, mayMake)
      },
    },
    'chatMoves.ask': {
      ...member, rateLimit: ASKS,
      audit: { none: 'it asks which commits and sources a workspace has, and changes nothing' },
      handle: (ctx, { params, body }) => askWorkspace(deps, params, moverOf(ctx), body.folders),
    },
    'chatMoves.begin': {
      ...member, rateLimit: WRITES, audit: { none: OWN_AUDIT },
      handle: async (ctx, { params, body }) => ({ move: moveJson(await beginMove(deps, { ...params, moveId: body.id }, moverOf(ctx), body.sizeBytes)) }),
    },
    'chatMoves.part': {
      ...member, rateLimit: PARTS,
      audit: { none: 'one part of a file; the move is written down when it begins and when the chat is there' },
      handle: (ctx, { params, query, bodyStream }) => putPart(deps, params, moverOf(ctx), { part: params.part, sha256: query.sha256, declaredLength: ctx.headers.get('content-length'), body: bodyStream }),
    },
    'chatMoves.finish': {
      ...member, rateLimit: WRITES,
      audit: { none: 'the job writes chat_move.taken or chat_move.failed once the workspace answered' },
      handle: async (ctx, { params }) => ({ move: moveJson(await finishMove(deps, params, moverOf(ctx))) }),
    },
    'chatMoves.get': {
      ...member, rateLimit: READS, audit: null,
      handle: async (ctx, { params }) => ({ move: moveJson(await readMove(deps, params, moverOf(ctx))) }),
    },
    'chatMoves.drop': {
      ...member, rateLimit: WRITES, audit: { none: OWN_AUDIT },
      handle: async (ctx, { params }) => ({ move: moveJson(await dropMove(deps, params, moverOf(ctx))) }),
    },
    'chatMoves.look': {
      ...member, rateLimit: ASKS,
      audit: { none: 'it asks what a chat of the workspace is, which every person who works there reads anyway, and changes nothing' },
      handle: (ctx, { params, body }) => lookOut(deps, params, moverOf(ctx), body.chatId),
    },
    'chatMoves.out': {
      ...member, rateLimit: WRITES, audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => moveOut(deps, params, moverOf(ctx), body),
    },
    'chatMoves.content': {
      ...member, rateLimit: PARTS, audit: null,
      handle: async (ctx, { params, query }) => piece(ctx, await readyMove(deps, params, moverOf(ctx)), query.offset),
    },
    'chatMoves.arrived': {
      ...member, rateLimit: WRITES, audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => moveIsThere(deps, params, moverOf(ctx), body.chatId),
    },

    'runner.chatMoves.content': {
      authz: runnerRoute, rateLimit: PIECES, audit: null,
      async handle(ctx, { params, query }) {
        const p = runnerPrincipal(ctx)
        const move = await deps.db.withOrg(p.orgId, (tx) => findMove(tx, params.moveId), { name: 'chat_moves.content' })
        // A runner reads what goes into its own workspace, and only while it makes the chat
        if (!move || move.workspaceId !== p.workspaceId) throw new ApiError('not_found')
        if (move.state !== 'taking' || !move.handedAt || !move.objectId) throw new ApiError('conflict', 'This move is over.', { details: { reason: 'move_over', state: move.state } })
        return piece(ctx, { ...move, objectId: move.objectId }, query.offset)
      },
    },
    'runner.chatMoves.begin': {
      authz: runnerRoute, rateLimit: PIECES,
      audit: { none: 'the file of a move that a person began; it is written down when the chat is on their computer' },
      handle: (ctx, { params, body }) => beginFile(deps, runnerPrincipal(ctx), params.moveId, body.sizeBytes),
    },
    'runner.chatMoves.part': {
      authz: runnerRoute, rateLimit: PIECES,
      audit: { none: 'one part of a file; the move is written down when it begins and when the chat is on the computer' },
      handle: (ctx, { params, query, bodyStream }) => storeFilePart(deps, runnerPrincipal(ctx), params.moveId, { part: params.part, sha256: query.sha256, declaredLength: ctx.headers.get('content-length'), body: bodyStream }),
    },
    'runner.chatMoves.finish': {
      authz: runnerRoute, rateLimit: PIECES,
      audit: { none: 'the file of a move that a person began; it is written down when the chat is on their computer' },
      handle: (ctx, { params }) => finishFile(deps, runnerPrincipal(ctx), params.moveId),
    },
  }
}
