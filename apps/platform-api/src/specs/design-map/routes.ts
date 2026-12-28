/**
 * MAP-1's routes (`SPECS_DESIGN_MAP_ROUTES`): a level of the map of a project's system, and "Update from the code".
 *
 * Whoever reads the project's designs sees the whole map: within a project no design is closed to some of its readers. A
 * guest of single documents, and somebody who works in one area only, have no right on the project's designs: 403 or 404, as
 * on the list of designs. A source of an oddity that is not theirs is not named here at all.
 *
 * `fromCode` reads the Git hosts and writes suggestions, each in its own transaction; what it does is in from-code/propose.ts. `change` writes
 * what a form of the map says into its document (change.ts).
 */
import { DESIGN_MAP_LIMITS, type SPECS_DESIGN_MAP_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { specsCheckOf } from '../authz.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { ODDITIES_FLAG } from '../open-points/oddities.ts'
import { OPEN_POINTS_FLAG } from '../open-points/service.ts'
import { suggestionsEnv } from '../suggestions.ts'
import { buildMap, levelOf } from './build.ts'
import { changeMap } from './change.ts'
import { FROM_CODE, updateFromCode } from './from-code/propose.ts'
import { readMap, type MapOptions } from './read.ts'

/** Each may read every connected repository and write a suggestion for each part. */
const FROM_CODE_REQUESTS: readonly RateLimitRule[] = [{ key: 'user', limit: DESIGN_MAP_LIMITS.fromCodePerMinute, windowSeconds: 60 }]

export function designMapHandlers(deps: AppDeps): Handlers<typeof SPECS_DESIGN_MAP_ROUTES> {
  const optionsOf = (orgId: string): MapOptions => ({
    integrations: deps.flags.isEnabled('specs.integration_sheets', { orgId }),
    oddities: deps.flags.isEnabled(OPEN_POINTS_FLAG, { orgId }) && deps.flags.isEnabled(ODDITIES_FLAG, { orgId }),
  })
  return {
    'specs.designMap.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const map = levelOf(buildMap(await readMap(orgScope(ctx).tx, params.projectId, optionsOf(params.orgId))), query.level)
        if (!map) throw new ApiError('not_found', 'The map has no such part. It may have another name by now: open the whole system.')
        return map
      },
    },

    'specs.designMap.fromCode': {
      // the Git hosts are read and suggestions are written, each in its own transaction
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: FROM_CODE_REQUESTS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const env = { ...coverageEnv(deps), suggestions: suggestionsEnv(deps), specs: specsContext(deps, ctx), check: specsCheckOf(deps) }
        return updateFromCode(env, { ...actorOf(ctx), userId: actorOf(ctx).userId!, ...FROM_CODE }, params, optionsOf(params.orgId))
      },
    },

    'specs.designMap.change': {
      // the text of a live document is changed, and its suggestion is kept, each in its own transaction
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const env = { suggestions: suggestionsEnv(deps), specs: specsContext(deps, ctx), check: specsCheckOf(deps) }
        return changeMap(env, { ...actorOf(ctx), userId: actorOf(ctx).userId! }, params, body, optionsOf(params.orgId))
      },
    },
  }
}
