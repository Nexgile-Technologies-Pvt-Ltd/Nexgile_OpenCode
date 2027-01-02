/**
 * PAS-1, PAS-2: the `specs.pastWork.*` routes (`packages/platform-client/src/schemas/specs-past-work.ts`). Everyone who reads the
 * project's documents reads the past work, but for what comes from a repository that they may not open (BRN-4); who edits the documents
 * has it read, stops and deletes it; who may make work items corrects it, takes it over and takes that back. While the switch
 * `specs.full_depth` is off it can be read, stopped, deleted and taken back, and nothing starts and no work item is made of it (the route
 * gate of the registry, and work.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { PAST_WORK_LIMITS, type PastWork, type PastWorkTaken, type SPECS_PAST_WORK_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { hostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { personScopeCheck } from '../agent-jobs/person-scope.ts'
import { allowedSpecsActions, findLiveProject, projectPeople } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { workItemsContext } from '../work-items/routes.ts'
import { correctPastWork } from './correct.ts'
import { FULL_DEPTH_FLAG } from './events.ts'
import { leftToBuild, makeLeftItems } from './left-to-build.ts'
import { itemOf, itemsPage, leftOutPage, yearsOf } from './reads.ts'
import { deleteReading, pastWorkJson, readingFor, startReading, stopReading } from './service.ts'
import { readPastWork } from './store.ts'
import { takeBack, takeOver, type Taken } from './taking-over.ts'
import { compareNames } from '../../text-search/name-order.ts'

type R = typeof SPECS_PAST_WORK_ROUTES
type In = { orgId: string; projectId: string }

/** Some of those who may take it over, by name: whom a person asks who may not. */
async function approversOf(tx: OrgTx, project: NonNullable<Awaited<ReturnType<typeof findLiveProject>>>): Promise<string[]> {
  const names = [...(await projectPeople(tx, project)).values()].flatMap((p) => (p.name && p.actions.has('workItem.write') ? [p.name] : []))
  return names.sort(compareNames).slice(0, PAST_WORK_LIMITS.approvers)
}

/** What somebody else changed since is deleted only by who may delete work items. */
async function requireDelete(tx: OrgTx, userId: string, projectId: string): Promise<void> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  if (!(await allowedSpecsActions(tx, { userId }, project)).allowed.includes('workItem.delete')) throw new ApiError('forbidden')
}

