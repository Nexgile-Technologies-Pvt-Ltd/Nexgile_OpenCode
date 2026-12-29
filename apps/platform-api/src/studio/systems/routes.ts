/**
 * The routes with which Studio asks for the fields that a company has in its systems (CNX-8, `STUDIO_SYSTEMS_ROUTES`; docs/agents/connect-studio.md),
 * behind the switch `studio.gaps.cnx`. Every member sees what can be asked and what came back. Whoever may change packages asks and stops.
 */
import type { STUDIO_SYSTEMS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { studioEnv } from '../env.ts'
import { actorOf } from '../projects/routes.ts'
import { askSystem, stopSystem, systemsPlaces, systemsWork, type SystemsEnv } from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const STOPS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each one asks a system of a customer, which counts its calls. */
const ASKS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.runtime.ordered or order_stopped row in the transaction (none when nothing changed)' } as const

export function studioSystemsHandlers(deps: AppDeps): Handlers<typeof STUDIO_SYSTEMS_ROUTES> {
  const env: SystemsEnv = {
    ...studioEnv(deps),
    encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
  }
  return {
    'studio.systems.places': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => systemsPlaces(env, orgScope(ctx).tx, params.projectId) },
    'studio.systems.ask': { authz: EDIT, rateLimit: ASKS, audit: OWN_ROWS, handle: (ctx, { params, body }) => askSystem(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body) },
    'studio.systems.work': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => systemsWork(env, orgScope(ctx).tx, params.projectId, params.workId) },
    'studio.systems.stop': { authz: EDIT, rateLimit: STOPS, audit: OWN_ROWS, handle: (ctx, { params }) => stopSystem(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.workId) },
  }
}
