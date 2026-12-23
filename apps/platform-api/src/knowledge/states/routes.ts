/**
 * The route by which a person says what a knowledge file is (REG-3, store.ts): a draft, valid, replaced, or none of them.
 * It needs `knowledge.manage` on the file, and for "replaced by" the same as REG-2's decision. The kill switch
 * `specs.knowledge_states` closes it (the route gate).
 */
import type { SPECS_KNOWLEDGE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf } from '../../specs/http.ts'
import { KNOWLEDGE_FILE_RESOURCE } from '../authz.ts'
import { setState } from './store.ts'

export function stateHandlers(deps: AppDeps): Pick<Handlers<typeof SPECS_KNOWLEDGE_ROUTES>, 'specs.knowledge.state.set'> {
  return {
    'specs.knowledge.state.set': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: ({ params }) => ({ type: KNOWLEDGE_FILE_RESOURCE, id: params.fileId, orgId: params.orgId }) },
      rateLimit: { key: 'user', limit: 60, windowSeconds: 60 },
      audit: { none: 'states/store.ts writes specs.knowledge.state_set, and copies/store.ts specs.knowledge.copies_decided, in the transaction of the change' },
      async handle(ctx, { params, body }) {
        const { userId, meta } = actorOf(ctx)
        return { file: await setState(orgScope(ctx).tx, deps.auditSink, { userId, ...(meta ? { meta } : {}) }, params.fileId, body) }
      },
    },
  }
}
