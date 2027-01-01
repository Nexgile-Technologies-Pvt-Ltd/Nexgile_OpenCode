/**
 * The routes for the ways of an organisation, the way of a project and the values of its steps (BLD-9, `STUDIO_WAY_ROUTES`; docs/agents/ways.md), behind the switch
 * `studio.gaps.lib`. Whoever sees the project sees its way. Whoever manages the organisation's projects says what the ways are and which one a project goes.
 */
import type { STUDIO_WAY_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { allowsInProject } from '../../authz/studio-project.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { BranchActor } from '../branches/service.ts'
import { actorOf, standingIn } from '../projects/routes.ts'
import { releaseEnvOf } from '../releases/routes.ts'
import { changeWay, chooseProjectWay, makeWay, removeWay, viewProjectWay, viewWays } from './service.ts'
import { addValue, lookForSettings, putValue, removeValue, viewValues } from './values.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Each one reads a whole package. */
const LOOKS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const MANAGE = { action: 'studio.git.manage', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.way.* or studio.step_value.* audit row in the transaction of the change (none when nothing changed)' } as const
const VERSION = { none: 'the version of the branch that it saves writes studio.version.saved' } as const

const by = (ctx: RequestContext): BranchActor => ({ ...actorOf(ctx), ...standingIn(ctx) })

export function studioWayHandlers(deps: AppDeps): Handlers<typeof STUDIO_WAY_ROUTES> {
  const env = releaseEnvOf(deps)
  const mayChange = (ctx: RequestContext): boolean => memberAllows(orgScope(ctx).standing, 'studio.git.manage')
  return {
    'studio.ways.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => viewWays(env, orgScope(ctx).tx, mayChange(ctx)) },
    'studio.ways.create': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => makeWay(env, orgScope(ctx).tx, actorOf(ctx), body) },
    'studio.ways.change': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, query, body }) => changeWay(env, orgScope(ctx).tx, actorOf(ctx), params.wayId, query.version, body) },
    'studio.ways.delete': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: async (ctx, { params, query }) => { await removeWay(env, orgScope(ctx).tx, actorOf(ctx), params.wayId, query.version) } },
    'studio.ways.get': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => viewProjectWay(env, orgScope(ctx).tx, params.projectId, { choose: allowsInProject(by(ctx), 'studio.git.manage'), change: mayChange(ctx) }) },
    'studio.ways.choose': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => chooseProjectWay(env, orgScope(ctx).tx, by(ctx), params.projectId, body) },
    'studio.ways.values': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params }) => viewValues(orgScope(ctx).tx, by(ctx), params.projectId) },
    'studio.ways.settings': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params, query }) => lookForSettings(orgScope(ctx).tx, params.projectId, query.search) },
    'studio.ways.addValue': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => addValue(env, orgScope(ctx).tx, by(ctx), params.projectId, body) },
    'studio.ways.putValue': { authz: EDIT, rateLimit: CHANGES, audit: VERSION, handle: (ctx, { params, body }) => putValue(env, orgScope(ctx).tx, by(ctx), params.projectId, params.valueId, body) },
    'studio.ways.removeValue': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: async (ctx, { params }) => { await removeValue(env, orgScope(ctx).tx, by(ctx), params.projectId, params.valueId) } },
  }
}
