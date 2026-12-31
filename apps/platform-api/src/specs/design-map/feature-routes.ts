/** The routes of the features on the map (DGN-4): packages/platform-client/src/schemas/specs-map-features.ts. Switch `specs.full_depth`. */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_MAP_FEATURE_ROUTES } from '@nexgile/platform-client'
import { orgScope, scopesOf } from '../../authz/authorize.ts'
import { actionsOf } from '../../drift/differences/rights.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { countFresh } from '../depth/fresh.ts'
import { mayReadTests } from '../feature-connected.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { readerOf } from '../requirement-sources.ts'
import { aboutMap, mapFeatures, placeFeature, type MapReader } from './feature-map.ts'
import { repositoryNames } from './read.ts'
import { mapOptionsOf } from './routes.ts'

export function mapFeatureHandlers(deps: AppDeps): Handlers<typeof SPECS_MAP_FEATURE_ROUTES> {
  const optionsOf = mapOptionsOf(deps)
  const mapReaderOf = async (tx: OrgTx, ctx: RequestContext, orgId: string, projectId: string): Promise<MapReader> => {
    const { userId } = readerOf(ctx.principal)
    const testsOn = deps.flags.isEnabled('specs.tests', { orgId, userId })
    const { isForParts } = await actionsOf(tx, { userId, source: 'person', scopes: scopesOf(ctx.principal) ?? undefined }, projectId)
    return { userId, tests: await mayReadTests(tx, { userId, principal: ctx.principal, testsOn }, projectId), isForParts, runs: ctx.org?.projectGuest === undefined }
  }
  return {
    'specs.mapFeatures.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { orgId, projectId } = params
        traceProject(ctx, projectId)
        return countFresh(deps.db, { orgId, projectId, userId: readerOf(ctx.principal).userId, name: 'specs.mapFeatures.get' }, async (tx) => mapFeatures(tx, projectId, await mapReaderOf(tx, ctx, orgId, projectId), optionsOf(orgId)))
      },
    },

    'specs.mapFeatures.about': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { orgId, projectId } = params
        traceProject(ctx, projectId)
        return deps.db.withOrg(orgId, async (tx) => aboutMap(tx, projectId, await mapReaderOf(tx, ctx, orgId, projectId), optionsOf(orgId), query, () => repositoryNames(tx, projectId)), { userId: readerOf(ctx.principal).userId, name: 'specs.mapFeatures.about' })
      },
    },

    'specs.mapFeatures.place': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const { projectId, places } = await placeFeature(orgScope(ctx).tx, specsContext(deps, ctx), { ...actor, userId: actor.userId! }, params.documentId, body, () => optionsOf(params.orgId))
        traceProject(ctx, projectId)
        return places
      },
    },
  }
}
