/**
 * The tokens of GitLab and generic connections (PLT-06 step 1, `git_token_credentials`), and what an Azure DevOps
 * connection signs in with (RPO-3.1), in the organisation's transaction. The token (a service principal's secret, or its
 * certificate with the key) is encrypted with the organisation's data key (PLT-09; label `git-token`, the installation id
 * as the row id) and decrypted only by `tokenOf`, to validate, list and hand to a runner. Nothing here returns it in
 * any other way.
 *
 * A connection whose server is behind a relay (RPO-9, `relay-connection.ts`) has no credential here: `relay` says how it is reached.
 */
import type { OrgTx } from '@nexgile/db'
import { GIT_CONNECTION_REPOSITORIES_MAX } from '@nexgile/platform-client'
import type { EncryptForOrg, DecryptForOrg } from '../../notifications/email-data.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import type { StoredSignIn } from './azure-devops/entra.ts'
import type { RelayedCredential } from './relay-connection.ts'

export const TOKEN_LABEL = 'git-token'

/** A Postgres array literal of scope names (GitLab's are `read_api`, `write_repository`, …, Bitbucket's `repository:write`, …). */
function scopeArray(values: readonly string[]): string {
  for (const v of values) if (!/^[a-z_][a-z_:-]{0,63}$/.test(v)) throw new TypeError(`git tokens: not a scope name: ${JSON.stringify(v).slice(0, 80)}`)
  return `{${values.join(',')}}`
}

function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!/^[0-9a-f-]{36}$/.test(id)) throw new TypeError('git tokens: not an id')
  return `{${ids.join(',')}}`
}

export type CredentialState = 'valid' | 'invalid' | 'expired'

export interface CredentialRow extends StoredSignIn {
  installationId: string
  orgId: string
  baseUrl: string
  host: string
  username: string
  label: string
  scopes: string[]
  canPush: boolean
  /** GitLab: the project or group id; null for generic. */
  targetId: number | null
  tokenExpiresAt: Date | null
  state: CredentialState
  validatedAt: Date
  lastError: string | null
  rotatedAt: Date | null
  webhook: boolean
  createdAt: Date
  /** RPO-9: the server is reached through this relay; null: from here. */
  relay: RelayedCredential | null
}

interface DbRow {
  installation_id: string
  org_id: string
  base_url: string
  host: string
  username: string
  label: string
  scopes: string[]
  can_push: boolean
  target_id: string | number | null
  token_expires_at: Date | null
  state: CredentialState
  validated_at: Date
  last_error: string | null
  rotated_at: Date | null
  webhook: boolean
  created_at: Date
  sign_in: StoredSignIn['signIn']
  tenant: string | null
  client_id: string | null
  relay_source: string | null
  relay_connection_id: string | null
  relay: { kind: RelayedCredential['kind']; name: string | null; lastSeenAt: string | null; host: { problem: string | null; webhooks: boolean } | null } | null
}

const toRow = (r: DbRow): CredentialRow => ({
  installationId: r.installation_id,
  orgId: r.org_id,
  baseUrl: r.base_url,
  host: r.host,
  username: r.username,
  label: r.label,
  scopes: r.scopes ?? [],
  canPush: r.can_push,
  targetId: r.target_id === null ? null : Number(r.target_id),
  tokenExpiresAt: r.token_expires_at ? new Date(r.token_expires_at) : null,
  state: r.state,
  validatedAt: new Date(r.validated_at),
  lastError: r.last_error,
  rotatedAt: r.rotated_at ? new Date(r.rotated_at) : null,
  webhook: r.webhook,
  createdAt: new Date(r.created_at),
  signIn: r.sign_in,
  tenant: r.tenant,
  clientId: r.client_id,
  relay: r.relay_source === null ? null : {
    connectionId: r.relay_connection_id,
    source: r.relay_source,
    kind: r.relay!.kind,
    name: r.relay!.name,
    lastSeenAt: r.relay!.lastSeenAt === null ? null : new Date(r.relay!.lastSeenAt),
    isNamed: r.relay!.host !== null,
    problem: r.relay!.host?.problem ?? null,
    webhooks: r.relay!.host?.webhooks ?? false,
  },
})

const columns = (tx: OrgTx) =>
  tx.fragment`installation_id, org_id, base_url, host, username, label, scopes, can_push, target_id, token_expires_at, state, validated_at, last_error, rotated_at,
    (webhook_secret_hash is not null or webhook_signing_key_encrypted is not null) as webhook, created_at, sign_in, tenant, client_id, relay_source, relay_connection_id,
    case when relay_source is not null then (
      select jsonb_build_object('kind', i.provider, 'name', k.name, 'lastSeenAt', r.last_seen_at, 'host', (select h from jsonb_array_elements(r.git_hosts) h where h ->> 'ref' = relay_source limit 1))
      from git_installations i left join relays r on r.org_id = git_token_credentials.org_id and r.connection_id = relay_connection_id left join knowledge_connections k on k.org_id = r.org_id and k.id = r.connection_id
      where i.id = git_token_credentials.installation_id) end as relay`

