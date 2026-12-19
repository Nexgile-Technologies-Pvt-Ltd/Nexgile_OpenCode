/**
 * Spec projects (SPC-01 step 4): list, create, read by id or key, change, delete (archive); SPJ-2: restore an archived
 * project within 30 days, and list the archived projects the caller may restore.
 *
 * Creating a project is an organisation action (`specs.project.create`: organisation owners, admins and editors);
 * the creator becomes its owner. Everything else is a project action that the `spec_project` (or
 * `spec_project_key`) resolver gives from the caller's effective role. Archiving and restoring is `specs.project.delete`:
 * a project owner, or an organisation owner or admin; restore names the project through the `spec_project_any`
 * resolver, which finds archived projects too (a live one answers 409 `not_archived`).
 */
import type { SPECS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { actorOf, anyProjectResource, OWN_AUDIT, projectDetailJson, projectJson, projectKeyResource, projectResource, READS, specsContext, traceProject, WRITES } from './http.ts'
import { getProjectByKey, listArchivedProjects, listViewableProjects } from './reads.ts'
import { archiveProject, createProject, getProject, purgeDateOf, restoreProject, SPECS_RETENTION_DAYS, updateProject } from './store.ts'

type R = typeof SPECS_ROUTES
type ProjectRoutes =
  | 'specs.projects.list'
  | 'specs.projects.create'
  | 'specs.projects.get'
  | 'specs.projects.getByKey'
  | 'specs.projects.update'
  | 'specs.projects.delete'
  | 'specs.projects.restore'
  | 'specs.projects.listArchived'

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

    'specs.projects.restore': {
      authz: { action: 'specs.project.delete', orgFrom: 'params.orgId', resource: anyProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const project = await restoreProject(tx, specsContext(deps, ctx), actor, params.projectId)
        traceProject(ctx, project.id)
        return projectDetailJson(tx, actor.userId, project)
      },
    },

    'specs.projects.listArchived': {
      // Every member may ask; the list holds only the archived projects they may restore (none for the view-only role).
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx, role } = orgScope(ctx)
        const page = await listArchivedProjects(tx, actorOf(ctx).userId, role, query, deps.now(), SPECS_RETENTION_DAYS * 86_400_000)
        return {
          items: page.items.map((i) => ({
            ...projectJson(i.project),
            archivedAt: i.project.archivedAt.toISOString(),
            purgeAfter: purgeDateOf(i.project.archivedAt).toISOString(),
            specsCount: i.specsCount,
          })),
          nextCursor: page.nextCursor,
        }
      },
    },
  }
}
