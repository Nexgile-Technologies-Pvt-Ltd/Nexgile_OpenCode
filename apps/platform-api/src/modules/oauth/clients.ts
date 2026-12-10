/**
 * OAuth clients (HND-06 step 5): the first-party seed, registered clients and client ID metadata documents, all in
 * `oauth_clients`, written only through `Db.system('oauth.clients')` (the request role may read what the consent page
 * and Connected apps show).
 *
 * - **First-party**: `nexgile-desktop-cloud`, seeded by migration 0039; `ensureFirstPartyClient` puts it back at
 *   startup if it is missing (logged), and never changes a row that is there.
 * - **Registered**: `ngc_` + 22 base64url characters, `/mcp` only, with the registering address (kept for abuse
 *   reports, never shown).
 * - **Metadata documents**: the URL is the id; the row is the document as last fetched, until `metadata_expires_at`.
 *
 * `oauth.cleanup` (daily) deletes registered and metadata-document clients that got no grant within 24 hours or have
 * had no live grant for 90 days, authorization requests (with their codes) and codes expired for more than a day,
 * tokens revoked or expired for more than 30 days and grants revoked more than 30 days ago.
 */
import { isIP } from 'node:net'
import { FIRST_PARTY_CLIENT_ID, type OAuthClientKind, type OAuthResourcePath } from '@nexgile/platform-client'
import type { Db, Tx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { RegistrationInput } from './register.ts'
import { defaultAllowedResources } from './resources.ts'

export interface OAuthClient {
  id: string
  kind: OAuthClientKind
  clientName: string
  clientUri: string | null
  softwareId: string | null
  softwareVersion: string | null
  redirectUris: string[]
  allowedResources: OAuthResourcePath[]
  metadataExpiresAt: Date | null
  createdAt: Date
  disabledAt: Date | null
}

/** The seeded first-party client's redirect URIs (any port) and resources; migration 0039 holds the same. */
export const FIRST_PARTY_SEED = {
  id: FIRST_PARTY_CLIENT_ID,
  clientName: 'Nexgile Code desktop app',
  redirectUris: ['http://localhost/oauth/callback', 'http://127.0.0.1/oauth/callback', 'http://localhost/callback', 'http://127.0.0.1/callback'],
  allowedResources: ['/mcp', '/api', '/gateway'] as OAuthResourcePath[],
} as const

interface ClientRow {
  id: string
  kind: OAuthClientKind
  client_name: string
  client_uri: string | null
  software_id: string | null
  software_version: string | null
  redirect_uris: string[]
  allowed_resources: string[]
  metadata_expires_at: Date | null
  created_at: Date
  disabled_at: Date | null
}

function toClient(r: ClientRow): OAuthClient {
  return {
    id: r.id,
    kind: r.kind,
    clientName: r.client_name,
    clientUri: r.client_uri,
    softwareId: r.software_id,
    softwareVersion: r.software_version,
    redirectUris: [...r.redirect_uris],
    allowedResources: [...r.allowed_resources] as OAuthResourcePath[],
    metadataExpiresAt: r.metadata_expires_at,
    createdAt: r.created_at,
    disabledAt: r.disabled_at,
  }
}

/** A Postgres text[] literal, every element quoted. */
export function textArray(values: readonly string[]): string {
  return `{${values.map((v) => `"${v.replace(/["\\]/g, (c) => `\\${c}`)}"`).join(',')}}`
}

/** `ngc_` + 22 base64url characters (16 random bytes). */
export function newClientId(): string {
  return `ngc_${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url')}`
}

export async function findClientIn(tx: Tx, id: string): Promise<OAuthClient | null> {
  const [row] = await tx.named('oauth.client.find')<ClientRow>`
    select id, kind, client_name, client_uri, software_id, software_version, redirect_uris, allowed_resources,
      metadata_expires_at, created_at, disabled_at
    from oauth_clients where id = ${id}`
  return row ? toClient(row) : null
}

export async function findClient(db: Db, id: string): Promise<OAuthClient | null> {
  return db.system('oauth.clients', (tx) => findClientIn(tx, id), { name: 'oauth.client.find' })
}

export interface RegisterContext {
  ip: string
  userAgent: string | null
  requestId: string
  now: Date
}

/** Stores a registered client and writes `oauth.client_registered` (actor `anonymous`, the caller's address) in the same transaction. */
export async function registerClient(db: Db, audit: AuditSink, input: RegistrationInput, ctx: RegisterContext): Promise<OAuthClient> {
  const id = newClientId()
  const resources = defaultAllowedResources('registered')
  return db.system(
    'oauth.clients',
    async (tx) => {
      const [row] = await tx.named('oauth.client.register')<ClientRow>`
        insert into oauth_clients (id, kind, client_name, client_uri, software_id, software_version, redirect_uris, allowed_resources, registered_ip, created_at)
        values (${id}, 'registered', ${input.clientName}, ${input.clientUri}, ${input.softwareId}, ${input.softwareVersion},
          ${textArray(input.redirectUris)}::text[], ${textArray(resources)}::text[], ${isIP(ctx.ip) ? ctx.ip : null}::inet, ${ctx.now})
        returning id, kind, client_name, client_uri, software_id, software_version, redirect_uris, allowed_resources,
          metadata_expires_at, created_at, disabled_at`
      await audit.record(
        {
          action: 'oauth.client_registered',
          orgId: null,
          actor: { type: 'anonymous', id: null },
          target: { type: 'oauth_client', id },
          outcome: 'success',
          ip: ctx.ip,
          userAgent: ctx.userAgent,
          requestId: ctx.requestId,
          details: { client_id: id, client_kind: 'registered', resources },
        },
        tx,
      )
      return toClient(row!)
    },
    { name: 'oauth.client.register' },
  )
}

