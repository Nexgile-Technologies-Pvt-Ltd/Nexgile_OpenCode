/**
 * The routes with which Studio asks a test database (DAT-4, `STUDIO_TABLES_ROUTES`; docs/agents/questions.md), behind the switch
 * `studio.gaps.dat`. Every member sees what can be asked and what came back. Whoever may change packages asks and stops.
 */
import type { STUDIO_TABLES_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { studioEnv } from '../env.ts'
import { actorOf } from '../projects/routes.ts'
import { askedIn } from './asked.ts'
import { askTables, stopTables, tablesPlaces, tablesWork, type TablesEnv } from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Each one works in the database of a customer, and some cost money for a model. */
const ASKS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const STOPS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.runtime.ordered or order_stopped row in the transaction (none when nothing changed)' } as const

export function studioTablesHandlers(deps: AppDeps): Handlers<typeof STUDIO_TABLES_ROUTES> {
  const env: TablesEnv = {
    ...studioEnv(deps),
    encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
  }
  return {
    'studio.tables.asked': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => askedIn(orgScope(ctx).tx, params.projectId) },
    'studio.tables.places': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => tablesPlaces(env, orgScope(ctx).tx, actorOf(ctx).userId, params.projectId) },
    'studio.tables.ask': { authz: EDIT, rateLimit: ASKS, audit: OWN_ROWS, handle: (ctx, { params, body }) => askTables(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body) },
    'studio.tables.work': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => tablesWork(env, orgScope(ctx).tx, params.projectId, params.workId) },
    'studio.tables.stop': { authz: EDIT, rateLimit: STOPS, audit: OWN_ROWS, handle: (ctx, { params }) => stopTables(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.workId) },
  }
}
