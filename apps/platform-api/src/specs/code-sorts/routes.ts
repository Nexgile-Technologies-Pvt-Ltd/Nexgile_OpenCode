/**
 * OLD-2: the `specs.codeSorts.*` routes (`packages/platform-client/src/schemas/specs-code-sorts.ts`). Everyone who reads the
 * project's documents reads the sortings; who edits the documents makes, starts, stops and deletes them, and says what a
 * piece of code is. While the kill switch `specs.code_sorts` is off they can be read, stopped and deleted, and no agent
 * starts (the route gates of the registry, and work.ts).
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_CODE_SORTS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { hostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { codeSortsEnv } from './env.ts'
import { CODE_SORTS_FLAG } from './events.ts'
import { createSort, deleteSort, piecesPage, pieceWithCode, sayKind, sortJson, sortOf, sortsOfProject, startSort, stopSort, type CodeSortsViewer } from './service.ts'
import type { SortRow } from './store.ts'

type R = typeof SPECS_CODE_SORTS_ROUTES
/** Each reads a file from the Git host. */
const CODE_READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

export function codeSortsHandlers(deps: AppDeps): Handlers<R> {
  const read = { authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: READS, audit: null } as const
  const edit = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

  async function viewer(ctx: RequestContext, projectId: string): Promise<CodeSortsViewer> {
    const { tx } = orgScope(ctx)
    const { userId } = actorOf(ctx)
    const project = await findLiveProject(tx, projectId)
    if (!project) throw new ApiError('not_found')
    const { allowed } = await allowedSpecsActions(tx, { userId }, project)
    return { userId, enabled: deps.flags.isEnabled(CODE_SORTS_FLAG, { orgId: tx.orgId, userId }), mayRun: allowed.includes('document.edit') }
  }
  type Change = (tx: OrgTx, sctx: SpecsContext, actor: SpecsChangeActor) => Promise<SortRow>
  const change = async (ctx: RequestContext, projectId: string, make: Change) => {
    const { tx } = orgScope(ctx)
    return sortJson(tx, await make(tx, specsContext(deps, ctx), actorOf(ctx)), await viewer(ctx, projectId))
  }

  return {
    'specs.codeSorts.list': { ...read, handle: async (ctx, { params }) => sortsOfProject(orgScope(ctx).tx, params.projectId, await viewer(ctx, params.projectId)) },
    'specs.codeSorts.get': { ...read, handle: async (ctx, { params }) => sortJson(orgScope(ctx).tx, await sortOf(orgScope(ctx).tx, params.projectId, params.sortId), await viewer(ctx, params.projectId)) },
    'specs.codeSorts.pieces': { ...read, handle: async (ctx, { params, query }) => piecesPage(orgScope(ctx).tx, await sortOf(orgScope(ctx).tx, params.projectId, params.sortId), query) },
    // the Git host is read: the decision has its own transaction, and the piece's row its own
    'specs.codeSorts.piece': { ...read, authz: { ...read.authz, transaction: 'authz-only' }, rateLimit: CODE_READS, handle: (ctx, { params }) => pieceWithCode(codeSortsEnv(deps), { ...params, userId: actorOf(ctx).userId }) },
    'specs.codeSorts.create': { ...edit, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => createSort(tx, sctx, actor, params.projectId, body)) },
    'specs.codeSorts.decide': { ...edit, handle: (ctx, { params, body }) => sayKind(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.sortId, body) },
    'specs.codeSorts.start': {
      ...edit,
      handle: (ctx, { params, body }) =>
        change(ctx, params.projectId, (tx, sctx, actor) => startSort(tx, sctx, actor, () => refuseWhenNotReady(tx, params.projectId, hostedModelGate(deps)), params.projectId, params.sortId, body.budgetUsd)),
    },
    'specs.codeSorts.stop': { ...edit, handle: (ctx, { params }) => change(ctx, params.projectId, (tx, sctx, actor) => stopSort(tx, sctx, actor, params.projectId, params.sortId)) },
    'specs.codeSorts.delete': {
      ...edit,
      async handle(ctx, { params }) {
        await deleteSort(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.sortId)
        return undefined
      },
    },
  }
}
