/** The routes of "Why?" beside a rule (DBR-3.2, `SPECS_RULE_WHY_ROUTES`; service.ts). Lines of code and what was written about them are for people of the project: a share of the document is not enough. */
import type { SPECS_RULE_WHY_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf, documentResource, OWN_AUDIT, READS, traceProject, WRITES } from '../http.ts'
import { registerExplainRuleKind } from './kind.ts'
import { askWhy, keepReason, readWhy, ruleWhyEnv, type WhyAsked } from './service.ts'

type R = typeof SPECS_RULE_WHY_ROUTES

export function ruleWhyHandlers(deps: AppDeps): Handlers<R> {
  registerExplainRuleKind()
  const env = ruleWhyEnv(deps)
  const asked = (ctx: RequestContext, params: Pick<WhyAsked, 'orgId' | 'documentId' | 'ruleId'>): WhyAsked => ({ principal: ctx.principal, actor: actorOf(ctx), ...params })
  const answer = async <T extends { projectId: string; why: unknown }>(ctx: RequestContext, seen: Promise<T>): Promise<T['why']> => {
    const { projectId, why } = await seen
    traceProject(ctx, projectId)
    return why
  }
  // the Git host may be asked what the person can open: the decision has its own transaction, and the rows their own
  const on = { orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' } as const
  return {
    'specs.ruleWhy.get': {
      authz: { action: 'specs.document.read', ...on },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => answer(ctx, readWhy(env, asked(ctx, params))),
    },

    'specs.ruleWhy.ask': {
      authz: { action: 'specs.document.suggest', ...on },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params }) => answer(ctx, askWhy(env, asked(ctx, params))),
    },

    'specs.ruleWhy.keep': {
      authz: { action: 'specs.document.edit', ...on },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => answer(ctx, keepReason(env, asked(ctx, params), body.jobId)),
    },
  }
}
