/**
 * CWK-1: the token that the sessions of a Cowork workspace call the Specs MCP server with, as the person who works there.
 *
 * `issueCoworkToken` makes one access token for the first-party client `nexgile-cowork`: audience `/mcp`, `specs:read` and
 * `specs:write`, at most 15 minutes, no refresh token, bound to one workspace of one organisation (stored with the token).
 * The person's role decides each call, so the scopes only say that Cowork may change what the person may change. It goes
 * through the person's one grant for that client, made on first use; that grant is not in Connected apps, because the
 * organisation and the workspace are where it is switched off (cowork/access.ts checks both on every call).
 *
 * The token goes to the workspace's runner only, which keeps it in memory, and is never logged. Who may get one is decided
 * by `cowork/access.ts`, not here.
 */
import type { Db } from '@nexgile/db'
import type { OAuthResourcePath, OAuthScope } from '@nexgile/platform-client'
import { SPECS_ACCESS_TTL_SECONDS } from '@nexgile/platform-client/internal'
import { textArray } from './clients.ts'
import { COWORK_CLIENT_ID, COWORK_CLIENT_SEED } from './cowork-client.ts'
import { coworkWorkspaceOf, issueAccessOnly } from './store.ts'
import { hashCredential, isCredential } from './tokens.ts'

export { COWORK_CLIENT_ID }

export const COWORK_SCOPES: readonly OAuthScope[] = Object.freeze(['specs:read', 'specs:write'] as OAuthScope[])
const RESOURCE: OAuthResourcePath = '/mcp'

/** Puts the client back if it is missing (startup; true when it had to). A row that is there is left as it is. */
export async function ensureCoworkClient(db: Db): Promise<boolean> {
  const s = COWORK_CLIENT_SEED
  const rows = await db.system(
    'oauth.clients',
    (tx) => tx.named('oauth.client.cowork')<{ id: string }>`
      insert into oauth_clients (id, kind, client_name, redirect_uris, allowed_resources)
      values (${s.id}, 'first_party', ${s.clientName}, ${textArray(s.redirectUris)}::text[], ${textArray(s.allowedResources)}::text[])
      on conflict (id) do nothing
      returning id`,
    { name: 'oauth.client.cowork' },
  )
  return rows.length > 0
}

export interface CoworkTokenInput {
  userId: string
  orgId: string
  workspaceId: string
  now: Date
}

export async function issueCoworkToken(db: Db, input: CoworkTokenInput): Promise<{ accessToken: string; expiresAt: Date }> {
  const expiresAt = new Date(input.now.getTime() + SPECS_ACCESS_TTL_SECONDS * 1000)
  return db.system(
    'oauth.verify',
    async (tx) => {
      const [grant] = await tx.named('oauth.grant.cowork')<{ id: string }>`
        insert into oauth_grants (id, user_id, client_id, scopes, resources, created_at, last_used_at)
        values (${Bun.randomUUIDv7()}, ${input.userId}, ${COWORK_CLIENT_ID}, ${textArray(COWORK_SCOPES)}::text[], ${textArray([RESOURCE])}::text[], ${input.now}, ${input.now})
        on conflict (user_id, client_id) where revoked_at is null do update set last_used_at = excluded.last_used_at
        returning id`
      if (!grant) throw new Error('the Cowork grant could not be made')
      const accessToken = await issueAccessOnly(tx, { grantId: grant.id, resource: RESOURCE, scopes: COWORK_SCOPES, now: input.now, expiresAt, cowork: { orgId: input.orgId, workspaceId: input.workspaceId } })
      return { accessToken, expiresAt }
    },
    { name: 'oauth.cowork.issue' },
  )
}

/** The workspace that a Cowork token was made for, or null for any other string. */
export async function coworkWorkspaceOfToken(db: Db, accessToken: string): Promise<{ orgId: string; workspaceId: string } | null> {
  return isCredential(accessToken, 'access') ? coworkWorkspaceOf(db, hashCredential(accessToken)) : null
}
