/** How far each project is (`STUDIO_PROGRESS_ROUTES`; docs/agents/projects.md, "The five steps"): for everybody who may see the projects of the organisation. */
import type { STUDIO_PROGRESS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { progressOf } from './service.ts'

export function studioProgressHandlers(deps: AppDeps): Handlers<typeof STUDIO_PROGRESS_ROUTES> {
  return {
    'studio.progress.list': {
      authz: { action: 'studio.project.view', orgFrom: 'params.orgId' }, rateLimit: { key: 'user', limit: 240, windowSeconds: 60 }, audit: null,
      handle: (ctx, { query }) => progressOf(orgScope(ctx).tx, query, deps.now()),
    },
  }
}
