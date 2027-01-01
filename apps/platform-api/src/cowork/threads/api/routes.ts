/**
 * The API for threads (DOR-2; the routes, their scopes and what they answer stand in `packages/platform-client/src/schemas/cowork-threads-api.ts`).
 *
 * A route says only who calls (callers.ts); what they may do with a thread is decided where every door asks (`cowork/threads/service.ts`):
 * reading needs a place in its workspace, the rest the right to start threads there. So these routes hold no transaction of their own.
 * The settings are for people alone: naming the workspaces of a service token, and the hosts that may hear of changes.
 */
import type { OrgTx } from '@nexgile/db'
import type { z } from 'zod'
import { type CoworkThreadSentChanges, COWORK_THREAD_API_LIMITS, FIRST_PARTY_CLIENT_ID, mayThere, placeIn, type ApiTokenWorkspaces, type COWORK_THREAD_ROUTES, type CoworkThread, type WorkspaceRole } from '@nexgile/platform-client'
import { auditActor } from '../../../audit/route-hook.ts'
import { orgScope } from '../../../authz/authorize.ts'
import { standingIn } from '../../../authz/own-roles.ts'
import type { Handlers } from '../../../http/bind-routes.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import type { RateLimitRule } from '../../../http/middleware/rate-limit.ts'
import { onPurpose } from '../../../http/waited.ts'
import { requireRecentAuth } from '../../../modules/identity/recent-auth.ts'
import { listThreads, mayWork, readThread, sendMessage, START_OUTSIDE_FLAG, startThread, stopThread, type DoorCaller } from '../service.ts'
import type { SentChanges } from '../store.ts'
import { apiCaller, nothingNamed, workspacesOfToken } from './callers.ts'
import { addHost, callbackAddress, callsOf, keepAddress, listHosts, removeHost, renewHost } from './callbacks.ts'
import { listThreadDoors, setThreadDoor } from '../closed-doors.ts'
import { answerAsk, mayApprove } from './asks.ts'
import { readAsks, readChanges, readMessages, readPatch } from './inside.ts'
import { placesOf } from './places.ts'

// the builds of an organisation do not take each other's allowance, nor that of whoever made their tokens
const READS: RateLimitRule = { key: 'caller', limit: 300, windowSeconds: 60 }
const WRITES: readonly RateLimitRule[] = [
  { key: 'caller', limit: 60, windowSeconds: 60 },
  // and no one person changes more than that, however many tokens they made (test/limits-policy.test.ts)
  { key: 'user', limit: 120, windowSeconds: 60 },
]
const SETTINGS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** A secret is shown, or a program gets workspaces to work in: right after a sign-in, as a new token (modules/api-tokens/handlers.ts). */
const RECENT_AUTH_SECONDS = 900
const OWN_AUDIT = 'written in the transaction of the change: cowork_thread.requested, .message_sent, .stop_requested, .approval_answered, api_token.workspaces_named, callback_host.added, .renewed, .removed, thread_door.closed, .opened'

