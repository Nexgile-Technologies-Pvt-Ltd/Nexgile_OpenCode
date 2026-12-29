/**
 * The routes of the demand lists (SCP-1): packages/platform-client/src/schemas/specs-demands.ts. Kill switch `specs.demands`;
 * who a list is for, what a clause of a contract says besides its words, and what stands outside the contract (SCP-2) have a
 * switch of their own, `specs.contract_scope`. A list that is for named people alone stays so while either is off.
 *
 * They also take the organisation's knowledge project, where its own lists are (SCP-7): every member reads them, and
 * `specs.document.edit` there is its Owners' and Admins'.
 */
import type { OrgTx } from '@nexgile/db'
import { DEMAND_LIMITS, DEMAND_WORKBOOK_MEDIA_TYPE, type SPECS_DEMAND_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RequestContext } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { dayOf } from '../controls/chain.ts'
import { controlsOn } from '../controls/switch.ts'
import { actorOf, demandProjectResource, documentResource, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { changeDemands, createDemand, decideDemands, saysMoreOfClause, updateDemand } from './answers.ts'
import { exportCsv, fillCustomerFile, readWorkbookOf, type WorkbookEnv } from './export.ts'
import { missedOf } from './finds.ts'
import { decideRequirements, documentDemands, linkRequirement, searchRequirements, unlinkRequirement } from './links.ts'
import { createList, deleteList, newEdition, readSections, updateList } from './lists.ts'
import { limitedLists, setPeople } from './people.ts'
import { contractScope, markScope } from './scope.ts'
import { DemandsRefused, sectionReader } from './source.ts'
import { demandPage, demandsJson, listJson, requireDemand, requireList, sectionJson, sectionRows } from './store.ts'
import { askBeforeShowing, askEnv } from '../restricted/ways-out.ts'

export const DEMANDS_FLAG = 'specs.demands'
export const CONTRACT_SCOPE_FLAG = 'specs.contract_scope'

/** Reading a file again is more work than a list: twice a second for a person who goes from section to section. */
export const SOURCE_READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** An export reads the whole list, and the customer's file. */
const EXPORTS: RateLimitRule = { key: 'user', limit: DEMAND_LIMITS.exportsPerMinute, windowSeconds: 60 }

/** Whether the lists can be changed for this person; the agent's tools ask the same. */
export const demandsOn = (flags: AppDeps['flags'], orgId: string | undefined, userId: string) => flags.isEnabled(DEMANDS_FLAG, { ...(orgId ? { orgId } : {}), userId })

export const contractScopeOn = (flags: AppDeps['flags'], orgId: string | undefined, userId: string) =>
  demandsOn(flags, orgId, userId) && flags.isEnabled(CONTRACT_SCOPE_FLAG, { ...(orgId ? { orgId } : {}), userId })

/** Who reads a list as it is now; undefined: everybody of the project. One that is read from a file of a list for named people is for them too. */
const readersOf = async (tx: OrgTx, userId: string, projectId: string, listId: string): Promise<string[] | undefined> =>
  (await listJson(tx, userId, projectId, listId))[0]?.people?.map((p) => p.userId)

export function demandHandlers(deps: AppDeps): Handlers<typeof SPECS_DEMAND_ROUTES> {
  const isOn = (orgId: string, userId: string) => demandsOn(deps.flags, orgId, userId)
  const requireOn = (orgId: string, userId: string) => {
    if (!isOn(orgId, userId)) throw new ApiError('feature_disabled', 'Lists of demands are turned off at the moment.', { details: { flag: DEMANDS_FLAG } })
  }
  const requireScopeOn = (orgId: string, userId: string) => {
    requireOn(orgId, userId)
    if (!contractScopeOn(deps.flags, orgId, userId)) throw new ApiError('feature_disabled', 'The contract scope is turned off at the moment.', { details: { flag: CONTRACT_SCOPE_FLAG } })
  }
  /** Who manages the project is told of the lists for named people, and can change who these are. */
  const mayManage = async (ctx: RequestContext, projectId: string) => {
    const { tx } = orgScope(ctx)
    const project = await findLiveProject(tx, projectId)
    return project !== null && (await allowedSpecsActions(tx, actorOf(ctx), project)).allowed.includes('project.manage')
  }
  const oneDemand = async (ctx: RequestContext, { projectId, listId }: { projectId: string; listId: string }, demandId: string) => {
    const { tx } = orgScope(ctx)
    return (await demandsJson(tx, projectId, [await requireDemand(tx, { id: listId, projectId }, demandId)]))[0]!
  }
  /** SCP-7: the state of a control is worked out, not said. */
  const worksOut = (orgId: string, userId: string) => controlsOn(deps.flags, orgId, userId)
  const workbookEnv = (ctx: RequestContext, orgId: string, name: string): WorkbookEnv => ({
    db: deps.db,
    objects: deps.objects,
    originals: deps.originals,
    withOrg: (fn) => deps.db.withOrg(orgId, fn, { userId: actorOf(ctx).userId, name }),
  })
  const asFile = (ctx: RequestContext) => {
    ctx.responseHeaders.set('Cache-Control', 'private, no-store')
    ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
  }
  return {
    'specs.demandLists.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: demandProjectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { userId } = actorOf(ctx)
        const { tx } = orgScope(ctx)
        return { enabled: isOn(params.orgId, userId), items: await listJson(tx, userId, params.projectId), limited: (await mayManage(ctx, params.projectId)) ? await limitedLists(tx, params.projectId) : [] }
      },
    },

    'specs.demandLists.create': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: demandProjectResource },
      rateLimit: SOURCE_READS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        if (body.people) requireScopeOn(params.orgId, actor.userId)
        else requireOn(params.orgId, actor.userId)
        const { acceptRestricted, ...wanted } = body
        const id = await createList(tx, specsContext(deps, ctx), actor, params.projectId, wanted)
        // TRC-9. Last, so that a file the person may not read is `not_found` first; without their yes nothing is kept
        await askBeforeShowing(tx, askEnv(deps), actor, 'demands', params.projectId, wanted.fileIds, acceptRestricted, await readersOf(tx, actor.userId, params.projectId, id))
        ctx.log.info('Demand list made', { event: 'specs.demand_list.created', project_id: params.projectId, list_id: id })
        return (await listJson(tx, actor.userId, params.projectId, id))[0]!
      },
    },

    'specs.demandLists.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: demandProjectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const [list] = await listJson(orgScope(ctx).tx, actorOf(ctx).userId, params.projectId, params.listId)
        if (!list) throw new ApiError('not_found')
        return list
      },
    },

    'specs.demandLists.update': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: demandProjectResource },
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
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: demandProjectResource },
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

    'specs.demandLists.setPeople': {
      // who manages the project does it without being on the list; that is asked in `setPeople`
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        requireScopeOn(params.orgId, actor.userId)
        const { acceptRestricted, ...wanted } = body
        const wider = await setPeople(tx, specsContext(deps, ctx), actor, params.projectId, params.listId, await mayManage(ctx, params.projectId), wanted)
        // TRC-9: more people read what its files demand, and a source or a label may still keep the files themselves from them
        if (wider) await askBeforeShowing(tx, askEnv(deps), actor, 'demands', params.projectId, wider.files, acceptRestricted, wider.people)
        ctx.log.info('People of a demand list changed', { event: 'specs.demand_list.people_changed', project_id: params.projectId, list_id: params.listId })
        return { list: (await listJson(tx, actor.userId, params.projectId, params.listId))[0] ?? null }
      },
    },

    'specs.demandLists.newEdition': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: demandProjectResource },
      rateLimit: SOURCE_READS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        const { acceptRestricted, ...wanted } = body
        await newEdition(tx, specsContext(deps, ctx), actor, params.projectId, params.listId, wanted)
        // TRC-9. Last, so that a file the person may not read is `not_found` first; without their yes nothing is kept
        await askBeforeShowing(tx, askEnv(deps), actor, 'demands', params.projectId, wanted.fileIds, acceptRestricted, await readersOf(tx, actor.userId, params.projectId, params.listId))
        ctx.log.info('Demand list is read again', { event: 'specs.demand_list.edition_started', project_id: params.projectId, list_id: params.listId })
        return (await listJson(tx, actor.userId, params.projectId, params.listId))[0]!
      },
    },

    'specs.demandSections.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: demandProjectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const list = await requireList(tx, params.projectId, params.listId)
        return { items: (await sectionRows(tx, list.id, list.edition)).map(sectionJson) }
      },
    },

    'specs.demandSections.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: demandProjectResource },
      rateLimit: SOURCE_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const list = await requireList(tx, params.projectId, params.listId)
        const [section] = await sectionRows(tx, list.id, list.edition, { ids: [params.sectionId] })
        if (!section) throw new ApiError('not_found')
        try {
          const source = await sectionReader(tx, actorOf(ctx).userId, params.projectId)(section)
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
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: demandProjectResource },
      rateLimit: SOURCE_READS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        return readSections(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, params.listId, body)
      },
    },

    'specs.demands.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: demandProjectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const list = await requireList(tx, params.projectId, params.listId)
        return demandPage(tx, list, query)
      },
    },

    'specs.demands.create': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: demandProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        const id = await createDemand(tx, specsContext(deps, ctx), actor, params.projectId, params.listId, body)
        return oneDemand(ctx, params, id)
      },
    },

    'specs.demands.update': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: demandProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        if (saysMoreOfClause(body)) requireScopeOn(params.orgId, actor.userId)
        else requireOn(params.orgId, actor.userId)
        await updateDemand(tx, specsContext(deps, ctx), actor, params.projectId, params.listId, params.demandId, body, worksOut(params.orgId, actor.userId))
        return oneDemand(ctx, params, params.demandId)
      },
    },

    'specs.demands.decide': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: demandProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        return decideDemands(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, params.listId, body.decision, body.demandIds)
      },
    },

    'specs.demands.changeMany': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: demandProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        return changeDemands(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, params.listId, body, worksOut(params.orgId, actor.userId))
      },
    },

    'specs.demandLinks.create': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: demandProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        await linkRequirement(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, params.listId, params.demandId, body)
        return oneDemand(ctx, params, params.demandId)
      },
    },

    'specs.demandLinks.delete': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: demandProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        await unlinkRequirement(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, params.listId, params.demandId, params.linkId)
        return oneDemand(ctx, params, params.demandId)
      },
    },

    'specs.demandLinks.decide': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: demandProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireOn(params.orgId, actor.userId)
        return decideRequirements(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, params.listId, body.decision, body.linkIds)
      },
    },

    'specs.demandRequirements.search': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      // reads and cuts up to 200 documents
      rateLimit: SOURCE_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        return searchRequirements(orgScope(ctx).tx, params.projectId, query.q ?? '')
      },
    },

    'specs.documentDemands.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return documentDemands(orgScope(ctx).tx, params.documentId, worksOut(params.orgId, actorOf(ctx).userId) ? dayOf(new Date(deps.now())) : null)
      },
    },

    'specs.contractScope.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        return { enabled: contractScopeOn(deps.flags, params.orgId, actorOf(ctx).userId), ...(await contractScope(orgScope(ctx).tx, params.projectId, query)) }
      },
    },

    'specs.contractScope.mark': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        requireScopeOn(params.orgId, actor.userId)
        return markScope(orgScope(ctx).tx, specsContext(deps, ctx), actor, params.projectId, body)
      },
    },

    'specs.demandLists.exportCsv': {
      // a file answer: the decision has its own transaction, and the export reads and records in one of its own
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: demandProjectResource, transaction: 'authz-only' },
      rateLimit: EXPORTS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query }) {
        const actor = actorOf(ctx)
        const out = await workbookEnv(ctx, params.orgId, 'specs.demands.export_csv').withOrg((tx) => exportCsv(tx, specsContext(deps, ctx), actor, params.projectId, params.listId, worksOut(params.orgId, actor.userId) ? dayOf(new Date(deps.now())) : null, query.separator))
        asFile(ctx)
        return { body: out.csv, contentType: 'text/csv; charset=utf-8', fileName: out.fileName }
      },
    },

    'specs.demandLists.workbook': {
      // the file's bytes are read between two transactions
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: demandProjectResource, transaction: 'authz-only' },
      rateLimit: EXPORTS,
      audit: null,
      async handle(ctx, { params, query }) {
        return readWorkbookOf(workbookEnv(ctx, params.orgId, 'specs.demands.workbook'), params, actorOf(ctx).userId, query.fileId)
      },
    },

    'specs.demandLists.fillWorkbook': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: demandProjectResource, transaction: 'authz-only' },
      rateLimit: EXPORTS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const out = await fillCustomerFile(workbookEnv(ctx, params.orgId, 'specs.demands.fill_workbook'), specsContext(deps, ctx), actorOf(ctx), params, body)
        asFile(ctx)
        return { body: out.bytes, contentType: DEMAND_WORKBOOK_MEDIA_TYPE, fileName: out.fileName }
      },
    },
  }
}
