/** The routes of the shared chats (`packages/platform-client/src/schemas/shared-chats.ts`) and of the runner that sends their copies. What happens is in `service.ts` and `runner.ts`. */
import type { ROUTES } from '@nexgile/platform-client'
import type { RUNNER_ROUTES } from '@nexgile/platform-client/internal'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { callerOf, moverOf } from '../../modules/chat-moves/handlers.ts'
import { runnerPrincipal, runnerRoute } from '../../modules/runners/control-handlers.ts'
import { chatGone, copyFor, listForRunner, takeFile, takenBy, takeTold } from './runner.ts'
import { answer, end, entries, give, hide, list, look, mayRead, ofChat, open, type Person, rules, saveRules, say, take, whom } from './service.ts'
import { fileOf } from './store.ts'

type Handled = Extract<keyof typeof ROUTES, `sharedChats.${string}`>
type OfRunner = Extract<keyof typeof RUNNER_ROUTES, `runner.sharedChats.${string}`>

/** An open page asks each time something changes, and shows pictures. */
const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const LOOKS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Several chats, each a call or two in a second while its agent works, and at first the whole copy. */
const TELLS: RateLimitRule = { key: 'runner', limit: 1_200, windowSeconds: 60 }
const FILES: RateLimitRule = { key: 'runner', limit: 600, windowSeconds: 60 }

const OWN_AUDIT = 'the module writes its own audit rows (shared_chat.*) in the transaction of the change'
const OF_RUNNER = 'the copy of a chat whose sharing is audited with whoever shared it (shared_chat.given)'

