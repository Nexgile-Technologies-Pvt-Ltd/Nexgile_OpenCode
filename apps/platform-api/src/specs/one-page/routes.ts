/** One page for each feature (DPH-7): packages/platform-client/src/schemas/specs-one-page.ts. Switch `specs.full_depth`. */
import type { SPECS_ONE_PAGE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { commentsEnv } from '../comments.ts'
import { CATCH_UP_IN_REQUEST, catchUpDocumentFacts } from '../document-facts.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, specsContext, traceProject } from '../http.ts'
import { joinPair, takeJoinBack, type JoinEnv } from './join.ts'
import { featurePairs } from './join-list.ts'
import { featureNext } from './next.ts'

/** A project from before has up to 200 pairs, and each is a call of its own. */
const JOINS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }

export function onePageHandlers(deps: AppDeps): Handlers<typeof SPECS_ONE_PAGE_ROUTES> {
  const env = (ctx: Parameters<typeof specsContext>[1]): JoinEnv => ({
    db: deps.db,
    specs: specsContext(deps, ctx),
    comments: commentsEnv(deps),
    maxDocumentBytes: deps.config.specs.maxDocumentBytes,
    logger: deps.logger,
  })
  return {
    'specs.features.next': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { projectId, next } = await featureNext(orgScope(ctx).tx, params.documentId)
        traceProject(ctx, projectId)
        return next
      },
    },

    'specs.featurePairs.list': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        // a list of tasks or a design that is the empty beginning only is none
        await catchUpDocumentFacts(deps.db, params.orgId, { projectId: params.projectId }, CATCH_UP_IN_REQUEST)
        return featurePairs(orgScope(ctx).tx, params.projectId, deps.now())
      },
    },

    'specs.featurePairs.join': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: JOINS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return joinPair(env(ctx), params.orgId, actorOf(ctx), { projectId: params.projectId, ...body })
      },
    },

    'specs.featurePairs.takeBack': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: JOINS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return takeJoinBack(env(ctx), params.orgId, actorOf(ctx), params.projectId, body.joinId)
      },
    },
  }
}
