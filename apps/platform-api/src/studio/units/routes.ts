/**
 * The routes of the units of an organisation (ORG-3, `STUDIO_UNIT_ROUTES`; docs/agents/units.md). Everybody sees the units in which they have a
 * place, those above and those below. Who may change what is asked in service.ts and people.ts, for the unit that the request names.
 */
import type { STUDIO_UNIT_ROUTES, STUDIO_UNIT_RULE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { studioEnv } from '../env.ts'
import { actorOf } from '../projects/routes.ts'
import { addPerson, changePerson, find, removePerson, viewPeople } from './people.ts'
import { viewRules, writeRules } from './rules.ts'
import { close, createUnit, listAll, lookAtClose, lookAtMove, move, place, rename, sight, viewUnit, type UnitsActor, type UnitsEnv } from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const MANAGE = { action: 'studio.unit.manage', orgFrom: 'params.orgId' } as const
const SHARE = { action: 'studio.project.share', orgFrom: 'params.orgId' } as const
const RUNTIMES = { action: 'studio.runtime.manage', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const STORE = { action: 'studio.store.approve', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

const by = (ctx: RequestContext): UnitsActor => {
  const { role, studioApprover } = orgScope(ctx)
  return { ...actorOf(ctx), role, studioApprover }
}

export function studioUnitHandlers(deps: AppDeps): Handlers<typeof STUDIO_UNIT_ROUTES & typeof STUDIO_UNIT_RULE_ROUTES> {
  const env: UnitsEnv = { ...studioEnv(deps), notifier: deps.notifier }
  return {
    'studio.units.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => listAll(orgScope(ctx).tx, by(ctx)) },
    'studio.units.create': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => createUnit(env, orgScope(ctx).tx, by(ctx), body) },
    'studio.units.sight': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { query }) => sight(orgScope(ctx).tx, by(ctx), query) },
    'studio.units.get': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => viewUnit(env, orgScope(ctx).tx, by(ctx), params.unitId) },
    'studio.units.rename': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => rename(env, orgScope(ctx).tx, by(ctx), params.unitId, body) },
    'studio.units.lookAtMove': { authz: MANAGE, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => lookAtMove(orgScope(ctx).tx, by(ctx), params.unitId, query.to) },
    'studio.units.move': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => move(env, orgScope(ctx).tx, by(ctx), params.unitId, body) },
    'studio.units.lookAtClose': { authz: MANAGE, rateLimit: READS, audit: null, handle: (ctx, { params }) => lookAtClose(env, orgScope(ctx).tx, by(ctx), params.unitId) },
    'studio.units.close': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params, body }) {
        await close(env, orgScope(ctx).tx, by(ctx), params.unitId, body)
        return undefined
      },
    },
    'studio.units.people': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => viewPeople(orgScope(ctx).tx, by(ctx), params.unitId, query) },
    'studio.units.find': { authz: MANAGE, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => find(orgScope(ctx).tx, by(ctx), params.unitId, query.q) },
    'studio.units.addPerson': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => addPerson(env, orgScope(ctx).tx, by(ctx), params.unitId, body) },
    'studio.units.changePerson': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => changePerson(env, orgScope(ctx).tx, by(ctx), params.unitId, params.entryId, body) },
    'studio.units.removePerson': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params, body }) {
        await removePerson(env, orgScope(ctx).tx, by(ctx), params.unitId, params.entryId, body?.reason)
        return undefined
      },
    },
    'studio.units.rules': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => viewRules(env, orgScope(ctx).tx, by(ctx), params.place) },
    'studio.units.setRules': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => writeRules(env, orgScope(ctx).tx, by(ctx), params.place, body) },
    'studio.units.placeProject': { authz: SHARE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => place(env, orgScope(ctx).tx, by(ctx), 'project', params.projectId, body) },
    'studio.units.placeRuntime': { authz: RUNTIMES, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => place(env, orgScope(ctx).tx, by(ctx), 'runtime', params.runtimeId, body) },
    'studio.units.placeText': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => place(env, orgScope(ctx).tx, by(ctx), 'text', params.textId, body) },
    'studio.units.placeEntry': { authz: STORE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => place(env, orgScope(ctx).tx, by(ctx), 'store', params.entryId, body) },
  }
}
