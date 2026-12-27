/** The list of all agents (#1770, `STUDIO_AGENT_ROUTES`; docs/agents/agents-list.md): for everybody who may see the projects of the organisation. */
import type { STUDIO_AGENT_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { listAgents } from './service.ts'

export function studioAgentHandlers(_deps: AppDeps): Handlers<typeof STUDIO_AGENT_ROUTES> {
  return {
    'studio.agents.list': {
      authz: { action: 'studio.project.view', orgFrom: 'params.orgId' }, rateLimit: { key: 'user', limit: 240, windowSeconds: 60 }, audit: null,
      handle: (ctx, { query }) => listAgents(orgScope(ctx).tx, query),
    },
  }
}
