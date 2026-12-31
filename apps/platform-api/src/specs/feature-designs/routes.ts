/** The routes of how features work inside (MAP-4, `SPECS_FEATURE_DESIGN_ROUTES`; store.ts, updates.ts). */
import type { SPECS_FEATURE_DESIGN_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { configuredAgentJobsEnv, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { fullDepthOn } from '../full-depth.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { featureDesigns } from './store.ts'
import { writeDesigns } from './updates.ts'

type R = typeof SPECS_FEATURE_DESIGN_ROUTES

export function featureDesignHandlers(deps: AppDeps): Handlers<R> {
  let own: AgentJobsEnv | null = null
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  const jobs = () => configuredAgentJobsEnv() ?? (own ??= agentJobsEnvOf(deps))
  return {
    'specs.featureDesigns.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        return { items: await featureDesigns(orgScope(ctx).tx, params.projectId, query.featureId) }
      },
    },

    'specs.featureDesigns.write': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const actor = actorOf(ctx)
        const fullDepth = fullDepthOn(deps.flags, params.orgId, actor.userId)
        return { items: await writeDesigns({ db: deps.db, jobs, specs: specsContext(deps, ctx), fullDepth }, params.orgId, actor, params.projectId, body.featureIds) }
      },
    },
  }
}
