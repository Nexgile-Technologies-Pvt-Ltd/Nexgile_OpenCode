/** The routes of computers that let the cloud use a folder (CLI-7), for people and for the runners of workspaces. What happens is in `service.ts` and `hub.ts`. */
import { COMPUTER_ROUTES } from '@nexgile/platform-client'
import { COMPUTER_LINES_TYPE, type RUNNER_ROUTES, type RunnerComputerLine } from '@nexgile/platform-client/internal'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import { asLines } from './hub.ts'
import type { Sharer } from './service.ts'

type Routes = typeof COMPUTER_ROUTES
type OfRunner = 'runner.computers' | 'runner.computerCall'

const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const OWN_AUDIT = 'the computers module writes its own audit rows (computer.*) in the transaction of the change'
const member = { action: 'workspace.list', orgFrom: 'params.orgId' } as const
const admin = { action: 'org.update', orgFrom: 'params.orgId' } as const

/** Whoever asks. The rule of the organisation is saved by its service tokens too, as every setting is. */
function askerOf(ctx: RequestContext): Sharer {
  const { principal } = ctx
  if (principal.kind !== 'user' && principal.kind !== 'oauth' && principal.kind !== 'api_token') throw new ApiError('unauthenticated')
  return {
    userId: principal.userId,
    actor: principal.kind === 'api_token' ? { type: 'api_token', id: principal.tokenId } : { type: 'user', id: principal.userId },
    program: principal.kind === 'oauth' ? { grantId: principal.grantId } : principal.kind === 'api_token' ? { tokenId: principal.tokenId } : null,
    requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null,
  }
}

/** A person: a computer belongs to one. */
function sharerOf(ctx: RequestContext): Sharer {
  if (ctx.principal.kind === 'api_token' && ctx.principal.tokenKind === 'service') throw new ApiError('forbidden', 'A computer belongs to a person, so a service token has none.', { details: { reason: 'person_needed' } })
  return askerOf(ctx)
}

export function computerHandlers({ computers }: Pick<AppDeps, 'computers'>): { [K in keyof Routes]: HandlerDef<Routes[K]> } & { [K in OfRunner]: HandlerDef<(typeof RUNNER_ROUTES)[K]> } {
  const { service, hub } = computers
  return {
    'computers.list': {
      authz: member, rateLimit: READS, audit: null,
      handle(ctx) {
        const { tx, standing } = orgScope(ctx)
        return service.list(tx, sharerOf(ctx).userId, memberAllows(standing, 'org.update'))
      },
    },
    'computers.share': {
      authz: { ...member, transaction: 'authz-only' }, rateLimit: WRITES, audit: { none: OWN_AUDIT },
      handle(ctx, { params, body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return service.share(params.orgId, sharerOf(ctx), body)
      },
    },
    'computers.stop': {
      authz: { ...member, transaction: 'authz-only' }, rateLimit: WRITES, audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await service.stop(params.orgId, sharerOf(ctx), params.computerId)
        return { stopped: true as const }
      },
    },
    'computers.rules': { authz: admin, rateLimit: READS, audit: null, handle: (ctx) => service.rules(orgScope(ctx).tx) },
    'computers.saveRules': { authz: admin, rateLimit: WRITES, audit: { none: OWN_AUDIT }, handle: (ctx, { body }) => service.saveRules(orgScope(ctx).tx, askerOf(ctx), body) },

    'runner.computers': {
      authz: runnerRoute, rateLimit: { key: 'runner', limit: 1_200, windowSeconds: 3600 },
      audit: { none: 'it changes nothing: a workspace sees which computers a person of it lets the cloud use' },
      handle(ctx, { body }) {
        const { orgId, homeWorkspaceId } = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return service.forRunner(orgId, homeWorkspaceId, body.personId)
      },
    },
    'runner.computerCall': {
      authz: runnerRoute, rateLimit: { key: 'runner', limit: 600, windowSeconds: 60 },
      audit: { none: 'computers.service writes it in the name of the person, once it is known what came of it (computer.used)' },
      async handle(ctx, { body }) {
        const { orgId, homeWorkspaceId: workspaceId } = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const began = performance.now()
        const run = async function* (signal: AbortSignal): AsyncGenerator<RunnerComputerLine> {
          const may = await service.mayCall(orgId, workspaceId, body)
          if ('no' in may) return yield { line: 'not_asked', why: may.no }
          yield* hub.call(may.row, { id: body.id, what: body.what, from: { sessionId: body.sessionId, chat: body.chat, workspace: may.workspace.slice(0, 300) }, ...(body.content === undefined ? {} : { content: body.content }) }, signal)
        }
        return {
          contentType: COMPUTER_LINES_TYPE,
          body: asLines(run, ctx.signal, (last, error) => {
            const came = last?.line === 'said' ? 'done' : last?.line === 'no' ? 'no' : last?.line === 'not_asked' && last.why !== 'lost' ? null : 'not_known'
            const result = last?.line === 'not_asked' ? last.why : last?.line === 'no' ? last.no.why : last?.line === 'said' ? 'done' : 'left'
            computers.metrics.calls.inc({ what: body.what.do, result })
            const about = { org_id: orgId, workspace_id: workspaceId, computer_id: body.computerId, what: body.what.do, result, duration_ms: Math.round(performance.now() - began) }
            if (error && result === 'failed') ctx.log.error('A call to a computer failed', { event: 'computers.call', ...about, err: error })
            else ctx.log.info('A chat asked a computer', { event: 'computers.call', ...about })
            // what never reached the computer is not written down
            if (came) void service.wasAsked(orgId, workspaceId, body, came).catch((err: unknown) => ctx.log.error('A call to a computer could not be written down', { event: 'computers.audit_failed', err }))
          }),
        }
      },
    },
  }
}
