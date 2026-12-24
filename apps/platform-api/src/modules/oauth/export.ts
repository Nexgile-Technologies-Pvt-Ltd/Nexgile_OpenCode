/**
 * A person's OAuth grants in their personal export (HND-06 step 12a, OPS-07's `registerExportPart`): the part
 * `oauth_grants` writes `oauth-grants.json`, one entry per grant the person has (live, or revoked less than 30 days
 * ago, after which `oauth.cleanup` deletes it), with the app's name and kind. Never a token, a code or their hashes.
 * The app's name and the client information it sent are written redacted, as an app chose them.
 *
 * The columns it carries are `EXPORTED_COLUMNS.personal.oauth_grants` and `.oauth_clients` (privacy/export-tables.ts),
 * held equal to the data inventory by privacy/__tests__/export.test.ts.
 */
import { registerExportPart, type ExportPartContext } from '../../privacy/index.ts'

export const OAUTH_EXPORT_PART = 'oauth_grants'

interface GrantRow {
  id: string
  user_id: string
  client_id: string
  client_name: string
  client_kind: string
  scopes: string[]
  resources: string[]
  created_at: Date
  last_used_at: Date | null
  revoked_at: Date | null
  revoked_reason: string | null
  last_client_info: Record<string, unknown> | null
  identity_provider_id: string | null
  identity_provider_until: Date | null
}

const iso = (v: Date | null): string | null => (v ? new Date(v).toISOString() : null)

/** The part: the person's grants, oldest first, read in their own `withUser` transaction (row-level security). */
export async function oauthGrantsPart(ctx: ExportPartContext): Promise<void> {
  const rows = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('oauth.export_grants')<GrantRow>`
      select g.id, g.user_id, g.client_id, c.client_name, c.kind as client_kind, g.scopes, g.resources, g.created_at, g.last_used_at,
        g.revoked_at, g.revoked_reason, g.last_client_info, g.identity_provider_id, g.identity_provider_until
      from oauth_grants g join oauth_clients c on c.id = g.client_id
      where g.user_id = ${ctx.userId}
      order by g.created_at, g.id`,
    { name: 'oauth.export_grants' },
  )
  ctx.archive.addRedactedJson(
    'oauth-grants.json',
    rows.map((g) => ({
      id: g.id,
      userId: g.user_id,
      client: { id: g.client_id, name: g.client_name, kind: g.client_kind },
      scopes: [...g.scopes],
      resources: [...g.resources],
      createdAt: iso(g.created_at),
      lastUsedAt: iso(g.last_used_at),
      revokedAt: iso(g.revoked_at),
      revokedReason: g.revoked_reason,
      lastClientInfo: g.last_client_info,
      identityProviderId: g.identity_provider_id,
      identityProviderUntil: iso(g.identity_provider_until),
    })),
  )
  ctx.count('oauthGrants', rows.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerOAuthExportPart(): void {
  if (registered) return
  registerExportPart('personal', OAUTH_EXPORT_PART, oauthGrantsPart)
  registered = true
}
