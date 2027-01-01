/**
 * The routes of matching (ONE-3, schemas/company-map-matches.ts, docs/agents/matching.md): a match that somebody starts, its numbers, and the pairs that are kept of it. Whoever sees
 * the match sees what became of it, as far as both of its sources are open for them; whoever writes in the map starts one, and whoever approves says whether its pairs are kept.
 */
import type { MAP_MATCH_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../../modules/identity/store.ts'
import { mayApprove, mayWrite } from '../access.ts'
import { viewerOf } from '../viewer.ts'
import { matchEnv } from './env.ts'
import { keepMatch, matchView, pairsView, startMatch, stopMatch, type Viewer } from './view.ts'
import type { MatchEnv } from './work.ts'

/** A page looks every second and a half while a match is on its way. */
const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
/** Each of them can ask two sources of a customer some hundred times. */
const RUNS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const STOPS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const READ = { authz: { action: 'company_map.read', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null } as const
const WRITE = { action: 'company_map.write', orgFrom: 'params.orgId' } as const

/** Only people come here (`auth: 'session'`). */
function viewer(ctx: RequestContext): Viewer {
  const seen = viewerOf(ctx)
  const { tx } = orgScope(ctx)
  return { reader: { orgId: tx.orgId, userId: seen.userId!, manages: memberAllows(seen.standing, 'data.manage') }, write: mayWrite(seen), approve: mayApprove(seen) }
}
const auditOf = (ctx: RequestContext) => ({ ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512), requestId: ctx.requestId })

export function matchHandlers(deps: AppDeps, env: MatchEnv = matchEnv(deps)): Handlers<typeof MAP_MATCH_ROUTES> {
  const now = (ctx: RequestContext, entryId: string) => matchView(env, orgScope(ctx).tx, viewer(ctx), entryId)
  return {
    'companyMap.match.get': { ...READ, handle: (ctx, { params }) => now(ctx, params.entryId) },
    'companyMap.match.pairs': { ...READ, handle: (ctx, { params, query }) => pairsView(env, orgScope(ctx).tx, viewer(ctx), params.entryId, query) },
    'companyMap.match.run': {
      authz: WRITE, rateLimit: RUNS, audit: { none: 'writes company_map.match_started in its own transaction (none when one is on its way already)' },
      async handle(ctx, { params }) {
        await startMatch(env, orgScope(ctx).tx, viewer(ctx), params.entryId, auditOf(ctx))
        return now(ctx, params.entryId)
      },
    },
    'companyMap.match.stop': {
      authz: WRITE, rateLimit: STOPS, audit: { none: 'ends a comparison that nobody waits for: nothing that counts is changed, and the run says that somebody stopped it' },
      async handle(ctx, { params, body }) {
        await stopMatch(env, orgScope(ctx).tx, viewer(ctx), params.entryId, body.run)
        return now(ctx, params.entryId)
      },
    },
    'companyMap.match.keep': {
      authz: { action: 'company_map.approve', orgFrom: 'params.orgId' }, rateLimit: RUNS, audit: { none: 'writes company_map.match_kept or company_map.match_forgotten in its own transaction (none when nothing changed)' },
      async handle(ctx, { params, body }) {
        await keepMatch(env, orgScope(ctx).tx, viewer(ctx), params.entryId, body.keep, auditOf(ctx))
        return now(ctx, params.entryId)
      },
    },
  }
}
