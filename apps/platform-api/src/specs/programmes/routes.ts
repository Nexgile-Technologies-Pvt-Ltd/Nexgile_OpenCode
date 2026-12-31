/**
 * The routes of programmes (SGN-4, `SPECS_PROGRAMME_ROUTES`). `authorize()` looks at the caller's role on the project or
 * the programme whose people the route is for: those who run a programme take projects in and out, those who run a
 * project publish its numbers or leave. A programme's own documents, members and settings are changed on the routes of a
 * project. Each change writes its own activity and audit rows (`service.ts`).
 */
import type { SPECS_PROGRAMME_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { ResourceRef } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { actorOf, OWN_AUDIT, projectDetailJson, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { projectActionsOf } from '../project-requests/store.ts'
import { createProject } from '../store.ts'
import type { ProgrammesContext } from './events.ts'
import { addProject, removeProject, setPublishes } from './service.ts'
import { listProgrammes, programmeProjects, programmesOf, requireProgramme } from './store.ts'

/** The programme as the project it is. */
const programmeResource = (i: { params: { programmeId: string; orgId: string } }): ResourceRef => ({ type: 'spec_project', id: i.params.programmeId, orgId: i.params.orgId })

export function programmeHandlers(deps: AppDeps): Handlers<typeof SPECS_PROGRAMME_ROUTES> {
  const writes = (ctx: RequestContext): ProgrammesContext => ({ ...specsContext(deps, ctx), notifier: createSpecsNotifier(deps.notifier) })

  const programmeJson = async (ctx: RequestContext, programmeId: string) => {
    const { tx } = orgScope(ctx)
    const { userId } = actorOf(ctx)
    await requireProgramme(tx, programmeId)
    return {
      id: programmeId,
      projects: await programmeProjects(tx, programmeId, userId),
      mayManage: (await projectActionsOf(tx, programmeId, userId)).has('project.manage'),
    }
  }

  return {
    'specs.programmes.list': {
      // Every member may list; the list holds only the programmes their role lets them open.
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { tx, standing } = orgScope(ctx)
        return { items: await listProgrammes(tx, actorOf(ctx).userId, standing) }
      },
    },

    'specs.programmes.create': {
      authz: { action: 'specs.project.create', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const programme = await createProject(tx, specsContext(deps, ctx), actor, { ...body, kind: 'programme' })
        traceProject(ctx, programme.id)
        return projectDetailJson(tx, actor.userId, programme)
      },
    },

    'specs.programmes.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: programmeResource },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => programmeJson(ctx, params.programmeId),
    },

    'specs.programmes.addProject': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: programmeResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        await addProject(orgScope(ctx).tx, writes(ctx), actorOf(ctx), params.programmeId, body.projectId)
        return programmeJson(ctx, params.programmeId)
      },
    },

    'specs.programmes.removeProject': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: programmeResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await removeProject(orgScope(ctx).tx, writes(ctx), actorOf(ctx), 'programme', params.programmeId, params.projectId)
        return undefined
      },
    },

    'specs.programmes.ofProject': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { items: await programmesOf(orgScope(ctx).tx, params.projectId, actorOf(ctx).userId) }
      },
    },

    'specs.programmes.publish': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await setPublishes(tx, writes(ctx), actorOf(ctx), params.programmeId, params.projectId, body.publishes)
        const now = (await programmesOf(tx, params.projectId, actorOf(ctx).userId)).find((p) => p.id === params.programmeId)
        if (!now) throw new ApiError('not_found')
        return now
      },
    },

    'specs.programmes.leave': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await removeProject(orgScope(ctx).tx, writes(ctx), actorOf(ctx), 'project', params.programmeId, params.projectId)
        return undefined
      },
    },
  }
}