export function pastWorkHandlers(deps: AppDeps): Handlers<R> {
  // which repositories a person may open is asked on the Git host: each handler has a transaction of its own after it
  const read = { authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' }, rateLimit: READS, audit: null } as const
  const edit = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  const write = { authz: { action: 'specs.workItem.write', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  const personScope = personScopeCheck({ db: deps.db, git: deps.git })

  const inOrg = <T>(ctx: RequestContext, { orgId }: In, name: string, fn: (tx: OrgTx) => Promise<T>) => deps.db.withOrg(orgId, fn, { userId: actorOf(ctx).userId, name: `specs.past_work.${name}` })
  const scopeOf = (ctx: RequestContext, { orgId, projectId }: In) => personScope({ orgId, projectId, userId: actorOf(ctx).userId })

  async function answer(ctx: RequestContext, params: In): Promise<PastWork> {
    const { userId } = actorOf(ctx)
    const scope = await scopeOf(ctx, params)
    return inOrg(ctx, params, 'get', async (tx) => {
      const project = await findLiveProject(tx, params.projectId)
      if (!project) throw new ApiError('not_found')
      const { allowed } = await allowedSpecsActions(tx, { userId }, project)
      const mayTakeOver = allowed.includes('workItem.write')
      return pastWorkJson(tx, project.id, {
        scope,
        enabled: deps.flags.isEnabled(FULL_DEPTH_FLAG, { orgId: tx.orgId, userId }),
        mayRun: allowed.includes('document.edit'),
        mayTakeOver,
        mayDelete: allowed.includes('workItem.delete'),
        approvers: mayTakeOver ? [] : await approversOf(tx, project),
      })
    })
  }
  /** Changes what the person sees of the reading, whose row is held meanwhile. */
  async function changeSeen<T>(ctx: RequestContext, params: In, name: string, make: (tx: OrgTx, found: NonNullable<Awaited<ReturnType<typeof readingFor>>>) => Promise<T>): Promise<T> {
    return inReading(ctx, params, name, async (tx, found) => {
      // who changes the reading or something below it holds its row (store.ts)
      const past = await readPastWork(tx, found.past.id, { lock: true })
      if (!past || !(await findLiveProject(tx, params.projectId))) throw new ApiError('not_found')
      return make(tx, { ...found, past })
    })
  }
  const taken = async (ctx: RequestContext, params: In, { items, phases, kept }: Taken): Promise<PastWorkTaken> => ({ items, phases, kept, pastWork: await answer(ctx, params) })
  /** What is in the reading, for one who sees it; 404 when the history was never read. */
  async function inReading<T>(ctx: RequestContext, params: In, name: string, fn: (tx: OrgTx, found: NonNullable<Awaited<ReturnType<typeof readingFor>>>) => Promise<T>): Promise<T> {
    const scope = await scopeOf(ctx, params)
    return inOrg(ctx, params, name, async (tx) => {
      const found = await readingFor(tx, params.projectId, scope)
      if (!found) throw new ApiError('not_found')
      return fn(tx, found)
    })
  }
  const change = (ctx: RequestContext, params: In, name: string, make: (tx: OrgTx, sctx: SpecsContext, actor: SpecsChangeActor) => Promise<void>) =>
    inOrg(ctx, params, name, async (tx) => {
      if (!(await findLiveProject(tx, params.projectId))) throw new ApiError('not_found')
      await make(tx, specsContext(deps, ctx), actorOf(ctx))
    })

  return {
    'specs.pastWork.get': { ...read, handle: (ctx, { params }) => answer(ctx, params) },
    'specs.pastWork.items': { ...read, handle: (ctx, { params, query }) => inReading(ctx, params, 'items', (tx, { past, visible }) => itemsPage(tx, past, visible, query)) },
    'specs.pastWork.item': {
      ...read,
      handle: (ctx, { params }) =>
        inReading(ctx, params, 'item', async (tx, { past, visible }) => {
          const item = await itemOf(tx, past, visible, params.itemId)
          if (!item) throw new ApiError('not_found')
          return item
        }),
    },
    'specs.pastWork.leftOut': { ...read, handle: (ctx, { params, query }) => inReading(ctx, params, 'left_out', (tx, { past, visible }) => leftOutPage(tx, past.id, visible, query)) },
    'specs.pastWork.years': { ...read, handle: (ctx, { params, query }) => inReading(ctx, params, 'years', (tx, { past, visible }) => yearsOf(tx, past.id, visible, query.tz ?? 'UTC')) },
    'specs.pastWork.start': {
      ...edit,
      async handle(ctx, { params, body }) {
        await change(ctx, params, 'start', (tx, sctx, actor) => startReading(tx, sctx, actor, () => refuseWhenNotReady(tx, params.projectId, hostedModelGate(deps)), params.projectId, body))
        return answer(ctx, params)
      },
    },
    'specs.pastWork.stop': {
      ...edit,
      async handle(ctx, { params }) {
        await change(ctx, params, 'stop', (tx, sctx, actor) => stopReading(tx, sctx, actor, params.projectId))
        return answer(ctx, params)
      },
    },
    'specs.pastWork.correct': {
      ...write,
      async handle(ctx, { params, body }) {
        await changeSeen(ctx, params, 'correct', (tx, { past, visible }) => correctPastWork(tx, specsContext(deps, ctx), actorOf(ctx), past, visible, body))
        return answer(ctx, params)
      },
    },
    'specs.pastWork.takeOver': {
      ...write,
      handle: async (ctx, { params, body }) => taken(ctx, params, await changeSeen(ctx, params, 'take_over', (tx, { past, visible }) => takeOver(tx, workItemsContext(deps, ctx), actorOf(ctx), past, visible, body.tz ?? 'UTC'))),
    },
    'specs.pastWork.takeBack': {
      ...write,
      handle: async (ctx, { params, body }) =>
        taken(
          ctx,
          params,
          await changeSeen(ctx, params, 'take_back', async (tx, { past, visible }) => {
            const changedToo = body.changedToo ?? false
            if (changedToo) await requireDelete(tx, actorOf(ctx).userId, params.projectId)
            return takeBack(tx, workItemsContext(deps, ctx), actorOf(ctx), past, visible, changedToo)
          }),
        ),
    },
    'specs.pastWork.leftToBuild': { ...read, handle: (ctx, { params }) => inOrg(ctx, params, 'left_to_build', (tx) => leftToBuild(tx, params.projectId)) },
    'specs.pastWork.makeItems': {
      ...write,
      handle: (ctx, { params, body }) =>
        inOrg(ctx, params, 'make_items', (tx) => {
          const onLimit = (limit: string) => deps.metrics.specsLimitReached.inc({ limit })
          return makeLeftItems(tx, workItemsContext(deps, ctx), { audit: deps.auditSink, onLimit }, actorOf(ctx), params.projectId, body.requirements)
        }),
    },
    'specs.pastWork.delete': {
      ...edit,
      async handle(ctx, { params }) {
        await change(ctx, params, 'delete', (tx, sctx, actor) => deleteReading(tx, sctx, actor, params.projectId))
        return undefined
      },
    },
  }
}
