/**
 * PAS-1: the `specs.pastWork.*` routes (`packages/platform-client/src/schemas/specs-past-work.ts`). Everyone who reads the
 * project's documents reads the past work, but for what comes from a repository that they may not open (BRN-4); who edits the documents
 * has it read, stops and deletes it. While the switch `specs.full_depth` is off it can be read, stopped and deleted, and nothing starts
 * (the route gate of the registry, and work.ts).
 */
import type { OrgTx } from '@nexgile/db'
import type { PastWork, SPECS_PAST_WORK_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { hostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { personScopeCheck } from '../agent-jobs/person-scope.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { FULL_DEPTH_FLAG } from './events.ts'
import { itemOf, itemsPage, leftOutPage } from './reads.ts'
import { deleteReading, pastWorkJson, readingFor, startReading, stopReading } from './service.ts'

type R = typeof SPECS_PAST_WORK_ROUTES
type In = { orgId: string; projectId: string }

export function pastWorkHandlers(deps: AppDeps): Handlers<R> {
  // which repositories a person may open is asked on the Git host: each handler has a transaction of its own after it
  const read = { authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' }, rateLimit: READS, audit: null } as const
  const edit = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  const personScope = personScopeCheck({ db: deps.db, git: deps.git })

  const inOrg = <T>(ctx: RequestContext, { orgId }: In, name: string, fn: (tx: OrgTx) => Promise<T>) => deps.db.withOrg(orgId, fn, { userId: actorOf(ctx).userId, name: `specs.past_work.${name}` })
  const scopeOf = (ctx: RequestContext, { orgId, projectId }: In) => personScope({ orgId, projectId, userId: actorOf(ctx).userId })

  async function answer(ctx: RequestContext, params: In): Promise<PastWork> {
    const { userId } = actorOf(ctx)
    const scope = await scopeOf(ctx, params)
    return inOrg(ctx, params, 'get', async (tx) => {
      const project = await findLiveProject(tx, params.projectId)
      if (!project) throw new ApiError('not_found')
      const { allowed } = await allowedSpecsActions(tx, { userId }, project)
      return pastWorkJson(tx, project.id, { scope, enabled: deps.flags.isEnabled(FULL_DEPTH_FLAG, { orgId: tx.orgId, userId }), mayRun: allowed.includes('document.edit') })
    })
  }
  /** What is in the reading, for one who sees it; 404 when the history was never read. */
  async function inReading<T>(ctx: RequestContext, params: In, name: string, fn: (tx: OrgTx, found: NonNullable<Awaited<ReturnType<typeof readingFor>>>) => Promise<T>): Promise<T> {
    const scope = await scopeOf(ctx, params)
    return inOrg(ctx, params, name, async (tx) => {
      const found = await readingFor(tx, params.projectId, scope)
      if (!found) throw new ApiError('not_found')
      return fn(tx, found)
    })
  }
  const change = (ctx: RequestContext, params: In, name: string, make: (tx: OrgTx, sctx: SpecsContext, actor: SpecsChangeActor) => Promise<void>) =>
    inOrg(ctx, params, name, async (tx) => {
      if (!(await findLiveProject(tx, params.projectId))) throw new ApiError('not_found')
      await make(tx, specsContext(deps, ctx), actorOf(ctx))
    })

  return {
    'specs.pastWork.get': { ...read, handle: (ctx, { params }) => answer(ctx, params) },
    'specs.pastWork.items': { ...read, handle: (ctx, { params, query }) => inReading(ctx, params, 'items', (tx, { past, visible }) => itemsPage(tx, past.id, visible, query)) },
    'specs.pastWork.item': {
      ...read,
      handle: (ctx, { params }) =>
        inReading(ctx, params, 'item', async (tx, { past, visible }) => {
          const item = await itemOf(tx, past.id, visible, params.itemId)
          if (!item) throw new ApiError('not_found')
          return item
        }),
    },
    'specs.pastWork.leftOut': { ...read, handle: (ctx, { params, query }) => inReading(ctx, params, 'left_out', (tx, { past, visible }) => leftOutPage(tx, past.id, visible, query)) },
    'specs.pastWork.start': {
      ...edit,
      async handle(ctx, { params, body }) {
        await change(ctx, params, 'start', (tx, sctx, actor) => startReading(tx, sctx, actor, () => refuseWhenNotReady(tx, params.projectId, hostedModelGate(deps)), params.projectId, body))
        return answer(ctx, params)
      },
    },
    'specs.pastWork.stop': {
      ...edit,
      async handle(ctx, { params }) {
        await change(ctx, params, 'stop', (tx, sctx, actor) => stopReading(tx, sctx, actor, params.projectId))
        return answer(ctx, params)
      },
    },
    'specs.pastWork.delete': {
      ...edit,
      async handle(ctx, { params }) {
        await change(ctx, params, 'delete', (tx, sctx, actor) => deleteReading(tx, sctx, actor, params.projectId))
        return undefined
      },
    },
  }
}
