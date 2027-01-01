/**
 * USE-2 (#2466): in which of their organisations a program can ask for whoever it works for, and where not, why (docs/terminal/data.md). `nexgile data` finds by itself where a question belongs,
 * and says in one sentence what stands in the way before anything is asked.
 *
 * An organisation has its say first, as for each of its routes: membership, suspension, single sign-on and its list of addresses. Nobody hears of one that they are no member of.
 */
import { type MapPlace, type MapPlaces } from '@nexgile/platform-client'
import { decide, defaultResourceGrants, isServiceToken, memberIdOf } from '../../authz/authorize.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { comesFrom, whereFrom } from '../../modules/address-lists/came-from.ts'
import { OrgStore } from '../../modules/orgs/store.ts'
import { readHead } from '../store.ts'

const PLACES = 100
const OF_THE_ORGANISATION = ['suspended', 'own_key', 'sso_required', 'address_refused'] as const

export async function placesToAsk(deps: AppDeps, env: DataEnv, ctx: RequestContext): Promise<MapPlaces> {
  const { principal } = ctx
  const userId = isServiceToken(principal) ? null : memberIdOf(principal)
  const isToken = principal.kind === 'api_token'
  if (!isToken && userId === null) throw new ApiError('unauthenticated')
  const store = new OrgStore(deps.db, deps.now, deps.config.orgs, deps.auditSink)
  // a token knows its own organisation and no other one of its person
  const own = isToken ? await store.orgOfToken(principal.orgId) : null
  const all = own ? [{ orgId: own.id, slug: own.slug, name: own.name }] : isToken ? [] : await store.listForUser(userId!)
  const onlyNumbers = isToken && !principal.scopes.includes('data:read')
  // a sign-in of a computer from before the map: what would be, had the person been asked for it
  const isAsked = principal.kind !== 'oauth' || principal.scopes.includes('data:read')
  const asks = isAsked ? principal : comesFrom({ ...principal, scopes: [...principal.scopes, 'data:read'] }, whereFrom(principal))
  const items: MapPlace[] = []
  for (const { orgId, slug, name } of all.slice(0, PLACES)) {
    const refused = await deps.db.withOrg(orgId, async (tx): Promise<MapPlace['refused'] | 'unknown'> => {
      const decision = await decide(tx, asks, 'data.ask', { orgId }, defaultResourceGrants, { ssoEnforcementOff: deps.config.sso.enforcementOff, addresses: deps.addressLists })
      if (!decision.allow) {
        const { reason } = decision
        return OF_THE_ORGANISATION.find((one) => one === reason) ?? (decision.status === 404 ? 'unknown' : 'rights')
      }
      if (!env.isOn(orgId) || !env.mapIsOn(orgId)) return 'off'
      if (!isAsked) return 'sign_in'
      return isToken && !onlyNumbers && !(await mayComeWithAToken(tx)) ? 'closed' : null
    }, { name: 'map_ask.place', ...(userId && { userId }) })
    if (refused !== 'unknown') items.push({ organisation: { id: orgId, slug, name }, refused })
  }
  const as = isToken ? { kind: 'token' as const, name: own ? await nameOfToken(deps, own.id, principal.tokenId) : '' } : { kind: 'person' as const, name: await nameOfPerson(deps, userId!) }
  return { as, onlyNumbers, items }
}

/** What an administrator says about AI tools that are not ours counts for a question in words that a token sends, as it does at `/mcp`: a model answers both. */
export const mayComeWithAToken = async (tx: Parameters<typeof readHead>[0]): Promise<boolean> => (await readHead(tx)).otherTools

const nameOfToken = async ({ db }: Pick<AppDeps, 'db'>, orgId: string, tokenId: string): Promise<string> =>
  (await db.withOrg(orgId, (tx) => tx.named('map_ask.token_name')<{ name: string }>`select name from api_tokens where org_id = ${orgId} and id = ${tokenId}`, { name: 'map_ask.token_name' }))[0]?.name.slice(0, 300) ?? ''
const nameOfPerson = async ({ db }: Pick<AppDeps, 'db'>, userId: string): Promise<string> =>
  (await db.withUser(userId, (tx) => tx.named('map_ask.person_name')<{ name: string }>`select coalesce(nullif(display_name, ''), primary_email) as name from users where id = ${userId}`, { name: 'map_ask.person_name' }))[0]?.name.slice(0, 300) ?? ''
