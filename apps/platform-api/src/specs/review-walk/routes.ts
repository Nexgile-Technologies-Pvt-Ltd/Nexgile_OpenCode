/**
 * The routes of going through the findings of a document (RVW-5, `SPECS_REVIEW_WALK_ROUTES`; service.ts). The walk is the work of the
 * project's people: a share of the document is not enough.
 */
import type { ReviewWalk, SPECS_REVIEW_WALK_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf, documentResource, OWN_AUDIT, READS, traceProject, WRITES } from '../http.ts'
import { SUGGESTION_CREATES } from '../suggestions.ts'
import { reviewWalkEnv } from './env.ts'
import { answerStep, askAboutStep, readWalk, skipStep, startWalk, type Seen, type WalkAsked } from './service.ts'

type R = typeof SPECS_REVIEW_WALK_ROUTES

export function reviewWalkHandlers(deps: AppDeps): Handlers<R> {
  const env = reviewWalkEnv(deps)
  const asked = (ctx: RequestContext, params: Pick<WalkAsked, 'orgId' | 'documentId'>): WalkAsked => ({ actor: actorOf(ctx), ...params })
  const shown = async (ctx: RequestContext, seen: Promise<Seen>): Promise<ReviewWalk> => {
    const { projectId, walk } = await seen
    traceProject(ctx, projectId)
    return walk
  }
  const authz = { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' } as const
  return {
    'specs.reviewWalk.get': { authz, rateLimit: READS, audit: null, handle: (ctx, { params }) => shown(ctx, readWalk(env, asked(ctx, params))) },
    'specs.reviewWalk.start': { authz, rateLimit: WRITES, audit: { none: OWN_AUDIT }, handle: (ctx, { params, body }) => shown(ctx, startWalk(env, asked(ctx, params), body)) },
    'specs.reviewWalk.answer': {
      authz,
      rateLimit: SUGGESTION_CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { item, ...seen } = await answerStep(env, asked(ctx, params), body)
        return { item, walk: await shown(ctx, Promise.resolve(seen)) }
      },
    },
    'specs.reviewWalk.skip': { authz, rateLimit: WRITES, audit: { none: 'only the person sees what they skipped' }, handle: (ctx, { params, body }) => shown(ctx, skipStep(env, asked(ctx, params), body.threadId)) },
    'specs.reviewWalk.ask': { authz, rateLimit: WRITES, audit: { none: OWN_AUDIT }, handle: (ctx, { params, body }) => shown(ctx, askAboutStep(env, asked(ctx, params), body)) },
  }
}
