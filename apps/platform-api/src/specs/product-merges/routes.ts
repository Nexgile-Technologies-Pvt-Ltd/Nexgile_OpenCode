/**
 * RPL-8: the `specs.productMerges.*` routes (`packages/platform-client/src/schemas/specs-product-merges.ts`). Everyone who
 * reads the target's project reads its merges; who edits its documents and reads the old products changes them. While the
 * kill switch `specs.product_merge` is off, everything can be read and nothing changes.
 */
import type { OrgTx } from '@nexgile/db'
import type { ProductMergeChanged, SPECS_PRODUCT_MERGE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { PARITY_FLAG } from '../parity/service.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { loadMerge, type Loaded } from './load.ts'
import { makeTree, treeJson } from './make.ts'
import { changedJson, listRows, mergeHead, mergeJson } from './reads.ts'
import * as service from './service.ts'
import { readMerges } from './store.ts'
import { productMergeOn } from './switch.ts'

type R = typeof SPECS_PRODUCT_MERGE_ROUTES
interface MergeParams {
  orgId: string
  projectId: string
  mergeId: string
}

export function productMergeHandlers(deps: AppDeps): Handlers<R> {
  const read = { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource } as const
  const write = { authz: { ...read, action: 'specs.document.edit' }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

  const load = (ctx: RequestContext, params: MergeParams): Promise<Loaded> => {
    const { userId } = actorOf(ctx)
    return loadMerge(orgScope(ctx).tx, { userId }, params.projectId, params.mergeId, { enabled: productMergeOn(deps.flags, params.orgId, userId), now: deps.now() })
  }
  /** Makes the change and answers the merge and the rows as they are then. */
  const change = async (ctx: RequestContext, params: MergeParams, make: (tx: OrgTx, sctx: SpecsContext, actor: SpecsChangeActor) => Promise<service.Changed>): Promise<ProductMergeChanged> => {
    const { tx } = orgScope(ctx)
    const changed = await make(tx, specsContext(deps, ctx), actorOf(ctx))
    return changedJson(tx, await load(ctx, params), changed)
  }
  /** The sides' lists are parity plans: nobody starts or fills one while those are turned off. */
  const parityOn = (orgId: string, userId: string) => {
    if (!deps.flags.isEnabled(PARITY_FLAG, { orgId, userId })) throw new ApiError('feature_disabled', 'Parity plans are turned off for now in this organisation.', { details: { flag: PARITY_FLAG } })
  }

  return {
    'specs.productMerges.list': {
      authz: read,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const { userId } = actorOf(ctx)
        const enabled = productMergeOn(deps.flags, params.orgId, userId)
        const project = (await findLiveProject(tx, params.projectId))!
        const mayEdit = (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('document.edit')
        const items = []
        for (const m of await readMerges(tx, params.projectId)) items.push(mergeHead(await load(ctx, { ...params, mergeId: m.id })))
        return { enabled, mayCreate: enabled && mayEdit && deps.flags.isEnabled(PARITY_FLAG, { orgId: params.orgId, userId }), items }
      },
    },
    'specs.productMerges.create': {
      ...write,
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        parityOn(params.orgId, actor.userId)
        const { tx } = orgScope(ctx)
        const mergeId = await service.createMerge(tx, specsContext(deps, ctx), actor, params.projectId, body)
        ctx.log.info('Merge of products started', { event: 'specs.product_merge.started', merge_id: mergeId, sides: body.sides.length })
        return mergeJson(tx, await load(ctx, { ...params, mergeId }))
      },
    },
    'specs.productMerges.get': { authz: read, rateLimit: READS, audit: null, handle: async (ctx, { params }) => mergeJson(orgScope(ctx).tx, await load(ctx, params)) },
    'specs.productMerges.update': {
      ...write,
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await service.renameMerge(tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.mergeId, body)
        return mergeJson(tx, await load(ctx, params))
      },
    },
    'specs.productMerges.delete': {
      ...write,
      authz: { ...read, action: 'specs.project.manage' },
      async handle(ctx, { params }) {
        await service.removeMerge(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.mergeId)
        ctx.log.info('Merge of products deleted', { event: 'specs.product_merge.deleted', merge_id: params.mergeId })
        return undefined
      },
    },
    'specs.productMerges.rows': { authz: read, rateLimit: READS, audit: null, handle: async (ctx, { params, query }) => listRows(orgScope(ctx).tx, await load(ctx, params), query) },
    'specs.productMerges.updateRow': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.changeRow(tx, sctx, actor, params.projectId, params.mergeId, params.rowId, body)) },
    'specs.productMerges.choose': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.chooseRows(tx, sctx, actor, params.projectId, params.mergeId, body)) },
    'specs.productMerges.join': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.joinRows(tx, sctx, actor, params.projectId, params.mergeId, body)) },
    'specs.productMerges.split': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.splitRow(tx, sctx, actor, params.projectId, params.mergeId, body)) },
    'specs.productMerges.answer': { ...write, handle: (ctx, { params, body }) => change(ctx, params, (tx, sctx, actor) => service.answerProposals(tx, sctx, actor, params.projectId, params.mergeId, body)) },
    'specs.productMerges.tree': { authz: read, rateLimit: READS, audit: null, handle: async (ctx, { params }) => treeJson(orgScope(ctx).tx, await load(ctx, params)) },
    'specs.productMerges.make': {
      ...write,
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        parityOn(params.orgId, actor.userId)
        const { tx } = orgScope(ctx)
        const done = await makeTree(tx, specsContext(deps, ctx), actor, params.projectId, params.mergeId, body)
        const l = await load(ctx, params)
        ctx.log.info('Choices of a merge of products carried out', { event: 'specs.product_merge.made', merge_id: params.mergeId, ...done })
        return { merge: await mergeJson(tx, l), tree: await treeJson(tx, l), ...done }
      },
    },
  }
}
