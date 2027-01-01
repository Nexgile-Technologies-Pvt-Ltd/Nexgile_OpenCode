/**
 * Repositories connected to a spec project (SPC-01 step 4): list, connect one of the organisation's repositories
 * (PLT-05), choose if the agent keeps one checked out or opens it on demand (RPO-5.1), disconnect. The roots are where the specs and steering documents live in the repository (SPC-13 exports
 * and imports them there); they are relative POSIX paths without `..`, `.` or `.git` segments (400 otherwise).
 */
import type { SPECS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { comparedSideChanged } from './code-imports/comparison.ts'
import { enqueueLinkCheck } from './design-docs/jobs.ts'
import { repositoryConnected, repositoryLeft } from './design-docs/store.ts'
import { forgetTrees } from './design-docs/tree-store.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, repositoryJson, specsContext, WRITES } from './http.ts'
import { getRepository, listRepositories, type RepositoryView } from './reads.ts'
import { connectRepository, disconnectRepository, requireProject, updateRepository } from './store.ts'

type R = typeof SPECS_ROUTES
type RepositoryRoutes = 'specs.repositories.list' | 'specs.repositories.connect' | 'specs.repositories.update' | 'specs.repositories.disconnect'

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
        await comparedSideChanged(tx, deps.db, { projectId: params.projectId }, new Date(deps.now()))
        // RPO-1: the links that named the repository before it was connected point into it now
        for (const documentId of await repositoryConnected(tx, params.projectId, row.id)) await enqueueLinkCheck(deps.db, tx, documentId, deps.now(), 'revision')
        return repositoryJson((await getRepository(tx, row.id)) as RepositoryView)
      },
    },

    'specs.repositories.update': {
      authz: { action: 'specs.repositories.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await updateRepository(tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.repositoryId, body)
        return repositoryJson((await getRepository(tx, params.repositoryId)) as RepositoryView)
      },
    },

    'specs.repositories.disconnect': {
      authz: { action: 'specs.repositories.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        // the project before its links, as an agent that writes pages there takes them: the other way round each waits for the other
        await requireProject(orgScope(ctx).tx, params.projectId, { forUpdate: true })
        // RPO-1: the links that name it stay readable, and say that it is not connected (a 404 below undoes this)
        await repositoryLeft(orgScope(ctx).tx, params.projectId, params.repositoryId)
        await disconnectRepository(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.repositoryId)
        // RPO-2.1: the kept list of its files, unless another project is connected to it
        await forgetTrees(orgScope(ctx).tx)
        await comparedSideChanged(orgScope(ctx).tx, deps.db, { projectId: params.projectId }, new Date(deps.now()))
        return undefined
      },
    },
  }
}
