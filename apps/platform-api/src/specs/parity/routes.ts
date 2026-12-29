/**
 * RPL-1: the `specs.parity.*` routes (`packages/platform-client/src/schemas/specs-parity.ts`). The plan belongs to the
 * project in the path; what a person may see of the old one is decided for each request (`viewerOf`). While the kill
 * switch `specs.parity` is off, plans can be read and exported, and nothing in them changes (the route gates of the
 * registry); the answers then say that the person may change nothing.
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_PARITY_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { runExportFileName } from '../../testing/run-csv.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { parityCsv } from './csv.ts'
import { allItems, itemDetail, itemsJson, listItems, peopleReader, planJson, viewerOf } from './reads.ts'
import { answerDrops, answerProposals, createPlan, decideItems, deletePlan, pairItem, PARITY_FLAG, proveItem, recordParity, undoBatch, updatePlan } from './service.ts'
import { readPlans, syncPlan } from './sync.ts'

/** An export reads the whole plan: 10 a minute a person. */
const EXPORTS: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }

type R = typeof SPECS_PARITY_ROUTES

export function parityHandlers(deps: AppDeps): Handlers<R> {
  const enabled = (orgId: string, userId: string) => deps.flags.isEnabled(PARITY_FLAG, { orgId, userId })
  const at = () => new Date(deps.now())
  const notifier = createSpecsNotifier(deps.notifier)
  const read = { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource } as const
  const edit = { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource } as const

  /** The plan with its items up to date, and what the person may do in it. */
  async function plan(tx: OrgTx, ctx: RequestContext, params: { orgId: string; projectId: string; planId: string }) {
    const actor = actorOf(ctx)
    const row = await syncPlan(tx, params.projectId, params.planId, at())
    if (!row) throw new ApiError('not_found')
    return { row, viewer: await viewerOf(tx, row, { userId: actor.userId }, enabled(params.orgId, actor.userId)) }
  }
  const answer = async (tx: OrgTx, ctx: RequestContext, params: { orgId: string; projectId: string; planId: string }, people = peopleReader(tx)) => {
    const { row, viewer } = await plan(tx, ctx, params)
    return planJson(tx, row, viewer, people)
  }

  return {
    'specs.parity.list': {
      authz: read,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const { userId } = actorOf(ctx)
        const on = enabled(params.orgId, userId)
        const items = []
        const people = peopleReader(tx)
        for (const { id } of await readPlans(tx, params.projectId)) items.push(await answer(tx, ctx, { ...params, planId: id }, people))
        const mine = await viewerOf(tx, { projectId: params.projectId, oldProjectId: null }, { userId }, on)
        return { enabled: on, items, mayCreate: mine.edit }
      },
    },
    'specs.parity.create': {
      authz: edit,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const made = await createPlan(tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, body)
        ctx.log.info('Parity plan started', { event: 'specs.parity_plan.created', plan_id: made.id })
        return answer(tx, ctx, { ...params, planId: made.id })
      },
    },
    'specs.parity.get': {
      authz: read,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => answer(orgScope(ctx).tx, ctx, params),
    },
    'specs.parity.update': {
      authz: edit,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await updatePlan(tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.planId, body)
        return answer(tx, ctx, params)
      },
    },
    'specs.parity.delete': {
      authz: { ...read, action: 'specs.project.manage' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await deletePlan(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.planId)
        ctx.log.info('Parity plan deleted', { event: 'specs.parity_plan.deleted', plan_id: params.planId })
        return undefined
      },
    },
    'specs.parity.items': {
      authz: read,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const { row, viewer } = await plan(tx, ctx, params)
        return listItems(tx, row, viewer, query)
      },
    },
    'specs.parity.item': {
      authz: read,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const { row, viewer } = await plan(tx, ctx, params)
        return itemDetail(tx, row, viewer, params.itemId)
      },
    },
    'specs.parity.pair': {
      authz: edit,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => pairItem(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.planId, params.itemId, body),
    },
    'specs.parity.prove': {
      authz: edit,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => proveItem(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.planId, params.itemId, body),
    },
    'specs.parity.decide': {
      authz: edit,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => decideItems(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.planId, body, notifier),
    },
    // the person named to agree may be a viewer of the project: the service checks who answers
    'specs.parity.second': {
      authz: read,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => answerDrops(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.planId, body),
    },
    'specs.parity.proposals': {
      authz: edit,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => answerProposals(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.planId, body),
    },
    'specs.parity.undo': {
      authz: edit,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => undoBatch(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.planId, body),
    },
    'specs.parity.export': {
      // a file answer: the decision has its own transaction, and the export reads and records in one of its own
      authz: { ...read, transaction: 'authz-only' },
      rateLimit: EXPORTS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query }) {
        const actor = actorOf(ctx)
        const out = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const { row, viewer } = await plan(tx, ctx, params)
            const items = await itemsJson(tx, row, viewer, await allItems(tx, row))
            await recordParity(tx, specsContext(deps, ctx), actor, row, 'specs.parity.exported', { project_id: params.projectId, rows: items.length, old_words: viewer.old })
            return { csv: parityCsv(items, undefined, query.separator), name: row.name }
          },
          { userId: actor.userId, name: 'specs.parity.export' },
        )
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: out.csv, contentType: 'text/csv; charset=utf-8', fileName: runExportFileName(`parity ${out.name}`) }
      },
    },
  }
}
