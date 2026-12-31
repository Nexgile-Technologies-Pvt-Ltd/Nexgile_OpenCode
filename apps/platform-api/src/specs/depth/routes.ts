/** How complete the features of a project are (EAS-1, DPH-6): packages/platform-client/src/schemas/specs-page-depth.ts. Switch `specs.full_depth`. */
import type { SPECS_PAGE_DEPTH_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { mayReadTests } from '../feature-connected.ts'
import { projectResource, READS, traceProject } from '../http.ts'
import { readerOf } from '../requirement-sources.ts'
import { countFresh } from './fresh.ts'
import { featureNumbers } from './numbers.ts'

export function pageDepthHandlers(deps: AppDeps): Handlers<typeof SPECS_PAGE_DEPTH_ROUTES> {
  return {
    'specs.features.numbers': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { orgId, projectId } = params
        traceProject(ctx, projectId)
        const { userId } = readerOf(ctx.principal)
        const testsOn = deps.flags.isEnabled('specs.tests', { orgId, userId })
        return countFresh(deps.db, { orgId, projectId, userId, name: 'specs.features.numbers' }, async (tx) =>
          featureNumbers(tx, projectId, { userId, tests: await mayReadTests(tx, { userId, principal: ctx.principal, testsOn }, projectId) }),
        )
      },
    },
  }
}
