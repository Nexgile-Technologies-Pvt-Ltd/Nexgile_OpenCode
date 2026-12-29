/**
 * The routes of a programme's releases and weekly states (SGN-4.2, `SPECS_PROGRAMME_RELEASE_ROUTES`). Everybody with a
 * role on the programme reads; its Owners and Admins plan, freeze, write and send; which release of a project counts, and
 * whether it is ready, only the project's own Owners and Admins say (`releases.ts`, `weeks.ts`). Each change writes its
 * own activity and audit rows.
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_PROGRAMME_RELEASE_ROUTES } from '@nexgile/platform-client'
import { orgScope, type ResourceRef } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { projectActionsOf } from '../project-requests/store.ts'
import { FREEZES, freezeEnv } from '../releases/routes.ts'
import { EXPORTS } from '../work-items/view-routes.ts'
import type { ProgrammesContext } from './events.ts'
import { releaseCsv, releaseFileName } from './export.ts'
import {
  createProgrammeRelease,
  deleteProgrammeRelease,
  freezeProgrammeRelease,
  leaveOut,
  listProgrammeReleases,
  nameProjectRelease,
  programmeReleaseView,
  releasesOfProject,
  updateProgrammeRelease,
} from './releases.ts'
import { requireProgramme } from './store.ts'
import { deleteWeek, editWeek, listWeeks, readWeek, sendWeek, writeWeek } from './weeks.ts'

type R = typeof SPECS_PROGRAMME_RELEASE_ROUTES

const programmeResource = (i: { params: { programmeId: string; orgId: string } }): ResourceRef => ({ type: 'spec_project', id: i.params.programmeId, orgId: i.params.orgId })
const READ = { authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: programmeResource }, rateLimit: READS, audit: null } as const
const WRITE = { authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: programmeResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

export function programmeReleaseHandlers(deps: AppDeps): Handlers<R> {
  const writes = (ctx: RequestContext): ProgrammesContext => ({ ...specsContext(deps, ctx), notifier: createSpecsNotifier(deps.notifier) })
  /** The live programme of a read, and whether the caller runs it. */
  const programmeOf = async (ctx: RequestContext, tx: OrgTx, programmeId: string) => {
    traceProject(ctx, programmeId)
    const programme = await requireProgramme(tx, programmeId)
    return { programme, mayManage: (await projectActionsOf(tx, programmeId, actorOf(ctx).userId)).has('project.manage') }
  }
  const view = (ctx: RequestContext, tx: OrgTx, p: { programmeId: string; releaseId: string }, mayManage: boolean) =>
    programmeReleaseView(tx, p.programmeId, p.releaseId, actorOf(ctx).userId, deps.now(), mayManage)

  return {
    'specs.programmeReleases.list': {
      ...READ,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const { mayManage } = await programmeOf(ctx, tx, params.programmeId)
        return { items: await listProgrammeReleases(tx, params.programmeId), mayManage }
      },
    },
    'specs.programmeReleases.create': {
      ...WRITE,
      handle: (ctx, { params, body }) => createProgrammeRelease(orgScope(ctx).tx, writes(ctx), actorOf(ctx), params.programmeId, body),
    },
    'specs.programmeReleases.get': {
      ...READ,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return view(ctx, tx, params, (await programmeOf(ctx, tx, params.programmeId)).mayManage)
      },
    },
    'specs.programmeReleases.update': {
      ...WRITE,
      handle: (ctx, { params, body }) => updateProgrammeRelease(orgScope(ctx).tx, writes(ctx), actorOf(ctx), params.programmeId, params.releaseId, body),
    },
    'specs.programmeReleases.delete': {
      ...WRITE,
      async handle(ctx, { params }) {
        await deleteProgrammeRelease(orgScope(ctx).tx, writes(ctx), actorOf(ctx), params.programmeId, params.releaseId)
        return undefined
      },
    },
    'specs.programmeReleases.leaveOut': {
      ...WRITE,
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await leaveOut(tx, writes(ctx), actorOf(ctx), params.programmeId, params.releaseId, params.projectId, body.leftOut)
        return view(ctx, tx, params, true)
      },
    },
    'specs.programmeReleases.freeze': {
      // the freeze runs in a transaction of its own, again after a deadlock
      authz: { ...WRITE.authz, transaction: 'authz-only' },
      rateLimit: FREEZES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        await freezeProgrammeRelease(freezeEnv(deps), writes(ctx), actorOf(ctx), params.orgId, params.programmeId, params.releaseId, body.version)
        return deps.db.withOrg(params.orgId, (tx) => view(ctx, tx, params, true), { name: 'specs.programmes.freeze_answer' })
      },
    },
    'specs.programmeReleases.export': {
      // a file answer: the decision has its own transaction, and the export reads in one of its own
      ...READ,
      authz: { ...READ.authz, transaction: 'authz-only' },
      rateLimit: EXPORTS,
      async handle(ctx, { params, query }) {
        const { programme, out } = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const { programme, mayManage } = await programmeOf(ctx, tx, params.programmeId)
            return { programme, out: await view(ctx, tx, params, mayManage) }
          },
          { name: 'specs.programmes.release_export' },
        )
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: releaseCsv(out, undefined, query.separator), contentType: 'text/csv; charset=utf-8', fileName: releaseFileName(programme.key, out.release.name) }
      },
    },
    'specs.programmeReleases.ofProject': {
      ...READ,
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      async handle(ctx, { params }) {
        return { items: await releasesOfProject(orgScope(ctx).tx, params.projectId) }
      },
    },
    'specs.programmeReleases.name': {
      ...WRITE,
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      handle: (ctx, { params, body }) => nameProjectRelease(orgScope(ctx).tx, writes(ctx), actorOf(ctx), params.projectId, params.releaseId, body),
    },

    'specs.programmeWeeks.list': {
      ...READ,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const { mayManage } = await programmeOf(ctx, tx, params.programmeId)
        return { ...(await listWeeks(tx, params.programmeId, query)), mayManage }
      },
    },
    'specs.programmeWeeks.write': {
      ...WRITE,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return readWeek(tx, params.programmeId, await writeWeek(tx, writes(ctx), actorOf(ctx), params.programmeId), true)
      },
    },
    'specs.programmeWeeks.get': {
      ...READ,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const { mayManage } = await programmeOf(ctx, tx, params.programmeId)
        return readWeek(tx, params.programmeId, params.weekId, mayManage)
      },
    },
    'specs.programmeWeeks.edit': {
      ...WRITE,
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await editWeek(tx, writes(ctx), actorOf(ctx), params.programmeId, params.weekId, body.version, body.markdown)
        return readWeek(tx, params.programmeId, params.weekId, true)
      },
    },
    'specs.programmeWeeks.send': {
      ...WRITE,
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await sendWeek(tx, writes(ctx), actorOf(ctx), params.programmeId, params.weekId, body.version)
        return readWeek(tx, params.programmeId, params.weekId, true)
      },
    },
    'specs.programmeWeeks.delete': {
      ...WRITE,
      async handle(ctx, { params }) {
        await deleteWeek(orgScope(ctx).tx, writes(ctx), actorOf(ctx), params.programmeId, params.weekId)
        return undefined
      },
    },
  }
}
