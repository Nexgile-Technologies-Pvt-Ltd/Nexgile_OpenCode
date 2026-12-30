/** How complete the features of a project are (EAS-1, DPH-6): packages/platform-client/src/schemas/specs-page-depth.ts. Switch `specs.full_depth`. */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_PAGE_DEPTH_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { CATCH_UP_IN_REQUEST, catchUpDocumentFacts, hasFactsBehind } from '../document-facts.ts'
import { mayReadTests } from '../feature-connected.ts'
import { actorOf, projectResource, READS, traceProject } from '../http.ts'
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
        const { userId } = actorOf(ctx)
        const testsOn = deps.flags.isEnabled('specs.tests', { orgId, userId })
        const inOrg = <T>(fn: (tx: OrgTx) => Promise<T>) => deps.db.withOrg(orgId, fn, { userId, name: 'specs.features.numbers' })
        // a page that was written, or a case that was answered, a moment ago
        if (await inOrg((tx) => hasFactsBehind(tx, projectId))) await catchUpDocumentFacts(deps.db, orgId, { projectId }, CATCH_UP_IN_REQUEST)
        return inOrg(async (tx) => featureNumbers(tx, projectId, { userId, tests: await mayReadTests(tx, { userId, principal: ctx.principal, testsOn }, projectId) }))
      },
    },
  }
}
