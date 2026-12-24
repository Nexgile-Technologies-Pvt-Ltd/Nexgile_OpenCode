/**
 * IMP-8: the `specs.measurements.*` routes (`packages/platform-client/src/schemas/specs-measurements.ts`). Everyone who reads the
 * project reads what was measured. A file comes in from a person who writes the project's tests, or from a script of theirs with a
 * personal API token: a measurement is evidence like a test's result (`tests.read` and `tests.write`, in the scopes `specs:read`
 * and `specs:write`). While the kill switch `specs.measurements` is off, everything can be read and nothing changes.
 *
 * The file is read before the import opens its transaction, so that reading 50,000 rows holds no connection.
 */
import type { SPECS_MEASUREMENT_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { allowedTestsActions, testsProjectResource } from '../../testing/authz.ts'
import { testsActorOf } from '../../testing/routes.ts'
import { documentActionsOf, findLiveProject } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { suggestionsEnv } from '../suggestions.ts'
import { MeasurementFileFault, readMeasurementFile } from './read-file.ts'
import { deleteMeasurements, importMeasurements, MEASUREMENTS_FLAG, measurementsOfProject } from './service.ts'
import { MeasuredTargetsNotWritten, MeasuredTargetsRefused, planTargets, suggestTargets } from './targets.ts'

type R = typeof SPECS_MEASUREMENT_ROUTES
/** Files are brought a few times a month; each is read twice, once to look at it. */
const IMPORTS: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: 60, windowSeconds: 3600 }]

export function measurementHandlers(deps: AppDeps): Handlers<R> {
  // a script reads and writes with a token, which the project's own actions do not take
  const read = { action: 'tests.read', orgFrom: 'params.orgId', resource: testsProjectResource } as const
  const write = { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource } as const
  const notifier = () => createSpecsNotifier(deps.notifier)

  async function answer(ctx: RequestContext, params: { orgId: string; projectId: string }) {
    const { tx } = orgScope(ctx)
    const { userId } = testsActorOf(ctx)
    const project = await findLiveProject(tx, params.projectId)
    if (!project) throw new ApiError('not_found')
    const enabled = deps.flags.isEnabled(MEASUREMENTS_FLAG, { orgId: params.orgId, userId })
    return measurementsOfProject(tx, project.id, { enabled, mayEdit: enabled && (await allowedTestsActions(tx, ctx.principal, project.id)).includes('tests.write') })
  }

  return {
    'specs.measurements.list': { authz: read, rateLimit: READS, audit: null, handle: (ctx, { params }) => answer(ctx, params) },
    'specs.measurements.import': {
      authz: { ...write, transaction: 'authz-only' },
      rateLimit: IMPORTS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query, bodyStream }) {
        traceProject(ctx, params.projectId)
        const actor = testsActorOf(ctx)
        const bytes = new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer())
        try {
          const file = await readMeasurementFile(bytes, { decimal: query.decimal, today: new Date(deps.now()).toISOString().slice(0, 10) })
          return await deps.db.withOrg(params.orgId, (tx) => importMeasurements(tx, specsContext(deps, ctx), notifier(), actor, params.projectId, file, query.check === 'true'), { name: 'specs.measurements.import', userId: actor.userId })
        } catch (err) {
          // names of columns, and numbers of rows: never a value
          if (err instanceof MeasurementFileFault) throw new ApiError('validation_failed', undefined, { details: { reason: err.fault, ...err.details } })
          throw err
        }
      },
    },
    'specs.measurements.delete': {
      authz: write,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await deleteMeasurements(orgScope(ctx).tx, specsContext(deps, ctx), notifier(), testsActorOf(ctx), params.projectId, params.importId)
        return answer(ctx, params)
      },
    },
    'specs.measurements.suggest': {
      // whoever may suggest in the document may do this: asked of the document below
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const actor = actorOf(ctx)
        try {
          const plan = await deps.db.withOrg(
            params.orgId,
            async (tx) => {
              const access = await documentActionsOf(tx, ctx.principal, body.documentId)
              if (!access) throw new ApiError('not_found')
              if (!access.actions.has('specs.document.suggest')) throw new ApiError(access.locked ? 'document_locked' : 'forbidden')
              return planTargets(tx, params.projectId, body)
            },
            { name: 'specs.measurements.plan', userId: actor.userId },
          )
          return await suggestTargets(suggestionsEnv(deps), actor, params.orgId, plan, body.note)
        } catch (err) {
          if (err instanceof MeasuredTargetsRefused) throw new ApiError('validation_failed', undefined, { details: { targets: err.targets } })
          if (err instanceof MeasuredTargetsNotWritten) throw new ApiError('conflict', undefined, { details: { reason: ({ waiting: 'targets_waiting', same: 'targets_there', changed: 'document_changed' } as const)[err.reason] } })
          throw err
        }
      },
    },
  }
}
