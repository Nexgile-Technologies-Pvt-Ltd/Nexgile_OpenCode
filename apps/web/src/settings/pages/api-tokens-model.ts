/**
 * The API tokens page's rules (WEB-18 step 5), apart from React so they can be tested alone.
 *
 * - The page is registered only while platform-client's `ROUTES` has PLT-14's organisation token routes
 *   (`service-token-routes.ts`).
 * - A service token acts with its own role: Admin, Editor or Viewer, never above the creator's (an owner and an admin
 *   both get all three; PLT-14 refuses anything above with 403 `role_above_creator`).
 * - Refusals (PLT-14 step 7) on top of WEB-15's (`tokenProblem`): `role_above_creator` under the Role select; the
 *   organisation's service-token limit, either PLT-11's 402 `quota_exceeded` for `api_tokens.service.max` (with a link
 *   to Usage) or the older 409 `token_limit`, as `web.settings.apiTokens.error.serviceLimit`.
 */
import { API_TOKEN_ROLES, type ApiToken, type OrgRole, type PlatformClient } from '@nexgile/platform-client'
import { tokenProblem, type TokenProblem } from '../../account/tokens/token-form'
import { codeOf, detailNumber, detailString, reasonOf, statusOf } from '../../shell/errors'
import { roleRank } from '../registry'

export type ServiceTokenRole = (typeof API_TOKEN_ROLES)[number]
export type TokenListKind = 'service' | 'personal'

export { SERVICE_TOKEN_ROUTES, serviceTokensAvailable } from './service-token-routes'

/** The roles a person may give a service token: none above their own. */
export function tokenRolesFor(role: OrgRole): ServiceTokenRole[] {
  return API_TOKEN_ROLES.filter(r => roleRank(r) <= roleRank(role))
}

/** The role a new token starts with: the lowest, so a person widens it on purpose. */
export function defaultTokenRole(role: OrgRole): ServiceTokenRole {
  const roles = tokenRolesFor(role)
  return roles[roles.length - 1] ?? 'viewer'
}

export const TOKEN_ROLE_KEYS: Readonly<Record<ServiceTokenRole, string>> = {
  admin: 'web.orgs.role.admin',
  editor: 'web.orgs.role.editor',
  viewer: 'web.orgs.role.viewer',
}

/** The service-token limit's key in PLT-11's plans. */
export const SERVICE_TOKEN_LIMIT_KEY = 'api_tokens.service.max'

/** The words for a refused create of a service token. */
export function serviceTokenProblem(error: unknown): TokenProblem {
  const code = codeOf(error)
  const status = statusOf(error)
  if ((status === 403 || code === 'forbidden') && reasonOf(error) === 'role_above_creator') {
    return { key: 'web.settings.apiTokens.error.roleAboveCreator', field: 'role' }
  }
  if ((code === 'conflict' || status === 409) && reasonOf(error) === 'token_limit') {
    return { key: 'web.settings.apiTokens.error.serviceLimit', values: { max: detailNumber(error, 'max') ?? 50 } }
  }
  if (code === 'quota_exceeded' || status === 402) {
    const key = detailString(error, 'limitKey') ?? detailString(error, 'limit')
    if (key === SERVICE_TOKEN_LIMIT_KEY && detailNumber(error, 'limit') === 0) return { key: 'web.settings.apiTokens.error.serviceLimitNone', usageLink: true }
    if (key === SERVICE_TOKEN_LIMIT_KEY) return { key: 'web.settings.apiTokens.error.serviceLimit', values: { max: detailNumber(error, 'limit') ?? detailNumber(error, 'max') ?? 50 }, usageLink: true }
    return { key: 'web.settings.quotaReached', usageLink: true }
  }
  return tokenProblem(error)
}

/** One page of the organisation's tokens of a kind (newest first, as PLT-14 lists them), without revoked ones. */
export async function listOrgTokens(client: Pick<PlatformClient, 'call'>, orgId: string, kind: TokenListKind, cursor: string | undefined): Promise<{ items: ApiToken[]; nextCursor: string | null }> {
  const page = await client.call('orgs.apiTokens.list', { params: { orgId }, query: { kind, limit: 50, ...(cursor ? { cursor } : {}) } })
  return { items: page.items.filter(token => token.state !== 'revoked'), nextCursor: page.nextCursor }
}

/** "Revoke" (`DELETE /api/v1/orgs/:orgId/api-tokens/:tokenId`), for a service token or a member's token. */
export async function revokeOrgToken(client: Pick<PlatformClient, 'call'>, orgId: string, tokenId: string): Promise<void> {
  await client.call('orgs.apiTokens.revoke', { params: { orgId, tokenId } })
}

/** The name of a token's owner or creator, null for none. */
export function personName(person: ApiToken['owner'] | ApiToken['createdBy'] | null): string | null {
  return person?.displayName?.trim() || null
}

/**
 * Who a token is shown as without a name: "Unnamed member" while the person is one, else "A former member". A personal
 * token's owner made it, so `creatorIsMember` answers for both.
 */
export function namelessKey(token: Pick<ApiToken, 'creatorIsMember'>): string {
  return token.creatorIsMember ? 'web.settings.members.unnamed' : 'web.settings.apiTokens.formerMember'
}
