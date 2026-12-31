/**
 * PRQ-7: the keys that sign commits (packages/platform-client/src/schemas/git-signing.ts has the routes):
 *
 * GET    /api/v1/orgs/:orgId/git/signing               git.signing.get       repo.list (every member)
 * POST   /api/v1/orgs/:orgId/git/signing/keys          git.signing.add       git.installation.manage (owners, admins)
 * PATCH  /api/v1/orgs/:orgId/git/signing/keys/:keyId   git.signing.update    git.installation.manage
 * DELETE /api/v1/orgs/:orgId/git/signing/keys/:keyId   git.signing.remove    git.installation.manage
 * POST   /api/v1/orgs/:orgId/git/signing/check         git.signing.check     git.installation.manage
 *
 * POST   /api/v1/me/git-identities/signing-keys                  me.gitSigning.add      the signed-in person
 * PATCH  /api/v1/me/git-identities/signing-keys/:orgId/:keyId    me.gitSigning.update   the signed-in person
 * DELETE /api/v1/me/git-identities/signing-keys/:orgId/:keyId    me.gitSigning.remove   the signed-in person
 */
import type { OrgTx } from '@nexgile/db'
import type { GitSigning, ROUTES, SigningKeys, SigningPlace } from '@nexgile/platform-client'
import { orgScope } from '../../../authz/authorize.ts'
import type { HandlerDef } from '../../../http/bind-routes.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import type { RateLimitRule } from '../../../http/middleware/rate-limit.ts'
import { productOf } from '../bitbucket/place.ts'
import { serverName } from '../person/hosts.ts'
import { isMember } from '../person/places.ts'
import type { Who } from '../person/service.ts'
import { metaOf } from '../person/sign-in-handlers.ts'
import { checkSigning } from './check.ts'
import { keyPageOf } from './hosts.ts'
import { askAgain } from './jobs.ts'

type Routes = typeof ROUTES
const OWN_AUDIT = 'the git module writes its own audit rows (git.signing_*) in the transaction of the change'
const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Each pushes a branch to a repository of the organisation. */
const CHECKS: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 600 }
export const CHECKS_PER_ORG_HOUR = 40

/** The Git servers of the organisation that people know, also one that only a relay reaches. */
async function placesOf(tx: OrgTx, gitHubUrl: string): Promise<Array<Pick<SigningPlace, 'provider' | 'baseUrl'>>> {
  const rows = await tx.named('git.signing.places')<Pick<SigningPlace, 'provider' | 'baseUrl'>>`
    select distinct i.provider, case when i.provider = 'github' then ${gitHubUrl} else regexp_replace(c.base_url, '/+$', '') end as "baseUrl"
    from git_installations i left join git_token_credentials c on c.org_id = i.org_id and c.installation_id = i.id
    where i.org_id = ${tx.orgId} and i.removed_at is null and i.provider in ('github', 'gitlab', 'azure_devops', 'bitbucket') and (i.provider = 'github' or c.base_url is not null)
    order by 1, 2 limit 100`
  return rows.map((r) => ({ ...r }))
}

