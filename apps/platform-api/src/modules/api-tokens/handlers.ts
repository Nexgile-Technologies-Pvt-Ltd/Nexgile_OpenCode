/**
 * The token routes (PLT-14 step 7), all `auth: 'session'`: a token cannot list, create or revoke tokens, so a stolen
 * token cannot mint more.
 *
 * - `me.apiTokens.*`: a person's own personal tokens (list across their organisations; create and revoke in one).
 *   Creating needs a sign-in within the last 15 minutes (`reauth_required`); at most 20 active personal tokens per
 *   person and organisation (409 `token_limit`); the name is unique among the person's active tokens there (409
 *   `name_taken`). Where the company's sign-in is enforced for the person, a token of theirs would be refused on every
 *   route (PLT-18), so none is made (409 `sso_enforced`). While Studio takes no tokens (`studio.gaps.opn`, OPN-1), none is made with a
 *   right for it (403 `feature_disabled`).
 *   One that may ask numbers of the company map (`company_map:ask`, USE-9) is made with these numbers, and not while the map is switched off.
 * - `orgs.apiTokens.*`: owners and admins (`api_token.service.manage`) list the organisation's service tokens and its
 *   members' personal tokens, create service tokens with a role no higher than their own (403 `role_above_creator`),
 *   at most the plan's `api_tokens.service.max` active ones (PLT-11; 402 `quota_exceeded`), and revoke any of them.
 *
 * The secret is in the 201 answer only (`Cache-Control: no-store`); `Idempotency-Key` is refused on both create
 * routes. Every create and revoke is audited (`api_token.created`, `api_token.revoked`) in the change's transaction.
 */
import { API_TOKEN_EXPIRY_DAYS, type ApiTokenNumberChoice, ASK_NUMBERS_SCOPE, mayGiveRole, PERSONAL_TOKENS_MAX, STUDIO_SCOPES, type ApiTokenScope, type ROUTES } from '@nexgile/platform-client'
import type { OrgTx, Tx } from '@nexgile/db'
import { auditActor } from '../../audit/route-hook.ts'
import { orgScope } from '../../authz/authorize.ts'
import { type Who } from '../../authz/own-roles.ts'
import { chooseNumbers, tokenIsOver } from '../../company-map/numbers/chosen.ts'
import { chosenDetails } from '../../company-map/numbers/routes.ts'
import { COMPANY_MAP_FLAG } from '../../company-map/flag.ts'
import { dataEnv } from '../../data-connections/env.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { requireRecentAuth } from '../identity/recent-auth.ts'
import { registerQuotaCounter } from '../usage/quotas.ts'
import { insertToken, revokeWhere, rowOf, type ServiceRole, type TokenRow } from './store.ts'

type Routes = typeof ROUTES

const READS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Token creation: 10 an hour per person (step 9). */
const CREATES: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 3600 }
/** A token is created right after a sign-in (step 7). */
export const RECENT_AUTH_SECONDS = 900
const DAY = 86_400_000
const OWN_AUDIT = 'api_token.created and api_token.revoked are written in the change’s transaction'

// PLT-11 counts `api_tokens.service.max` with the active service tokens of the organisation.
registerQuotaCounter('api_tokens.service.max', async (tx, { now }) => {
  const rows = await tx.named('api_tokens.count_service')<{ n: number }>`
    select count(*)::int as n from api_tokens where org_id = ${tx.orgId} and kind = 'service' and revoked_at is null and expires_at > ${now}`
  return rows[0]?.n ?? 0
})

/** Whether a service token of `requested` would have more rights than its creator (an admin may make an admin token). */
export const roleAboveCreator = (creator: Who, requested: ServiceRole): boolean => !mayGiveRole(creator, requested)

interface ListedRow {
  id: string
  org_id: string
  kind: 'personal' | 'service'
  user_id: string | null
  name: string
  display_prefix: string
  scopes: string[]
  service_role: ServiceRole | null
  created_by: string
  created_at: Date
  expires_at: Date
  last_used_at: Date | null
  revoked_at: Date | null
  revoked_reason: TokenRow['revokedReason']
  owner_name: string | null
  creator_name: string | null
  creator_is_member: boolean
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null)

