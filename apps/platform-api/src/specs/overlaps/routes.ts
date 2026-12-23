/** The routes of open specs that change the same (IMP-6, `SPECS_OVERLAP_ROUTES`): the spec's readers see them, those who edit its documents say what was agreed. */
import { OVERLAP_LIMITS, type SPECS_OVERLAP_ROUTES } from '@nexgile/platform-client'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf, OWN_AUDIT, READS, specResource, specsContext, traceProject, WRITES } from '../http.ts'
import { OVERLAPS_FLAG, type OverlapsEnv } from './job.ts'
import { liveSpec, seenBy, setAgreement } from './service.ts'
import { overlapsOf } from './store.ts'

export const overlapsEnv = (deps: AppDeps): OverlapsEnv => ({
  db: deps.db,
  events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
  notifier: createSpecsNotifier(deps.notifier),
  logger: deps.logger,
  now: deps.now,
  enabled: (orgId) => deps.flags.isEnabled(OVERLAPS_FLAG, { orgId }),
})

export function overlapHandlers(deps: AppDeps): Handlers<typeof SPECS_OVERLAP_ROUTES> {
  const change = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: specResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  return {
    'specs.overlaps.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const spec = await liveSpec(tx, params.specId)
        traceProject(ctx, spec.projectId)
        const items = await overlapsOf(tx, spec, seenBy(tx, actorOf(ctx).userId))
        return { specId: spec.id, items: items.slice(0, OVERLAP_LIMITS.listed), total: items.length }
      },
    },
    'specs.overlaps.agree': {
      ...change,
      async handle(ctx, { params, body }) {
        const { spec, overlap } = await setAgreement(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params, body)
        traceProject(ctx, spec.projectId)
        return overlap
      },
    },
    'specs.overlaps.withdraw': {
      ...change,
      async handle(ctx, { params }) {
        const { spec, overlap } = await setAgreement(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params, null)
        traceProject(ctx, spec.projectId)
        return overlap
      },
    },
  }
}
