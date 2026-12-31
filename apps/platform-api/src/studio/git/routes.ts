/**
 * The routes of a project's repository (STU-11, `STUDIO_GIT_ROUTES`; docs/agents/git.md). Every member sees how far it is; Owners and
 * Admins connect and disconnect, because it gives everybody who can read the repository the package; whoever may edit the package decides
 * what happens when both sides changed.
 */
import type { STUDIO_GIT_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { githubNotConfigured } from '../../modules/git/index.ts'
import { assertHostOn, repoSyncHost } from '../../specs/repo-sync/hosts.ts'
import { studioEnv } from '../env.ts'
import { actorOf, standingIn } from '../projects/routes.ts'
import { makeForProject, ownersFor } from './make.ts'
import { connectGit, decideGit, disconnectGit, gitOf, lookAtGit, type GitServiceEnv } from './service.ts'
import type { StudioGitEnv } from './env.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each one makes something at the host. */
const MAKES: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }
/** Each look asks the host. */
const LOOKS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const MANAGE = { action: 'studio.git.manage', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.git.* audit row in the transaction of the change (none when nothing changed)' } as const

/** What the job needs (main.ts). */
export function studioGitEnv(deps: AppDeps): StudioGitEnv {
  return {
    ...studioEnv(deps), notifier: deps.notifier,
    encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain),
    decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
    db: deps.db,
    places: deps.packagePlaces,
    host: repoSyncHost(deps, 'spec_export'),
    enabled: (orgId) => deps.flags.isEnabled('studio.enabled', { orgId }),
    hasBranches: (orgId) => deps.flags.isEnabled('studio.gaps.lib', { orgId }),
    publicUrl: deps.config.publicUrl,
    logger: deps.logger,
  }
}

export function studioGitHandlers(deps: AppDeps): Handlers<typeof STUDIO_GIT_ROUTES> {
  const env: GitServiceEnv = {
    ...studioEnv(deps), notifier: deps.notifier,
    encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain),
    decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
    hasBranches: (orgId) => deps.flags.isEnabled('studio.gaps.lib', { orgId }),
    assertHost(who, provider) {
      if (provider === 'github' && !deps.git.app) throw githubNotConfigured()
      if (provider === 'azure_devops' || provider === 'bitbucket') assertHostOn(deps, who, provider)
    },
  }

  return {
    'studio.git.get': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => gitOf(orgScope(ctx).tx, params.projectId, deps.now()),
    },
    'studio.git.connect': {
      authz: MANAGE,
      rateLimit: CHANGES,
      audit: OWN_ROWS,
      handle: (ctx, { params, body }) => connectGit(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body),
    },
    'studio.git.disconnect': {
      authz: MANAGE,
      rateLimit: CHANGES,
      audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await disconnectGit(env, orgScope(ctx).tx, actorOf(ctx), params.projectId)
        return undefined
      },
    },
    'studio.git.look': {
      authz: EDIT,
      rateLimit: LOOKS,
      audit: { none: 'changes nothing by itself: a version that it finds writes studio.version.saved' },
      handle: (ctx, { params }) => lookAtGit(env, orgScope(ctx).tx, params.projectId),
    },
    'studio.git.owners': {
      authz: MANAGE,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => ownersFor(deps, orgScope(ctx).tx, params.projectId),
    },
    'studio.git.make': {
      // the host is asked between two transactions
      authz: { ...MANAGE, transaction: 'authz-only' },
      rateLimit: MAKES,
      audit: OWN_ROWS,
      handle: (ctx, { params, body }) => makeForProject(deps, env, actorOf(ctx), { orgId: params.orgId, requestId: ctx.requestId }, params.projectId, body),
    },
    'studio.git.decide': {
      authz: EDIT,
      rateLimit: CHANGES,
      audit: OWN_ROWS,
      handle: (ctx, { params, body }) => decideGit(env, orgScope(ctx).tx, { ...actorOf(ctx), ...standingIn(ctx) }, params.projectId, body),
    },
  }
}
