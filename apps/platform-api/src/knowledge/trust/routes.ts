/**
 * The route by which a person says how much one knowledge file counts (SRC-16, store.ts). It needs `knowledge.manage` on the
 * file; what only an Owner or Admin of the organisation may say is refused in the store. The kill switch
 * `specs.knowledge_trust` closes it (the route gate). A source's level is a field of `specs.knowledge.sources.update`.
 */
import type { SPECS_KNOWLEDGE_ROUTES } from '@nexgile/platform-client'
import { authorize, orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf } from '../../specs/http.ts'
import { KNOWLEDGE_FILE_RESOURCE } from '../authz.ts'
import { setFileTrust } from './store.ts'

export function trustHandlers(deps: AppDeps): Pick<Handlers<typeof SPECS_KNOWLEDGE_ROUTES>, 'specs.knowledge.trust.set'> {
  return {
    'specs.knowledge.trust.set': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: ({ params }) => ({ type: KNOWLEDGE_FILE_RESOURCE, id: params.fileId, orgId: params.orgId }) },
      rateLimit: { key: 'user', limit: 60, windowSeconds: 60 },
      audit: { none: 'trust/store.ts writes specs.knowledge.trust_set in the transaction of the change' },
      async handle(ctx, { params, body }) {
        const { userId, meta } = actorOf(ctx)
        const admin = (await authorize(ctx, 'knowledge.connect', { orgId: params.orgId })).allow
        return { file: await setFileTrust(orgScope(ctx).tx, deps.auditSink, { userId, ...(meta ? { meta } : {}) }, params.fileId, body, admin) }
      },
    },
  }
}
