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
 *
 * EAS-5 (#2279), behind `specs.full_depth`: `specs.search.everywhere` with the messages of Feedback, the files of Knowledge and the counts of
 * each kind, by the same rules (60 a minute per person, since a tab that is opened is a search of its own), and `specs.search.code`.
 */
import { decodeSpecsSearchCursor, parseSpecsSearchQuery, SEARCH_EVERYWHERE_LIMITS, SPECS_SEARCH_LIMITS, specsSearchFilterKeys, type RouteId, type SPECS_SEARCH_EVERYWHERE_ROUTES, type SPECS_SEARCH_ROUTES } from '@nexgile/platform-client'
import { isDbUnavailable } from '@nexgile/db'
import { memberIdOf, orgScope } from '../../authz/authorize.ts'
import { knowledgeCallerOf } from '../../knowledge/authz.ts'
import { knowledgeRetrieverOf } from '../../knowledge/retrieve.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { routeGates } from '../../flags/registry.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf, projectResource, traceProject } from '../http.ts'
import { sayTodayOfHits } from '../code-today/search.ts'
import { searchCodeOf } from './everywhere/code.ts'
import { searchEverywhere, type EverywhereReach } from './everywhere/index.ts'
import { thingsOff } from './named.ts'
import { hiddenSearchTypes, searchSpecs, SpecsSearchNotFound, type SpecsSearchViewer } from './query.ts'

type R = typeof SPECS_SEARCH_ROUTES & typeof SPECS_SEARCH_EVERYWHERE_ROUTES

const DAY_MS = 86_400_000

/** The kill switches of each route: a place that is switched off is not named either. */
const GATES = routeGates()

/** Searches a minute per person (a session). */
export const SEARCHES_PER_PERSON: RateLimitRule = { key: 'user', limit: SPECS_SEARCH_LIMITS.perPersonPerMinute, windowSeconds: 60 }
/** Searches a minute per API token or OAuth grant (an MCP client or another program). */
export const SEARCHES_PER_TOKEN: RateLimitRule = { key: 'token', limit: SPECS_SEARCH_LIMITS.perTokenPerMinute, windowSeconds: 60 }
/** The same of the page with the tabs: a tab that is opened is a search of its own. */
export const EVERYWHERE_PER_PERSON: RateLimitRule = { key: 'user', limit: SEARCH_EVERYWHERE_LIMITS.perPersonPerMinute, windowSeconds: 60 }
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

/**
 * What a person's search looks through, on the page and in the agent's `search_specs`: a place that is switched off is not in it. The pages
 * of Feedback and of the things found by name take no token of the REST API, so those searches have neither (`isPerson` false).
 */
export function reachOf(deps: Pick<AppDeps, 'flags'>, caller: { orgId: string; userId: string | null }, of: { isPerson?: boolean; knowledge: EverywhereReach['knowledge'] }): EverywhereReach {
  const { isPerson = true, knowledge } = of
  const who = { orgId: caller.orgId, ...(caller.userId ? { userId: caller.userId } : {}) }
  const isOff = (route: RouteId) => deps.flags.firstDisabled(GATES.get(route) ?? [], who) !== null
  return {
    without: hiddenSearchTypes((flag) => deps.flags.isEnabled(flag, who)),
    withoutNamed: isPerson ? thingsOff(isOff) : null,
    feedback: isPerson && !isOff('specs.feedback.list'),
    knowledge: isOff('specs.knowledge.search') ? null : knowledge,
    languages: deps.flags.isEnabled('specs.search_languages', { orgId: caller.orgId }),
  }
}

/** One search of whoever asks: of the token, or of the person with `perPerson`. */
async function countSearchOf(deps: AppDeps, ctx: RequestContext, perPerson: RateLimitRule): Promise<void> {
  const p = ctx.principal
  if (p.kind === 'api_token') return countSearch(deps, SEARCHES_PER_TOKEN, `token:${p.tokenId}`)
  if (p.kind === 'oauth') return countSearch(deps, SEARCHES_PER_TOKEN, `oauth:${p.grantId}`)
  return countSearch(deps, perPerson, `user:${searchViewerOf(ctx).userId}`)
}

