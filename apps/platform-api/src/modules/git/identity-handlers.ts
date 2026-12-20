/**
 * BRN-4: a person's own GitHub account, and the organisation setting "Agents read only repositories the person can open
 * on the Git host" (packages/platform-client/src/schemas/git-identities.ts has the routes).
 *
 * GET    /api/v1/me/git-identities                 me.gitIdentities.list    the signed-in person
 * POST   /api/v1/me/git-identities/github          me.gitIdentities.link    the signed-in person (503 without the App)
 * DELETE /api/v1/me/git-identities/github          me.gitIdentities.unlink  the signed-in person (404 when none)
 * GET    /api/v1/orgs/:orgId/git/settings          git.settings.get         repo.list (every member)
 * PUT    /api/v1/orgs/:orgId/git/settings          git.settings.update      git.installation.manage (owners, admins)
 *
 * The link's callback is PLT-05's `git.callback` (handlers.ts asks `isLinkCallback` first). Turning the setting off
 * deletes the agent workspaces that held only some people's repositories (agent-workspace.ts
 * `retireAccessWorkspaces`), after the change commits.
 */
import type { ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../identity/store.ts'
import { orgGitSettings, putOrgGitSettings } from './git-settings.ts'
import { gitIdentitiesOf, startLink, unlinkGitHub } from './github/identity-link.ts'

type Routes = typeof ROUTES

const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Links a person may start per 10 minutes (each is a trip to GitHub). */
export const LINK_STARTS_PER_10_MINUTES = 10

const OWN_AUDIT = 'the git module writes its own audit rows in the same transaction as the change'

const signedIn = (ctx: RequestContext): string => {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return ctx.principal.userId
}

export function gitIdentityHandlers(deps: AppDeps): {
  'me.gitIdentities.list': HandlerDef<Routes['me.gitIdentities.list']>
  'me.gitIdentities.link': HandlerDef<Routes['me.gitIdentities.link']>
  'me.gitIdentities.unlink': HandlerDef<Routes['me.gitIdentities.unlink']>
  'git.settings.get': HandlerDef<Routes['git.settings.get']>
  'git.settings.update': HandlerDef<Routes['git.settings.update']>
} {
  const git = deps.git
  return {
    'me.gitIdentities.list': {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const identities = await gitIdentitiesOf(git, signedIn(ctx))
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { identities, github: { available: git.app !== null } }
      },
    },

    'me.gitIdentities.link': {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: { key: 'user', limit: LINK_STARTS_PER_10_MINUTES, windowSeconds: 600 },
      audit: { none: 'the link is audited when GitHub sends the person back (user.git_identity_linked)' },
      async handle(ctx) {
        const url = await startLink(git, signedIn(ctx))
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { url }
      },
    },

    'me.gitIdentities.unlink': {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx) {
        const gone = await unlinkGitHub(git, ctx, signedIn(ctx))
        if (!gone) throw new ApiError('not_found', 'No GitHub account is linked.')
        ctx.log.info('GitHub account unlinked', { event: 'github_link_removed' })
        return undefined
      },
    },

    'git.settings.get': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return orgGitSettings(tx)
      },
    },

    'git.settings.update': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const userId = signedIn(ctx)
        const { settings, changed } = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const out = await putOrgGitSettings(tx, userId, body.agentReadsPersonAccess, new Date(deps.now()))
            if (out.changed) {
              await deps.auditSink.record(
                {
                  action: 'git.settings_changed',
                  orgId: tx.orgId,
                  actor: { type: 'user', id: userId },
                  target: { type: 'organization', id: tx.orgId },
                  outcome: 'success',
                  details: { agent_reads_person_access: out.settings.agentReadsPersonAccess },
                  requestId: ctx.requestId,
                  ip: ctx.clientIp,
                  userAgent: cut(ctx.headers.get('user-agent'), 512),
                },
                tx,
              )
            }
            return out
          },
          { userId, name: 'git.settings.update' },
        )
        if (changed) {
          ctx.log.info('Organisation Git settings changed', { event: 'git.settings_changed', org_id: params.orgId, agent_reads_person_access: settings.agentReadsPersonAccess })
          // after the commit: every person's next turn runs on the project's own agent workspace again
          if (!settings.agentReadsPersonAccess) {
            try {
              const n = await deps.runners.retireAccessWorkspaces(params.orgId, { userId, requestId: ctx.requestId })
              if (n > 0) ctx.log.info('Limited agent workspaces deleted', { event: 'git.person_access_workspaces_deleted', org_id: params.orgId, workspaces: n })
            } catch (err) {
              // the setting is off either way: a workspace left over is idle and goes with the 90-day retention
              ctx.log.warn('Limited agent workspaces were not deleted', { event: 'git.person_access_workspaces_failed', org_id: params.orgId, detail: err instanceof Error ? err.name : 'error' })
            }
          }
        }
        return settings
      },
    },
  }
}
