/**
 * The routes of the questions about sources (TRC-5, `SPECS_SOURCE_QUESTIONS_ROUTES`; docs/specs/sources.md). While
 * `specs.knowledge_owners` or `specs.requirement_sources` is off every route answers 403 `feature_disabled`; the comments
 * that were made stay ordinary comments.
 */
import type { SPECS_SOURCE_QUESTIONS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { ownersOn } from '../../knowledge/owners/switch.ts'
import { commentActorOf, commentResource } from '../comments.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, traceProject, WRITES } from '../http.ts'
import { waitingQuestions } from './list.ts'
import { askAboutSource, questionsEnv, questionTo, takeReply } from './service.ts'

type R = typeof SPECS_SOURCE_QUESTIONS_ROUTES

export function sourceQuestionHandlers(deps: AppDeps): Handlers<R> {
  const env = () => questionsEnv(deps)
  const requireOn = (ctx: RequestContext, orgId: string) => {
    if (!ownersOn(orgId) || !deps.flags.isEnabled('specs.requirement_sources', { orgId, userId: actorOf(ctx).userId })) throw new ApiError('feature_disabled')
  }
  return {
    'specs.sourceQuestions.get': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        requireOn(ctx, params.orgId)
        return questionTo(orgScope(ctx).tx, ctx.principal, params.documentId, params.sourceId)
      },
    },

    'specs.sourceQuestions.ask': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        requireOn(ctx, params.orgId)
        const view = await askAboutSource(env(), ctx.principal, commentActorOf(ctx), params.orgId, params.documentId, params.sourceId, body.question)
        traceProject(ctx, view.projectId)
        return view
      },
    },

    'specs.sourceQuestions.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        requireOn(ctx, params.orgId)
        traceProject(ctx, params.projectId)
        return waitingQuestions(orgScope(ctx).tx, ctx.principal, actorOf(ctx).userId, { projectId: params.projectId, mine: query.mine === 'true', limit: query.limit, cursor: query.cursor, now: new Date(deps.now()) })
      },
    },

    'specs.sourceQuestions.takeReply': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: commentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        requireOn(ctx, params.orgId)
        const { projectId, source } = await takeReply(env(), ctx.principal, actorOf(ctx), params.orgId, params.commentId)
        traceProject(ctx, projectId)
        return source
      },
    },
  }
}