export function gitSigningHandlers(deps: AppDeps): {
  'git.signing.get': HandlerDef<Routes['git.signing.get']>
  'git.signing.add': HandlerDef<Routes['git.signing.add']>
  'git.signing.update': HandlerDef<Routes['git.signing.update']>
  'git.signing.remove': HandlerDef<Routes['git.signing.remove']>
  'git.signing.check': HandlerDef<Routes['git.signing.check']>
  'me.gitSigning.add': HandlerDef<Routes['me.gitSigning.add']>
  'me.gitSigning.update': HandlerDef<Routes['me.gitSigning.update']>
  'me.gitSigning.remove': HandlerDef<Routes['me.gitSigning.remove']>
} {
  const { commitSigning: signing, personGit: people, db } = deps

  const shown = async (tx: OrgTx, userId: string): Promise<GitSigning> => {
    const standing = await signing.keysOf(tx, null)
    const places = (await placesOf(tx, people.gitHubUrl())).map(({ provider, baseUrl }): SigningPlace => ({
      provider, baseUrl, host: serverName(baseUrl), product: provider === 'bitbucket' ? productOf(new URL(baseUrl).host) : null, keyPage: keyPageOf(provider, baseUrl),
      check: standing.key?.checks[baseUrl] ?? null, nextCheck: standing.next?.checks[baseUrl] ?? null,
    }))
    return { ...signing.shown(standing, await signing.commentFor(tx)), places, people: (await people.choiceOf(tx, userId)).identity === 'person' }
  }
  /** Who reads or changes this (the binder asked for the right before), while the feature is there for them. */
  const personOf = (ctx: RequestContext, orgId: string): Who => {
    if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
    const who = { orgId, userId: ctx.principal.userId }
    signing.require(who)
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return who
  }
  const change = (ctx: RequestContext, orgId: string, name: string, run: (tx: OrgTx, who: Who) => Promise<boolean | void>): Promise<GitSigning> => {
    const who = personOf(ctx, orgId)
    return db.withOrg(
      orgId,
      async (tx) => {
        if ((await run(tx, who)) === false) throw new ApiError('not_found', 'This key does not sign here any more.')
        return shown(tx, who.userId)
      },
      { userId: who.userId, name },
    )
  }

  /** The person in one of their organisations that puts their name on commits. */
  const own = async (ctx: RequestContext, orgId: string, name: string, run: (tx: OrgTx, who: Who) => Promise<boolean | void>): Promise<SigningKeys> => {
    if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
    const who = { orgId: orgId.toLowerCase(), userId: ctx.principal.userId }
    if (!(await isMember(db, who))) throw new ApiError('not_found')
    deps.addressLists.require(ctx.principal, who.orgId)
    signing.require(who)
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return db.withOrg(
      who.orgId,
      async (tx) => {
        if ((await run(tx, who)) === false) throw new ApiError('not_found', 'This key does not sign here any more.')
        return signing.shown(await signing.keysOf(tx, who.userId), await signing.commentFor(tx))
      },
      { userId: who.userId, name },
    )
  }
  const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? ('allow' as const) : ('deny' as const))

  return {
    'git.signing.get': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return shown(orgScope(ctx).tx, personOf(ctx, params.orgId).userId)
      },
    },
    'git.signing.add': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => change(ctx, params.orgId, 'git.signing.add', (tx, who) => signing.add(tx, who, null, body, metaOf(ctx))),
    },
    'git.signing.update': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => change(ctx, params.orgId, 'git.signing.update', (tx, who) => signing.update(tx, who, null, params.keyId.toLowerCase(), body, metaOf(ctx))),
    },
    'git.signing.remove': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params }) => change(ctx, params.orgId, 'git.signing.remove', (tx, who) => signing.remove(tx, who, null, params.keyId.toLowerCase(), metaOf(ctx))),
    },
    'git.signing.check': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: CHECKS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const who = personOf(ctx, params.orgId)
        const hit = await deps.rateLimitStore.hit(`git.signing.check:${who.orgId}`, CHECKS_PER_ORG_HOUR, 3600)
        if (!hit.allowed) {
          const retryAfterSeconds = Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))
          deps.metrics.rateLimitRefusals.inc({ route: 'git.signing.check' })
          throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfterSeconds) }, details: { retryAfterSeconds } })
        }
        const check = await checkSigning(deps, who, body, metaOf(ctx))
        // the key was entered a moment ago: what was pushed before is verified there now too
        if (check.result === 'verified') await askAgain(deps, who.orgId)
        return check
      },
    },
    'me.gitSigning.add': {
      authz: signedIn,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { body: { orgId, ...body } }) =>
        own(ctx, orgId, 'git.signing.own_add', async (tx, who) => {
          if ((await people.choiceOf(tx, who.userId)).identity !== 'person') throw new ApiError('conflict', 'Commits of this organisation are not in the name of people, so an own key would sign nothing.')
          await signing.add(tx, who, who.userId, body, metaOf(ctx))
        }),
    },
    'me.gitSigning.update': {
      authz: signedIn,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => own(ctx, params.orgId, 'git.signing.own_update', (tx, who) => signing.update(tx, who, who.userId, params.keyId.toLowerCase(), body, metaOf(ctx))),
    },
    'me.gitSigning.remove': {
      authz: signedIn,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params }) => own(ctx, params.orgId, 'git.signing.own_remove', (tx, who) => signing.remove(tx, who, who.userId, params.keyId.toLowerCase(), metaOf(ctx))),
    },
  }
}
