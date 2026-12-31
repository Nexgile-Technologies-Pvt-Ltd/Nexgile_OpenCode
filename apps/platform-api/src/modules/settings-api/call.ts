/**
 * How the settings API does its work (CLI-10): it calls the route of the page in this process, with everything that the binder does for a request from
 * outside (http/bind-routes.ts): the switch of the route, the right of whoever asks and the scope of their token, the check of what is sent, the limit of
 * how often, and the check of the answer. The rules of a setting and its audit row are the page's own, because it is the page's own code that runs.
 *
 * What it does besides: a token may call a route that is made for people only (http/acting.ts), when the settings API names the route for a kind.
 */
import { asReader, type OrgTx } from '@nexgile/db'
import { ROUTES, SETTINGS_PROTECTED_SCOPE, type AnyRouteDef, type RouteId, type RouteResponse, type Routes } from '@nexgile/platform-client'
import type { z } from 'zod'
import { AuthzRefusal, bindAuthorizer, deniedError, isServiceToken, memberIdOf, scopesOf, type AuthzTarget, type Denied, type OrgScope } from '../../authz/authorize.ts'
import type { Action } from '../../authz/actions.ts'
import { routeGates, tokenRouteGates } from '../../flags/registry.ts'
import { actingFor } from '../../http/acting.ts'
import { checkFlags, insufficientScope, isOrgAuthz, issuesToDetails, rulesOf, WithStatus, type HandlerDef, type RouteInput } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { countRequest, type RateLimitRule } from '../../http/middleware/rate-limit.ts'

type In<R, K extends 'params' | 'query' | 'body'> = R extends Record<K, infer S extends z.ZodType> ? z.input<S> : undefined
/** What a page would send: without the organisation, which is the one of the request. */
export type Sent<Id extends RouteId> = { [K in 'params' | 'query' | 'body']?: K extends 'params' ? Omit<NonNullable<In<Routes[Id], K>>, 'orgId'> : In<Routes[Id], K> }

export interface Asking {
  ctx: RequestContext
  /** The transaction that a change shares with what was read before it. Absent: each route opens its own. */
  tx?: OrgTx
  /** Nothing stays of it (`POST …/config/check`): it is not counted for the limit of the page. */
  isTry?: boolean
  /** Only what was sent is looked at, by the kind and by the form of the first route that it calls; then `NotAsked` is thrown. */
  isDry?: true
  /** The routes that this change was counted for: a group that gets 200 people is one change, not 200. */
  counted: Set<RouteId>
}

/** The place at which a dry change would ask the page, or somebody else's service. */
export class NotAsked extends Error {}

const allGates = { every: routeGates(), tokens: tokenRouteGates() }
/** The switches that a route stands behind for this caller. */
export const gatesOf = (id: RouteId, ctx: RequestContext) => [...(allGates.every.get(id) ?? []), ...(ctx.principal.kind === 'api_token' ? (allGates.tokens.get(id) ?? []) : [])]

interface PageRoute {
  id: RouteId
  handler: HandlerDef
  rules: RateLimitRule[]
}

export class PageRoutes {
  private readonly known = new Map<RouteId, PageRoute>()

  constructor(
    private readonly deps: AppDeps,
    private readonly handlers: Record<string, HandlerDef<any> | undefined>,
  ) {}

  /** A route that a kind names; the service does not start with one that cannot be called from here. */
  use(id: RouteId): PageRoute {
    const there = this.known.get(id)
    if (there) return there
    const [route, handler] = [ROUTES[id], this.handlers[id]]
    if (!handler) throw new Error(`the settings API names the route ${id}, which has no handler`)
    if (route.scope !== 'org' || !isOrgAuthz(handler.authz) || route.path.includes('/studio/projects/')) throw new Error(`the settings API names the route ${id}, which is not one of an organisation`)
    // what Studio waits for around a transaction is a place to read a whole package, and a group of people is none
    if (typeof handler.audit === 'string' || (handler.aroundTransaction && !id.startsWith('studio.groups.'))) throw new Error(`the settings API names the route ${id}, for which the binder does something that is not done here`)
    const page = { id, handler: handler as HandlerDef, rules: rulesOf(id, handler.rateLimit) }
    this.known.set(id, page)
    return page
  }

  /** Whether the route works in the transaction of the request, so that a change can be one with what was read, and can be tried and taken back. */
  sharesTransaction(id: RouteId): boolean {
    const { authz } = this.use(id).handler
    return isOrgAuthz(authz) && authz.transaction !== 'authz-only'
  }

  private readonly actionOf = (page: PageRoute, input: RouteInput, ctx: RequestContext): Action => {
    const { authz } = page.handler
    if (!isOrgAuthz(authz)) throw new Error('not a route of an organisation')
    return typeof authz.action === 'function' ? authz.action(input, ctx) : authz.action
  }

  /** What the action is about, as the binder has it: a project, a file. */
  private readonly targetOf = (page: PageRoute, input: RouteInput, orgId: string): AuthzTarget => {
    const { authz } = page.handler
    const resource = isOrgAuthz(authz) ? authz.resource?.(input) : undefined
    return resource ? { orgId, resource } : { orgId }
  }