/** Stores (or refreshes) a client read from its metadata document, kept until `expiresAt`. */
export async function upsertDocumentClient(db: Db, url: string, input: RegistrationInput, expiresAt: Date, now: Date): Promise<OAuthClient> {
  const resources = defaultAllowedResources('metadata_document')
  return db.system(
    'oauth.clients',
    async (tx) => {
      const [row] = await tx.named('oauth.client.document_upsert')<ClientRow>`
        insert into oauth_clients (id, kind, client_name, client_uri, software_id, software_version, redirect_uris, allowed_resources, metadata_expires_at, created_at)
        values (${url}, 'metadata_document', ${input.clientName}, ${input.clientUri}, ${input.softwareId}, ${input.softwareVersion},
          ${textArray(input.redirectUris)}::text[], ${textArray(resources)}::text[], ${expiresAt}, ${now})
        on conflict (id) do update set
          client_name = excluded.client_name, client_uri = excluded.client_uri, software_id = excluded.software_id,
          software_version = excluded.software_version, redirect_uris = excluded.redirect_uris,
          metadata_expires_at = excluded.metadata_expires_at
        where oauth_clients.kind = 'metadata_document'
        returning id, kind, client_name, client_uri, software_id, software_version, redirect_uris, allowed_resources,
          metadata_expires_at, created_at, disabled_at`
      if (!row) throw new Error('a client with this id exists and is not a metadata-document client')
      return toClient(row)
    },
    { name: 'oauth.client.document_upsert' },
  )
}

/** Startup: puts the first-party client back if it is missing (true when it had to). A row that is there is left as it is. */
export async function ensureFirstPartyClient(db: Db): Promise<boolean> {
  const s = FIRST_PARTY_SEED
  const rows = await db.system(
    'oauth.clients',
    (tx) => tx.named('oauth.client.first_party')<{ id: string }>`
      insert into oauth_clients (id, kind, client_name, redirect_uris, allowed_resources)
      values (${s.id}, 'first_party', ${s.clientName}, ${textArray(s.redirectUris)}::text[], ${textArray(s.allowedResources)}::text[])
      on conflict (id) do nothing
      returning id`,
    { name: 'oauth.client.first_party' },
  )
  return rows.length > 0
}

export interface CleanupCounts {
  clients: number
  requests: number
  codes: number
  tokens: number
  grants: number
}

const BATCH = 1000
/** At most this many batches of one kind a run; the next day's run goes on. */
const MAX_BATCHES = 100

async function deleteInBatches(db: Db, name: string, run: (tx: Tx) => Promise<unknown[]>): Promise<number> {
  let total = 0
  for (let i = 0; i < MAX_BATCHES; i++) {
    const rows = await db.system('oauth.clients', run, { name })
    total += rows.length
    if (rows.length < BATCH) break
  }
  return total
}

/** `oauth.cleanup`: the deletions listed at the top, in batches of 1,000. */
export async function cleanupOAuth(db: Db, now: Date): Promise<CleanupCounts> {
  const day = new Date(now.getTime() - 86_400_000)
  const month = new Date(now.getTime() - 30 * 86_400_000)
  const quarter = new Date(now.getTime() - 90 * 86_400_000)
  const tokens = await deleteInBatches(db, 'oauth.cleanup.tokens', (tx) => tx.named('oauth.cleanup.tokens')`
    delete from oauth_tokens where token_hash in (
      select token_hash from oauth_tokens where revoked_at < ${month} or expires_at < ${month} limit ${BATCH})
    returning 1`)
  const codes = await deleteInBatches(db, 'oauth.cleanup.codes', (tx) => tx.named('oauth.cleanup.codes')`
    delete from oauth_codes where code_hash in (select code_hash from oauth_codes where expires_at < ${day} limit ${BATCH})
    returning 1`)
  const requests = await deleteInBatches(db, 'oauth.cleanup.requests', (tx) => tx.named('oauth.cleanup.requests')`
    delete from oauth_requests where id in (
      select id from oauth_requests where expires_at < ${day} limit ${BATCH})
    returning 1`)
  const grants = await deleteInBatches(db, 'oauth.cleanup.grants', (tx) => tx.named('oauth.cleanup.grants')`
    delete from oauth_grants where id in (select id from oauth_grants where revoked_at < ${month} limit ${BATCH})
    returning 1`)
  // A client's `last_used_at` is the last time one of its grants was made, used or ended (M2 and M3 keep it), so
  // "no live grant for 90 days" still holds once the revoked grant rows are gone; the grants' own times count too.
  const clients = await deleteInBatches(db, 'oauth.cleanup.clients', (tx) => tx.named('oauth.cleanup.clients')`
    delete from oauth_clients where id in (
      select c.id from oauth_clients c
      where c.kind <> 'first_party'
        and not exists (select 1 from oauth_grants g where g.client_id = c.id and g.revoked_at is null)
        and (
          (c.last_used_at is null and c.created_at < ${day} and not exists (select 1 from oauth_grants g where g.client_id = c.id))
          or (coalesce(c.last_used_at, c.created_at) < ${quarter} and not exists (
            select 1 from oauth_grants g where g.client_id = c.id and coalesce(g.revoked_at, g.last_used_at, g.created_at) >= ${quarter}))
        )
      limit ${BATCH})
    returning 1`)
  return { clients, requests, codes, tokens, grants }
}
