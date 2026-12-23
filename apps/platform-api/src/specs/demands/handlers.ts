/** The routes of the demand lists (SCP-1): packages/platform-client/src/schemas/specs-demands.ts. Kill switch `specs.demands`. */
import type { SPECS_DEMAND_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { createDemand, decideDemands, updateDemand } from './answers.ts'
import { missedOf } from './finds.ts'
import { createList, deleteList, newEdition, readSections, updateList } from './lists.ts'
import { DemandsRefused, sectionReader } from './source.ts'
import { demandJson, demandPage, listJson, requireDemand, requireList, sectionJson, sectionRows } from './store.ts'

export const DEMANDS_FLAG = 'specs.demands'

/** Reading a file again is more work than a list: twice a second for a person who goes from section to section. */
export const SOURCE_READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

/** Whether the lists can be changed for this person; the agent's tools ask the same. */
export const demandsOn = (flags: AppDeps['flags'], orgId: string | undefined, userId: string) => flags.isEnabled(DEMANDS_FLAG, { ...(orgId ? { orgId } : {}), userId })

export function demandHandlers(deps: AppDeps): Handlers<typeof SPECS_DEMAND_ROUTES> {
  const isOn = (orgId: string, userId: string) => demandsOn(deps.flags, orgId, userId)
  const requireOn = (orgId: string, userId: string) => {
    if (!isOn(orgId, userId)) throw new ApiError('feature_disabled', 'Lists of demands are turned off at the moment.', { details: { flag: DEMANDS_FLAG } })
  }
  return {
    'specs.demandLists.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { userId } = actorOf(ctx)
        return { enabled: isOn(params.orgId, userId), items: await listJson(orgScope(ctx).tx, userId, params.projectId) }
      },
    },

    'specs.demandLists.create': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: SOURCE_READS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        const id = await createList(tx, specsContext(deps, ctx), actor, params.projectId, body)
        ctx.log.info('Demand list made', { event: 'specs.demand_list.created', project_id: params.projectId, list_id: id })
        return (await listJson(tx, actor.userId, params.projectId, id))[0]!
      },
    },

    'specs.demandLists.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const [list] = await listJson(orgScope(ctx).tx, actorOf(ctx).userId, params.projectId, params.listId)
        if (!list) throw new ApiError('not_found')
        return list
      },
    },

    'specs.demandLists.update': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        await updateList(tx, specsContext(deps, ctx), actor, params.projectId, params.listId, body)
        return (await listJson(tx, actor.userId, params.projectId, params.listId))[0]!
      },
    },

    'specs.demandLists.delete': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        await deleteList(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, params.listId)
        ctx.log.info('Demand list deleted', { event: 'specs.demand_list.deleted', project_id: params.projectId, list_id: params.listId })
        return undefined
      },
    },

    'specs.demandLists.newEdition': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: SOURCE_READS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        await newEdition(tx, specsContext(deps, ctx), actor, params.projectId, params.listId, body)
        ctx.log.info('Demand list is read again', { event: 'specs.demand_list.edition_started', project_id: params.projectId, list_id: params.listId })
        return (await listJson(tx, actor.userId, params.projectId, params.listId))[0]!
      },
    },

    'specs.demandSections.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const list = await requireList(tx, params.projectId, params.listId)
        return { items: (await sectionRows(tx, list.id, list.edition)).map(sectionJson) }
      },
    },

    'specs.demandSections.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: SOURCE_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const list = await requireList(tx, params.projectId, params.listId)
        const [section] = await sectionRows(tx, list.id, list.edition, { ids: [params.sectionId] })
        if (!section) throw new ApiError('not_found')
        try {
          const source = await sectionReader(tx, actorOf(ctx).userId)(section)
          const missed = await missedOf(tx, section.id, source)
          return { section: sectionJson(section), text: source.text, missed: missed.map(({ number, text, kind }) => ({ number, text, kind })) }
        } catch (err) {
          // the file is not theirs to open, or has another text now: how many demands the section has can still be read
          if (err instanceof DemandsRefused) return { section: sectionJson(section), text: null, missed: [] }
          throw err
        }
      },
    },

    'specs.demandSections.read': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: SOURCE_READS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        return readSections(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, params.listId, body)
      },
    },

    'specs.demands.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const list = await requireList(tx, params.projectId, params.listId)
        return demandPage(tx, list.id, query)
      },
    },

    'specs.demands.create': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        const id = await createDemand(tx, specsContext(deps, ctx), actor, params.projectId, params.listId, body)
        return demandJson(await requireDemand(tx, params.listId, id))
      },
    },

    'specs.demands.update': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        await updateDemand(tx, specsContext(deps, ctx), actor, params.projectId, params.listId, params.demandId, body)
        return demandJson(await requireDemand(tx, params.listId, params.demandId))
      },
    },

    'specs.demands.decide': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        return decideDemands(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, params.listId, body.decision, body.demandIds)
      },
    },
  }
}
