/** The routes of the alerts beside a page (PGE-6, `SPECS_PAGE_ALERT_ROUTES`; service.ts). */
import type { SPECS_PAGE_ALERT_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { actorOf, documentResource, OWN_AUDIT, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { answerAlert, readAlerts, tellKeeper, type AlertsAsked, type PageAlertsEnv } from './service.ts'

/** Each is a message to somebody. */
export const TELLS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }

export function pageAlertHandlers(deps: AppDeps): Handlers<typeof SPECS_PAGE_ALERT_ROUTES> {
  const env = (ctx: RequestContext): PageAlertsEnv => ({ db: deps.db, deps, events: specsContext(deps, ctx), notifier: createSpecsNotifier(deps.notifier), logger: ctx.log })
  const asked = (ctx: RequestContext, { orgId, documentId }: Pick<AlertsAsked, 'orgId' | 'documentId'>): AlertsAsked => ({ actor: actorOf(ctx), orgId, documentId })
  const authz = { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' } as const
  return {
    'specs.alerts.get': {
      authz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { projectId, alerts } = await readAlerts(env(ctx), asked(ctx, params))
        traceProject(ctx, projectId)
        return alerts
      },
    },
    'specs.alerts.answer': {
      authz,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { projectId, alerts } = await answerAlert(env(ctx), asked(ctx, params), params.kind, body)
        traceProject(ctx, projectId)
        return alerts
      },
    },
    'specs.alerts.tell': {
      authz,
      rateLimit: TELLS,
      audit: { none: 'sends one message to who looks after the page; nothing of the page changes' },
      async handle(ctx, { params }) {
        const { projectId, told } = await tellKeeper(env(ctx), asked(ctx, params), params.kind)
        traceProject(ctx, projectId)
        return told
      },
    },
  }
}
