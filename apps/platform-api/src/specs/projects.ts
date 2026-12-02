/**
 * Spec projects (SPC-01 step 4): list, create, read by id or key, change, delete (archive).
 *
 * Creating a project is an organisation action (`specs.project.create`: organisation owners, admins and editors);
 * the creator becomes its owner. Everything else is a project action that the `spec_project` (or
 * `spec_project_key`) resolver gives from the caller's effective role.
 */
import type { SPECS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { actorOf, OWN_AUDIT, projectDetailJson, projectJson, projectKeyResource, projectResource, READS, specsContext, traceProject, WRITES } from './http.ts'
import { getProjectByKey, listViewableProjects } from './reads.ts'
import { archiveProject, createProject, getProject, updateProject } from './store.ts'

type R = typeof SPECS_ROUTES
type ProjectRoutes = 'specs.projects.list' | 'specs.projects.create' | 'specs.projects.get' | 'specs.projects.getByKey' | 'specs.projects.update' | 'specs.projects.delete'

export function projectHandlers(deps: AppDeps): Pick<Handlers<R>, ProjectRoutes> {
  return {
    'specs.projects.list': {
      // Every member may list; the list holds only the projects their effective role lets them view.
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx, role } = orgScope(ctx)
        const page = await listViewableProjects(tx, actorOf(ctx).userId, role, query)
        return { items: page.items.map((i) => ({ ...projectJson(i.project), myRole: i.myRole, specsCount: i.specsCount, lastActivityAt: i.lastActivityAt.toISOString() })), nextCursor: page.nextCursor }
      },
    },

    'specs.projects.create': {
      authz: { action: 'specs.project.create', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const project = await createProject(tx, specsContext(deps, ctx), actor, body)
        traceProject(ctx, project.id)
        return projectDetailJson(tx, actor.userId, project)
      },
    },

    'specs.projects.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const project = await getProject(tx, params.projectId)
        if (!project) throw new ApiError('not_found')
        return projectDetailJson(tx, actorOf(ctx).userId, project)
      },
    },

    'specs.projects.getByKey': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectKeyResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const project = await getProjectByKey(tx, params.key)
        if (!project) throw new ApiError('not_found')
        traceProject(ctx, project.id)
        return projectDetailJson(tx, actorOf(ctx).userId, project)
      },
    },

    'specs.projects.update': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const project = await updateProject(tx, specsContext(deps, ctx), actor, params.projectId, body)
        return projectDetailJson(tx, actor.userId, project)
      },
    },

    'specs.projects.delete': {
      authz: { action: 'specs.project.delete', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const archived = await archiveProject(tx, specsContext(deps, ctx), actorOf(ctx), params.projectId)
        return { id: archived.id, archivedAt: archived.archivedAt.toISOString(), purgeAfter: archived.purgeAfter.toISOString() }
      },
    },
  }
}
