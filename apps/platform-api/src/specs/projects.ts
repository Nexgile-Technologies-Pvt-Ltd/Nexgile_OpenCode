/**
 * Spec projects (SPC-01 step 4): list, create, read by id or key, change, delete (archive); SPJ-2: restore an archived
 * project within 30 days, and list the archived projects the caller may restore.
 *
 * Creating a project is an organisation action (`specs.project.create`: organisation owners, admins and editors);
 * the creator becomes its owner. Everything else is a project action that the `spec_project` (or
 * `spec_project_key`) resolver gives from the caller's effective role. Archiving and restoring is `specs.project.delete`:
 * a project owner, or an organisation owner or admin; restore names the project through the `spec_project_any`
 * resolver, which finds archived projects too (a live one answers 409 `not_archived`).
 *
 * SPJ-1: **Copy project** (`project-copy.ts`) needs both: the source project's `specs.project.view` (any role on it)
 * and the organisation's `specs.project.create`; the copy record of a project is read with `specs.project.view` on
 * it. #2408: what a copy that stopped did not come to is copied by whoever may archive the new project
 * (`specs.project.delete`), may still make projects, and can open the old one; the first alone lets it stay as it is.
 */
import type { SPECS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { actorOf, anyProjectResource, OWN_AUDIT, projectDetailJson, projectJson, projectKeyResource, projectResource, READS, specsContext, traceProject, WRITES } from './http.ts'
import { getProjectByKey, listArchivedProjects, listViewableProjects } from './reads.ts'
import { archiveProject, createProject, getProject, purgeDateOf, restoreProject, SPECS_RETENTION_DAYS, updateProject } from './store.ts'
import { automationsEnvOf } from '../automations/routes.ts'
import { mayCreateProjects } from './authz.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { copyProject, copyRecord, copyTheRest, keepAsItIs, type CopyEnv } from './project-copy.ts'
import { copyJson, copyOfProject } from './project-copy-record.ts'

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
  | 'specs.projects.copy'
  | 'specs.projects.copyRecord'
  | 'specs.projects.copyRest'
  | 'specs.projects.keepCopy'

/** SPJ-1: a copy writes a whole project, so a person makes at most 10 an hour (on top of the write limit). */
const COPIES: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 3600 }

export function projectHandlers(deps: AppDeps): Pick<Handlers<R>, ProjectRoutes> {
  const copyEnv = (ctx: RequestContext): CopyEnv => {
    if (!ctx.org || !mayCreateProjects(ctx.org.standing)) throw new ApiError('forbidden', 'Only people who may create projects can copy one.')
    const automations = { ...automationsEnvOf(deps, { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null }), log: ctx.log }
    return { db: deps.db, objects: deps.objects, specs: specsContext(deps, ctx), automations, log: ctx.log }
  }
  return {
    'specs.projects.list': {
      // Every member may list; the list holds only the projects their effective role lets them view.
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx, standing } = orgScope(ctx)
        const page = await listViewableProjects(tx, actorOf(ctx).userId, standing, query)
        return { items: page.items.map((i) => ({ ...projectJson(i.project), ...(i.switchedOff ? { switchedOff: i.switchedOff } : {}), myRole: i.myRole, specsCount: i.specsCount, featuresCount: i.featuresCount, lastActivityAt: i.lastActivityAt.toISOString() })), nextCursor: page.nextCursor }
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

    'specs.projects.copy': {
      // the copy runs in transactions of its own: the new project, then one for each part
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: COPIES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const env = copyEnv(ctx)
        const actor = actorOf(ctx)
        const made = await copyProject(env, actor, params.orgId, params.projectId, body)
        traceProject(ctx, made.projectId)
        const copy = await copyRecord(deps.db, params.orgId, actor.userId, made.copyId)
        const project = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const row = await getProject(tx, made.projectId)
            if (!row) throw new ApiError('not_found')
            return projectDetailJson(tx, actor.userId, row)
          },
          { userId: actor.userId, name: 'specs.project_copy.answer' },
        )
        return { project, copy: copyJson(copy, env.specs.now()) }
      },
    },

    'specs.projects.copyRecord': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const row = await copyOfProject(orgScope(ctx).tx, params.projectId)
        if (!row) throw new ApiError('not_found', 'This project was not made as a copy of another one.')
        return copyJson(row, specsContext(deps, ctx).now())
      },
    },

    'specs.projects.copyRest': {
      authz: { action: 'specs.project.delete', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: COPIES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const env = copyEnv(ctx)
        const actor = actorOf(ctx)
        traceProject(ctx, params.projectId)
        const copy = await copyRecord(deps.db, params.orgId, actor.userId, await copyTheRest(env, actor, params.orgId, params.projectId))
        return copyJson(copy, env.specs.now())
      },
    },

    'specs.projects.keepCopy': {
      authz: { action: 'specs.project.delete', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const specs = specsContext(deps, ctx)
        return copyJson(await keepAsItIs(orgScope(ctx).tx, { specs }, actorOf(ctx), params.projectId), specs.now())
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
        return projectDetailJson(tx, actorOf(ctx).userId, project, specsContext(deps, ctx).now())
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
        return projectDetailJson(tx, actorOf(ctx).userId, project, specsContext(deps, ctx).now())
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
        const { tx, standing } = orgScope(ctx)
        const page = await listArchivedProjects(tx, actorOf(ctx).userId, standing, query, deps.now(), SPECS_RETENTION_DAYS * 86_400_000)
        return {
          items: page.items.map((i) => ({
            ...projectJson(i.project),
            archivedAt: i.project.archivedAt.toISOString(),
            purgeAfter: purgeDateOf(i.project.archivedAt).toISOString(),
            ...(i.isSigned ? { staysStored: true as const } : {}),
            specsCount: i.specsCount,
            featuresCount: i.featuresCount,
          })),
          nextCursor: page.nextCursor,
        }
      },
    },
  }
}
