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
import { answerPair, answersList, keepMatch, lookView, matchView, pairsView, startMatch, stopMatch, takeAnswerBack, type Viewer } from './view.ts'
import type { MatchEnv } from './work.ts'

/** A page looks every second and a half while a match is on its way. */
const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
/** Each of them can ask two sources of a customer some hundred times. */
const RUNS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const STOPS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Ten pairs each, and a question to both sources. Somebody who presses a key each second needs six. */
const LOOKS: RateLimitRule = { key: 'user', limit: 40, windowSeconds: 60 }
const ANSWERS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

const READ = { authz: { action: 'company_map.read', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null } as const
const WRITE = { action: 'company_map.write', orgFrom: 'params.orgId' } as const
/** What somebody says about a pair counts at once for everybody who asks, so it takes the right to approve. */
const DECIDE = { action: 'company_map.approve', orgFrom: 'params.orgId' } as const

/** Only people come here (`auth: 'session'`). */
function viewer(ctx: RequestContext, orgId = orgScope(ctx).tx.orgId): Viewer {
  const seen = viewerOf(ctx)
  return { reader: { orgId, userId: seen.userId!, manages: memberAllows(seen.standing, 'data.manage') }, write: mayWrite(seen), approve: mayApprove(seen) }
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
      authz: DECIDE, rateLimit: RUNS, audit: { none: 'writes company_map.match_kept or company_map.match_forgotten in its own transaction (none when nothing changed)' },
      async handle(ctx, { params, body }) {
        await keepMatch(env, orgScope(ctx).tx, viewer(ctx), params.entryId, body.keep, auditOf(ctx))
        return now(ctx, params.entryId)
      },
    },
    'companyMap.match.look': {
      authz: { ...DECIDE, transaction: 'authz-only' }, rateLimit: LOOKS, audit: { none: 'it changes nothing: both questions to the sources are written there with what became of them (data.asked)' },
      handle: (ctx, { params, body }) => lookView(env, viewer(ctx, params.orgId), params.entryId, body, ctx.signal),
    },
    'companyMap.match.answer': {
      authz: DECIDE, rateLimit: ANSWERS, audit: { none: 'writes company_map.match_answered in its own transaction (none when somebody puts a pair off, or says the same once more)' },
      handle: (ctx, { params, body }) => answerPair(env, orgScope(ctx).tx, viewer(ctx), params.entryId, body, auditOf(ctx)),
    },
    'companyMap.match.answers': { ...READ, handle: (ctx, { params, query }) => answersList(env, orgScope(ctx).tx, viewer(ctx), params.entryId, query) },
    'companyMap.match.back': {
      authz: DECIDE, rateLimit: ANSWERS, audit: { none: 'writes company_map.match_answer_back in its own transaction (none when it was taken back already)' },
      handle: (ctx, { params }) => takeAnswerBack(env, orgScope(ctx).tx, viewer(ctx), params.entryId, params.answerId, auditOf(ctx)),
    },
  }
}
