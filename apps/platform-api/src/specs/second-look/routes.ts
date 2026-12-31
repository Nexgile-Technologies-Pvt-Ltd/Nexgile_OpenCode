/** The routes of a second look at a feature's code (RUL-6, `SPECS_SECOND_LOOK_ROUTES`; service.ts). What the code does is for people of the project: a share of the document is not enough. */
import type { SPECS_SECOND_LOOK_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf, documentResource, OWN_AUDIT, READS, traceProject, WRITES } from '../http.ts'
import { secondLookEnv } from './env.ts'
import { readLook, startLook, takeRules, type LookAsked, type Seen } from './service.ts'

type R = typeof SPECS_SECOND_LOOK_ROUTES

export function secondLookHandlers(deps: AppDeps): Handlers<R> {
  const env = secondLookEnv(deps)
  const asked = (ctx: RequestContext, params: Pick<LookAsked, 'orgId' | 'documentId'>): LookAsked => ({ principal: ctx.principal, actor: actorOf(ctx), ...params })
  const answer = async (ctx: RequestContext, seen: Promise<Seen>) => {
    const { projectId, look } = await seen
    traceProject(ctx, projectId)
    return look
  }
  // the Git host may be asked what the person can open: the decision has its own transaction, and the rows their own
  const on = { orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' } as const
  return {
    'specs.secondLook.get': {
      authz: { action: 'specs.document.read', ...on },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => answer(ctx, readLook(env, asked(ctx, params))),
    },

    'specs.secondLook.start': {
      authz: { action: 'specs.document.suggest', ...on },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => answer(ctx, startLook(env, asked(ctx, params), body?.model)),
    },

    'specs.secondLook.take': {
      authz: { action: 'specs.document.suggest', ...on },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { projectId, taken } = await takeRules(env, asked(ctx, params), body)
        traceProject(ctx, projectId)
        return taken
      },
    },
  }
}
