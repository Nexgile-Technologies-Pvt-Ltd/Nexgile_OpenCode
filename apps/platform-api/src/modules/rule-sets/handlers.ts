/**
 * The routes of the named sets of rules (CTL-6; schemas: `@nexgile/platform-client` schemas/rule-sets.ts and internal/rules.ts; rules: service.ts), behind
 * `cloud.rule_sets`.
 *
 * GET    /api/v1/orgs/:orgId/rule-sets                            ruleSets.list         rules.manage
 * POST   /api/v1/orgs/:orgId/rule-sets                            ruleSets.create       rules.manage
 * PATCH  /api/v1/orgs/:orgId/rule-sets/:setId                     ruleSets.update       rules.manage
 * DELETE /api/v1/orgs/:orgId/rule-sets/:setId                     ruleSets.delete       rules.manage
 * GET    /api/v1/orgs/:orgId/rule-sets/:setId/places              ruleSets.places       rules.manage
 * POST   /api/v1/orgs/:orgId/rule-sets/:setId/places              ruleSets.give         rules.manage
 * DELETE /api/v1/orgs/:orgId/rule-sets/:setId/places/:placeId     ruleSets.take         rules.manage
 * GET    /api/v1/orgs/:orgId/rule-places                          ruleSets.candidates   rules.manage
 * GET    /api/v1/orgs/:orgId/rules-here                           ruleSets.here         org.read for oneself in one's own workspaces; else rules.manage
 * GET    /internal/v1/runner/rules                                runner.rules          a runner's session token
 * POST   /internal/v1/runner/rules/held                           runner.rulesHeld      a runner's session token
 */
