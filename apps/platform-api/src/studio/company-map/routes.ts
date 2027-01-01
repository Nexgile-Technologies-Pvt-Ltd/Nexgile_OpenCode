/**
 * The routes between the company map and a project of Studio (CMP-5, `STUDIO_COMPANY_MAP_ROUTES`; docs/agents/from-company-map.md), behind the switches `studio.enabled` and `cloud.company_map`.
 *
 * Each of them asks two things: what somebody may do in the project, and what they may see of the map. Taking is work on the project. Giving is writing in the map, and asks for no right on the
 * project but to see it: nothing changes there.
 */
import type { STUDIO_COMPANY_MAP_ROUTES } from '@nexgile/platform-client'
import type { Action } from '../../authz/actions.ts'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { deciderOf } from '../../company-map/routes.ts'
import type { Decider, MapEnv } from '../../company-map/service.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { studioEnv } from '../env.ts'
import { actorOf } from '../projects/routes.ts'
import { entriesForProject, mapOfProject, projectsOfMap } from './copies.ts'
import { givenOf, giveToMap } from './give.ts'
import { effectOf, takeFromMap } from './take.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Each one reads a whole package and the map. */
const EFFECTS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const NO_ROW = { none: 'changes nothing: it says what would become of a project, or of the map' } as const
const OWN_ROWS = { none: 'writes its own row in the transaction of the change (none when nothing changed)' } as const

/** The person in front of the page, who needs this right as well as the one of the route. */
function personWho(ctx: RequestContext, may: Extract<Action, `company_map.${string}`>): Decider {
  if (!memberAllows(ctx.org!.standing, may)) throw new ApiError('forbidden')
  return deciderOf(ctx)
}

export function studioCompanyMapHandlers(deps: AppDeps): Handlers<typeof STUDIO_COMPANY_MAP_ROUTES> {
  const env = studioEnv(deps)
  const mapEnv: MapEnv = { audit: deps.auditSink, now: deps.now }
  const reader = (ctx: RequestContext) => personWho(ctx, 'company_map.read').viewer
  return {
    'studio.companyMap.ofProject': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => mapOfProject(orgScope(ctx).tx, reader(ctx), params.projectId, env.now()) },
    'studio.companyMap.entries': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => entriesForProject(orgScope(ctx).tx, reader(ctx), params.projectId, query, env.now()) },
    'studio.companyMap.effect': { authz: VIEW, rateLimit: EFFECTS, audit: NO_ROW, handle: (ctx, { params, body }) => effectOf(orgScope(ctx).tx, reader(ctx), params.projectId, body, env.now()) },
    'studio.companyMap.take': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      handle(ctx, { params, body }) {
        const viewer = reader(ctx)
        return takeFromMap(env, orgScope(ctx).tx, { ...actorOf(ctx), userId: viewer.userId }, viewer, params.projectId, body)
      },
    },
    'studio.companyMap.given': { authz: VIEW, rateLimit: EFFECTS, audit: NO_ROW, handle: (ctx, { params, body }) => givenOf(orgScope(ctx).tx, personWho(ctx, 'company_map.write').viewer, params.projectId, body, env.now()) },
    'studio.companyMap.give': { authz: VIEW, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => giveToMap(mapEnv, orgScope(ctx).tx, personWho(ctx, 'company_map.write'), params.projectId, body) },
    'studio.companyMap.projects': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => projectsOfMap(orgScope(ctx).tx, reader(ctx), env.now()) },
  }
}
