/** The routes of the threads from chat programs (DOR-4, `CHAT_PROGRAM_ROUTES`). While `cloud.chat_programs` or `cloud.start_outside` is off they are refused, and the address for a chat program is 404. */
import type { CHAT_PROGRAM_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { deniedError, orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import type { ConnectionCaller } from '../../knowledge/connections/service.ts'
import { actorOf, READS } from '../../specs/http.ts'
import { START_OUTSIDE_FLAG } from '../threads/service.ts'
import { claimLink, lookAtLink } from './accounts.ts'
import { CHAT_PROGRAMS_FLAG, type ChatEnv, WORKSTREAM_GOAL_FLAG } from './env.ts'
import { hearProgram } from './hear.ts'
import { connectProgram, finishInstall, prepareProgram } from './installs.ts'
import { chatPeople, chatPrograms, chatRoom, chatRooms, checkProgram, programProblems, removeProgram, type Run, unlink, updateProgram, updateRoom } from './settings.ts'
import { chatHomes, connectHome, removeHome, updateHome, workstreamsOf } from './workstreams/settings.ts'

const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** The chat program is asked for these. */
const ASKS: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }
const OWN_ROWS = 'cowork/chat/settings.ts writes its own audit row in the transaction of each change'
const HOME_ROWS = 'cowork/chat/workstreams/settings.ts writes its own audit row in the transaction of each change'
/** Events of one program within a minute: a busy company writes a few. */
export const CHAT_EVENTS_PER_MINUTE = 1_200

export function chatProgramHandlers(deps: AppDeps, env: ChatEnv): Handlers<typeof CHAT_PROGRAM_ROUTES> {
  const callerOf = (ctx: RequestContext, orgId: string): ConnectionCaller => {
    const { userId, meta } = actorOf(ctx)
    return { orgId, userId, meta }
  }
  const mayChange = (ctx: RequestContext): boolean => memberAllows(orgScope(ctx).standing, 'knowledge.connect')
  const on = (orgId: string): void => {
    if (env.enabled(orgId)) return
    // two switches carry it: the one that is off is named
    throw new ApiError('feature_disabled', undefined, { details: { flag: deps.flags.isEnabled(CHAT_PROGRAMS_FLAG, { orgId }) ? START_OUTSIDE_FLAG : CHAT_PROGRAMS_FLAG } })
  }
  const workstreamsAreOn = (orgId: string): void => {
    on(orgId)
    if (!env.workstreams(orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: WORKSTREAM_GOAL_FLAG } })
  }
  // a chat program is asked between two transactions: the right is looked at in each of them
  const runOf = (ctx: RequestContext, orgId: string): Run => async <T>(work: (tx: OrgTx) => Promise<T>): Promise<T> => {
    const done = await deps.authorizer.inOrg(ctx.principal, 'knowledge.connect', { orgId }, (scope) => work(scope.tx), { name: 'cowork_chat.settings' })
    if (!done.allowed) throw deniedError(done.decision)
    return done.value
  }
  /** Of whoever comes back from the page of a chat program: no organisation stands in that address, and the state that it carries says which one it was. */
  const comesBack = (ctx: RequestContext) => (orgId: string) => ({ caller: callerOf(ctx, orgId), run: runOf(ctx, orgId) })
  const read = { authz: { action: 'org.read', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null } as const
  const manage = { action: 'knowledge.connect', orgFrom: 'params.orgId' } as const
  return {
    'chatPrograms.list': {
      ...read,
      handle: (ctx, { params }) => {
        on(params.orgId)
        return chatPrograms(orgScope(ctx).tx, env, { userId: actorOf(ctx).userId, mayChange: mayChange(ctx) })
      },
    },
    'chatPrograms.connect': {
      authz: { ...manage, transaction: 'authz-only' }, rateLimit: ASKS, audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        on(params.orgId)
        return connectProgram(env, callerOf(ctx, params.orgId), body, runOf(ctx, params.orgId))
      },
    },
    'chatPrograms.prepare': {
      authz: manage, rateLimit: CHANGES, audit: { none: 'only makes a file out of our address: nothing is written down' },
      handle: (ctx, { params, body }) => {
        on(params.orgId)
        return prepareProgram(orgScope(ctx).tx, env, body)
      },
    },
    'chatPrograms.installed': {
      // whose sign-in it was, and whether they may do it still, is looked at in cowork/chat/installs.ts with the state that comes back
      authz: async () => 'allow' as const,
      signedOut: { handler: 'the chat program sends the person back here; without a session they get to the sign-in, not a 401' },
      rateLimit: CHANGES, audit: { none: OWN_ROWS },
      async handle(ctx, { query }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        ctx.responseHeaders.set('Referrer-Policy', 'no-referrer')
        if (ctx.principal.kind !== 'user') return { location: '/' }
        const { result, orgSlug, word, programId } = await finishInstall(env, ctx.principal.userId, query, comesBack(ctx))
        ctx.log.info('Somebody came back from the page of a chat program', { event: 'cowork_chat.installed', result, ...(word ? { reason: word } : {}), ...(programId ? { program_id: programId } : {}) })
        const page = orgSlug === null ? '/' : `/o/${encodeURIComponent(orgSlug)}/settings/chat-programs`
        return { location: `${page}?${new URLSearchParams({ connected: result, ...(word ? { word } : {}) })}` }
      },
    },
    'chatPrograms.update': {
      authz: manage, rateLimit: CHANGES, audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        on(params.orgId)
        return { item: await updateProgram(orgScope(ctx).tx, env, callerOf(ctx, params.orgId), params.programId, body) }
      },
    },
    'chatPrograms.check': {
      authz: { ...manage, transaction: 'authz-only' }, rateLimit: ASKS, audit: { none: 'only what the chat program says about itself is written down' },
      async handle(ctx, { params }) {
        on(params.orgId)
        return { item: await checkProgram(env, params.programId, runOf(ctx, params.orgId)) }
      },
    },
    'chatPrograms.problems': {
      authz: manage, rateLimit: READS, audit: null,
      async handle(ctx, { params }) {
        on(params.orgId)
        return { items: await programProblems(orgScope(ctx).tx, params.programId) }
      },
    },
    'chatPrograms.remove': {
      authz: { ...manage, transaction: 'authz-only' }, rateLimit: CHANGES, audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        on(params.orgId)
        await removeProgram(env, callerOf(ctx, params.orgId), params.programId, runOf(ctx, params.orgId))
        return {}
      },
    },
    'chatPrograms.rooms': {
      ...read,
      handle: (ctx, { params, query }) => {
        on(params.orgId)
        return chatRooms(orgScope(ctx).tx, env, mayChange(ctx), query)
      },
    },
    'chatPrograms.readRoom': {
      authz: manage, rateLimit: READS, audit: null,
      handle: (ctx, { params }) => {
        on(params.orgId)
        return chatRoom(orgScope(ctx).tx, env, params.roomId)
      },
    },
    'chatPrograms.updateRoom': {
      authz: manage, rateLimit: CHANGES, audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        on(params.orgId)
        return { item: await updateRoom(orgScope(ctx).tx, env, callerOf(ctx, params.orgId), params.roomId, body) }
      },
    },
    'chatPrograms.people': {
      authz: manage, rateLimit: READS, audit: null,
      handle: (ctx, { params, query }) => {
        on(params.orgId)
        return chatPeople(orgScope(ctx).tx, query)
      },
    },
    'chatPrograms.unlink': {
      authz: read.authz, rateLimit: CHANGES, audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        on(params.orgId)
        await unlink(orgScope(ctx).tx, env, callerOf(ctx, params.orgId), mayChange(ctx), params.accountId)
        return {}
      },
    },
    'chatPrograms.lookAtLink': {
      authz: read.authz, rateLimit: CHANGES, audit: { none: 'only reads what the link is for' },
      handle: (ctx, { params, body }) => {
        on(params.orgId)
        return lookAtLink(orgScope(ctx).tx, env, actorOf(ctx).userId, body.token)
      },
    },
    'chatPrograms.claimLink': {
      authz: read.authz, rateLimit: CHANGES, audit: { none: 'nothing is linked before the number comes from the chat: cowork/chat/accounts.ts writes that down' },
      handle: (ctx, { params, body }) => {
        on(params.orgId)
        return claimLink(orgScope(ctx).tx, env, actorOf(ctx).userId, body.token)
      },
    },
    'chatPrograms.homes': {
      authz: manage, rateLimit: READS, audit: null,
      handle: (ctx, { params }) => {
        workstreamsAreOn(params.orgId)
        return chatHomes(orgScope(ctx).tx, env)
      },
    },
    'chatPrograms.workstreams': {
      authz: { ...manage, transaction: 'authz-only' }, rateLimit: ASKS, audit: null,
      handle: (ctx, { params }) => {
        workstreamsAreOn(params.orgId)
        return workstreamsOf(env, callerOf(ctx, params.orgId), params.workspaceId, runOf(ctx, params.orgId))
      },
    },
    'chatPrograms.connectHome': {
      authz: { ...manage, transaction: 'authz-only' }, rateLimit: ASKS, audit: { none: HOME_ROWS },
      async handle(ctx, { params, body }) {
        workstreamsAreOn(params.orgId)
        return { item: await connectHome(env, callerOf(ctx, params.orgId), body, runOf(ctx, params.orgId)) }
      },
    },
    'chatPrograms.updateHome': {
      authz: manage, rateLimit: CHANGES, audit: { none: HOME_ROWS },
      async handle(ctx, { params, body }) {
        workstreamsAreOn(params.orgId)
        return { item: await updateHome(orgScope(ctx).tx, env, callerOf(ctx, params.orgId), params.homeId, body) }
      },
    },
    'chatPrograms.removeHome': {
      authz: manage, rateLimit: CHANGES, audit: { none: HOME_ROWS },
      async handle(ctx, { params }) {
        workstreamsAreOn(params.orgId)
        await removeHome(orgScope(ctx).tx, env, callerOf(ctx, params.orgId), params.homeId)
        return {}
      },
    },
    'chatPrograms.hear': {
      // anyone may call it: the proof of the chat program is checked before anything is done
      authz: async () => 'allow' as const,
      rateLimit: { key: 'global', limit: 200, windowSeconds: 1, eachAddress: 20 },
      audit: { none: 'what comes of an event is written down where it happens: cowork_thread.requested, cowork_thread.message_sent, cowork_chat.*' },
      async handle(ctx, { params, bodyStream }) {
        const { programId } = params
        const { body, type, status } = await hearProgram(env, {
          programId,
          headers: ctx.headers,
          body: new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer()),
          overLimit: async () => !(await deps.rateLimitStore.hit(`chatPrograms.hear:${programId}`, CHAT_EVENTS_PER_MINUTE, 60)).allowed,
          mayNote: async () => (await deps.rateLimitStore.hit(`cowork_chat.refused:${programId}`, 1, 60)).allowed,
        })
        return { body, status, contentType: type }
      },
    },
  }
}
