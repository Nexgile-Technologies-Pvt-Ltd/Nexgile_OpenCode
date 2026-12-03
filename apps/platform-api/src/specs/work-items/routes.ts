/**
 * The work item routes (SPC-10 step 6): list and create in a project, then by key (`NEX-12`) or id: read (with the
 * brief on `?include=brief`), change, cancel, restore, delete, "waits for", links, history and discussion; and
 * generation from a spec's `tasks.md` ("Create work items"), which opens its own transactions (generate.ts), so its
 * route decides in one (`transaction: 'authz-only'`).
 *
 * `authorize()` resolves the key to its project (records.ts's `spec_work_item` resolver) before a handler runs: viewers
 * read, editors write (`specs.workItem.write`), admins delete (`specs.workItem.delete`), commenters comment
 * (`specs.document.comment`), and a key of another organisation or of a project the caller cannot see answers 404.
 * Each change writes its activity and audit rows itself (service.ts), so the routes declare `audit: { none }`.
 */
import { WORK_ITEM_LIMITS, type SPECS_WORK_ITEM_ROUTES, type WorkItemDetail } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import { WithStatus, type Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specResource, specsContext, traceProject, WRITES } from '../http.ts'
import { buildBrief } from './brief.ts'
import { generateWorkItems } from './generate.ts'
import { workItemsEnv } from './live.ts'
import {
  childrenOf,
  commentJson,
  criteriaText,
  dependenciesOf,
  eventJson,
  itemJson,
  itemResource,
  linkJson,
  linksOf,
  listComments,
  listEvents,
  listItems,
  readItem,
  requireItem,
  specInfo,
  type ItemLocation,
  type WorkItemRow,
} from './records.ts'
import {
  addComment,
  addDependency,
  addLink,
  cancelWorkItem,
  createWorkItem,
  deleteWorkItem,
  removeDependency,
  removeLink,
  restoreWorkItem,
  updateWorkItem,
  type WorkItemsContext,
} from './service.ts'

type R = typeof SPECS_WORK_ITEM_ROUTES

/** The service context of a request: the specs context, the comments' rate limit and the request's log. */
export function workItemsContext(deps: AppDeps, ctx: RequestContext): WorkItemsContext {
  const base = specsContext(deps, ctx)
  return {
    audit: base.audit,
    now: deps.now,
    // service.ts logs `specs.limit_reached` itself
    onLimit: (limit) => deps.metrics.specsLimitReached.inc({ limit }),
    onActivityJob: base.onActivityJob,
    rateLimits: deps.rateLimitStore,
    logger: ctx.log,
    notifier: createSpecsNotifier(deps.notifier),
  }
}

/** The item the route names, with the project on the request span (404 when it went away since `authorize()`). */
async function located(ctx: RequestContext, tx: OrgTx, key: string): Promise<ItemLocation> {
  const loc = await requireItem(tx, key)
  traceProject(ctx, loc.projectId)
  return loc
}

/** The item as its page shows it: dependencies both ways, links, children, linked criteria, and the brief when asked. */
export async function detailJson(tx: OrgTx, row: WorkItemRow, opts: { brief?: { viewerId: string; logger: Pick<Logger, 'warn'> } } = {}): Promise<z.input<typeof WorkItemDetail>> {
  const item = itemJson(row)
  const [deps, links, children, spec] = await Promise.all([dependenciesOf(tx, row.id), linksOf(tx, row.id), childrenOf(tx, row.id), row.specId ? specInfo(tx, row.specId) : Promise.resolve(null)])
  const criteria = criteriaText(spec, row.requirementIds)
  const out: z.input<typeof WorkItemDetail> = {
    ...item,
    waitsFor: deps.waitsFor,
    blocks: deps.blocks.slice(0, 1000),
    links: links.slice(0, WORK_ITEM_LIMITS.linksPerItem).map(linkJson),
    children,
    criteria,
  }
  if (opts.brief) out.brief = await buildBrief(tx, { item, spec, criteria, waitsFor: deps.waitsFor }, opts.brief.viewerId, { logger: opts.brief.logger })
  return out
}

async function detailOf(tx: OrgTx, id: string): Promise<z.input<typeof WorkItemDetail>> {
  const row = await readItem(tx, id)
  if (!row) throw new ApiError('not_found')
  return detailJson(tx, row)
}

