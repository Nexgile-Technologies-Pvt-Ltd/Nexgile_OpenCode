/**
 * OLD-1: the `specs.oldSystem.*` routes (`packages/platform-client/src/schemas/specs-old-system.ts`). Everyone who reads the
 * project's documents sees how far its old systems are; who edits them makes, changes and removes one, and sees what the
 * steps cost; that steps go on by themselves is said by who manages the project. No kill switch of its own: each step keeps
 * the one it has, and says when it is off.
 */
import type { SPECS_OLD_SYSTEM_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { oldSystemEnv } from './env.ts'
import { createSystem, deleteSystem, updateSystem, viewOf, type OldSystemViewer } from './service.ts'

type R = typeof SPECS_OLD_SYSTEM_ROUTES

export function oldSystemHandlers(deps: AppDeps): Handlers<R> {
  const read = { authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: READS, audit: null } as const
  const edit = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

  async function asked(ctx: RequestContext, projectId: string) {
    const { tx } = orgScope(ctx)
    const actor = actorOf(ctx)
    const project = await findLiveProject(tx, projectId)
    if (!project) throw new ApiError('not_found')
    const { allowed } = await allowedSpecsActions(tx, { userId: actor.userId }, project)
    const viewer: OldSystemViewer = { userId: actor.userId, mayEdit: allowed.includes('document.edit'), mayManage: allowed.includes('project.manage') }
    return { tx, actor, viewer, env: oldSystemEnv(deps, { orgId: tx.orgId, userId: actor.userId }), sctx: specsContext(deps, ctx) }
  }

  return {
    'specs.oldSystem.get': {
      ...read,
      async handle(ctx, { params, query }) {
        const { env, tx, viewer } = await asked(ctx, params.projectId)
        return viewOf(env, tx, params.projectId, viewer, query.system)
      },
    },
    'specs.oldSystem.create': {
      ...edit,
      async handle(ctx, { params, body }) {
        const { env, tx, viewer, sctx, actor } = await asked(ctx, params.projectId)
        return viewOf(env, tx, params.projectId, viewer, await createSystem(env, tx, sctx, actor, params.projectId, body))
      },
    },
    'specs.oldSystem.update': {
      ...edit,
      async handle(ctx, { params, body }) {
        const { env, tx, viewer, sctx, actor } = await asked(ctx, params.projectId)
        await updateSystem(env, tx, sctx, actor, viewer, params.projectId, params.systemId, body)
        return viewOf(env, tx, params.projectId, viewer, params.systemId)
      },
    },
    'specs.oldSystem.delete': {
      ...edit,
      async handle(ctx, { params }) {
        const { tx, sctx, actor } = await asked(ctx, params.projectId)
        await deleteSystem(tx, sctx, actor, params.projectId, params.systemId)
        return undefined
      },
    },
  }
}
