/**
 * Repositories connected to a spec project (SPC-01 step 4): list, connect one of the organisation's repositories
 * (PLT-05), disconnect. The roots are where the specs and steering documents live in the repository (SPC-13 exports
 * and imports them there); they are relative POSIX paths without `..`, `.` or `.git` segments (400 otherwise).
 */
import type { SPECS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, repositoryJson, specsContext, WRITES } from './http.ts'
import { getRepository, listRepositories, type RepositoryView } from './reads.ts'
import { connectRepository, disconnectRepository } from './store.ts'

type R = typeof SPECS_ROUTES
type RepositoryRoutes = 'specs.repositories.list' | 'specs.repositories.connect' | 'specs.repositories.disconnect'

export function repositoryHandlers(deps: AppDeps): Pick<Handlers<R>, RepositoryRoutes> {
  return {
    'specs.repositories.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const page = await listRepositories(orgScope(ctx).tx, params.projectId, query)
        return { items: page.items.map(repositoryJson), nextCursor: page.nextCursor }
      },
    },

    'specs.repositories.connect': {
      authz: { action: 'specs.repositories.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const row = await connectRepository(tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, body)
        return repositoryJson((await getRepository(tx, row.id)) as RepositoryView)
      },
    },

    'specs.repositories.disconnect': {
      authz: { action: 'specs.repositories.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await disconnectRepository(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.repositoryId)
        return undefined
      },
    },
  }
}