import { memberAllows, RIGHTS, RULE_SET_LIMITS, type RightId, type ROUTES } from '@nexgile/platform-client'
import { AuthzRefusal, orgScope, scopesOf } from '../../authz/authorize.ts'
import { scopesCover } from '../../authz/scopes.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../identity/store.ts'
import { runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import { BUDGETS_FLAG } from '../usage/budgets.ts'
import { organizationRules, rulesHere } from './here.ts'
import { olderWorkspaces, runnersGetRules } from './older.ts'
import { answerFor, noteHeld } from './runner.ts'
import { createSet, deleteSet, giveSet, takeSet, updateSet, type RuleActor, type RuleSetsEnv } from './service.ts'
import { findPlaces, getSet, listPlaces, listSets } from './store.ts'

type Routes = typeof ROUTES
type Ids =
  | 'ruleSets.list' | 'ruleSets.create' | 'ruleSets.update' | 'ruleSets.delete' | 'ruleSets.places' | 'ruleSets.give' | 'ruleSets.take' | 'ruleSets.candidates' | 'ruleSets.here'
  | 'runner.rules' | 'runner.rulesHeld'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const OWN_AUDIT = { none: 'the handler writes rule_set.created, rule_set.changed, rule_set.deleted, rule_set.given or rule_set.taken in the transaction of the change' }
const MANAGE = { action: 'rules.manage', orgFrom: 'params.orgId' } as const

const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')

export function ruleActorOf(ctx: RequestContext): RuleActor {
  const p = ctx.principal
  if (p.kind !== 'user' && p.kind !== 'api_token') throw new ApiError('unauthenticated')
  const isService = p.kind === 'api_token' && p.tokenKind === 'service'
  return {
    userId: p.userId,
    personId: isService ? null : p.userId,
    requestId: ctx.requestId,
    ip: ctx.clientIp,
    userAgent: cut(ctx.headers.get('user-agent'), 512),
    ...(p.kind === 'api_token' && { tokenId: p.tokenId }),
  }
}

/** Whether whoever asks has this right besides the one of the route: by their role, and a token by its scopes too. */
const mayToo = (ctx: RequestContext) => {
  const [{ standing }, scopes] = [orgScope(ctx), scopesOf(ctx.principal)]
  return (right: RightId): boolean => RIGHTS[right].actions.every((action) => memberAllows(standing, action) && (scopes === null || scopesCover(scopes, action)))
}

export function ruleSetHandlers(deps: AppDeps): Pick<{ [K in keyof Routes]: HandlerDef<Routes[K]> }, Ids> {
  const env: RuleSetsEnv = { audit: deps.auditSink, now: deps.now }
  return {
    'ruleSets.list': {
      authz: MANAGE,
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        const items = await listSets(tx)
        return { items, organization: await organizationRules(tx, { quotas: deps.usage.quotas, config: deps.config }), limit: RULE_SET_LIMITS.sets, older: items.length > 0 ? await olderWorkspaces(tx, new Date(deps.now())) : { count: 0, first: [] } }
      },
    },
    'ruleSets.create': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { body }) {
        noStore(ctx)
        return createSet(env, orgScope(ctx).tx, ruleActorOf(ctx), body)
      },
    },
    'ruleSets.update': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { params, body }) {
        noStore(ctx)
        return updateSet(env, orgScope(ctx).tx, ruleActorOf(ctx), params.setId, body)
      },
    },
    'ruleSets.delete': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      async handle(ctx, { params, query }) {
        await deleteSet(env, orgScope(ctx).tx, ruleActorOf(ctx), params.setId, { expectedVersion: query.expectedVersion, evenInUse: query.evenInUse === 'true' })
        return undefined
      },
    },
    'ruleSets.places': {
      authz: MANAGE,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        noStore(ctx)
        await mustBeThere(ctx, params.setId)
        return listPlaces(orgScope(ctx).tx, params.setId, query)
      },
    },
    'ruleSets.give': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      async handle(ctx, { params, body }) {
        noStore(ctx)
        return { given: await giveSet(env, orgScope(ctx).tx, ruleActorOf(ctx), params.setId, body.to, mayToo(ctx)) }
      },
    },
    'ruleSets.take': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      async handle(ctx, { params }) {
        await takeSet(env, orgScope(ctx).tx, ruleActorOf(ctx), params.setId, params.placeId)
        return undefined
      },
    },
    'ruleSets.candidates': {
      authz: MANAGE,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        noStore(ctx)
        if (query.setId !== undefined) await mustBeThere(ctx, query.setId)
        return findPlaces(orgScope(ctx).tx, query.setId ?? null, query.kind, query.q)
      },
    },
    'ruleSets.here': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      handle(ctx, { query }) {
        noStore(ctx)
        const scope = orgScope(ctx)
        if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
        const manages = memberAllows(scope.standing, 'rules.manage')
        if (!manages && query.userId !== undefined && query.userId !== ctx.principal.userId) throw new AuthzRefusal('rules.manage', 'rule_set', 'forbidden')
        return rulesHere(scope.tx, { ...query, userId: query.userId ?? (manages ? undefined : ctx.principal.userId) }, { quotas: deps.usage.quotas, config: deps.config, now: deps.now(), onlyOwn: !manages, budgetsOn: deps.flags.isEnabled(BUDGETS_FLAG, { orgId: scope.orgId }) })
      },
    },
    'runner.rules': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 900, windowSeconds: 3600 },
      audit: null,
      async handle(ctx) {
        const { orgId, homeWorkspaceId, workspaceId } = runnerPrincipal(ctx)
        noStore(ctx)
        // the switch is off: the runner takes what it holds away, as the heartbeat says to it
        if (!runnersGetRules(orgId)) throw new ApiError('not_found')
        return { answer: await answerFor(deps, { orgId, workspaceId, homeWorkspaceId }) }
      },
    },
    'runner.rulesHeld': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 900, windowSeconds: 3600 },
      audit: { none: 'which rules a workspace holds changes nothing for anybody; each change of a set is audited' },
      async handle(ctx, { body }) {
        const { orgId, workspaceId } = runnerPrincipal(ctx)
        await deps.db.withOrg(orgId, (tx) => noteHeld(tx, workspaceId, body, new Date(deps.now()), ctx.log), { name: 'rule_sets.held' })
        return undefined
      },
    },
  }
}

async function mustBeThere(ctx: RequestContext, setId: string): Promise<void> {
  if (!(await getSet(orgScope(ctx).tx, setId))) throw new ApiError('not_found', 'There is no such set of rules.')
}
