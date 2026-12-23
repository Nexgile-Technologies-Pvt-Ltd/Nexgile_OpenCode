/**
 * The route by which a person says that an uploaded file or a note no longer counts, or counts again (TRC-3, by-hand.ts). It
 * needs `knowledge.manage` on the file. The kill switch `specs.knowledge_withdrawals` closes it (the route gate).
 */
import type { SPECS_KNOWLEDGE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf } from '../../specs/http.ts'
import { KNOWLEDGE_FILE_RESOURCE } from '../authz.ts'
import { markWithdrawn } from './by-hand.ts'

export function withdrawalHandlers(deps: AppDeps): Pick<Handlers<typeof SPECS_KNOWLEDGE_ROUTES>, 'specs.knowledge.withdrawal.set'> {
  return {
    'specs.knowledge.withdrawal.set': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: ({ params }) => ({ type: KNOWLEDGE_FILE_RESOURCE, id: params.fileId, orgId: params.orgId }) },
      rateLimit: { key: 'user', limit: 60, windowSeconds: 60 },
      audit: { none: 'withdrawals/by-hand.ts writes specs.knowledge.withdrawal_set in the transaction of the change' },
      async handle(ctx, { params, body }) {
        const { userId, meta } = actorOf(ctx)
        return { file: await markWithdrawn(orgScope(ctx).tx, deps.auditSink, { userId, ...(meta ? { meta } : {}) }, params.fileId, body) }
      },
    },
  }
}