/** What a search that did not work is answered with. */
function searchFailed(deps: AppDeps, ctx: RequestContext, err: unknown, orgId: string, q: string): unknown {
  if (err instanceof SpecsSearchNotFound) return new ApiError('not_found')
  if (!isSearchTimeout(err)) return err
  deps.metrics.specsSearchTimeouts.inc({ route: 'rest' })
  ctx.log.warn('Specs search took too long', { event: 'specs.search.timeout', org_id: orgId, filters: specsSearchFilterKeys(parseSpecsSearchQuery(q).filters), route: ctx.route.id })
  return searchTimedOut()
}

export function searchHandlers(deps: AppDeps): Handlers<R> {
  const retriever = knowledgeRetrieverOf(deps, 'rest')
  return {
    'specs.search.query': {
      authz: { action: 'specs.search', orgFrom: 'params.orgId' },
      rateLimit: SEARCH_FLOOD,
      audit: null,
      async handle(ctx, { params, query }) {
        const p = ctx.principal
        await countSearchOf(deps, ctx, SEARCHES_PER_PERSON)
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
          throw searchFailed(deps, ctx, err, params.orgId, query.q)
        }
      },
    },

    'specs.search.everywhere': {
      authz: { action: 'specs.search', orgFrom: 'params.orgId' },
      rateLimit: SEARCH_FLOOD,
      audit: null,
      async handle(ctx, { params, query }) {
        const p = ctx.principal
        await countSearchOf(deps, ctx, EVERYWHERE_PER_PERSON)
        if (query.projectId) traceProject(ctx, query.projectId)
        const caller = { orgId: params.orgId, userId: memberIdOf(p) }
        const reader = !('scopes' in p) || p.scopes.includes('knowledge:read') ? knowledgeCallerOf(p) : null
        const { tx } = orgScope(ctx)
        try {
          const answer = await searchEverywhere(
            tx,
            searchViewerOf(ctx),
            {
              q: query.q,
              ...(query.projectId ? { projectId: query.projectId } : {}),
              ...(query.place ? { placeId: query.place } : {}),
              tab: query.tab ?? null,
              since: query.since === undefined ? null : new Date(deps.now() - query.since * DAY_MS),
              cursor: query.cursor ? decodeSpecsSearchCursor(query.cursor) : null,
              limit: query.tab ? query.limit : Math.min(query.limit, SEARCH_EVERYWHERE_LIMITS.all),
              partly: query.partly === 'true',
              around: true,
            },
            reachOf(deps, caller, { isPerson: p.kind === 'user', knowledge: reader ? { viewerId: reader, retriever } : null }),
          )
          if (caller.userId) await sayTodayOfHits(tx, caller.userId, answer.items.flatMap((i) => (i.kind === 'passage' ? [i.hit] : [])))
          if (answer.total === 0 && !query.cursor) deps.metrics.specsSearchResultsEmpty.inc({ route: 'rest' })
          if (answer.missing.length > 0) ctx.log.warn('A part of the search gave no answer', { event: 'specs.search.part_missing', org_id: params.orgId, tabs: answer.missing, route: ctx.route.id })
          const { skipped: _, kept: __, ...page } = answer
          return page
        } catch (err) {
          throw searchFailed(deps, ctx, err, params.orgId, query.q)
        }
      },
    },

    'specs.search.code': {
      // the Git host and the runner are asked: the decision has its own transaction, and the rows their own
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: EVERYWHERE_PER_PERSON,
      audit: null,
      async handle(ctx, { params, query }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return searchCodeOf(deps, { orgId: params.orgId, projectId: params.projectId, userId: actorOf(ctx).userId!, q: query.q })
      },
    },
  }
}
