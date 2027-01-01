/** The routes of how features work inside (MAP-4, `SPECS_FEATURE_DESIGN_ROUTES`; store.ts, updates.ts) and of the place of a design that nobody wrote yet (DGN-5, places.ts). */
import type { SPECS_FEATURE_DESIGN_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { configuredAgentJobsEnv, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { countFresh } from '../depth/fresh.ts'
import { fullDepthOn } from '../full-depth.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { projectDocSummary } from '../project-docs.ts'
import { beginDesign, designsByFeature, isPlace, placeCalled } from './places.ts'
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
        const { tx } = orgScope(ctx)
        const items = await featureDesigns(tx, params.projectId, query.featureId)
        if (!items.some((one) => one.design === null) || !fullDepthOn(deps.flags, params.orgId, actorOf(ctx).userId)) return { items }
        const places = new Map((await designsByFeature(tx, params.projectId)).filter(isPlace).map((f) => [f.featureId, { name: f.name, hasText: f.hasText === true }] as const))
        return { items: items.map((one) => ({ ...one, ...(one.design === null && places.has(one.featureId) ? { place: places.get(one.featureId)! } : {}) })) }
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

    'specs.featureDesigns.place': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { orgId, projectId, name } = params
        traceProject(ctx, projectId)
        const { userId } = actorOf(ctx)
        // whether the feature has a text that somebody wrote is a fact of its page, which may be a moment old
        const place = await countFresh(deps.db, { orgId, projectId, userId, name: 'specs.feature_designs.place' }, (tx) => placeCalled(tx, specsContext(deps, ctx), projectId, name))
        if (!place) throw new ApiError('not_found')
        return place
      },
    },

    'specs.featureDesigns.begin': {
      authz: { action: 'specs.spec.create', orgFrom: 'params.orgId', resource: projectResource },
      // not the limit of new specs: a feature has one design, and words that somebody typed must not wait for an hour
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const actor = actorOf(ctx)
        const { doc, isNew } = await beginDesign(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, body.featureId, body.text)
        if (isNew) ctx.log.info('System design document created', { event: 'specs.design_document.created', project_id: doc.projectId, document_id: doc.id })
        return { document: projectDocSummary(doc), isNew }
      },
    },
  }
}