export async function encryptToken(tx: OrgTx, encrypt: EncryptForOrg, installationId: string, token: string): Promise<Uint8Array> {
  return packEncrypted(await encrypt(tx, { label: TOKEN_LABEL, id: installationId }, token))
}

export interface NewCredential {
  installationId: string
  baseUrl: string
  host: string
  username: string
  label: string
  tokenEncrypted: Uint8Array
  scopes: readonly string[]
  canPush: boolean
  targetId: number | null
  tokenExpiresAt: Date | null
  validatedAt: Date
  /** A token when left out. */
  signIn?: StoredSignIn
  /** RPO-9: the server is behind this relay. */
  relay?: { connectionId: string; source: string }
}

const TOKEN_SIGN_IN: StoredSignIn = { signIn: 'token', tenant: null, clientId: null }

export async function insertCredential(tx: OrgTx, c: NewCredential): Promise<void> {
  const by = c.signIn ?? TOKEN_SIGN_IN
  await tx.named('git_tokens.insert')`
    insert into git_token_credentials (installation_id, org_id, base_url, host, username, label, token_encrypted, scopes, can_push, target_id, token_expires_at, state, validated_at, created_at, sign_in, tenant, client_id, relay_connection_id, relay_source)
    values (${c.installationId}, ${tx.orgId}, ${c.baseUrl}, ${c.host}, ${c.username}, ${c.label}, ${c.tokenEncrypted}, ${scopeArray(c.scopes)}::text[], ${c.canPush}, ${c.targetId},
      ${c.tokenExpiresAt}, 'valid', ${c.validatedAt}, ${c.validatedAt}, ${by.signIn}, ${by.tenant}, ${by.clientId}, ${c.relay?.connectionId ?? null}, ${c.relay?.source ?? null})`
}

export async function credentialOf(tx: OrgTx, installationId: string, opts: { lock?: boolean } = {}): Promise<CredentialRow | null> {
  const rows = opts.lock
    ? await tx.named('git_tokens.get_lock')<DbRow>`select ${columns(tx)} from git_token_credentials where installation_id = ${installationId} for update`
    : await tx.named('git_tokens.get')<DbRow>`select ${columns(tx)} from git_token_credentials where installation_id = ${installationId}`
  return rows[0] ? toRow(rows[0]) : null
}

/** The credentials of these installations (the ones that have one), by installation id. */
export async function credentialsOf(tx: OrgTx, installationIds: readonly string[]): Promise<Map<string, CredentialRow>> {
  if (installationIds.length === 0) return new Map()
  const rows = await tx.named('git_tokens.many')<DbRow>`
    select ${columns(tx)} from git_token_credentials where installation_id = any(${uuidArray(installationIds)}::uuid[])`
  return new Map(rows.map((r) => [r.installation_id, toRow(r)]))
}

/** The token, decrypted (validation, listing, runner delivery only). */
export async function tokenOf(tx: OrgTx, decrypt: DecryptForOrg, installationId: string): Promise<string | null> {
  const [row] = await tx.named('git_tokens.secret')<{ token_encrypted: Uint8Array }>`select token_encrypted from git_token_credentials where installation_id = ${installationId}`
  if (!row) return null
  const plain = await decrypt(tx, { label: TOKEN_LABEL, id: installationId }, unpackEncrypted(new Uint8Array(row.token_encrypted)))
  return new TextDecoder().decode(plain)
}

export interface Validated {
  scopes: readonly string[]
  canPush: boolean
  tokenExpiresAt: Date | null
  validatedAt: Date
}

/** A new token that passed validation, in place of the old one. */
export async function replaceToken(tx: OrgTx, installationId: string, v: Validated & { tokenEncrypted: Uint8Array; username: string; signIn?: StoredSignIn }): Promise<void> {
  const by = v.signIn ?? TOKEN_SIGN_IN
  await tx.named('git_tokens.rotate')`
    update git_token_credentials set token_encrypted = ${v.tokenEncrypted}, username = ${v.username}, scopes = ${scopeArray(v.scopes)}::text[], can_push = ${v.canPush},
      token_expires_at = ${v.tokenExpiresAt}, state = 'valid', validated_at = ${v.validatedAt}, last_error = null, rotated_at = ${v.validatedAt},
      sign_in = ${by.signIn}, tenant = ${by.tenant}, client_id = ${by.clientId}
    where installation_id = ${installationId}`
}

