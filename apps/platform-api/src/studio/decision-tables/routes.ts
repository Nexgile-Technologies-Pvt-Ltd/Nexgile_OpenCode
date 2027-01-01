/**
 * The routes of the library of decision tables (FLW-4, `STUDIO_DECISION_TABLE_ROUTES`; docs/agents/decision-tables.md), behind the switch
 * `studio.gaps.flw`. Every member reads them. Whoever may change packages writes versions and takes tables into projects, and whoever may
 * approve rules approves a version.
 */
import type { STUDIO_DECISION_TABLE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { studioEnv } from '../env.ts'
import { actorOf } from '../projects/routes.ts'
import { changeTable, createTable, decide, deleteTable, getTable, getVersion, listTables, writeTable, type Caller } from './library.ts'
import { effectOf, tablesOfProject, takeTable } from './project.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Each one checks a whole package twice. */
const EFFECTS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const APPROVE = { action: 'studio.entry.approve', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

const callerOf = (ctx: RequestContext): Caller => {
  const who = ctx.org!.standing
  return { ...who, ...actorOf(ctx), approves: memberAllows(who, 'studio.entry.approve'), writes: memberAllows(who, 'studio.package.edit') }
}

export function studioDecisionTableHandlers(deps: AppDeps): Handlers<typeof STUDIO_DECISION_TABLE_ROUTES> {
  const env = { ...studioEnv(deps), notifier: deps.notifier }
  return {
    'studio.decisionTables.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => listTables(orgScope(ctx).tx) },
    'studio.decisionTables.create': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => createTable(env, orgScope(ctx).tx, callerOf(ctx), body) },
    'studio.decisionTables.get': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => getTable(orgScope(ctx).tx, callerOf(ctx), params.tableId) },
    'studio.decisionTables.change': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => changeTable(env, orgScope(ctx).tx, callerOf(ctx), params.tableId, body) },
    'studio.decisionTables.delete': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await deleteTable(env, orgScope(ctx).tx, callerOf(ctx), params.tableId)
        return undefined
      },
    },
    'studio.decisionTables.write': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => writeTable(env, orgScope(ctx).tx, callerOf(ctx), params.tableId, body) },
    'studio.decisionTables.version': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => getVersion(orgScope(ctx).tx, callerOf(ctx), params.tableId, params.version) },
    'studio.decisionTables.decide': { authz: APPROVE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => decide(env, orgScope(ctx).tx, callerOf(ctx), params.tableId, params.version, body) },
    'studio.decisionTables.ofProject': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => tablesOfProject(orgScope(ctx).tx, params.projectId) },
    'studio.decisionTables.effect': { authz: VIEW, rateLimit: EFFECTS, audit: null, handle: (ctx, { params }) => effectOf(orgScope(ctx).tx, params.projectId, params.tableId) },
    'studio.decisionTables.take': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => takeTable(env, orgScope(ctx).tx, callerOf(ctx), params.projectId, body) },
  }
}
