/**
 * The route by which a person says from which and until which day a knowledge file holds (TRC-4, by-hand.ts). It needs
 * `knowledge.manage` on the file. The kill switch `specs.knowledge_validity` closes it (the route gate).
 */
import type { SPECS_KNOWLEDGE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf } from '../../specs/http.ts'
import { KNOWLEDGE_FILE_RESOURCE } from '../authz.ts'
import { setValidity } from './by-hand.ts'

export function validityHandlers(deps: AppDeps): Pick<Handlers<typeof SPECS_KNOWLEDGE_ROUTES>, 'specs.knowledge.validity.set'> {
  return {
    'specs.knowledge.validity.set': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: ({ params }) => ({ type: KNOWLEDGE_FILE_RESOURCE, id: params.fileId, orgId: params.orgId }) },
      rateLimit: { key: 'user', limit: 60, windowSeconds: 60 },
      audit: { none: 'validity/by-hand.ts writes specs.knowledge.validity_set in the transaction of the change' },
      async handle(ctx, { params, body }) {
        const { userId, meta } = actorOf(ctx)
        return { file: await setValidity(orgScope(ctx).tx, deps.auditSink, { userId, ...(meta ? { meta } : {}) }, params.fileId, body) }
      },
    },
  }
}