/** RPO-9: another relay reaches the server from now on. */
export async function setRelay(tx: OrgTx, installationId: string, relay: { connectionId: string; source: string }): Promise<void> {
  await tx.named('git_tokens.relay_set')`update git_token_credentials set relay_connection_id = ${relay.connectionId}, relay_source = ${relay.source} where installation_id = ${installationId} and relay_source is not null`
}

/** What a validation found: a good token (with what it can do), or the state and error it leaves. */
export async function recordValidation(
  tx: OrgTx,
  installationId: string,
  v: { state: CredentialState; validatedAt: Date; lastError: string | null; scopes?: readonly string[]; canPush?: boolean; tokenExpiresAt?: Date | null; username?: string },
): Promise<void> {
  await tx.named('git_tokens.validated')`
    update git_token_credentials set state = ${v.state}, validated_at = ${v.validatedAt}, last_error = ${v.lastError ? v.lastError.slice(0, 2000) : null},
      scopes = coalesce(${v.scopes ? scopeArray(v.scopes) : null}::text[], scopes), can_push = coalesce(${v.canPush ?? null}::boolean, can_push), username = coalesce(${v.username ?? null}::text, username),
      token_expires_at = case when ${v.tokenExpiresAt !== undefined} then ${v.tokenExpiresAt ?? null}::timestamptz else token_expires_at end
    where installation_id = ${installationId}`
}

/** What a list of the repositories said of the right to push, unless another credential came in between. */
export async function storePushRight(tx: OrgTx, installationId: string, canPush: boolean, rotatedAt: Date | null): Promise<void> {
  await tx.named('git_tokens.push_right')`update git_token_credentials set can_push = ${canPush} where installation_id = ${installationId} and rotated_at is not distinct from ${rotatedAt}`
}

/** What the host said of the right to push to one repository; null when it did not say. */
export async function storeRepositoryPush(tx: OrgTx, repositoryId: string, canPush: boolean | null): Promise<void> {
  await tx.named('git_tokens.new_repository_push')`update repositories set can_push = ${canPush} where id = ${repositoryId} and can_push is distinct from ${canPush}::boolean`
}

/** Those of the connections that list as many repositories as one can: their host may have more. */
export async function connectionsAtLimit(tx: OrgTx, installationIds: readonly string[]): Promise<Set<string>> {
  if (installationIds.length === 0) return new Set()
  const rows = await tx.named('git_tokens.at_limit')<{ installation_id: string }>`
    select installation_id from repositories
    where removed_at is null and installation_id = any(${uuidArray(installationIds)}::uuid[])
    group by installation_id having count(*) >= ${GIT_CONNECTION_REPOSITORIES_MAX}`
  return new Set(rows.map((r) => r.installation_id))
}

/** The credential goes with its connection (`git.installations.detach`). */
export async function deleteCredential(tx: OrgTx, installationId: string): Promise<boolean> {
  return (await tx.named('git_tokens.delete')`delete from git_token_credentials where installation_id = ${installationId} returning installation_id`).length > 0
}

export const WEBHOOK_KEY_LABEL = 'gitlab-webhook-key'

/** A GitLab webhook's proof (step 9): the encrypted signing key, or the SHA-256 of a secret token; setting one clears the other. */
export async function setWebhookSecret(tx: OrgTx, installationId: string, secret: { signingKeyEncrypted: Uint8Array } | { secretHash: Uint8Array }): Promise<void> {
  const key = 'signingKeyEncrypted' in secret ? secret.signingKeyEncrypted : null
  const hash = 'secretHash' in secret ? secret.secretHash : null
  await tx.named('git_tokens.webhook_set')`
    update git_token_credentials set webhook_signing_key_encrypted = ${key}, webhook_secret_hash = ${hash} where installation_id = ${installationId}`
}

/** The webhook's proof as stored: the signing key decrypted, or the secret token's hash; null when none is set. */
export async function webhookSecretOf(tx: OrgTx, decrypt: DecryptForOrg, installationId: string): Promise<{ signingKey: Uint8Array } | { secretHash: Uint8Array } | null> {
  const [row] = await tx.named('git_tokens.webhook_get')<{ webhook_signing_key_encrypted: Uint8Array | null; webhook_secret_hash: Uint8Array | null }>`
    select webhook_signing_key_encrypted, webhook_secret_hash from git_token_credentials where installation_id = ${installationId}`
  if (!row) return null
  if (row.webhook_signing_key_encrypted) {
    return { signingKey: await decrypt(tx, { label: WEBHOOK_KEY_LABEL, id: installationId }, unpackEncrypted(new Uint8Array(row.webhook_signing_key_encrypted))) }
  }
  if (row.webhook_secret_hash) return { secretHash: new Uint8Array(row.webhook_secret_hash) }
  return null
}