function tokenJson(r: TokenRow, extra: { ownerName: string | null; creatorName: string | null; creatorIsMember: boolean }, now: number) {
  const state = r.revokedAt ? 'revoked' : r.expiresAt.getTime() <= now ? 'expired' : 'active'
  return {
    id: r.id,
    orgId: r.orgId,
    kind: r.kind,
    name: r.name,
    displayPrefix: r.displayPrefix,
    scopes: r.scopes,
    role: r.serviceRole,
    owner: r.userId ? { userId: r.userId, displayName: extra.ownerName } : null,
    createdBy: { userId: r.createdBy, displayName: extra.creatorName },
    creatorIsMember: extra.creatorIsMember,
    createdAt: r.createdAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
    lastUsedAt: iso(r.lastUsedAt),
    state,
    revokedAt: iso(r.revokedAt),
    revokedReason: r.revokedReason,
  } as const
}

export const listedJson = (r: ListedRow, now: number) =>
  tokenJson(rowOf(r), { ownerName: r.owner_name, creatorName: r.creator_name, creatorIsMember: r.creator_is_member }, now)

/** A page position: the newest first, by creation time and id. */
function encodeCursor(r: { created_at: Date; id: string }): string {
  return Buffer.from(`${new Date(r.created_at).getTime()}.${r.id}`, 'utf8').toString('base64url')
}
function decodeCursor(cursor: string | undefined): { at: Date; id: string } | null {
  if (cursor === undefined) return null
  const text = /^[A-Za-z0-9_-]{1,200}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  const m = /^(\d{1,15})\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(text)
  if (!m) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  return { at: new Date(Number(m[1])), id: m[2] as string }
}

function page<T>(rows: T[], limit: number, cursorOf: (r: T) => string) {
  const items = rows.slice(0, limit)
  return { items, nextCursor: rows.length > limit && items.length > 0 ? cursorOf(items[items.length - 1]!) : null }
}

function signedInUserId(ctx: RequestContext): string {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return ctx.principal.userId
}

const notFound = () => new ApiError('not_found', 'There is no such API token.')
const conflict = (reason: 'token_limit' | 'name_taken' | 'sso_enforced', message: string) => new ApiError('conflict', message, { details: { reason } })

/** Makes a token with its limits, its name and its audit row; also for the token of the company's directory (modules/directory/). */
export function tokenMaker(deps: AppDeps) {
  const audit = (ctx: RequestContext, tx: OrgTx, action: 'api_token.created' | 'api_token.numbers_chosen' | 'api_token.revoked', row: { id: string; kind: 'personal' | 'service' }, details: Record<string, unknown>) => {
    const a = auditActor(ctx.principal)
    return deps.auditSink.record(
      {
        action,
        orgId: tx.orgId,
        actor: { type: a.actorType, id: a.actorId },
        target: { type: 'api_token', id: row.id },
        outcome: 'success',
        details: details as never,
        requestId: ctx.requestId,
        ip: ctx.clientIp,
        userAgent: ctx.headers.get('user-agent'),
      },
      tx,
    )
  }

  /** One person's (or the organisation's service) token creations at a time: the limit and name checks hold. */
  const lockFor = (tx: OrgTx, who: string) => tx.named('api_tokens.lock')`select pg_advisory_xact_lock(hashtextextended(${`api_tokens:${tx.orgId}:${who}`}, 0))`

  async function create(
    ctx: RequestContext,
    tx: OrgTx,
    input: { kind: 'personal' | 'service'; userId: string | null; name: string; scopes: readonly string[]; role: ServiceRole | null; expiresInDays: number; createdBy: string; numbers?: readonly ApiTokenNumberChoice[] | undefined },
  ) {
    const now = new Date(deps.now())
    const active = (await tx.named('api_tokens.active_named')<{ n: number; named: number }>`
      select count(*)::int as n, count(*) filter (where name = ${input.name})::int as named from api_tokens
      where org_id = ${tx.orgId} and kind = ${input.kind} and revoked_at is null and expires_at > ${now}
        and (${input.userId}::uuid is null or user_id = ${input.userId}::uuid)`)[0]!
    if (active.named > 0) throw conflict('name_taken', 'An active token of yours here already has this name.')
    if (input.kind === 'personal' && active.n >= PERSONAL_TOKENS_MAX) {
      throw conflict('token_limit', `You have ${PERSONAL_TOKENS_MAX} active tokens in this organisation; revoke one first.`)
    }
    if (input.kind === 'service') await deps.usage.quotas.enforce(tx, 'api_tokens.service.max', { adding: 1 })
    const expiresAt = new Date(now.getTime() + input.expiresInDays * DAY)
    const { row, token } = await insertToken(tx, { kind: input.kind, userId: input.userId, name: input.name, scopes: input.scopes, serviceRole: input.role, createdBy: input.createdBy, createdAt: now, expiresAt })
    await audit(ctx, tx, 'api_token.created', row, { kind: row.kind, scopes: row.scopes, role: row.serviceRole, expires_at: expiresAt.toISOString(), source: 'api' })
    if (input.numbers) {
      await chooseNumbers(dataEnv(deps), tx, { tokenId: row.id, userId: input.createdBy, choices: input.numbers })
      await audit(ctx, tx, 'api_token.numbers_chosen', row, chosenDetails(input.numbers))
    }
    const names = await tx.named('api_tokens.creator_name')<{ name: string | null }>`select display_name as name from users where id = ${input.createdBy}`
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    const displayName = names[0]?.name ?? null
    return { token, apiToken: tokenJson(row, { ownerName: row.userId ? displayName : null, creatorName: displayName, creatorIsMember: true }, now.getTime()) }
  }

  return { audit, lockFor, create }
}

