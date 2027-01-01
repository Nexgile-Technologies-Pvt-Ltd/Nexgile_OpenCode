/** The routes of ONE-5 (#2445, schemas/company-map-leads.ts, docs/agents/who-counts.md): which system leads for each field of a thing, where they do not say the same, and the records themselves. */
import type { MAP_LEADS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { viewerOf } from '../viewer.ts'
import { type WatchEnv, watchEnv } from '../watch/env.ts'
import type { Looker } from './thing.ts'
import { countAgain, fieldsView, listDifferences } from './view.ts'

/** A page looks every two seconds while somebody waits for new numbers. */
const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
/** Each of them reads two or more systems of the organisation. */
const COUNTS: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }
const LISTS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }

/** Only people come here (`auth: 'session'`). */
function looker(ctx: RequestContext): Looker {
  const viewer = viewerOf(ctx)
  return { ...viewer, userId: viewer.userId!, manages: memberAllows(viewer.standing, 'data.manage') }
}

export function leadsHandlers(deps: AppDeps, env: WatchEnv = watchEnv(deps)): Handlers<typeof MAP_LEADS_ROUTES> {
  return {
    'companyMap.leads.get': { authz: { action: 'company_map.read', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null, handle: (ctx, { params }) => fieldsView(env, orgScope(ctx).tx, looker(ctx), params.entryId) },
    'companyMap.leads.count': {
      authz: { action: 'company_map.write', orgFrom: 'params.orgId' }, rateLimit: COUNTS, audit: { none: 'changes nothing that counts: the questions to the sources are written there with what became of them (data.asked)' },
      async handle(ctx, { params }) {
        await countAgain(env, orgScope(ctx).tx, looker(ctx), params.entryId)
        return fieldsView(env, orgScope(ctx).tx, looker(ctx), params.entryId)
      },
    },
    'companyMap.leads.list': {
      authz: { action: 'company_map.read', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: LISTS, audit: { none: 'it changes nothing: the questions to the sources are written there with what became of them (data.asked)' },
      handle: (ctx, { params, body }) => listDifferences(env, params.orgId, looker(ctx).userId, params, body, ctx.signal),
    },
  }
}
