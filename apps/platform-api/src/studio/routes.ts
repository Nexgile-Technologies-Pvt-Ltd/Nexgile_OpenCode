/**
 * The routes of Studio (STU-1, `STUDIO_ROUTES`; docs/adr/0033-studio-runtime-and-adk.md). Each route id starts with
 * `studio.`, so the flag `studio.enabled` refuses all of them while it is off (flags/registry.ts).
 */
import type { STUDIO_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { releaseApprovalOf, studioActionsOf } from './rights.ts'

export function studioHandlers(_deps: AppDeps): Handlers<typeof STUDIO_ROUTES> {
  return {
    'studio.home.get': {
      authz: { action: 'studio.project.view', orgFrom: 'params.orgId' },
      rateLimit: { key: 'user', limit: 600, windowSeconds: 60 },
      audit: null,
      async handle(ctx) {
        const { tx, standing } = orgScope(ctx)
        const { personal, releaseApproval } = await releaseApprovalOf(tx)
        return { actions: studioActionsOf(standing, personal), releaseApproval }
      },
    },
  }
}
