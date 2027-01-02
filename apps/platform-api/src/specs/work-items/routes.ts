/**
 * The work item routes (SPC-10 step 6): list (SPC-11's query, view-routes.ts) and create in a project, then by key (`NEX-12`) or id: read (with the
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
import { findingOfWorkItem } from '../finding-access.ts'
import { activeRunsOfSpec, itemKeysOf, type ActiveRunStatus } from '../../handoff/store.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specResource, specsContext, traceProject, WRITES } from '../http.ts'
import { requestsOfItem } from '../project-requests/links.ts'
import { scopeOn } from '../scope/flag.ts'
import { refuseNotNow } from '../scope/not-now.ts'
import { registerAssumptionsBriefSection } from '../open-points/brief.ts'
import { odditiesForItem, registerOdditiesBriefSection } from '../open-points/oddity-brief.ts'
import { ODDITIES_FLAG } from '../open-points/oddities.ts'
import { assumptionsOfItem } from '../open-points/rests.ts'
import { OPEN_POINTS_FLAG } from '../open-points/service.ts'
import { registerRequestsBriefSection } from '../project-requests/brief.ts'
import { type BriefOptions, buildBrief } from './brief.ts'
import { registerCommentsBriefSection } from './comments-brief.ts'
import { registerRewordedBriefSection } from './reworded-brief.ts'
import { FEATURE_RULES_FLAG } from '../feature-rules.ts'
import { registerRulesBriefSection } from '../feature-rules-agent.ts'
import { registerHoldsBriefSection } from '../holds/agent.ts'
import { registerPastWorkBriefSection } from '../past-work/agent.ts'
import { HOLD_FLAG } from '../holds/service.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import { twoWaysOn } from '../two-ways.ts'
import { RULE_CERTAINTY_FLAG } from '../rule-certainty.ts'
import { registerRuleReasonsBriefSection } from '../rule-reasons/agent.ts'
import { addContext, contextLinkJson, contextReader, contextTargets, readContext, registerContextBriefSection, removeContext } from './context.ts'
import { generateWorkItems } from './generate.ts'
import { workItemsEnv } from './live.ts'
import { listEpics, readWorkPlan } from './plan.ts'
import { listStatuses, replaceStatuses, resetStatuses } from './statuses.ts'
import { tickLine, ticksOfItem } from './ticks.ts'
import { rewordedOf } from './begun-with.ts'
import { workItemViewHandlers } from './view-routes.ts'
import {
  childrenOf,
  commentJson,
  criteriaOfItem,
  dependenciesOf,
  eventJson,
  itemJson,
  itemResource,
  linkJson,
  linksOf,
  listComments,
  listEvents,
  readItem,
  requireItem,
  specInfo, subItemsOf,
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
  itemStillFits,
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
export async function detailJson(tx: OrgTx, row: WorkItemRow, opts: { now?: number; assumptions?: boolean; oddities?: { viewerId: string } | null; brief?: { viewerId: string } & Pick<BriefOptions, 'logger' | 'words' | 'twoWays'> } = {}): Promise<z.input<typeof WorkItemDetail>> {
  const item = itemJson(row)
  // one query at a time: queries sent together on one transaction's connection could hang it until the pool's idle
  // timeout (Bun 1.3.10's SQL), and the job worker stalled after it
  const deps = await dependenciesOf(tx, row.id)
  const links = await linksOf(tx, row.id)
  const children = await childrenOf(tx, row.id)
  const spec = row.specId ? await specInfo(tx, row.specId) : null
  const criteria = await criteriaOfItem(tx, spec, row)
  const ticks = await ticksOfItem(tx, row, criteria)
  const reworded = await rewordedOf(tx, row.id)
  const requests = await requestsOfItem(tx, row.id, opts.now ?? Date.now())
  // REG-4: what its requirements rest on that nobody confirmed (while the organisation has open points)
  const assumptions = opts.assumptions ? await assumptionsOfItem(tx, row) : []
  // IMP-7: what looks wrong in its code, and whether it stays
  const oddities = opts.oddities ? await odditiesForItem(tx, item, opts.oddities.viewerId) : []
  const out: z.input<typeof WorkItemDetail> = {
    ...item,
    waitsFor: deps.waitsFor,
    blocks: deps.blocks.slice(0, 1000),
    links: links.slice(0, WORK_ITEM_LIMITS.linksPerItem).map(linkJson),
    children,
    criteria,
    ...(ticks.length > 0 ? { ticks } : {}),
    ...(reworded ? { reworded } : {}),
    ...(requests ? { requests } : {}),
    ...(assumptions.length > 0 ? { assumptions } : {}),
    ...(oddities.length > 0 ? { oddities } : {}),
  }
  if (opts.brief) out.brief = await buildBrief(tx, { item, spec, criteria, waitsFor: deps.waitsFor, subItems: await subItemsOf(tx, spec, row) }, opts.brief.viewerId, { logger: opts.brief.logger, words: opts.brief.words, twoWays: opts.brief.twoWays })
  return out
}

async function detailOf(tx: OrgTx, id: string, opts: { assumptions: boolean; oddities: { viewerId: string } | null }): Promise<z.input<typeof WorkItemDetail>> {
  const row = await readItem(tx, id)
  if (!row) throw new ApiError('not_found')
  return detailJson(tx, row, opts)
}

const write = { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: itemResource } as const
const view = { action: 'specs.project.view', orgFrom: 'params.orgId', resource: itemResource } as const

export function workItemHandlers(deps: AppDeps): Handlers<R> {
  // SGN-5: the brief says what the item waits for from other projects, and which of their requests it answers
  registerRequestsBriefSection(deps.now)
  // its requirements that have other words than when the work on it began
  registerRewordedBriefSection()
  // what a review found or the team decided on the item since ("Comments")
  registerCommentsBriefSection()
  // IMP-7: and what looks wrong in its code and stays ("Kept on purpose"), before what a long brief may lose
  const oddOn = (orgId: string, userId?: string) => deps.flags.isEnabled(OPEN_POINTS_FLAG, { orgId, ...(userId ? { userId } : {}) }) && deps.flags.isEnabled(ODDITIES_FLAG, { orgId, ...(userId ? { userId } : {}) })
  registerOdditiesBriefSection(oddOn)
  // WI-3: the brief lists the item's Context ("Context")
  registerContextBriefSection()
  // PAS-2: and what was done on its features before the project was planned here ("Earlier work on this feature")
  registerPastWorkBriefSection()
  // IMP-3: and the rules its spec changes ("Rules this spec changes")
  registerRulesBriefSection({ enabled: (orgId) => deps.flags.isEnabled(FEATURE_RULES_FLAG, { orgId }), certainty: (orgId) => deps.flags.isEnabled(RULE_CERTAINTY_FLAG, { orgId }), now: deps.now })
  // IMP-2: and which tests of today's behaviour it changes ("Tests of today's behaviour")
  registerHoldsBriefSection((orgId) => deps.flags.isEnabled(HOLD_FLAG, { orgId }))
  // SOU-5: and who asked for the rules that it changes ("Why these rules are as they are")
  registerRuleReasonsBriefSection((orgId) => deps.flags.isEnabled(FULL_DEPTH_FLAG, { orgId }))
  // REG-4: and the assumptions its requirements rest on ("Assumptions")
  registerAssumptionsBriefSection((orgId) => deps.flags.isEnabled(OPEN_POINTS_FLAG, { orgId }))
  const assumed = (ctx: RequestContext, orgId: string) => {
    const { userId } = actorOf(ctx)
    return { assumptions: deps.flags.isEnabled(OPEN_POINTS_FLAG, { orgId, userId }), oddities: oddOn(orgId, userId) ? { viewerId: userId } : null }
  }
  const knowledgeContext = (ctx: RequestContext) => ({
    audit: deps.auditSink,
    onLimit: (limit: string) => {
      deps.metrics.specsLimitReached.inc({ limit })
      ctx.log.info('Knowledge limit reached', { event: 'specs.limit_reached', limit })
    },
  })
  return {
    ...workItemViewHandlers(deps),

    'specs.workItems.create': {
      authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        // SCP-11: nobody makes an item of requirements that are "not now"
        if (body.specId && scopeOn(deps.flags, params.orgId, actorOf(ctx).userId)) await refuseNotNow(tx, body.specId, body.requirementIds ?? [])
        const { contextDocumentId, ...item } = body
        const row = await createWorkItem(tx, workItemsContext(deps, ctx), actorOf(ctx), params.projectId, item)
        if (!contextDocumentId) return detailJson(tx, row, assumed(ctx, params.orgId))
        // one or both: an item that did not get what it is about is not made
        await addContext(tx, workItemsContext(deps, ctx), knowledgeContext(ctx), actorOf(ctx), row.id, { kind: 'document', targetId: contextDocumentId }, { knowledgeEnabled: false })
        return detailJson(tx, (await readItem(tx, row.id)) ?? row, assumed(ctx, params.orgId))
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
        const item = await detailJson(tx, row, { now: deps.now(), ...assumed(ctx, params.orgId), ...(query.include === 'brief' ? { brief: { viewerId: actorOf(ctx).userId, logger: ctx.log, words: { flagEnabled: (key, who) => deps.flags.isEnabled(key, who), now: deps.now }, twoWays: twoWaysOn(deps.flags, params.orgId, actorOf(ctx).userId) } } : {}) })
        // IMP-10: the finding behind the item, for the finding's people in their own session only
        const finding = ctx.principal.kind === 'user' ? await findingOfWorkItem(tx, row.id, ctx.principal.userId) : null
        return finding ? { ...item, securityFinding: finding } : item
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
        return detailJson(tx, row, assumed(ctx, params.orgId))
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
        return detailJson(tx, row, assumed(ctx, params.orgId))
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
        return detailJson(tx, row, assumed(ctx, params.orgId))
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
        return detailOf(tx, loc.id, assumed(ctx, params.orgId))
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
        return detailOf(tx, loc.id, assumed(ctx, params.orgId))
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

    'specs.workItems.tick': {
      authz: write,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        const row = await tickLine(tx, workItemsContext(deps, ctx), actorOf(ctx), loc.id, body.line, body.ticked)
        return detailJson(tx, row, assumed(ctx, params.orgId))
      },
    },

    'specs.workItems.stillFits': {
      authz: write,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        const row = await itemStillFits(tx, workItemsContext(deps, ctx), actorOf(ctx), loc.id, body.key)
        return detailJson(tx, row, assumed(ctx, params.orgId))
      },
    },

    'specs.workItems.context': {
      authz: view,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        const reader = await contextReader(tx, actorOf(ctx).userId, loc.projectId)
        const { links, notShared, total } = await readContext(tx, reader, { id: loc.id, projectId: loc.projectId })
        return { links: links.map(contextLinkJson), notShared, total }
      },
    },

    'specs.workItems.addContext': {
      authz: write,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        const actor = actorOf(ctx)
        const knowledgeEnabled = deps.flags.isEnabled('specs.knowledge', { orgId: params.orgId, userId: actor.userId })
        const { link, created } = await addContext(tx, workItemsContext(deps, ctx), knowledgeContext(ctx), actor, loc.id, body, { knowledgeEnabled })
        // the same target (and heading) linked already: 200 with that link, not a second one
        return created ? link : new WithStatus(200, link)
      },
    },

    'specs.workItems.removeContext': {
      authz: write,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const loc = await located(ctx, tx, params.key)
        await removeContext(tx, workItemsContext(deps, ctx), knowledgeContext(ctx), actorOf(ctx), loc.id, params.linkId)
        return undefined
      },
    },

    'specs.workItems.contextTargets': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const reader = await contextReader(tx, actorOf(ctx).userId, params.projectId)
        return { items: await contextTargets(tx, reader, params.projectId, query) }
      },
    },

    // WI-4: the project's own statuses (everyone who can view the project reads them; its admins change them)
    'specs.workItemStatuses.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return listStatuses(orgScope(ctx).tx, params.projectId)
      },
    },

    'specs.workItemStatuses.replace': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return replaceStatuses(orgScope(ctx).tx, workItemsContext(deps, ctx), actorOf(ctx), params.projectId, body)
      },
    },

    'specs.workItemStatuses.reset': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return resetStatuses(orgScope(ctx).tx, workItemsContext(deps, ctx), actorOf(ctx), params.projectId)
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

    'specs.workItems.plan': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const plan = await readWorkPlan(orgScope(ctx).tx, params.specId, { scope: scopeOn(deps.flags, params.orgId, actorOf(ctx).userId) })
        if (!plan) throw new ApiError('not_found')
        traceProject(ctx, plan.spec.projectId)
        const runs = await activeRunsOfSpec(orgScope(ctx).tx, params.specId)
        return {
          ...plan,
          runs: runs.map((run) => ({ id: run.id, storyId: run.storyId, itemKeys: itemKeysOf(run), status: run.status as ActiveRunStatus, waitsFor: run.waitsFor, heldBy: run.heldBy, requestedByName: run.requestedByName?.slice(0, 200) ?? null })),
        }
      },
    },

    'specs.workItems.epics': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return listEpics(orgScope(ctx).tx, params.projectId)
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
