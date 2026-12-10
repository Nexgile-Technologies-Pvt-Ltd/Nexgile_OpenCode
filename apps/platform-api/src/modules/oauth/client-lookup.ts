/**
 * Finding the client of an authorization request (HND-06 steps 5 and 6): a stored client (first-party, registered, or a
 * metadata document still within its cache time), or a client ID metadata document fetched now and stored. Every
 * refusal is shown on the web app's error page, never sent to a redirect URI.
 *
 * While registration is turned off (OPS-16's `specs.oauth_registration`), a metadata-document client that is not
 * stored yet is refused (`registration_disabled`); stored clients keep working, so turning it off never signs anyone
 * out.
 */
import type { Db } from '@nexgile/db'
import { SafeFetchError } from '../../http/safe-fetch.ts'
import type { Logger } from '../../observability/logger.ts'
import { findClient, upsertDocumentClient, type OAuthClient } from './clients.ts'
import { INTERNAL_AGENT_CLIENT_ID } from './internal-agent-client.ts'
import { checkClientDocument, fetchClientDocument, isClientIdUrl } from './metadata-document.ts'

export type ClientLookupError = 'unknown_client' | 'client_disabled' | 'client_document' | 'registration_disabled'

export type ClientLookup = { ok: true; client: OAuthClient } | { ok: false; error: ClientLookupError; reason: string }

export interface ClientLookupOptions {
  now: Date
  /** OAUTH_EXTRA_REDIRECT_SCHEMES. */
  extraSchemes: readonly string[]
  /** False while `specs.oauth_registration` is off. */
  registrationOpen: boolean
  log: Logger
}

export async function lookupClient(db: Db, clientId: string, opts: ClientLookupOptions): Promise<ClientLookup> {
  if (clientId.length === 0 || clientId.length > 200) return { ok: false, error: 'unknown_client', reason: 'This app is not known here.' }
  // SAG-09's chat client gets its tokens from the platform itself, never through a sign-in
  if (clientId === INTERNAL_AGENT_CLIENT_ID) return { ok: false, error: 'unknown_client', reason: 'This app is not known here.' }
  const stored = await findClient(db, clientId)
  if (stored?.disabledAt) return { ok: false, error: 'client_disabled', reason: 'This app has been turned off.' }
  if (stored && (stored.kind !== 'metadata_document' || (stored.metadataExpiresAt && stored.metadataExpiresAt > opts.now))) return { ok: true, client: stored }
  if (!isClientIdUrl(clientId)) return { ok: false, error: 'unknown_client', reason: 'This app is not known here.' }
  if (!stored && !opts.registrationOpen) return { ok: false, error: 'registration_disabled', reason: 'New apps cannot sign in for now.' }
  let check: ReturnType<typeof checkClientDocument>
  try {
    check = checkClientDocument(clientId, await fetchClientDocument(clientId), opts.extraSchemes)
  } catch (err) {
    const reason = err instanceof SafeFetchError ? err.reason : 'network'
    opts.log.info('Client metadata document could not be fetched', { event: 'oauth_client_document_failed', reason, client_host: new URL(clientId).hostname })
    return { ok: false, error: 'client_document', reason: `The app's description could not be read (${reason}).` }
  }
  if (!check.ok) {
    opts.log.info('Client metadata document refused', { event: 'oauth_client_document_refused', reason: check.reason, client_host: new URL(clientId).hostname })
    return { ok: false, error: 'client_document', reason: `The app's description was refused: ${check.reason}.` }
  }
  const client = await upsertDocumentClient(db, clientId, check.client, new Date(opts.now.getTime() + check.cacheSeconds * 1000), opts.now)
  return { ok: true, client }
}
