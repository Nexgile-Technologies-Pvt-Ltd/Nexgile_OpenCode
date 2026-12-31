/**
 * MCH-12 (#2337): the routes of the systems in the network of an organisation.
 *
 * GET /api/v1/orgs/:orgId/network/systems                   network.systems.list        org.update
 * PUT /api/v1/orgs/:orgId/network/systems/:systemId/access  network.systems.setAccess   org.update
 * GET /api/v1/orgs/:orgId/network/systems/:systemId/uses    network.systems.uses        org.update
 * GET /internal/v1/runner/systems                           runner.systems              a runner's session token
 *
 * The first three stand behind `cloud.private_network` (the gate of flags/registry.ts). To read is held to the right to change, because the
 * addresses inside a company are nothing for everybody in it. A runner hears `404` while the switch is off, and has no systems.
 */
import type { NETWORK_ROUTES, ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef, Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { runnerPrincipal, runnerRoute } from '../../modules/runners/control-handlers.ts'

const MANAGES = { action: 'org.update', orgFrom: 'params.orgId' } as const
const READS = { key: 'user', limit: 300, windowSeconds: 60 } as const
const WRITES = { key: 'user', limit: 60, windowSeconds: 60 } as const

export function networkHandlers(deps: AppDeps): Handlers<typeof NETWORK_ROUTES> & { 'runner.systems': HandlerDef<(typeof ROUTES)['runner.systems']> } {
  const systems = () => deps.relays.systems
  return {
    'network.systems.list': {
      authz: MANAGES,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { query }) => systems().list(orgScope(ctx).tx, query),
    },
    'network.systems.setAccess': {
      authz: MANAGES,
      rateLimit: WRITES,
      audit: { none: 'relay/systems/service.ts writes network.system_access_changed in the transaction of the change' },
      async handle(ctx, { params, body }) {
        if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
        const by = { userId: ctx.principal.userId, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent') }
        return { system: await systems().setAccess(orgScope(ctx).tx, by, params.systemId, body) }
      },
    },
    'network.systems.uses': {
      authz: MANAGES,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params, query }) => systems().uses(orgScope(ctx).tx, params.systemId, query),
    },
    'runner.systems': {
      authz: runnerRoute,
      // a program that asks for a closed name makes it look again, at most every five seconds
      rateLimit: { key: 'runner', limit: 900, windowSeconds: 3600 },
      audit: null,
      async handle(ctx) {
        const { orgId, homeWorkspaceId } = runnerPrincipal(ctx)
        const list = await deps.db.withOrg(orgId, (tx) => systems().forRunner(tx, homeWorkspaceId), { name: 'systems.runner' })
        if (!list) throw new ApiError('not_found')
        return list
      },
    },
  }
}
