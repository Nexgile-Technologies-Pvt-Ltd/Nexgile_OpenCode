/**
 * The route that asks the agent about comments (RVW-6, `SPECS_COMMENT_CHECK_ROUTES`; service.ts). It is for the project's people: the agent
 * reads the project for them, so a share of the document is not enough, nor is a guest let in.
 */
import type { SPECS_COMMENT_CHECK_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf, documentResource, OWN_AUDIT, traceProject, WRITES } from '../http.ts'
import { commentChecksEnv } from './env.ts'
import { askAgent } from './service.ts'

type R = typeof SPECS_COMMENT_CHECK_ROUTES

export function commentCheckHandlers(deps: AppDeps): Handlers<R> {
  const env = commentChecksEnv(deps)
  return {
    'specs.commentChecks.ask': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { projectId, items, left } = await askAgent(env, { actor: actorOf(ctx), ...params }, body)
        traceProject(ctx, projectId)
        return { items, left }
      },
    },
  }
}
