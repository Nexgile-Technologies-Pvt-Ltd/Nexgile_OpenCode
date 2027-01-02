/**
 * The routes of requests between projects (SGN-5, `SPECS_PROJECT_REQUEST_ROUTES`). The project in the path is the side
 * the caller stands on, so `authorize()` looks at their role there and nowhere else: everyone with a role on it reads its
 * requests; those who edit its work items (`specs.workItem.write`) send, edit and withdraw; its Owners, Admins and the
 * person it names for requests answer (`mayAnswer`); the settings need `specs.project.manage`. A request that has
 * nothing to do with the project answers 404. Each change writes its own activity and audit rows (`service.ts`).
 */
import { PROJECT_REQUEST_LIMITS, type SPECS_PROJECT_REQUEST_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { decodeCursor, encodeCursor } from '../../modules/orgs/store.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, WRITES } from '../http.ts'
import type { WorkItemsContext } from '../work-items/service.ts'
import { acceptRequest, createRequest, moveRequest, refuseRequest, requestWrites, updateRequest, updateRequestSettings, withdrawRequest } from './service.ts'
import { countOpen, dayOf, lateRequest, projectActionsOf, readRequest, readRequestSettings, requestJson, requestsOf, settingsJson, summaryJson, takesRequests, visibleProjectKeys } from './store.ts'
import { holdsWords } from '../../text-search/looked-for.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export function projectRequestHandlers(deps: AppDeps): Handlers<typeof SPECS_PROJECT_REQUEST_ROUTES> {
  const writes = (ctx: RequestContext): WorkItemsContext => ({
    ...requestWrites(deps),
    logger: ctx.log,
    onLimit: (limit) => {
      deps.metrics.specsLimitReached.inc({ limit })
      ctx.log.info('Specs limit reached', { event: 'specs.limit_reached', limit })
    },
  })
  const today = () => dayOf(deps.now())

  const answer = async (ctx: RequestContext, projectId: string, requestId: string) => {
    const { tx } = orgScope(ctx)
    const { row, side } = await readRequest(tx, projectId, requestId)
    return requestJson(tx, row, side, actorOf(ctx).userId, today())
  }
  /** What every route that changes a request declares. */
  const change = {
    authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: projectResource },
    rateLimit: WRITES,
    audit: { none: OWN_AUDIT },
  } as const

  return {
    'specs.projectRequests.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const settings = await readRequestSettings(tx, params.projectId)
        if (!settings) throw new ApiError('not_found')
        const userId = actorOf(ctx).userId
        const after = decodeCursor(query.cursor)
        const own = query.side === 'asked' ? tx.fragment`r.project_id = ${params.projectId}` : tx.fragment`r.to_project_id = ${params.projectId}`
        const shown = query.show === 'open' ? tx.fragment`and r.state in ('sent', 'accepted')` : query.show === 'late' ? tx.fragment`and ${lateRequest(tx, today())}` : query.show ? tx.fragment`and r.state = ${query.show}` : tx.fragment``
        // of a spec: what was asked for it, and for its work items; the other project's specs are not told of
        const spec = query.specId ? (query.side === 'asked' ? tx.fragment`and (r.spec_id = ${query.specId} or i.spec_id = ${query.specId})` : tx.fragment`and a.spec_id = ${query.specId}`) : tx.fragment``
        const from = after ? tx.fragment`and (r.sent_at, r.id) < ('epoch'::timestamptz + ${after.us}::bigint * interval '1 microsecond', ${after.id}::uuid)` : tx.fragment``
        const rows = await requestsOf(tx, tx.fragment`${own} ${shown} ${spec} ${from}`, tx.fragment`order by r.sent_at desc, r.id desc limit ${query.limit + 1}`)
        const items = rows.slice(0, query.limit)
        const last = items.at(-1)
        const keys = await visibleProjectKeys(tx, userId, items.map((r) => (query.side === 'asked' ? r.toProjectId : r.projectId)))
        const actions = await projectActionsOf(tx, params.projectId, userId)
        return {
          items: items.map((r) => summaryJson(r, { side: query.side, today: today(), keys })),
          nextCursor: rows.length > query.limit && last ? encodeCursor(last.sentUs, last.id) : null,
          counts: await countOpen(tx, params.projectId),
          settings: await settingsJson(tx, settings),
          mayAsk: actions.has('workItem.write'),
          mayChangeSettings: actions.has('project.manage'),
        }
      },
    },

    'specs.projectRequests.create': {
      ...change,
      async handle(ctx, { params, body }) {
        return answer(ctx, params.projectId, await createRequest(orgScope(ctx).tx, writes(ctx), actorOf(ctx), params.projectId, body))
      },
    },

    'specs.projectRequests.targets': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const max = PROJECT_REQUEST_LIMITS.targetsPage
        const rows = await tx.named('specs.project_requests.targets')<{ id: string; name: string }>`
          select p.id, p.name from spec_projects p
          where p.org_id = ${tx.orgId} and p.id <> ${params.projectId} and p.archived_at is null and p.kind not in ('org_knowledge', 'private') and ${takesRequests(tx)}
            and ${holdsWords(tx, tx.fragment`p.name`, query.q)}
          order by ${nameOrder(tx, tx.fragment`p.name`)}, p.id limit ${max + 1}`
        const items = rows.slice(0, max)
        const keys = await visibleProjectKeys(tx, actorOf(ctx).userId, items.map((p) => p.id))
        return { items: items.map((p) => ({ ...p, ...(keys.has(p.id) ? { key: keys.get(p.id)! } : {}) })), more: rows.length > max }
      },
    },

    'specs.projectRequests.settings': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => updateRequestSettings(orgScope(ctx).tx, writes(ctx), actorOf(ctx), params.projectId, body),
    },

    'specs.projectRequests.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => answer(ctx, params.projectId, params.requestId),
    },

    'specs.projectRequests.update': {
      ...change,
      async handle(ctx, { params, body }) {
        await updateRequest(orgScope(ctx).tx, writes(ctx), actorOf(ctx), params.projectId, params.requestId, body)
        return answer(ctx, params.projectId, params.requestId)
      },
    },

    'specs.projectRequests.withdraw': {
      ...change,
      async handle(ctx, { params, body }) {
        await withdrawRequest(orgScope(ctx).tx, writes(ctx), actorOf(ctx), params.projectId, params.requestId, body.version)
        return answer(ctx, params.projectId, params.requestId)
      },
    },

    'specs.projectRequests.accept': {
      ...change,
      async handle(ctx, { params, body }) {
        await acceptRequest(orgScope(ctx).tx, writes(ctx), actorOf(ctx), params.projectId, params.requestId, body)
        return answer(ctx, params.projectId, params.requestId)
      },
    },

    'specs.projectRequests.refuse': {
      ...change,
      async handle(ctx, { params, body }) {
        await refuseRequest(orgScope(ctx).tx, writes(ctx), actorOf(ctx), params.projectId, params.requestId, body)
        return answer(ctx, params.projectId, params.requestId)
      },
    },

    'specs.projectRequests.move': {
      ...change,
      async handle(ctx, { params, body }) {
        await moveRequest(orgScope(ctx).tx, writes(ctx), actorOf(ctx), params.projectId, params.requestId, body.version, body.date)
        return answer(ctx, params.projectId, params.requestId)
      },
    },
  }
}