/** The service tokens with this scope, those that work first, then those that ended by themselves: a page of its own shows them (modules/directory/). */
export async function tokensWithScope(tx: OrgTx, scope: ApiTokenScope, limit: number, now: number) {
  const rows = await tx.named('api_tokens.with_scope')<ListedRow>`
    select t.id, t.org_id, t.kind, t.user_id, t.name, t.display_prefix, t.scopes, t.service_role, t.created_by, t.created_at, t.expires_at,
      t.last_used_at, t.revoked_at, t.revoked_reason, null as owner_name, creator.display_name as creator_name,
      exists (select 1 from memberships m where m.org_id = t.org_id and m.user_id = t.created_by) as creator_is_member
    from api_tokens t left join users creator on creator.id = t.created_by
    where t.org_id = ${tx.orgId} and t.kind = 'service' and t.revoked_at is null and ${scope}::text = any(t.scopes)
    order by t.expires_at > ${new Date(now)} desc, t.created_at desc, t.id desc limit ${limit}`
  return rows.map((r) => listedJson(r, now))
}

export function apiTokenHandlers(deps: AppDeps): {
  'me.apiTokens.list': HandlerDef<Routes['me.apiTokens.list']>
  'me.apiTokens.create': HandlerDef<Routes['me.apiTokens.create']>
  'me.apiTokens.revoke': HandlerDef<Routes['me.apiTokens.revoke']>
  'orgs.apiTokens.list': HandlerDef<Routes['orgs.apiTokens.list']>
  'orgs.apiTokens.create': HandlerDef<Routes['orgs.apiTokens.create']>
  'orgs.apiTokens.revoke': HandlerDef<Routes['orgs.apiTokens.revoke']>
} {
  const { audit, lockFor, create } = tokenMaker(deps)

  /** USE-9: no token is made for the numbers of a map that is switched off. */
  function mapIsOn(scopes: readonly string[], of: { orgId: string; userId: string }): void {
    if (scopes.includes(ASK_NUMBERS_SCOPE) && !deps.flags.isEnabled(COMPANY_MAP_FLAG, of)) throw new ApiError('feature_disabled', 'The company map is switched off in this organisation, so no token can ask its numbers.', { details: { flag: COMPANY_MAP_FLAG } })
  }

  async function revoke(ctx: RequestContext, tx: OrgTx, where: { id: string; userId?: string }): Promise<void> {
    const by = (ctx.principal as { userId?: string }).userId ?? null
    const found = await tx.named('api_tokens.find')<{ id: string; kind: 'personal' | 'service'; revoked_at: Date | null }>`
      select id, kind, revoked_at from api_tokens where org_id = ${tx.orgId} and id = ${where.id}
        and (${where.userId ?? null}::uuid is null or user_id = ${where.userId ?? null}::uuid) for update`
    const row = found[0]
    if (!row) throw notFound()
    // Revoking twice changes nothing and writes no second row.
    if (row.revoked_at) return
    await revokeWhere(tx, { id: row.id }, 'revoked', by, new Date(deps.now()))
    await tokenIsOver(tx, row.id)
    await audit(ctx, tx, 'api_token.revoked', row, { kind: row.kind, reason: 'revoked' })
  }

  const orgList = (tx: Tx, orgId: string, kind: 'personal' | 'service' | null, after: { at: Date; id: string } | null, limit: number) =>
    tx.named('api_tokens.list_org')<ListedRow>`
      select t.id, t.org_id, t.kind, t.user_id, t.name, t.display_prefix, t.scopes, t.service_role, t.created_by, t.created_at, t.expires_at,
        t.last_used_at, t.revoked_at, t.revoked_reason, owner.display_name as owner_name, creator.display_name as creator_name,
        exists (select 1 from memberships m where m.org_id = t.org_id and m.user_id = t.created_by) as creator_is_member
      from api_tokens t
      left join users owner on owner.id = t.user_id
      left join users creator on creator.id = t.created_by
      where t.org_id = ${orgId} and (${kind}::text is null or t.kind = ${kind}::text)
        and (${after?.at ?? null}::timestamptz is null or (t.created_at, t.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
      order by t.created_at desc, t.id desc
      limit ${limit + 1}`

  return {
    'me.apiTokens.list': {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const userId = signedInUserId(ctx)
        const after = decodeCursor(query.cursor)
        // The person's own rows in every organisation (the user_own policy), newest first.
        const rows = await deps.db.withUser(
          userId,
          (tx) =>
            tx.named('api_tokens.list_mine')<ListedRow>`
              select t.id, t.org_id, t.kind, t.user_id, t.name, t.display_prefix, t.scopes, t.service_role, t.created_by, t.created_at, t.expires_at,
                t.last_used_at, t.revoked_at, t.revoked_reason, u.display_name as owner_name, u.display_name as creator_name, true as creator_is_member
              from api_tokens t left join users u on u.id = t.user_id
              where t.user_id = ${userId}
                and (${after?.at ?? null}::timestamptz is null or (t.created_at, t.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
              order by t.created_at desc, t.id desc
              limit ${query.limit + 1}`,
          { name: 'api_tokens.list_mine' },
        )
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const p = page(rows, query.limit, encodeCursor)
        return { items: p.items.map((r) => listedJson(r, deps.now())), nextCursor: p.nextCursor }
      },
    },

    'me.apiTokens.create': {
      // Any member makes their own tokens; what a token can do is still limited by the person's role.
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        const userId = signedInUserId(ctx)
        const { tx } = orgScope(ctx)
        const asToken = { kind: 'api_token', tokenId: '', orgId: tx.orgId, tokenKind: 'personal', userId, scopes: body.scopes, serviceRole: null } as const
        const use = await deps.authorizer.check(tx, asToken, 'org.read', { orgId: tx.orgId })
        if (!use.allow && use.reason === 'sso_required') {
          throw conflict('sso_enforced', 'This organisation requires signing in through its single sign-on provider, so a personal token of yours would be refused there. Ask an owner or an admin for a service token.')
        }
        if (body.scopes.some((scope) => (STUDIO_SCOPES as readonly string[]).includes(scope))) {
          const off = deps.flags.firstDisabled(['studio.enabled', 'studio.gaps.opn'], { orgId: tx.orgId, userId })
          if (off) throw new ApiError('feature_disabled', 'Studio takes no API tokens in this organisation.', { details: { flag: off } })
        }
        mapIsOn(body.scopes, { orgId: tx.orgId, userId })
        await lockFor(tx, userId)
        return create(ctx, tx, { kind: 'personal', userId, name: body.name, scopes: body.scopes, role: null, expiresInDays: body.expiresInDays ?? API_TOKEN_EXPIRY_DAYS.default, createdBy: userId, numbers: body.numbers })
      },
    },

    'me.apiTokens.revoke': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await revoke(ctx, tx, { id: params.tokenId, userId: signedInUserId(ctx) })
        return undefined
      },
    },

    'orgs.apiTokens.list': {
      authz: { action: 'api_token.service.manage', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const rows = await orgList(tx, params.orgId, query.kind ?? null, decodeCursor(query.cursor), query.limit)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const p = page(rows, query.limit, encodeCursor)
        return { items: p.items.map((r) => listedJson(r, deps.now())), nextCursor: p.nextCursor }
      },
    },

    'orgs.apiTokens.create': {
      authz: { action: 'api_token.service.manage', orgFrom: 'params.orgId' },
      rateLimit: CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        const userId = signedInUserId(ctx)
        const { tx } = orgScope(ctx)
        if (roleAboveCreator(orgScope(ctx).standing, body.role)) {
          throw new ApiError('forbidden', 'A service token cannot have a higher role than yours.', { details: { reason: 'role_above_creator' } })
        }
        mapIsOn(body.scopes, { orgId: tx.orgId, userId })
        await lockFor(tx, 'service')
        return create(ctx, tx, { kind: 'service', userId: null, name: body.name, scopes: body.scopes, role: body.role, expiresInDays: body.expiresInDays ?? API_TOKEN_EXPIRY_DAYS.default, createdBy: userId, numbers: body.numbers })
      },
    },

    'orgs.apiTokens.revoke': {
      authz: { action: 'api_token.service.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await revoke(ctx, tx, { id: params.tokenId })
        return undefined
      },
    },
  }
}
