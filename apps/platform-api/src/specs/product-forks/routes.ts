/**
 * RPO-15: the `specs.forks.*` routes (`packages/platform-client/src/schemas/specs-forks.ts`). Everyone who reads the project's
 * documents reads the table; who edits them compares, has the agent read and stops it; who manages the project's repositories
 * says which are forks. While the kill switch `specs.product_forks` is off, the table can be read and nothing changes (the
 * route gates of the registry).
 */
import type { SPECS_FORK_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { hostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { PRODUCT_FORKS_FLAG } from './events.ts'
import { cellDetail, compareForks, forksJson, setForks, startForks, stopFork, type ForkViewer } from './service.ts'

export function productForkHandlers(deps: AppDeps): Handlers<typeof SPECS_FORK_ROUTES> {
  const read = { authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: READS, audit: null } as const
  const edit = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

  async function viewer(ctx: RequestContext, projectId: string): Promise<ForkViewer> {
    const { tx } = orgScope(ctx)
    const { userId } = actorOf(ctx)
    const project = await findLiveProject(tx, projectId)
    if (!project) throw new ApiError('not_found')
    const { allowed } = await allowedSpecsActions(tx, { userId }, project)
    const enabled = deps.flags.isEnabled(PRODUCT_FORKS_FLAG, { orgId: tx.orgId, userId })
    return { enabled, mayManage: enabled && allowed.includes('repositories.manage'), mayCompare: enabled && allowed.includes('document.edit') }
  }
  const change = async (ctx: RequestContext, projectId: string, make: (tx: OrgTx, sctx: SpecsContext, actor: SpecsChangeActor) => Promise<void>) => {
    const { tx } = orgScope(ctx)
    await make(tx, specsContext(deps, ctx), actorOf(ctx))
    return forksJson(tx, projectId, await viewer(ctx, projectId))
  }

  return {
    'specs.forks.get': { ...read, handle: async (ctx, { params }) => forksJson(orgScope(ctx).tx, params.projectId, await viewer(ctx, params.projectId)) },
    'specs.forks.cell': { ...read, handle: (ctx, { params }) => cellDetail(orgScope(ctx).tx, params.projectId, params.cellId) },
    'specs.forks.set': {
      ...edit,
      authz: { ...edit.authz, action: 'specs.repositories.manage' },
      handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => setForks(tx, sctx, actor, params.projectId, body)),
    },
    'specs.forks.compare': { ...edit, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => compareForks(tx, sctx, actor, params.projectId, body)) },
    'specs.forks.start': {
      ...edit,
      handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => startForks(tx, sctx, actor, () => refuseWhenNotReady(tx, params.projectId, hostedModelGate(deps)), params.projectId, body)),
    },
    'specs.forks.stop': { ...edit, handle: (ctx, { params }) => change(ctx, params.projectId, (tx, sctx, actor) => stopFork(tx, sctx, actor, params.projectId, params.comparisonId)) },
  }
}