const toRead = { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const toWork = { action: 'cowork.threads.start', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const toApprove = { action: 'cowork.approve', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const toSet = { action: 'api_token.service.manage', orgFrom: 'params.orgId' } as const

/** A key of `Idempotency-Key` belongs to the token, or to the person who is signed in: two scripts may count their builds alike. */
const keyOf = (ctx: RequestContext, caller: DoorCaller): string => `${caller.tokenId ?? caller.userId}:${ctx.headers.get('idempotency-key')?.trim() || Bun.randomUUIDv7()}`

/** The first and the last id that begin like this. */
function idsFrom(start: string): readonly [string, string] {
  const signs = start.toLowerCase().replaceAll('-', '').slice(0, 32)
  const whole = (fill: string) => signs.padEnd(32, fill).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
  return [whole('0'), whole('f')]
}

function sentChanges({ baseCommit, patch, encoding }: z.infer<typeof CoworkThreadSentChanges>): SentChanges {
  if (encoding === 'base64' && !/^[A-Za-z0-9+/\s]+={0,2}\s*$/.test(patch)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.changes.patch', message: 'is not base64' }] })
  return { baseCommit, patch: Buffer.from(patch, encoding) }
}

/** The routes of an organisation decide with their action; this one is of the caller's organisations, and asks each of them (places.ts). */
const signedInOrToken = async ({ principal }: RequestContext) =>
  principal.kind === 'user' || principal.kind === 'api_token' || (principal.kind === 'oauth' && principal.clientId === FIRST_PARTY_CLIENT_ID) ? ('allow' as const) : ('deny' as const)

const notFound = () => new ApiError('not_found', 'This thread was not found.')

export function coworkThreadHandlers(deps: AppDeps): Handlers<typeof COWORK_THREAD_ROUTES> {
  const callerOf = (ctx: RequestContext, orgId: string) => apiCaller(deps, ctx, orgId)
  const forThread = async (ctx: RequestContext, orgId: string): Promise<DoorCaller> => {
    const caller = await callerOf(ctx, orgId)
    if (!caller) throw notFound()
    return caller
  }
  /** Settings of a feature that is off change nothing. */
  const checkOn = (ctx: RequestContext, orgId: string) => {
    if (!deps.flags.isEnabled(START_OUTSIDE_FLAG, { orgId, ...(ctx.principal.kind === 'user' ? { userId: ctx.principal.userId } : {}) })) throw new ApiError('feature_disabled', undefined, { details: { flag: START_OUTSIDE_FLAG } })
  }
  const personOf = (ctx: RequestContext): string => {
    if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
    return ctx.principal.userId
  }
  const record = (ctx: RequestContext, tx: OrgTx, action: 'api_token.workspaces_named' | 'callback_host.added' | 'callback_host.renewed' | 'callback_host.removed' | 'thread_door.closed' | 'thread_door.opened', target: { type: string; id: string }, details: Record<string, unknown>) => {
    const { actorType, actorId } = auditActor(ctx.principal)
    return deps.auditSink.record({ action, orgId: tx.orgId, actor: { type: actorType, id: actorId }, target, outcome: 'success', details: details as never, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent') }, tx)
  }

  async function follow(ctx: RequestContext, caller: DoorCaller, threadId: string, known: number | undefined, seconds: number): Promise<CoworkThread> {
    const until = performance.now() + seconds * 1000
    const follower = await deps.threadFollowers.join(caller.tokenId ?? caller.userId, threadId.toLowerCase())
    try {
      let thread = await readThread(caller, threadId)
      const from = known ?? thread.version
      while (thread.version === from) {
        const isRung = await onPurpose(ctx, () => follower.next(until - performance.now(), ctx.signal))
        if (ctx.signal.aborted) return thread
        // also at the end of its time: what it cost grew, and a notification may have been lost
        thread = await readThread(caller, threadId)
        if (!isRung) break
      }
      return thread
    } finally {
      follower.leave()
    }
  }

  async function namedJson(tx: OrgTx, tokenId: string, userId: string): Promise<ApiTokenWorkspaces> {
    const { workspaces, namedBy, namedAt } = await workspacesOfToken(tx, tokenId)
    const who = await standingIn(tx, userId)
    const open = await tx.named('cowork.token_workspaces_mine')<{ id: string; name: string; place: WorkspaceRole }>`
      select w.id, w.name, a.role as place from workspaces w
        join workspace_access a on a.workspace_id = w.id and a.org_id = w.org_id and a.user_id = ${userId}
      where w.org_id = ${tx.orgId} and w.kind = 'interactive' and w.state not in ('deleted', 'deleting') and w.desired_state <> 'deleted' order by lower(w.name), w.id limit 1000`
    const mine = open.filter(({ place }) => mayThere(placeIn(place, who), 'cowork.threads.start')).map(({ id, name }) => ({ id, name }))
    return { workspaces, namedBy, namedAt: namedAt?.toISOString() ?? null, mine }
  }

  /** A service token of the organisation that still works. */
  async function serviceToken(tx: OrgTx, tokenId: string, lock: boolean): Promise<void> {
    const [row] = await tx.named('cowork.token_of_org')<{ works: boolean }>`
      select revoked_at is null and expires_at > ${new Date(deps.now())} as works from api_tokens where org_id = ${tx.orgId} and id = ${tokenId} and kind = 'service' ${lock ? tx.fragment`for update` : tx.fragment``}`
    if (!row) throw new ApiError('not_found', 'There is no such service token.')
    if (lock && !row.works) throw new ApiError('conflict', 'This token was revoked or is over.', { details: { reason: 'token_over' } })
  }

  return {
    'threads.list': {
      authz: toRead,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const caller = await callerOf(ctx, params.orgId)
        if (!caller) return { items: [], nextCursor: null }
        const { id, state, door, workspaceId, person, since, cursor, limit } = query
        const { threads, next } = await listThreads(caller, {
          ...(id ? { ids: idsFrom(id) } : {}),
          ...(state ? { states: state } : {}),
          ...(door ? { doors: door } : {}),
          ...(workspaceId ? { workspaceId } : {}),
          ...(person ? { actsFor: person === 'me' ? caller.userId : person } : {}),
          ...(since ? { changedSince: new Date(since) } : {}),
          ...(cursor ? { cursor } : {}),
          limit,
        })
        return { items: threads, nextCursor: next }
      },
    },
    'threads.start': {
      authz: toWork,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const caller = await callerOf(ctx, params.orgId)
        if (!caller) throw nothingNamed()
        const { callbackUrl, changes, ...input } = body
        const address = callbackUrl === undefined ? null : callbackAddress(callbackUrl)
        const { thread, created, workspace } = await startThread(caller, { key: keyOf(ctx, caller), ...input, ...(changes ? { changes: sentChanges(changes) } : {}) }, address ? (tx, row) => keepAddress(tx, row.id, address) : undefined)
        return { ...thread, created, otherWorkspaces: workspace.others }
      },
    },
    'threads.read': {
      authz: toRead,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const caller = await forThread(ctx, params.orgId)
        if (query.waitFor === undefined) return readThread(caller, params.threadId)
        return follow(ctx, caller, params.threadId, query.version, query.seconds ?? COWORK_THREAD_API_LIMITS.wait)
      },
    },
    'threads.messages': {
      authz: toRead,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { after, cursor, limit, steps } = query
        if (after !== undefined && cursor !== undefined && after !== cursor) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is the same as after: give one of them' }] })
        const from = after ?? cursor
        return readMessages(await forThread(ctx, params.orgId), params.threadId, { limit, steps, ...(from === undefined ? {} : { after: from }) })
      },
    },
    'threads.send': {
      authz: toWork,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const caller = await forThread(ctx, params.orgId)
        const { thread, message } = await sendMessage(caller, params.threadId, { key: keyOf(ctx, caller), text: (body.answer ?? body.text)!, isAnswer: body.answer !== undefined })
        return { ...thread, message }
      },
    },
    'threads.changes': {
      authz: toRead,
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params }) => readChanges(await forThread(ctx, params.orgId), params.threadId),
    },
    'threads.patch': {
      authz: toRead,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return readPatch(await forThread(ctx, params.orgId), params.threadId)
      },
    },
    'threads.asks': {
      authz: toRead,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const caller = await forThread(ctx, params.orgId)
        return readAsks(caller, params.threadId, (workspaceId) => mayApprove(caller, workspaceId))
      },
    },
    'threads.answer': {
      authz: toApprove,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: async (ctx, { params, body }) => answerAsk(await forThread(ctx, params.orgId), params.threadId, params.askId, body.answer, ctx.headers.get('idempotency-key')?.trim() || null),
    },
    'threads.places': {
      authz: signedInOrToken,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { items: await placesOf(deps, ctx, query.remote, (orgId) => callerOf(ctx, orgId)) }
      },
    },
    'threads.calls': {
      authz: toRead,
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params, query }) => callsOf(await forThread(ctx, params.orgId), params.threadId, { limit: query.limit, ...(query.cursor === undefined ? {} : { cursor: query.cursor }) }),
    },
    'threads.stop': {
      authz: toWork,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { thread, stopped } = await stopThread(await forThread(ctx, params.orgId), params.threadId)
        return { ...thread, stopped }
      },
    },

    'orgs.apiTokens.workspaces.read': {
      authz: toSet,
      rateLimit: SETTINGS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await serviceToken(tx, params.tokenId, false)
        return namedJson(tx, params.tokenId, personOf(ctx))
      },
    },
    'orgs.apiTokens.workspaces.set': {
      authz: toSet,
      rateLimit: SETTINGS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        checkOn(ctx, params.orgId)
        requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        const { tx } = orgScope(ctx)
        const userId = personOf(ctx)
        await serviceToken(tx, params.tokenId, true)
        const ids = body.workspaceIds.map((id) => id.toLowerCase())
        for (const [i, id] of ids.entries()) {
          if (!(await mayWork(tx, id, userId))) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.workspaceIds[${i}]`, message: 'is no workspace that you work in: its owner adds you as an editor first' }] })
        }
        const before = (await workspacesOfToken(tx, params.tokenId)).workspaces.map(({ id }) => id)
        const at = new Date(deps.now())
        await tx.named('cowork.token_workspaces_clear')`delete from api_token_workspaces where org_id = ${tx.orgId} and token_id = ${params.tokenId}`
        await tx.named('cowork.token_workspaces_name')`
          insert into api_token_workspaces (org_id, token_id, workspace_id, named_by, named_at)
          select ${tx.orgId}, ${params.tokenId}, w, ${userId}, ${at} from unnest(${`{${ids.join(',')}}`}::uuid[]) w`
        await record(ctx, tx, 'api_token.workspaces_named', { type: 'api_token', id: params.tokenId }, { added: ids.filter((id) => !before.includes(id)), removed: before.filter((id) => !ids.includes(id)), total: ids.length })
        return namedJson(tx, params.tokenId, userId)
      },
    },
    'callbackHosts.list': {
      authz: toSet,
      rateLimit: SETTINGS,
      audit: null,
      handle: async (ctx) => ({ hosts: await listHosts(orgScope(ctx).tx, personOf(ctx)) }),
    },
    'callbackHosts.add': {
      authz: toSet,
      rateLimit: SETTINGS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        checkOn(ctx, params.orgId)
        requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        const { tx } = orgScope(ctx)
        const made = await addHost(tx, body.host, personOf(ctx))
        await record(ctx, tx, 'callback_host.added', { type: 'callback_host', id: made.host.id }, { host: made.host.host })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return made
      },
    },
    'callbackHosts.renew': {
      authz: toSet,
      rateLimit: SETTINGS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        checkOn(ctx, params.orgId)
        requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        const { tx } = orgScope(ctx)
        const made = await renewHost(tx, params.hostId, personOf(ctx))
        await record(ctx, tx, 'callback_host.renewed', { type: 'callback_host', id: made.host.id }, { host: made.host.host })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return made
      },
    },
    'callbackHosts.remove': {
      authz: toSet,
      rateLimit: SETTINGS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const host = await removeHost(tx, params.hostId)
        await record(ctx, tx, 'callback_host.removed', { type: 'callback_host', id: params.hostId }, { host })
        return undefined
      },
    },
    'threadDoors.list': {
      authz: toSet,
      rateLimit: SETTINGS,
      audit: null,
      handle: async (ctx) => ({ doors: await listThreadDoors(orgScope(ctx).tx) }),
    },
    // also while `cloud.start_outside` is off: what is closed then stays closed when it is on again
    'threadDoors.set': {
      authz: toSet,
      rateLimit: SETTINGS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params: { door, orgId }, body: { isOpen } }) {
        const { tx } = orgScope(ctx)
        if (await setThreadDoor(tx, door, isOpen, personOf(ctx), new Date(deps.now()))) await record(ctx, tx, isOpen ? 'thread_door.opened' : 'thread_door.closed', { type: 'organization', id: orgId }, { door })
        return (await listThreadDoors(tx)).find((one) => one.door === door)!
      },
    },
  }
}
