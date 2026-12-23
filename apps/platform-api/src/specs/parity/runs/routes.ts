/**
 * RPL-6: the `specs.parityRuns.*` routes (`packages/platform-client/src/schemas/specs-parity-runs.ts`). Everyone who reads the
 * plan's project reads the runs. A run comes in from a person, or from a script of theirs with a personal API token: the
 * import is a change of the project's tests (`tests.write`, in the scope `specs:write`), the decisions are one of its
 * documents. While the kill switch `specs.parity_runs` is off, everything can be read and nothing changes.
 *
 * The file is read before the import opens its transaction, so that reading 100,000 rows holds no connection.
 */
import type { OrgTx } from '@nexgile/db'
import type { ParityRuns, SPECS_PARITY_RUN_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../../authz/authorize.ts'
import type { Handlers } from '../../../http/bind-routes.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import type { RateLimitRule } from '../../../http/middleware/rate-limit.ts'
import { allowedTestsActions, testsProjectResource } from '../../../testing/authz.ts'
import { testsActorOf, testsEnv } from '../../../testing/routes.ts'
import { allowedSpecsActions, findLiveProject } from '../../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../../http.ts'
import type { SpecsChangeActor, SpecsContext } from '../../store.ts'
import { readPlan } from '../sync.ts'
import { readRunRows, runDigest, RunFault } from './read-rows.ts'
import { addRule, changeRule, decideGroups, deleteRule, deleteRun, importRun, PARITY_RUNS_FLAG, rowsOf, runsOf, setGoal } from './service.ts'

type R = typeof SPECS_PARITY_RUN_ROUTES
interface PlanParams {
  orgId: string
  projectId: string
  planId: string
}
/** A run a night for each plan, and enough to send a month again. */
const IMPORTS: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: 60, windowSeconds: 3600 }]

export function parityRunHandlers(deps: AppDeps): Handlers<R> {
  const read = { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource } as const
  const edit = { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource } as const

  async function answer(ctx: RequestContext, params: PlanParams): Promise<ParityRuns> {
    const { tx } = orgScope(ctx)
    const { userId } = actorOf(ctx)
    const plan = await readPlan(tx, params.projectId, params.planId)
    const project = plan && (await findLiveProject(tx, plan.projectId))
    if (!plan || !project) throw new ApiError('not_found')
    const enabled = deps.flags.isEnabled(PARITY_RUNS_FLAG, { orgId: params.orgId, userId })
    const mayEdit = enabled && (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('document.edit')
    const mayFile = mayEdit && testsOn(ctx, params.orgId) && (await allowedTestsActions(tx, ctx.principal, project.id)).includes('tests.write')
    return runsOf(tx, plan.id, { enabled, mayEdit, mayFile })
  }
  const testsOn = (ctx: RequestContext, orgId: string) => deps.flags.isEnabled('specs.tests', { orgId, userId: actorOf(ctx).userId })
  /** Makes the change and answers the runs as they are then. */
  const change = async (ctx: RequestContext, params: PlanParams, make: (tx: OrgTx, sctx: SpecsContext, actor: SpecsChangeActor) => Promise<void>): Promise<ParityRuns> => {
    await make(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx))
    return answer(ctx, params)
  }
  const write = { authz: edit, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

  return {
    'specs.parityRuns.get': { authz: read, rateLimit: READS, audit: null, handle: (ctx, { params }) => answer(ctx, params) },
    'specs.parityRuns.rows': { authz: read, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => rowsOf(orgScope(ctx).tx, params.projectId, params.planId, params.runId, query) },
    'specs.parityRuns.import': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource, transaction: 'authz-only' },
      rateLimit: IMPORTS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query, bodyStream }) {
        traceProject(ctx, params.projectId)
        const actor = testsActorOf(ctx)
        const json = ctx.headers.get('content-type')?.startsWith('application/json') ?? false
        const bytes = new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer())
        try {
          const { rows, same } = await readRunRows(bytes, { json, decimal: query.decimal })
          if (new Set(rows.map((r) => r.case)).size > query.cases) throw new RunFault('cases_too_few')
          const digest = runDigest(rows, query.cases)
          const done = await deps.db.withOrg(
            params.orgId,
            (tx) => importRun(tx, specsContext(deps, ctx), actor, params.projectId, params.planId, { day: query.day, cases: query.cases, rows, digest, replace: query.replace === 'true' }),
            { name: 'specs.parity_runs.import', userId: actor.userId },
          )
          return { ...done, same }
        } catch (err) {
          // names of columns and fields, and numbers of rows: never a value
          if (err instanceof RunFault) throw new ApiError('validation_failed', undefined, { details: { reason: err.fault, ...err.details } })
          throw err
        }
      },
    },
    'specs.parityRuns.delete': { ...write, handle: (ctx, { params }) => change(ctx, params, (tx, sctx, actor) => deleteRun(tx, sctx, actor, params.projectId, params.planId, params.runId)) },
    'specs.parityRuns.decide': {
      ...write,
      async handle(ctx, { params, body }) {
        const filing = testsOn(ctx, params.orgId) ? { env: testsEnv(deps, ctx), actor: testsActorOf(ctx) } : null
        const done = await decideGroups(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), filing, params.projectId, params.planId, body)
        return { ...done, runs: await answer(ctx, params) }
      },
    },
    'specs.parityRuns.addRule': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => addRule(tx, sctx, actor, params.projectId, params.planId, body)) },
    'specs.parityRuns.changeRule': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => changeRule(tx, sctx, actor, params.projectId, params.planId, params.ruleId, body)) },
    'specs.parityRuns.deleteRule': { ...write, handle: (ctx, { params }) => change(ctx, params, (tx, sctx, actor) => deleteRule(tx, sctx, actor, params.projectId, params.planId, params.ruleId)) },
    'specs.parityRuns.setGoal': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => setGoal(tx, sctx, actor, params.projectId, params.planId, body.goal)) },
  }
}