const write = { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: itemResource } as const
const view = { action: 'specs.project.view', orgFrom: 'params.orgId', resource: itemResource } as const

export function workItemHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.workItems.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const actor = actorOf(ctx)
        const page = await listItems(orgScope(ctx).tx, params.projectId, {
          ...(query.status ? { status: query.status } : {}),
          ...(query.assignee ? { assignee: query.assignee === 'me' ? actor.userId : query.assignee } : {}),
          ...(query.specId ? { specId: query.specId } : {}),
          ...(query.label ? { label: query.label } : {}),
          ...(query.phase ? { phase: query.phase } : {}),
          ...(query.q ? { q: query.q } : {}),
          limit: query.limit,
          ...(query.cursor ? { cursor: query.cursor } : {}),
        })
        return { items: page.items.map(itemJson), nextCursor: page.nextCursor }
      },
    },

    'specs.workItems.create': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const row = await createWorkItem(tx, workItemsContext(deps, ctx), actorOf(ctx), params.projectId, body)
        return detailJson(tx, row)
      },
    },

    'specs.workItems.get': {
      authz: view,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        const row = await readItem(tx, loc.id)
        if (!row) throw new ApiError('not_found')
        return detailJson(tx, row, query.include === 'brief' ? { brief: { viewerId: actorOf(ctx).userId, logger: ctx.log } } : {})
      },
    },

    'specs.workItems.update': {
      authz: write,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        const row = await updateWorkItem(tx, workItemsContext(deps, ctx), actorOf(ctx), loc.id, body)
        return detailJson(tx, row)
      },
    },

    'specs.workItems.cancel': {
      authz: write,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        const row = await cancelWorkItem(tx, workItemsContext(deps, ctx), actorOf(ctx), loc.id, body.version, { children: body.children === true })
        return detailJson(tx, row)
      },
    },

    'specs.workItems.restore': {
      authz: write,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        const row = await restoreWorkItem(tx, workItemsContext(deps, ctx), actorOf(ctx), loc.id, body.version)
        return detailJson(tx, row)
      },
    },

    'specs.workItems.delete': {
      authz: { action: 'specs.workItem.delete', orgFrom: 'params.orgId', resource: itemResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        await deleteWorkItem(tx, workItemsContext(deps, ctx), actorOf(ctx), loc.id)
        return undefined
      },
    },

    'specs.workItems.addDependency': {
      authz: write,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        await addDependency(tx, workItemsContext(deps, ctx), actorOf(ctx), loc.id, body.waitsFor)
        return detailOf(tx, loc.id)
      },
    },

    'specs.workItems.removeDependency': {
      authz: write,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        await removeDependency(tx, workItemsContext(deps, ctx), actorOf(ctx), loc.id, params.otherKey)
        return detailOf(tx, loc.id)
      },
    },

    'specs.workItems.addLink': {
      authz: write,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        const { link, created } = await addLink(tx, workItemsContext(deps, ctx), actorOf(ctx), loc.id, body)
        // the same pull request or thread linked already: 200 with that link, not a second one
        return created ? linkJson(link) : new WithStatus(200, linkJson(link))
      },
    },

    'specs.workItems.removeLink': {
      authz: write,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        await removeLink(tx, workItemsContext(deps, ctx), actorOf(ctx), loc.id, params.linkId)
        return undefined
      },
    },

    'specs.workItems.events': {
      authz: view,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        const page = await listEvents(tx, loc.id, { limit: query.limit, ...(query.cursor ? { cursor: query.cursor } : {}) })
        return { items: page.items.map(eventJson), nextCursor: page.nextCursor }
      },
    },

    'specs.workItems.comments': {
      authz: view,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        const page = await listComments(tx, loc.id, { limit: query.limit, ...(query.cursor ? { cursor: query.cursor } : {}) })
        return { items: page.items.map(commentJson), nextCursor: page.nextCursor }
      },
    },

    'specs.workItems.generate': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const env = workItemsEnv(deps)
        return generateWorkItems({ ...env, work: workItemsContext(deps, ctx), logger: ctx.log }, params.orgId, params.specId, actorOf(ctx))
      },
    },

    'specs.workItems.comment': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: itemResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        return commentJson(await addComment(tx, workItemsContext(deps, ctx), actorOf(ctx), loc.id, body))
      },
    },
  }
}
