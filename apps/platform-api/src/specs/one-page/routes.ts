/** One page for each feature (DPH-7): packages/platform-client/src/schemas/specs-one-page.ts. Switch `specs.full_depth`. */
import type { SPECS_ONE_PAGE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { documentResource, READS, traceProject } from '../http.ts'
import { featureNext } from './next.ts'

export function onePageHandlers(_deps: AppDeps): Handlers<typeof SPECS_ONE_PAGE_ROUTES> {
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
  }
}
