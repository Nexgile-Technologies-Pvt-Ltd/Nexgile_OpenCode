/**
 * The routes of the library of skills (LIB-2, `STUDIO_SKILL_ROUTES`; docs/agents/skills.md), behind the switch `studio.gaps.lib`. Every member
 * reads it. Whoever may change packages takes skills in, writes and shares them. Owners, Admins and Studio approvers approve, each of them what
 * somebody else wrote.
 */
import type { STUDIO_SKILL_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { githubNotConfigured } from '../../modules/git/index.ts'
import { assertHostOn, repoSyncHost } from '../../specs/repo-sync/hosts.ts'
import { studioEnv } from '../env.ts'
import { actorOf } from '../projects/routes.ts'
import { type Caller, changeSkill, createSkill, decide, fileOf, getSkill, listSkills, lookInRepository, type SkillsEnv, writeSkill } from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each look asks the host of the repository for many files. */
const LOOKS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
/** A whole folder is read, and a Git host is asked, before the transaction of the change opens. */
const EDIT_ALONE = { ...EDIT, transaction: 'authz-only' } as const
const APPROVE = { action: 'studio.skill.approve', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

const callerOf = (ctx: RequestContext): Caller => {
  const who = ctx.org!
  return { ...actorOf(ctx), approves: memberAllows(who, 'studio.skill.approve'), writes: memberAllows(who, 'studio.package.edit') }
}

export function studioSkillHandlers(deps: AppDeps): Handlers<typeof STUDIO_SKILL_ROUTES> {
  const env: SkillsEnv = {
    ...studioEnv(deps),
    db: deps.db,
    host: repoSyncHost(deps, 'repository_read'),
    assertHost(who, provider) {
      if (provider === 'github' && !deps.git.app) throw githubNotConfigured()
      if (provider === 'gitlab' || provider === 'azure_devops' || provider === 'bitbucket') assertHostOn(deps, who, provider)
    },
  }
  /** So many whole folders are read at once, as with packages. */
  const inPlace = <T>(ctx: RequestContext, orgId: string, by: Caller, work: () => Promise<T>): Promise<T> => deps.packagePlaces.hold({ orgId, userId: by.userId, signal: ctx.signal }, work)

  return {
    'studio.skills.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => listSkills(orgScope(ctx).tx) },
    'studio.skills.create': {
      authz: EDIT_ALONE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => {
        const by = callerOf(ctx)
        return inPlace(ctx, params.orgId, by, () => createSkill(env, params.orgId, by, body))
      },
    },
    'studio.skills.look': {
      authz: EDIT_ALONE, rateLimit: LOOKS, audit: { none: 'only reads a repository of the organisation; nothing is kept' },
      handle: (ctx, { params, body }) => {
        const by = callerOf(ctx)
        return inPlace(ctx, params.orgId, by, () => lookInRepository(env, params.orgId, by, body))
      },
    },
    'studio.skills.get': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => getSkill(orgScope(ctx).tx, callerOf(ctx), params.textId, query.version) },
    'studio.skills.change': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => changeSkill(env, orgScope(ctx).tx, callerOf(ctx), params.textId, body) },
    'studio.skills.write': {
      authz: EDIT_ALONE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => {
        const by = callerOf(ctx)
        return inPlace(ctx, params.orgId, by, () => writeSkill(env, params.orgId, by, params.textId, body))
      },
    },
    'studio.skills.file': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => fileOf(orgScope(ctx).tx, params.textId, params.version, query.path) },
    'studio.skills.decide': { authz: APPROVE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => decide(env, orgScope(ctx).tx, callerOf(ctx), params.textId, params.version, body) },
  }
}
