/**
 * CTL-7 (#2387): the routes of the sources that people sign in to with their own account.
 *
 * GET    /api/v1/orgs/:orgId/person-sources                                personSources.list          org.update
 * PATCH  /api/v1/orgs/:orgId/person-sources/:sourceId                      personSources.update        org.update
 * GET    /api/v1/orgs/:orgId/person-sources/:sourceId/people               personSources.people        org.update
 * DELETE /api/v1/orgs/:orgId/person-sources/:sourceId/people[/:userId]     personSources.endAll/endOne org.update
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/person-sources/:slug  personSources.ofWorkspace   workspace.connect
 * PUT    /api/v1/orgs/:orgId/workspaces/:workspaceId/person-sources/:slug  personSources.choose        org.update, and a role in the workspace
 * GET    /api/v1/me/source-sign-ins                                        me.sourceSignIns.list       the signed-in person
 * POST   /api/v1/me/source-sign-ins/:orgId/:sourceId                       me.sourceSignIns.begin      the same, for a source that is theirs
 * DELETE /api/v1/me/source-sign-ins/:orgId/:sourceId                       me.sourceSignIns.end        the same
 * POST   /internal/v1/runner/person-sources                                runner.personSources        a runner's session token
 * POST   /internal/v1/runner/person-sources/states                         runner.personSourceStates   the same
 *
 * The public ones stand behind `cloud.personal_sign_ins` (the gate of flags/registry.ts, and for the routes of a person the service, by
 * organisation). A runner hears 404 while it is off, and everybody works with the sign-in of the workspace, as ever.
 */
import type { PERSON_SOURCE_ROUTES, ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef, Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import { takesKey } from './call.ts'
import type { Meta, Who } from './service.ts'

const MANAGES = { action: 'org.update', orgFrom: 'params.orgId' } as const
/** The services outside are asked meanwhile: no transaction waits for them. */
const MANAGES_ALONE = { ...MANAGES, transaction: 'authz-only' } as const
const READS = { key: 'user', limit: 300, windowSeconds: 60 } as const
const WRITES = { key: 'user', limit: 60, windowSeconds: 60 } as const
/** Each is a question to a service outside. */
const SIGN_INS = { key: 'user', limit: 20, windowSeconds: 60 } as const
const OWN_AUDIT = { none: 'person-sources/service.ts writes its own audit rows in the transaction of the change' }

type Routes = typeof ROUTES
export const metaOf = (ctx: RequestContext): Meta => ({ requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null })
const personOf = (ctx: RequestContext): string => {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return ctx.principal.userId
}
const whoOf = (ctx: RequestContext, orgId: string): Who => ({ orgId, userId: personOf(ctx), meta: metaOf(ctx) })
/** The person in one of their organisations, which may ask for one of its addresses (CTL-4). Of one that is not theirs, `sources` says that there is nothing. */
const hereOf = async (deps: Pick<AppDeps, 'addressLists' | 'personSources'>, ctx: RequestContext, orgId: string): Promise<Who> => {
  const who = whoOf(ctx, orgId)
  if (deps.addressLists.outside(ctx.principal, orgId) && (await deps.personSources.orgsOf(who.userId)).includes(orgId)) deps.addressLists.require(ctx.principal, orgId)
  return who
}
const anybody = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? ('allow' as const) : ('deny' as const))

export function personSourceHandlers(deps: AppDeps): Handlers<typeof PERSON_SOURCE_ROUTES> & {
  'runner.personSources': HandlerDef<Routes['runner.personSources']>
  'runner.personSourceStates': HandlerDef<Routes['runner.personSourceStates']>
} {
  const sources = () => deps.personSources
  return {
    'personSources.list': { authz: MANAGES, rateLimit: READS, audit: null, handle: (ctx, { query }) => sources().list(orgScope(ctx).tx, query) },
    'personSources.people': { authz: MANAGES, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => sources().people(orgScope(ctx).tx, params.sourceId, query) },
    'personSources.update': {
      authz: MANAGES_ALONE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle: async (ctx, { params, body }) => ({ source: await sources().update(whoOf(ctx, params.orgId), params.sourceId, body) }),
    },
    'personSources.endAll': {
      authz: MANAGES_ALONE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle: async (ctx, { params }) => ({ ended: await sources().endOf(whoOf(ctx, params.orgId), params.sourceId, null, 'administrator') }),
    },
    'personSources.endOne': {
      authz: MANAGES_ALONE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle: async (ctx, { params }) => ({ ended: await sources().endOf(whoOf(ctx, params.orgId), params.sourceId, params.userId, 'administrator') }),
    },
    'personSources.ofWorkspace': {
      authz: { action: 'workspace.connect', orgFrom: 'params.orgId', resource: ({ params }) => ({ type: 'workspace', id: params.workspaceId, orgId: params.orgId }) },
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params }) => ({ source: await sources().ofWorkspace(orgScope(ctx).tx, personOf(ctx), params.workspaceId, params.slug) }),
    },
    'personSources.choose': {
      authz: MANAGES_ALONE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle: async (ctx, { params, body }) => ({ source: await sources().choose(whoOf(ctx, params.orgId), params.workspaceId, params.slug, body) }),
    },
    'me.sourceSignIns.list': {
      authz: anybody,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return sources().mine(personOf(ctx), query, (orgId) => deps.addressLists.outside(ctx.principal, orgId))
      },
    },
    'me.sourceSignIns.begin': {
      authz: anybody,
      rateLimit: SIGN_INS,
      audit: OWN_AUDIT,
      async handle(ctx, { params, body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return sources().beginFor(await hereOf(deps, ctx, params.orgId), params.sourceId, body.key, (source, secret) => takesKey(sources(), source, secret))
      },
    },
    'me.sourceSignIns.end': {
      authz: anybody,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle: async (ctx, { params }) => ({ source: await sources().endMine(await hereOf(deps, ctx, params.orgId), params.sourceId) }),
    },
    'runner.personSources': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 900, windowSeconds: 3600 },
      audit: { none: 'what a workspace has changes nothing for anybody; each choice of an administrator is audited' },
      async handle(ctx, { body }) {
        const { orgId, homeWorkspaceId, workspaceId } = runnerPrincipal(ctx)
        const list = await deps.db.withOrg(
          orgId,
          async (tx) => {
            if (!sources().enabled(orgId)) return null
            // the machine of a thread (MCH-1) has the sources of its workspace, which tells of them itself
            if (workspaceId === homeWorkspaceId) await sources().reported(tx, homeWorkspaceId, body.sources)
            return sources().forRunner(tx, homeWorkspaceId)
          },
          { name: 'person_sources.runner' },
        )
        if (!list) throw new ApiError('not_found')
        return list
      },
    },
    'runner.personSourceStates': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 600, windowSeconds: 60 },
      audit: { none: 'it changes nothing' },
      async handle(ctx, { body }) {
        const { orgId, homeWorkspaceId } = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        if (!sources().enabled(orgId)) throw new ApiError('not_found')
        return deps.db.withOrg(orgId, (tx) => sources().statesFor(tx, homeWorkspaceId, body.for, body.ids), { name: 'person_sources.states' })
      },
    },
  }
}
