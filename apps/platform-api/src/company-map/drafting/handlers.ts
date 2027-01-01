/**
 * The routes of the agent that drafts the company map (DRF-1, schemas/company-map-draft-runs.ts, docs/cloud/company-map-drafts.md). Who sees a run, and what somebody may do with it, is asked in
 * view.ts, with the rights that they have at that moment.
 */
import type { MAP_DRAFT_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../../modules/identity/store.ts'
import { viewerOf } from '../viewer.ts'
import { type DraftEnv, draftEnv } from './env.ts'
import { answerDraft, draftPapers, draftRunsView, draftRunView, startDraft, stopDraft } from './view.ts'

/** A page looks every second and a half while a run works. */
const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
/** Each of them can ask the sources of a company some thousand times. */
const STARTS: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }
const PRESSES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const READ = { authz: { action: 'company_map.read', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null } as const
const WRITE = { action: 'company_map.write', orgFrom: 'params.orgId' } as const
const auditOf = (ctx: RequestContext) => ({ ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512), requestId: ctx.requestId })

export function draftRunHandlers(deps: AppDeps, env: DraftEnv = draftEnv(deps)): Handlers<typeof MAP_DRAFT_ROUTES> {
  const now = (ctx: RequestContext, runId: string) => draftRunView(orgScope(ctx).tx, viewerOf(ctx), runId)
  return {
    'companyMap.draftRuns.list': { ...READ, handle: (ctx, { query }) => draftRunsView(env, orgScope(ctx).tx, viewerOf(ctx), query.before ?? null) },
    'companyMap.draftRuns.papers': { ...READ, authz: WRITE, handle: async (ctx, { query }) => ({ choices: await draftPapers(orgScope(ctx).tx, viewerOf(ctx), query.search ?? '') }) },
    'companyMap.draftRuns.get': { ...READ, handle: (ctx, { params }) => now(ctx, params.runId) },
    'companyMap.draftRuns.start': {
      authz: WRITE, rateLimit: STARTS, audit: { none: 'writes company_map.draft_started in its own transaction (none when this run is there already)' },
      async handle(ctx, { body }) {
        await startDraft(env, orgScope(ctx).tx, viewerOf(ctx), body, auditOf(ctx))
        return now(ctx, body.id)
      },
    },
    'companyMap.draftRuns.stop': {
      authz: WRITE, rateLimit: PRESSES, audit: { none: 'writes company_map.draft_stopped in its own transaction (none when it has ended already)' },
      async handle(ctx, { params }) {
        await stopDraft(env, orgScope(ctx).tx, viewerOf(ctx), params.runId, auditOf(ctx))
        return now(ctx, params.runId)
      },
    },
    'companyMap.draftRuns.answer': {
      authz: WRITE, rateLimit: PRESSES, audit: { none: 'writes company_map.draft_answered in its own transaction (none when they gave the same answer before)' },
      async handle(ctx, { params, body }) {
        await answerDraft(env, orgScope(ctx).tx, viewerOf(ctx), params.runId, body, auditOf(ctx))
        return now(ctx, params.runId)
      },
    },
  }
}
