/**
 * TRC-9 (#936): the routes of restricted sources (`SPECS_RESTRICTED_ROUTES`): the texts that wait for the person who asks, what they
 * choose, and the mark of a document.
 *
 * Everybody who opens a project has their own texts there and nobody else's; whether a text may be written is checked when it is sent,
 * as for the agent that wrote it. Taking a mark away is for the project's Admins (`specs.project.manage`).
 */
import type { SPECS_RESTRICTED_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { runHeldCall } from '../../mcp/approved-call.ts'
import { dbMcpStore } from '../../mcp/store.ts'
import { placeHeldReply, startAgain } from '../agent-jobs/held-reply.ts'
import { agentJobsEnv } from '../agent-jobs/service.ts'
import { SpecsForbidden, SpecsNotFound, specsCheckOf } from '../authz.ts'
import { actorOf, documentResource, projectResource, READS, sharedDocumentResource, traceProject, WRITES } from '../http.ts'
import { decideTexts, heldTextsJson, readTexts, type DecideEnv } from './held.ts'
import { documentRestricted, removeMark } from './marks.ts'

const OWN_ROWS = 'specs/restricted writes its own audit rows (specs.restricted.*) in the transaction of each decision'

export function restrictedHandlers(deps: AppDeps): Handlers<typeof SPECS_RESTRICTED_ROUTES> {
  const check = specsCheckOf(deps)
  const now = () => new Date(deps.now())
  const store = dbMcpStore(deps.db)

  const decideEnv = (ctx: RequestContext, orgId: string): DecideEnv => {
    const { meta } = actorOf(ctx)
    return {
      db: deps.db,
      audit: deps.auditSink,
      now: deps.now,
      makeCall: (row, files) => runHeldCall(deps, store, orgId, row, files, { requestId: ctx.requestId, meta: meta!, log: ctx.log }),
      placeReply: (row, files) => placeHeldReply(agentJobsEnv(), orgId, row, files),
      startAgain: (row) => startAgain(agentJobsEnv(), orgId, row, meta),
    }
  }

  /** False too for somebody the document alone is shared with: the project is not there for them. */
  const mayManage = (tx: OrgTx, ctx: RequestContext, projectId: string): Promise<boolean> =>
    check(tx, actorOf(ctx), 'project.manage', { projectId }).then(
      () => true,
      (err: unknown) => {
        if (err instanceof SpecsForbidden || err instanceof SpecsNotFound) return false
        throw err
      },
    )

  const documentProject = async (tx: OrgTx, documentId: string): Promise<string> =>
    (await tx.named('specs.restricted.document_project')<{ projectId: string }>`select project_id as "projectId" from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`)[0]!.projectId

  return {
    'specs.heldTexts.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const { userId } = actorOf(ctx)
        traceProject(ctx, params.projectId)
        const rows = await readTexts(tx, userId, params.projectId, { chatId: query.chatId, jobId: query.jobId, waiting: query.waiting === '1' }, now())
        return { texts: await heldTextsJson(tx, userId, rows, now()) }
      },
    },

    'specs.heldTexts.decide': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        const { userId, meta } = actorOf(ctx)
        traceProject(ctx, params.projectId)
        return decideTexts(decideEnv(ctx, params.orgId), { orgId: params.orgId, projectId: params.projectId, userId, meta }, body)
      },
    },

    'specs.documentMarks.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const projectId = await documentProject(tx, params.documentId)
        traceProject(ctx, projectId)
        return documentRestricted(tx, params.documentId, actorOf(ctx).userId, await mayManage(tx, ctx, projectId))
      },
    },

    'specs.documentMarks.remove': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const projectId = await documentProject(tx, params.documentId)
        traceProject(ctx, projectId)
        await removeMark(tx, deps.auditSink, actor, { id: params.documentId, projectId }, body.mark, body.reason, now())
        return documentRestricted(tx, params.documentId, actor.userId, true)
      },
    },
  }
}
