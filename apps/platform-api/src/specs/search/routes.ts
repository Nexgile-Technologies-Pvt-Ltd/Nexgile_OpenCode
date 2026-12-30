/**
 * The search route (SPC-14 step 5): `GET /api/v1/orgs/:orgId/specs-search`, `specs.search.query`.
 *
 * - Who: every member of the organisation (`specs.search`); the search keeps to the projects they can view
 *   (query.ts). A token needs `specs:read` (403 otherwise) and searches as its person; a service token as its
 *   organisation role, with no project memberships. A `projectId` the caller cannot view is 404.
 * - Limits: 30 searches a minute per person, 120 per API token or OAuth grant, counted here after authorization
 *   (HAND_COUNTED_LIMITS), under a route rule of 120 a minute per person and their tokens together.
 * - A search slower than 3 s answers 503 `unavailable`, `Retry-After: 5`, `details.reason` `search_timeout`, counted in
 *   `specs_search_timeouts_total` and logged as `specs.search.timeout` (the organisation and the filter keys, never
 *   the words). The query string is never logged (PLT-01), so search words never reach the logs.
 * - `specs.enabled` (OPS-16) covers the route, as every `specs.` route.
 */
import { decodeSpecsSearchCursor, parseSpecsSearchQuery, SPECS_SEARCH_LIMITS, specsSearchFilterKeys, type SPECS_SEARCH_ROUTES } from '@nexgile/platform-client'
import { isDbUnavailable } from '@nexgile/db'
import { memberIdOf, orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { routeGates } from '../../flags/registry.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { traceProject } from '../http.ts'
import { sayTodayOfHits } from '../code-today/search.ts'
import { thingsOff } from './named.ts'
import { hiddenSearchTypes, searchSpecs, SpecsSearchNotFound, type SpecsSearchViewer } from './query.ts'

type R = typeof SPECS_SEARCH_ROUTES

/** The kill switches of each route: a place that is switched off is not named either. */
const GATES = routeGates()

/** Searches a minute per person (a session). */
export const SEARCHES_PER_PERSON: RateLimitRule = { key: 'user', limit: SPECS_SEARCH_LIMITS.perPersonPerMinute, windowSeconds: 60 }
/** Searches a minute per API token or OAuth grant (an MCP client or another program). */
export const SEARCHES_PER_TOKEN: RateLimitRule = { key: 'token', limit: SPECS_SEARCH_LIMITS.perTokenPerMinute, windowSeconds: 60 }
/** The route's own rule: a person and their tokens together. */
const SEARCH_FLOOD: RateLimitRule = { key: 'user', limit: SPECS_SEARCH_LIMITS.perTokenPerMinute, windowSeconds: 60 }

/**
 * Test hook (AC13), read only when the service runs with `PLATFORM_ENV=test`: seconds of `pg_sleep` added to the search
 * statement, to make it pass the 3 s timeout.
 */
export const searchTestHooks: { sleepSeconds: number } = { sleepSeconds: 0 }

/** Whose search it is: the person of a session, a personal token or an OAuth grant; a service token has none. */
export function searchViewerOf(ctx: RequestContext): SpecsSearchViewer {
  const p = ctx.principal
  const { role } = orgScope(ctx)
  if (p.kind === 'api_token') return { userId: p.tokenKind === 'service' ? null : p.userId, orgRole: role }
  if (p.kind === 'user' || p.kind === 'oauth') return { userId: p.userId, orgRole: role }
  throw new ApiError('unauthenticated')
}

/** 503 for a search past the timeout. */
export function searchTimedOut(): ApiError {
  return new ApiError('unavailable', 'Search took too long. Try more specific words.', { headers: { 'Retry-After': '5' }, details: { reason: 'search_timeout' } })
}

export const isSearchTimeout = (err: unknown): boolean => isDbUnavailable(err) && err.reason === 'statement_timeout'

/** Count one search of `subject` against `rule`; 429 `rate_limited` with `Retry-After` when it is spent. */
export async function countSearch(deps: Pick<AppDeps, 'rateLimitStore' | 'now'>, rule: RateLimitRule, subject: string): Promise<void> {
  const result = await deps.rateLimitStore.hit(`specs-search|${rule.key}|${rule.windowSeconds}|${subject}`, rule.limit, rule.windowSeconds)
  if (result.allowed) return
  const retryAfter = Math.max(1, Math.ceil((result.resetAt - deps.now()) / 1000))
  throw new ApiError('rate_limited', undefined, {
    headers: { 'Retry-After': String(retryAfter), 'RateLimit-Limit': String(rule.limit * (deps.rateLimitStore.factor ?? 1)), 'RateLimit-Remaining': '0', 'RateLimit-Reset': String(retryAfter) },
    details: { retryAfterSeconds: retryAfter },
  })
}

export function searchHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.search.query': {
      authz: { action: 'specs.search', orgFrom: 'params.orgId' },
      rateLimit: SEARCH_FLOOD,
      audit: null,
      async handle(ctx, { params, query }) {
        const p = ctx.principal
        if (p.kind === 'api_token') await countSearch(deps, SEARCHES_PER_TOKEN, `token:${p.tokenId}`)
        else if (p.kind === 'oauth') await countSearch(deps, SEARCHES_PER_TOKEN, `oauth:${p.grantId}`)
        else await countSearch(deps, SEARCHES_PER_PERSON, `user:${searchViewerOf(ctx).userId}`)
        if (query.projectId) traceProject(ctx, query.projectId)
        const cursor = query.cursor ? decodeSpecsSearchCursor(query.cursor) : null
        const caller = { orgId: params.orgId, userId: memberIdOf(ctx.principal) }
        // most places of the things found by name take no token
        const named = p.kind === 'user' ? { named: { without: thingsOff((route) => deps.flags.firstDisabled(GATES.get(route) ?? [], caller) !== null) } } : {}
        const sleepSeconds = deps.config.env === 'test' ? searchTestHooks.sleepSeconds : 0
        try {
          const answer = await searchSpecs(
            orgScope(ctx).tx,
            searchViewerOf(ctx),
            {
              q: query.q,
              ...(query.projectId ? { projectId: query.projectId } : {}),
              ...(query.type ? { type: query.type } : {}),
              ...(query.place ? { placeId: query.place } : {}),
              cursor,
              limit: query.limit,
              partly: query.partly === 'true',
              // no test case and no open point while its kill switch is off for the caller
              without: hiddenSearchTypes((flag) => deps.flags.isEnabled(flag, caller)),
            },
            { sleepSeconds, languages: deps.flags.isEnabled('specs.search_languages', { orgId: params.orgId }), ...named },
          )
          if (caller.userId) await sayTodayOfHits(orgScope(ctx).tx, caller.userId, answer.items)
          if (answer.items.length === 0 && !answer.named?.length && cursor === null) deps.metrics.specsSearchResultsEmpty.inc({ route: 'rest' })
          return { items: answer.items, nextCursor: answer.nextCursor, ...(answer.named ? { named: answer.named } : {}), ...(answer.instead ? { instead: answer.instead } : {}), ...(answer.partly ? { partly: true } : {}) }
        } catch (err) {
          if (err instanceof SpecsSearchNotFound) throw new ApiError('not_found')
          if (isSearchTimeout(err)) {
            deps.metrics.specsSearchTimeouts.inc({ route: 'rest' })
            ctx.log.warn('Specs search took too long', { event: 'specs.search.timeout', org_id: params.orgId, filters: specsSearchFilterKeys(parseSpecsSearchQuery(query.q).filters), route: ctx.route.id })
            throw searchTimedOut()
          }
          throw err
        }
      },
    },
  }
}
