/**
 * The routes of the library of skills (LIB-2, `STUDIO_SKILL_ROUTES`; BLD-7, `STUDIO_SKILL_SOURCE_ROUTES`; docs/agents/skills.md), behind the switch `studio.gaps.lib`. Every member
 * reads it. Whoever may change packages takes skills in, writes and shares them. Owners, Admins and Studio approvers approve, each of them what
 * somebody else wrote.
 */
import type { STUDIO_SKILL_ROUTES, STUDIO_SKILL_SOURCE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf } from '../projects/routes.ts'
import { skillsEnv } from './env.ts'
import { lookAgain, newerOf, takeNewer } from './from/newer.ts'
import { addressesOf, setAddresses } from './from/rule.ts'
import { type Caller, changeSkill, createSkill, decide, fileOf, getSkill, listSkills, writeSkill } from './service.ts'
import { decideAll, togetherWith } from './several.ts'
import { lookAt, takeSkills } from './take.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each look asks the host of the repository for many files. */
const LOOKS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
/** A whole folder is read, and a Git host is asked, before the transaction of the change opens. */
const EDIT_ALONE = { ...EDIT, transaction: 'authz-only' } as const
const ADDRESSES = { action: 'org.update', orgFrom: 'params.orgId' } as const
const APPROVE = { action: 'studio.skill.approve', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

const callerOf = (ctx: RequestContext): Caller => {
  const who = ctx.org!
  return { ...actorOf(ctx), approves: memberAllows(who, 'studio.skill.approve'), writes: memberAllows(who, 'studio.package.edit') }
}

export function studioSkillHandlers(deps: AppDeps): Handlers<typeof STUDIO_SKILL_ROUTES & typeof STUDIO_SKILL_SOURCE_ROUTES> {
  const env = skillsEnv(deps)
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
      authz: EDIT_ALONE, rateLimit: LOOKS, audit: { none: 'only reads a repository, connected or at an address that the organisation allows; nothing is kept' },
      handle: (ctx, { params, body }) => {
        const by = callerOf(ctx)
        return inPlace(ctx, params.orgId, by, () => lookAt(env, params.orgId, by, body))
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

    // skills from any Git address (BLD-7)
    'studio.skills.addresses': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => addressesOf(orgScope(ctx).tx, memberAllows(ctx.org!, 'org.update')) },
    'studio.skills.allow': { authz: ADDRESSES, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => setAddresses(env, orgScope(ctx).tx, callerOf(ctx), body) },
    'studio.skills.take': {
      authz: EDIT_ALONE, rateLimit: LOOKS, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => {
        const by = callerOf(ctx)
        return inPlace(ctx, params.orgId, by, () => takeSkills(env, params.orgId, by, body))
      },
    },
    'studio.skills.decideAll': { authz: APPROVE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => decideAll(env, orgScope(ctx).tx, callerOf(ctx), body) },
    'studio.skills.together': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => togetherWith(orgScope(ctx).tx, callerOf(ctx), params.textId) },
    'studio.skills.lookAgain': {
      authz: EDIT_ALONE, rateLimit: LOOKS, audit: { none: 'only asks where the skill came from whether it is newer there; nothing of it comes in' },
      handle: (ctx, { params }) => {
        const by = callerOf(ctx)
        return inPlace(ctx, params.orgId, by, () => lookAgain(env, params.orgId, by, params.textId))
      },
    },
    'studio.skills.newer': {
      authz: EDIT_ALONE, rateLimit: LOOKS, audit: null,
      handle: (ctx, { params }) => {
        const by = callerOf(ctx)
        return inPlace(ctx, params.orgId, by, () => newerOf(env, params.orgId, by, params.textId))
      },
    },
    'studio.skills.takeNewer': {
      authz: EDIT_ALONE, rateLimit: LOOKS, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => {
        const by = callerOf(ctx)
        return inPlace(ctx, params.orgId, by, () => takeNewer(env, params.orgId, by, params.textId, body))
      },
    },
  }
}