export function sharedChatHandlers(deps: AppDeps): { [K in Handled]: HandlerDef<(typeof ROUTES)[K]> } & { [K in OfRunner]: HandlerDef<(typeof RUNNER_ROUTES)[K]> } {
  /** Chats are shared from person to person. */
  const personOf = (ctx: RequestContext): Person => ({ ...moverOf(ctx, 'A chat is shared with a person, which a service token is not.'), isAdmin: memberAllows(ctx.org!.standing, 'org.update') })
  const fresh = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')
  /** Everybody of the organisation; the place in the workspace, or that the chat is shared with them, is asked in the transaction of the work. */
  const member = { action: 'workspace.list', orgFrom: 'params.orgId' } as const
  const alone = { ...member, transaction: 'authz-only' } as const
  const admin = { action: 'org.update', orgFrom: 'params.orgId' } as const

  return {
    'sharedChats.ofChat': {
      authz: member, rateLimit: READS, audit: null,
      handle(ctx, { params }) {
        fresh(ctx)
        return ofChat(deps, orgScope(ctx).tx, personOf(ctx), params)
      },
    },
    'sharedChats.look': {
      authz: alone, rateLimit: LOOKS, audit: { none: 'it shows whoever may open the chat what a reader would get, and changes nothing' },
      handle: (ctx, { params, body }) => look(deps, params, personOf(ctx), body.hides),
    },
    'sharedChats.whom': {
      authz: member, rateLimit: READS, audit: null,
      handle(ctx, { params, query }) {
        fresh(ctx)
        return whom(orgScope(ctx).tx, personOf(ctx), params, query.words)
      },
    },
    'sharedChats.give': { authz: alone, rateLimit: WRITES, audit: { none: OWN_AUDIT }, handle: (ctx, { params, body }) => give(deps, params, personOf(ctx), body) },
    'sharedChats.hide': { authz: alone, rateLimit: WRITES, audit: { none: OWN_AUDIT }, handle: (ctx, { params, body }) => hide(deps, params, personOf(ctx), body.hides, body.revision) },
    'sharedChats.list': {
      authz: member, rateLimit: READS, audit: null,
      handle(ctx, { query }) {
        fresh(ctx)
        return list(deps, orgScope(ctx).tx, personOf(ctx), query)
      },
    },
    'sharedChats.open': {
      authz: member, rateLimit: READS, audit: null,
      handle(ctx, { params }) {
        fresh(ctx)
        return open(deps, orgScope(ctx).tx, personOf(ctx), params.sharedChatId)
      },
    },
    'sharedChats.entries': {
      authz: alone, rateLimit: READS, audit: null,
      handle(ctx, { params, query }) {
        fresh(ctx)
        return entries(deps, params, personOf(ctx), query, ctx.signal)
      },
    },
    'sharedChats.file': {
      authz: alone, rateLimit: READS, audit: null,
      async handle(ctx, { params }) {
        const by = personOf(ctx)
        const object = await deps.db.withOrg(params.orgId, async (tx) => {
          await mayRead(deps, tx, by, params.sharedChatId)
          const id = await fileOf(tx, params.sharedChatId, params.key)
          return id === null ? null : deps.objects.find(tx, id)
        }, { userId: by.userId, name: 'shared_chats.file' })
        if (!object || object.state !== 'ready') throw new ApiError('not_found')
        // Only the page of the chat opens it, which knows what it is: by its address it is a file to save, whatever is in it
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('Content-Disposition', 'attachment')
        ctx.responseHeaders.set('Content-Security-Policy', "default-src 'none'; sandbox")
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        ctx.responseHeaders.set('Content-Length', String(object.sizeBytes))
        return { body: await deps.objects.read(params.orgId, object.id), contentType: 'application/octet-stream' }
      },
    },
    'sharedChats.say': { authz: alone, rateLimit: WRITES, audit: { none: OWN_AUDIT }, handle: (ctx, { params, body }) => say(deps, params, personOf(ctx), body) },
    'sharedChats.answer': { authz: alone, rateLimit: WRITES, audit: { none: OWN_AUDIT }, handle: (ctx, { params, body }) => answer(deps, params, personOf(ctx), body) },
    'sharedChats.take': { authz: alone, rateLimit: WRITES, audit: { none: OWN_AUDIT }, handle: (ctx, { params }) => take(deps, params, personOf(ctx), params.personId) },
    'sharedChats.end': { authz: alone, rateLimit: WRITES, audit: { none: OWN_AUDIT }, handle: (ctx, { params }) => end(deps, params, personOf(ctx)) },
    'sharedChats.rules': { authz: admin, rateLimit: READS, audit: null, handle: (ctx) => rules(orgScope(ctx).tx) },
    'sharedChats.saveRules': { authz: admin, rateLimit: WRITES, audit: { none: OWN_AUDIT }, handle: (ctx, { body }) => saveRules(deps, orgScope(ctx).tx, callerOf(ctx), body) },

    'runner.sharedChats.list': { authz: runnerRoute, rateLimit: TELLS, audit: null, handle: (ctx) => listForRunner(deps, runnerPrincipal(ctx)) },
    'runner.sharedChats.copy': { authz: runnerRoute, rateLimit: TELLS, audit: null, handle: (ctx, { params }) => copyFor(deps, runnerPrincipal(ctx), params.sharedChatId) },
    'runner.sharedChats.tell': { authz: runnerRoute, rateLimit: TELLS, audit: { none: OF_RUNNER }, handle: (ctx, { params, body }) => takeTold(deps, runnerPrincipal(ctx), params.sharedChatId, body) },
    'runner.sharedChats.file': { authz: runnerRoute, rateLimit: FILES, audit: { none: OF_RUNNER }, handle: (ctx, { params, bodyStream }) => takeFile(deps, runnerPrincipal(ctx), params, bodyStream ?? null) },
    'runner.sharedChats.gone': { authz: runnerRoute, rateLimit: TELLS, audit: { none: OWN_AUDIT }, handle: (ctx, { params }) => chatGone(deps, runnerPrincipal(ctx), params.sharedChatId) },
    'runner.sharedChats.taken': {
      authz: runnerRoute, rateLimit: TELLS, audit: { none: 'the message was audited when its writer sent it (shared_chat.said)' },
      handle: (ctx, { params, body }) => takenBy(deps, runnerPrincipal(ctx), params.wordsId, body),
    },
  }
}
