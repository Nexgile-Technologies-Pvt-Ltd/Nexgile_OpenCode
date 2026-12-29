/**
 * The routes of change requests (SCP-3, `SPECS_CHANGE_REQUEST_ROUTES`; docs/specs/change-requests.md). Everyone who can
 * view the project reads them; `specs.document.edit` writes, sends and copies; the people of a request's own rule decide
 * it (checked in service.ts under the request's lock); `specs.project.manage` keeps the settings and says that one is
 * done. An outside person reaches the requests they are asked to decide on their own page (`authz.guests`), where a
 * member is answered 404. While `specs.change_requests` is off nothing new is written or decided, reopening a phase asks
 * for no request, and what exists can still be read.
 */
import type { SPECS_CHANGE_REQUEST_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { actingOn, approvalActorOf, APPROVAL_CALLS } from '../approvals.ts'
import { sourceMayApprove } from '../approver-rules.ts'
import { SOURCE_READS } from '../demands/handlers.ts'
import { deputiesAt } from '../deputies/store.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specResource, traceProject, WRITES } from '../http.ts'
import { EXPORTS } from '../work-items/view-routes.ts'
import { exportFileName, exportRequests } from './export.ts'
import { gatedSpec, phaseRequests } from './gate.ts'
import { decideAsGuest, getForGuest, listForGuest } from './outside.ts'
import { searchPlaces } from './places.ts'
import { changeRequestsOn, copyRequest, createRequest, decideRequest, deleteRequest, effectNow, finishRequest, getDetail, rightsOn, sendRequest, takeBackRequest, updateRequest, updateSettings, type ChangeRequestsEnv } from './service.ts'
import { changeRequestSettingsOf, listRequests, newestFrozen, quartersOf, summaryJson, turnOf, urgentFixesBeside, verdictsOf } from './store.ts'

export function changeRequestsEnv(deps: AppDeps, ctx?: RequestContext): ChangeRequestsEnv {
  return {
    db: deps.db,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
    now: deps.now,
    notifier: createSpecsNotifier(deps.notifier),
    flagEnabled: (key, who) => deps.flags.isEnabled(key, who),
    onLimit: (limit) => {
      deps.metrics.specsLimitReached.inc({ limit })
      ctx?.log.info('Specs limit reached', { event: 'specs.limit_reached', limit })
    },
  }
}

export function changeRequestHandlers(deps: AppDeps): Handlers<typeof SPECS_CHANGE_REQUEST_ROUTES> {
  const read = { authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: READS, audit: null } as const
  const edit = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  const manage = { ...edit, authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource } } as const
  const guest = { action: 'org.read', orgFrom: 'params.orgId', transaction: 'authz-only', guests: true } as const
  /** These pages are a guest's; a member has the request's own page. */
  const asGuest = <T>(ctx: RequestContext, orgId: string, name: string, run: (tx: Parameters<Parameters<AppDeps['db']['withOrg']>[1]>[0]) => Promise<T>): Promise<T> => {
    if (!ctx.org?.guest) throw new ApiError('not_found')
    return deps.db.withOrg(orgId, run, { userId: actorOf(ctx).userId, name })
  }
  const one = (ctx: RequestContext, projectId: string) => {
    traceProject(ctx, projectId)
    return { tx: orgScope(ctx).tx, env: changeRequestsEnv(deps, ctx), actor: approvalActorOf(ctx) }
  }

  return {
    'specs.changeRequests.list': {
      ...read,
      async handle(ctx, { params, query }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        const rights = await rightsOn(tx, actor, params.projectId)
        const page = await listRequests(tx, params.projectId, query)
        const waiting = page.rows.filter((r) => r.state === 'in_review').map((r) => r.id)
        const verdicts = waiting.length > 0 ? await verdictsOf(tx, waiting) : null
        const [project] = await tx.named('specs.change_requests.list_project')<{ settings: unknown }>`select settings from spec_projects where org_id = ${tx.orgId} and id = ${params.projectId}`
        const settings = changeRequestSettingsOf(project?.settings)
        const [template] = settings.templateId
          ? await tx.named('specs.change_requests.template_name')<{ name: string }>`select name from approval_policy_templates where org_id = ${tx.orgId} and id = ${settings.templateId}`
          : []
        const on = changeRequestsOn(env, params.orgId, actor.userId)
        // whose turn it is, theirs or of whom they stand in for: asked of the requests that wait
        const me = on && sourceMayApprove(actor) && verdicts !== null ? await actingOn(tx, { userId: actor.userId, role: rights.role }, params.projectId, deputiesAt(env, params.orgId)) : null
        return {
          items: page.rows.map((r) => summaryJson(r, me !== null && turnOf(r, verdicts!.get(r.id) ?? [], me) !== null)),
          nextCursor: page.nextCursor,
          counts: page.counts,
          quarters: await quartersOf(tx, params.projectId),
          urgentFixes: await urgentFixesBeside(tx, params.projectId),
          // a template that was deleted since is Standard again
          settings: { required: settings.required, templateId: template ? settings.templateId : null, templateName: template?.name ?? null },
          hasFrozen: (await newestFrozen(tx, params.projectId)) !== null,
          mayCreate: on && rights.allowed.has('document.edit'),
          mayChangeSettings: on && rights.allowed.has('project.manage'),
        }
      },
    },

    'specs.changeRequests.create': {
      ...edit,
      async handle(ctx, { params, body }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        return createRequest(tx, env, actor, params.projectId, body)
      },
    },

    'specs.changeRequests.get': {
      ...read,
      async handle(ctx, { params }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        return getDetail(tx, env, actor, params.projectId, params.number)
      },
    },

    'specs.changeRequests.update': {
      ...edit,
      async handle(ctx, { params, body }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        return updateRequest(tx, env, actor, params.projectId, params.number, body)
      },
    },

    'specs.changeRequests.delete': {
      ...edit,
      async handle(ctx, { params }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        await deleteRequest(tx, env, actor, params.projectId, params.number)
        return undefined
      },
    },

    'specs.changeRequests.effect': {
      // reads the live documents outside a transaction
      authz: { ...read.authz, transaction: 'authz-only' },
      rateLimit: SOURCE_READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return effectNow(changeRequestsEnv(deps, ctx), actorOf(ctx), params.orgId, params.projectId, params.number)
      },
    },

    'specs.changeRequests.send': {
      ...edit,
      authz: { ...edit.authz, transaction: 'authz-only' },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return sendRequest(changeRequestsEnv(deps, ctx), approvalActorOf(ctx), params.orgId, params.projectId, params.number, body)
      },
    },

    'specs.changeRequests.takeBack': {
      ...edit,
      async handle(ctx, { params, body }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        return takeBackRequest(tx, env, actor, params.projectId, params.number, body.version)
      },
    },

    'specs.changeRequests.decide': {
      authz: read.authz,
      rateLimit: APPROVAL_CALLS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        return decideRequest(tx, env, actor, params.projectId, params.number, body)
      },
    },

    'specs.changeRequests.finish': {
      ...manage,
      async handle(ctx, { params }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        return finishRequest(tx, env, actor, params.projectId, params.number)
      },
    },

    'specs.changeRequests.copy': {
      ...edit,
      async handle(ctx, { params }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        return copyRequest(tx, env, actor, params.projectId, params.number)
      },
    },

    'specs.changeRequests.export': {
      // a file answer: the decision has its own transaction, and the export reads and records in one of its own
      authz: { ...read.authz, transaction: 'authz-only' },
      rateLimit: EXPORTS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query }) {
        const actor = actorOf(ctx)
        const env = changeRequestsEnv(deps, ctx)
        const out = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const [project] = await tx.named('specs.change_requests.export_project')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${params.projectId} and archived_at is null`
            if (!project) throw new ApiError('not_found')
            const made = await exportRequests(tx, params.projectId, query)
            await recordSpecsEvent(tx, env.events, {
              projectId: params.projectId,
              verb: 'specs.change_request.exported',
              objectType: 'spec_project',
              objectId: params.projectId,
              ...eventActor(actor),
              data: { project_id: params.projectId, rows: made.rows },
              meta: actor.meta,
            })
            return { csv: made.csv, key: project.key }
          },
          { userId: actor.userId, name: 'specs.changeRequests.export' },
        )
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: out.csv, contentType: 'text/csv; charset=utf-8', fileName: exportFileName(out.key) }
      },
    },

    'specs.changeRequests.places': {
      ...read,
      // reads and cuts up to 200 documents
      rateLimit: SOURCE_READS,
      async handle(ctx, { params, query }) {
        return searchPlaces(one(ctx, params.projectId).tx, params.projectId, query)
      },
    },

    'specs.changeRequests.settings': {
      ...manage,
      async handle(ctx, { params, body }) {
        const { tx, env, actor } = one(ctx, params.projectId)
        return updateSettings(tx, env, actor, params.projectId, body)
      },
    },

    'specs.changeRequests.ofPhase': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const env = changeRequestsEnv(deps, ctx)
        const spec = await gatedSpec(tx, params.specId)
        traceProject(ctx, spec.projectId)
        const rights = await rightsOn(tx, actor, spec.projectId)
        const found = await phaseRequests(tx, env, actor.userId, spec, params.phase)
        return { ...found, mayCreate: changeRequestsOn(env, params.orgId, actor.userId) && rights.allowed.has('document.edit') }
      },
    },

    'guest.changeRequests.list': {
      authz: guest,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => asGuest(ctx, params.orgId, 'guest.changeRequests.list', (tx) => listForGuest(tx, actorOf(ctx).userId)),
    },

    'guest.changeRequests.get': {
      authz: guest,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => asGuest(ctx, params.orgId, 'guest.changeRequests.get', (tx) => getForGuest(tx, actorOf(ctx).userId, params.requestId)),
    },

    'guest.changeRequests.decide': {
      authz: guest,
      rateLimit: APPROVAL_CALLS,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => asGuest(ctx, params.orgId, 'guest.changeRequests.decide', (tx) => decideAsGuest(tx, changeRequestsEnv(deps, ctx), actorOf(ctx), params.requestId, body)),
    },
  }
}
