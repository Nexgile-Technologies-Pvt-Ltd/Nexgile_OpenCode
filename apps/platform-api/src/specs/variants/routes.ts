/**
 * The routes of the variants (SCP-10): packages/platform-client/src/schemas/specs-variants.ts. Kill switch
 * `specs.variants`: while off the list cannot be changed and the marks are only text; both stay.
 */
import type { SPECS_VARIANT_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { variantsOn } from './flag.ts'
import { variantStates } from './state.ts'
import { projectVariants, putVariants } from './store.ts'

/** Reading every document with marks is more work than a list: 60 times a minute a person. */
export const VARIANT_STATE_READS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

export function variantHandlers(deps: AppDeps): Handlers<typeof SPECS_VARIANT_ROUTES> {
  const read = { authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource }, audit: null } as const
  return {
    'specs.variants.get': {
      ...read,
      rateLimit: READS,
      async handle(ctx, { params }) {
        return { enabled: variantsOn(deps.flags, params.orgId, actorOf(ctx).userId), ...(await projectVariants(orgScope(ctx).tx, params.projectId)) }
      },
    },

    'specs.variants.put': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const saved = await putVariants(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, body.dimensions, body.version)
        ctx.log.info('Variants of a project changed', { event: 'specs.variants.changed', project_id: params.projectId })
        return { enabled: true, ...saved }
      },
    },

    'specs.variants.state': {
      ...read,
      rateLimit: VARIANT_STATE_READS,
      handle: (ctx, { params }) => variantStates(orgScope(ctx).tx, params.projectId),
    },
  }
}
