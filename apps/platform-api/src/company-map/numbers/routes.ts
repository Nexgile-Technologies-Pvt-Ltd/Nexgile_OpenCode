/**
 * The routes of the numbers of the company map for programs (USE-9, `COMPANY_MAP_NUMBER_ROUTES`; docs/cloud/company-map-as-code.md). A token asks those that a person chose for it. Who chooses
 * them is a person in front of the page, with a fresh sign-in, as for the token itself: for a token of their own, or for one of the organisation when they look after those.
 */
import type { ApiTokenNumberChoice, COMPANY_MAP_NUMBER_ROUTES } from '@nexgile/platform-client'
import { ASK_NUMBERS_SCOPE } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { auditActor } from '../../audit/route-hook.ts'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { type DataEnv, dataEnv } from '../../data-connections/env.ts'
import { actingPerson } from '../../http/acting.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { requireRecentAuth } from '../../modules/identity/recent-auth.ts'
import { chooseNumbers, chosenOf, numberAsker, numbersOfToken } from './chosen.ts'
import { type Asks, listNumbers, valueOf } from './give.ts'

const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Each one asks sources. */
const VALUES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const CHOICES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** As for the token itself (modules/api-tokens/handlers.ts). */
const RECENT_AUTH_SECONDS = 900

const ASK = { action: 'data.ask', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
/** Which token it is, and whose, is looked at below. */
const ANY_MEMBER = { action: 'org.read', orgFrom: 'params.orgId' } as const

/** Who asks with this request. The name of a token is for the record of whoever it asks for. */
async function asksOf({ db }: Pick<DataEnv, 'db'>, ctx: RequestContext, orgId: string): Promise<Asks> {
  const { principal } = ctx
  ctx.responseHeaders.set('Cache-Control', 'no-store')
  if (principal.kind !== 'api_token') return { orgId, userId: actingPerson(ctx), token: null }
  const [row] = await db.withOrg(orgId, (tx) => tx.named('company_map.token_name')<{ name: string }>`select name from api_tokens where org_id = ${orgId} and id = ${principal.tokenId}`, { name: 'company_map.token_name' })
  return { orgId, userId: null, token: { id: principal.tokenId, name: row?.name ?? '' } }
}

/** A token of this person, or one of the organisation for whoever looks after those. Any other one is not there. */
async function tokenFor(tx: OrgTx, ctx: RequestContext, tokenId: string, isToChange: boolean): Promise<void> {
  const [row] = await tx.named('company_map.token_of')<{ kind: 'personal' | 'service'; userId: string | null; scopes: string[] }>`
    select kind, user_id as "userId", to_jsonb(scopes) as scopes from api_tokens where org_id = ${tx.orgId} and id = ${tokenId} and revoked_at is null ${isToChange ? tx.fragment`for update` : tx.fragment``}`
  const isTheirs = row && (row.kind === 'personal' ? row.userId === actingPerson(ctx) : memberAllows(orgScope(ctx).standing, 'api_token.service.manage'))
  if (!isTheirs) throw new ApiError('not_found', 'There is no such API token.')
  if (!row.scopes.includes(ASK_NUMBERS_SCOPE)) throw new ApiError('conflict', `This token has no right to ask numbers (${ASK_NUMBERS_SCOPE}), and the rights of a token are chosen when it is made. Create another one.`, { details: { reason: 'no_scope' } })
}

export function companyMapNumberHandlers(deps: AppDeps, env: DataEnv = dataEnv(deps), withinMs?: number): Handlers<typeof COMPANY_MAP_NUMBER_ROUTES> {
  const record = (ctx: RequestContext, tx: OrgTx, action: 'api_token.numbers_chosen' | 'company_map.number_asked', tokenId: string, outcome: 'success' | 'denied', details: object) => {
    const { actorType: type, actorId: id } = auditActor(ctx.principal)
    return deps.auditSink.record({ action, orgId: tx.orgId, actor: { type, id }, target: { type: 'api_token', id: tokenId }, outcome, details: details as never, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent') }, tx)
  }
  return {
    'companyMapNumbers.list': {
      authz: ASK, rateLimit: READS, audit: null,
      async handle(ctx, { params, query }) {
        const asks = await asksOf(env, ctx, params.orgId)
        return env.db.withOrg(params.orgId, (tx) => listNumbers(env, tx, asks, query), { name: 'company_map.numbers' })
      },
    },
    'companyMapNumbers.value': {
      authz: ASK, rateLimit: VALUES, audit: { none: 'each question to a source is written there with what became of it (data.asked), the whole one as data.asked_across, and what a token asked as company_map.number_asked' },
      async handle(ctx, { params, query }) {
        const asks = await asksOf(env, ctx, params.orgId)
        return valueOf(env, asks, params.numberId, query, ctx.signal, (tx, { number, reason, ...what }) =>
          record(ctx, tx, 'company_map.number_asked', asks.token!.id, reason === null ? 'success' : 'denied', { entry: `number/${number}`, ...what, reason }), withinMs)
      },
    },
    'companyMapNumbers.ofToken': {
      authz: ANY_MEMBER, rateLimit: READS, audit: null,
      async handle(ctx, { params: { tokenId } }) {
        const { tx } = orgScope(ctx)
        await tokenFor(tx, ctx, tokenId, false)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return numbersOfToken(env, tx, tokenId, await numberAsker(tx, actingPerson(ctx)))
      },
    },
    'companyMapNumbers.choose': {
      authz: ANY_MEMBER, rateLimit: CHOICES, audit: { none: 'api_token.numbers_chosen is written in the transaction of the change' },
      async handle(ctx, { params: { tokenId }, body: { numbers } }) {
        requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        const { tx } = orgScope(ctx)
        const userId = actingPerson(ctx)
        await tokenFor(tx, ctx, tokenId, true)
        const before = (await chosenOf(tx, tokenId, 0)).numbers
        await chooseNumbers(env, tx, { tokenId, userId, choices: numbers })
        await record(ctx, tx, 'api_token.numbers_chosen', tokenId, 'success', chosenDetails(numbers, before.map(({ id }) => id)))
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return numbersOfToken(env, tx, tokenId, await numberAsker(tx, userId))
      },
    },
  }
}

/** For the audit log: which numbers a token may ask from now on, and which not any more. */
export const chosenDetails = (numbers: readonly ApiTokenNumberChoice[], before: readonly string[] = []) => ({
  numbers: numbers.map(({ id, by = [] }) => ({ id, by: [...by] })), removed: before.filter((id) => !numbers.some((one) => one.id === id)),
})
