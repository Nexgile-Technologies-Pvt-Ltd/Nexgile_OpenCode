/** The routes of the one-page summaries (PGE-7, `SPECS_SUMMARY_ROUTES`; service.ts). */
import type { SPECS_SUMMARY_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, traceProject, WRITES } from '../http.ts'
import { versionsEnv } from '../versions/routes.ts'
import { confirmSummary, getSummary, summariesOf, type SummariesEnv } from './service.ts'

export function summaryHandlers(deps: AppDeps): Handlers<typeof SPECS_SUMMARY_ROUTES> {
  const env = (ctx: RequestContext): SummariesEnv => ({ deps, versions: versionsEnv(deps), logger: ctx.log })
  return {
    'specs.summaries.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { projectId, summary } = await getSummary(orgScope(ctx).tx, { deps }, actorOf(ctx), params.documentId)
        traceProject(ctx, projectId)
        return summary
      },
    },
    'specs.summaries.confirm': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { projectId, summary } = await confirmSummary(env(ctx), actorOf(ctx), params.orgId, params.documentId, body)
        traceProject(ctx, projectId)
        return summary
      },
    },
    'specs.summaries.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return summariesOf(orgScope(ctx).tx, { deps }, actorOf(ctx), params.projectId)
      },
    },
  }
}
