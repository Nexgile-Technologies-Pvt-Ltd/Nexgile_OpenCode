/**
 * The other systems of a project (`SPECS_SYSTEMS_ROUTES`, docs/specs/other-systems.md): which of the organisation's systems with an
 * MCP server the project's agent may ask. Who sees the project sees those that are on; switching one on or off needs
 * `knowledge.connect` (Owners and Admins of the organisation), as everybody who asks the agent there gets what the
 * connection's account sees.
 */
import type { SPECS_SYSTEMS_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { mayChooseFromConnections, specsCheckOf } from '../../specs/authz.ts'
import { actorOf, projectResource, READS, traceProject, WRITES } from '../../specs/http.ts'
import { CONNECTED_SYSTEMS_FLAG, connectedSystems, setConnectedSystem, systemsOn } from './service.ts'

export function specsSystemsHandlers(deps: AppDeps): Handlers<typeof SPECS_SYSTEMS_ROUTES> {
  const check = specsCheckOf(deps)
  const isOn = (orgId: string) => systemsOn((key, scope) => deps.flags.isEnabled(key, scope), orgId)
  const view = (ctx: RequestContext, tx: OrgTx, orgId: string, projectId: string) => connectedSystems(tx, projectId, mayChooseFromConnections(orgScope(ctx).role), isOn(orgId), deps.now())

  return {
    'specs.systems.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return view(ctx, orgScope(ctx).tx, params.orgId, params.projectId)
      },
    },

    'specs.systems.set': {
      authz: { action: 'knowledge.connect', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: 'knowledge/systems/service.ts writes its own audit row (specs.systems.changed) in the transaction of the change' },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const { tx } = orgScope(ctx)
        const { userId, meta } = actorOf(ctx)
        // 404 for a project that is archived, or that the person does not see
        await check(tx, actorOf(ctx), 'project.view', { projectId: params.projectId })
        if (body.on && !isOn(params.orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: CONNECTED_SYSTEMS_FLAG } })
        await setConnectedSystem(tx, deps.auditSink, { orgId: params.orgId, userId, meta }, params.projectId, params.connectionId, body.on)
        return view(ctx, tx, params.orgId, params.projectId)
      },
    },
  }
}
