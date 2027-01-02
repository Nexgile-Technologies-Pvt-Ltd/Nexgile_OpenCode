/** The routes of SSH into a workspace (CLI-4, docs/cloud/ssh.md). What happens is in `service.ts`, and the lines themselves are in `line.ts`. */
import type { ROUTES, TUNNEL_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import type { Asker } from './service.ts'

type Routes = typeof TUNNEL_ROUTES

const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const OPENS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const OWN_AUDIT = 'the tunnels module writes its own audit rows (workspace.tunnel_*) in the transaction of the change'
const admin = { action: 'org.update', orgFrom: 'params.orgId' } as const

function whoAsks(ctx: RequestContext): Omit<Asker, 'by'> {
  const { principal } = ctx
  if (principal.kind !== 'user' && principal.kind !== 'oauth' && principal.kind !== 'api_token') throw new ApiError('unauthenticated')
  return {
    principal, userId: principal.userId, actor: principal.kind === 'api_token' ? { type: 'api_token', id: principal.tokenId } : { type: 'user', id: principal.userId },
    requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null,
  }
}

/** With which sign-in of a program; none: it is a page in a browser. */
function program(ctx: RequestContext): Asker {
  const { principal } = ctx
  return { ...whoAsks(ctx), by: principal.kind === 'oauth' ? (principal.familyId ? { grant: principal.grantId, family: principal.familyId } : null) : principal.kind === 'api_token' ? { token: principal.tokenId } : null }
}

export function tunnelHandlers({ tunnels: { service } }: Pick<AppDeps, 'tunnels'>): { [K in keyof Routes]: HandlerDef<Routes[K]> } {
  return {
    'tunnels.open': {
      // their place in the workspace is asked in the transaction of the work
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: OPENS, audit: { none: OWN_AUDIT },
      handle(ctx, { params, body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return service.open(params.orgId, params.workspaceId, program(ctx), body.to)
      },
    },
    // everybody: the menus of a workspace say nothing of SSH where it is off. `org.read`, which every scope for settings has (settings-api, `ssh-access`)
    'tunnels.rules': { authz: { action: 'org.read', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null, handle: (ctx) => service.rules(orgScope(ctx).tx) },
    'tunnels.saveRules': { authz: admin, rateLimit: WRITES, audit: { none: OWN_AUDIT }, handle: (ctx, { body }) => service.saveRules(orgScope(ctx).tx, whoAsks(ctx), body) },
  }
}

/** The workspace's runner asks whether those who left a program running there may still be there. */
export const tunnelRunnerHandlers = ({ tunnels: { service } }: Pick<AppDeps, 'tunnels'>): { 'runner.tunnels': HandlerDef<(typeof ROUTES)['runner.tunnels']> } => ({
  'runner.tunnels': {
    authz: runnerRoute, rateLimit: { key: 'runner', limit: 60, windowSeconds: 60 }, audit: { none: 'reads only: whether somebody may still be there' },
    async handle(ctx, { body: { signIns } }) {
      ctx.responseHeaders.set('Cache-Control', 'no-store')
      const { orgId, workspaceId } = runnerPrincipal(ctx)
      return { may: await service.still(orgId, workspaceId, signIns) }
    },
  },
})