  private refused(id: RouteId, action: Action, decision: Denied, ctx: RequestContext): ApiError {
    if (decision.reason === 'scope') return insufficientScope(ctx.route.scopes ?? [])
    if (decision.reason === 'sso_required') this.deps.sso.metrics.enforcementRefusals.inc()
    if (decision.status === 404 || decision.reason === 'suspended' || decision.reason === 'address_refused' || decision.reason === 'sso_required') return deniedError(decision)
    const { message, details } = deniedError(decision)
    // the binder of the outer route writes `authz.denied` for it, with the right that was missing
    return new AuthzRefusal(action, decision.reason, 'forbidden', { message, details: { ...(details as object | undefined), right: action, of: id } })
  }

  /** Throws what the page would answer to somebody who may not call this route; nothing is done. */
  async mayCall(id: RouteId, asking: Pick<Asking, 'ctx'> & { tx: OrgTx }, params: Record<string, string>): Promise<void> {
    const page = this.use(id)
    const { ctx, tx } = asking
    checkFlags(gatesOf(id, ctx), this.deps, ctx, tx.orgId)
    // about one project of several: the route itself asks, as soon as it is known which one
    if (isOrgAuthz(page.handler.authz) && page.handler.authz.resource) return
    const action = this.actionOf(page, { params: { orgId: tx.orgId, ...params }, query: {}, body: {}, rawBody: undefined, bodyStream: undefined, file: undefined } as unknown as RouteInput, ctx)
    const decision = await this.deps.authorizer.check(tx, ctx.principal, action, { orgId: tx.orgId })
    if (!decision.allow) throw this.refused(id, action, decision, ctx)
  }

  async call<Id extends RouteId>(id: Id, sent: Sent<Id>, asking: Asking): Promise<RouteResponse<Routes[Id]>> {
    const { deps } = this
    const page = this.use(id)
    const route: AnyRouteDef = ROUTES[id]
    const outer = asking.ctx
    const orgId = outer.org!.orgId
    const input = {
      params: checked(route.params, { orgId, ...(sent.params as object | undefined) }, 'params'),
      query: checked(route.query, sent.query ?? {}, 'query'),
      body: checked(route.body, sent.body, 'body.value'),
    } as unknown as RouteInput
    if (asking.isDry) throw new NotAsked()
    const ctx: RequestContext = { ...outer, route, audit: {}, org: undefined, responseHeaders: new Headers(), log: outer.log.child({ page_route: id }) }
    bindAuthorizer(ctx, deps.authorizer)
    if (route.method !== 'GET' && !asking.isTry && !asking.counted.has(id)) {
      asking.counted.add(id)
      await countRequest(route, page.rules, { store: deps.rateLimitStore, refusals: deps.metrics.rateLimitRefusals, principal: ctx.principal, clientIp: ctx.clientIp, log: ctx.log })
    }
    const action = this.actionOf(page, input, ctx)
    const target = this.targetOf(page, input, orgId)
    const reader = isServiceToken(ctx.principal) ? null : memberIdOf(ctx.principal)
    const handle = (scope: OrgScope) => {
      ctx.org = scope
      const run = async () => (reader ? asReader({ userId: reader, areas: false }, () => page.handler.handle(ctx, input)) : page.handler.handle(ctx, input))
      return ctx.principal.kind === 'api_token' ? actingFor(ctx, { token: ctx.principal, isProtected: scopesOf(ctx.principal)?.includes(SETTINGS_PROTECTED_SCOPE) === true }, run) : run()
    }

    let out: unknown
    if (asking.tx && this.sharesTransaction(id)) {
      checkFlags(gatesOf(id, ctx), deps, ctx, orgId)
      const decision = await deps.authorizer.check(asking.tx, ctx.principal, action, target)
      if (!decision.allow) throw this.refused(id, action, decision, outer)
      out = await handle({ orgId, standing: decision.standing, tx: asking.tx })
    } else {
      const shares = this.sharesTransaction(id)
      const decided = await deps.authorizer.inOrg(
        ctx.principal,
        action,
        target,
        async (scope) => {
          checkFlags(gatesOf(id, ctx), deps, ctx, orgId)
          return shares ? { out: await handle(scope) } : { scope: { orgId, standing: scope.standing } }
        },
        { name: `settings.${id}` },
      )
      if (!decided.allowed) throw this.refused(id, action, decided.decision, outer)
      out = 'scope' in decided.value ? await handle(decided.value.scope!) : decided.value.out
    }
    const answer = out instanceof WithStatus ? out.body : out
    const parsed = (route.response as z.ZodType | undefined)?.safeParse(answer)
    if (!parsed?.success) throw new ApiError('internal', undefined, { cause: new Error(`the answer of ${id} does not match its schema: ${parsed?.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.code}`).join('; ')}`) })
    return parsed.data as RouteResponse<Routes[Id]>
  }
}

function checked(schema: z.ZodType | undefined, value: unknown, where: string): unknown {
  if (!schema) return undefined
  const result = schema.safeParse(value)
  if (!result.success) throw new ApiError('validation_failed', undefined, { details: issuesToDetails(where, result.error) })
  return result.data
}
