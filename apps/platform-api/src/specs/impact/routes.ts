/** The routes of a spec's impact report (IMP-1, `SPECS_IMPACT_ROUTES`): the spec's readers read it, those who edit its documents have it looked at. */
import { createJobQueue } from '@nexgile/db'
import { IMPACT_LIMITS, type SPECS_IMPACT_ROUTES, type SpecImpact } from '@nexgile/platform-client'
import { scopesOf } from '../../authz/authorize.ts'
import { scopesCover } from '../../authz/scopes.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { onDemandFor, startAgent } from '../code-uses/machine.ts'
import { actorOf, OWN_AUDIT, READS, specResource, specsContext, traceProject } from '../http.ts'
import { getSpecRow } from '../store.ts'
import { IMPACT_FLAG, IMPACT_JOB, IMPACT_JOB_ATTEMPTS, WAIT_MS, type ImpactEnv } from './job.ts'
import { impactJson, readImpact, unreadRepositories } from './read.ts'
import { insertReport, reportsOf, setStatus } from './store.ts'

const LOOKS: RateLimitRule = { key: 'user', limit: IMPACT_LIMITS.requestsPerMinute, windowSeconds: 60 }
/** A report whose job was lost no longer stands in the way of the next one. */
const LOST_MS = WAIT_MS + 5 * 60_000

export const impactEnv = (deps: AppDeps): ImpactEnv => ({
  db: deps.db,
  runnerCalls: deps.runnerCalls,
  events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
  logger: deps.logger,
  now: deps.now,
  enabled: (orgId) => deps.flags.isEnabled(IMPACT_FLAG, { orgId }),
  onDemand: (orgId) => onDemandFor(deps, orgId),
})

export function impactHandlers(deps: AppDeps): Handlers<typeof SPECS_IMPACT_ROUTES> {
  const queue = createJobQueue(deps.db)
  const answer = async (ctx: RequestContext, orgId: string, specId: string): Promise<SpecImpact> => {
    const { userId } = actorOf(ctx)
    const scopes = scopesOf(ctx.principal)
    const reader = { userId, readsTests: deps.flags.isEnabled('specs.tests', { orgId, userId }) && (!scopes || scopesCover(scopes, 'tests.read')) }
    const read = await deps.db.withOrg(
      orgId,
      async (tx) => {
        const spec = await getSpecRow(tx, specId)
        if (!spec) throw new ApiError('not_found')
        return readImpact(tx, spec, reader)
      },
      { userId, name: 'specs.impact.get' },
    )
    traceProject(ctx, read.spec.projectId)
    return impactJson(read, await unreadRepositories(deps, { orgId, userId }, read))
  }
  return {
    'specs.impact.get': {
      // for the person's own access to the code GitHub may be asked: the decision has its own transaction
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => answer(ctx, params.orgId, params.specId),
    },
    'specs.impact.look': {
      // the machine may be started, which has its own transactions
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: LOOKS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { orgId, specId } = params
        const actor = actorOf(ctx)
        const wake = body.wake ?? false
        if (wake) {
          const spec = await deps.db.withOrg(orgId, (tx) => getSpecRow(tx, specId), { userId: actor.userId, name: 'specs.impact.spec' })
          if (!spec) throw new ApiError('not_found')
          await startAgent(deps, { orgId, projectId: spec.projectId, userId: actor.userId, name: 'specs.impact' })
        }
        await deps.db.withOrg(
          orgId,
          async (tx) => {
            // one after the other for a spec: two people who ask at once wait for one report
            const spec = await getSpecRow(tx, specId, { forUpdate: true })
            if (!spec) throw new ApiError('not_found')
            const at = new Date(deps.now())
            const { open, done } = await reportsOf(tx, specId)
            const isLost = open !== null && at.getTime() - open.askedAt.getTime() > LOST_MS
            const names = body.names ?? open?.names ?? done?.names ?? []
            if (open && !isLost && (open.wake || !wake) && JSON.stringify(open.names) === JSON.stringify(names)) return
            if (open) await setStatus(tx, open.id, 'failed', at)
            const id = Bun.randomUUIDv7()
            await insertReport(tx, { id, projectId: spec.projectId, specId, askedBy: actor.userId, at, wake, names })
            await queue.enqueue({ kind: IMPACT_JOB, orgId, payload: { reportId: id, askedAt: at.getTime() }, dedupeKey: `specs-impact:${id}`, maxAttempts: IMPACT_JOB_ATTEMPTS }, tx)
            await recordSpecsEvent(tx, specsContext(deps, ctx), {
              projectId: spec.projectId,
              verb: 'specs.impact.asked',
              objectType: 'spec_impact_report',
              objectId: id,
              specId,
              ...eventActor(actor),
              data: { project_id: spec.projectId, spec_id: specId, names: names.length, wake },
              meta: actor.meta,
            })
          },
          { userId: actor.userId, name: 'specs.impact.look' },
        )
        return answer(ctx, orgId, specId)
      },
    },
  }
}
