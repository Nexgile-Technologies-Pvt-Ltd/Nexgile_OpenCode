/**
 * The routes of one-page summaries (PGE-7; paths, bodies and answers in packages/platform-client/src/schemas/specs-summaries.ts). A summary
 * is a document of the project, so who may read and edit that document may read and answer for the summary; its sources are read as the
 * person who asks.
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_SUMMARY_ROUTES } from '@nexgile/platform-client'
import { callerOf, orgScope } from '../../authz/authorize.ts'
import { feedbackActionsOn } from '../../feedback/authz.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { allowedSpecsActions, documentActionsOf, findLiveProject } from '../authz.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, sharedDocumentResource, specsContext, traceProject, WRITES } from '../http.ts'
import { putOffChanges, saySummaryRight, SUMMARIES_FLAG } from './service.ts'
import { detailOf, findSummary, summariesOf, type SummaryRow } from './store.ts'

export function summaryHandlers(deps: AppDeps): Handlers<typeof SPECS_SUMMARY_ROUTES> {
  const isOn = (orgId: string) => deps.flags.isEnabled(SUMMARIES_FLAG, { orgId })
  const userOf = (ctx: RequestContext): string => {
    const caller = callerOf(ctx.principal)
    if (!caller) throw new ApiError('unauthenticated')
    return caller.userId
  }

  const answer = async (ctx: RequestContext, tx: OrgTx, { documentId, projectId }: Pick<SummaryRow, 'documentId' | 'projectId'>) => {
    traceProject(ctx, projectId)
    const access = await documentActionsOf(tx, ctx.principal, documentId)
    const project = await findLiveProject(tx, projectId)
    const { role, guest, areas } = project ? await allowedSpecsActions(tx, { userId: userOf(ctx) }, project) : { role: null, guest: undefined, areas: undefined }
    const seesFeedback = (await feedbackActionsOn(tx, userOf(ctx), projectId))?.has('feedback.read') ?? false
    // the page alone was shared with somebody: what it was made from is the project's
    return detailOf(tx, documentId, { sees: role === null || guest ? 'page' : areas ? 'parts' : 'project', seesFeedback, mayChange: isOn(tx.orgId) && (access?.actions.has('specs.document.edit') ?? false) })
  }

  return {
    'specs.summaries.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const project = await findLiveProject(tx, params.projectId)
        const allowed = project ? (await allowedSpecsActions(tx, { userId: userOf(ctx) }, project)).allowed : []
        return { items: await summariesOf(tx, params.projectId), mayMake: isOn(params.orgId) && allowed.includes('spec.create') }
      },
    },

    'specs.summaries.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource, guests: true },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await findSummary(tx, params.documentId)
        return { summary: row && (await answer(ctx, tx, row)) }
      },
    },

    'specs.summaries.right': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        return { summary: await answer(ctx, tx, await saySummaryRight(tx, specsContext(deps, ctx), actorOf(ctx), params.documentId, body.sha256)) }
      },
    },

    'specs.summaries.later': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        return { summary: await answer(ctx, tx, await putOffChanges(tx, specsContext(deps, ctx), actorOf(ctx), params.documentId, body.sources)) }
      },
    },
  }
}
