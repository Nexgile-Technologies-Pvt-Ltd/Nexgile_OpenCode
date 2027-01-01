/**
 * Client ID metadata documents (HND-06 step 5): a `client_id` that is an `https` URL with a path names a JSON document
 * at that URL describing the client, so a client can sign in without registering first.
 *
 * - The document is fetched with `safeFetch` (https only, no private, loopback or link-local address on any hop,
 *   at most 3 redirects, 5 seconds, 64 KB) through `fetchClientDocument(url)`. A loopback server is refused by design,
 *   so integration tests serve a document from memory with `setClientDocumentFetcherForTests`, which throws unless
 *   NEXGILE_ENV is `test`.
 * - It must answer 200 with a JSON object whose `client_id` equals the URL, whose `redirect_uris` pass redirects.ts,
 *   and whose `token_endpoint_auth_method`, when present, is `none` (public clients only).
 * - It is kept for the answer's `max-age`, clamped to 5 minutes to 24 hours, then fetched again when next used.
 * - The consent page names the client by the document's `client_name` (the host when it has none) and the URL's host
 *   ("from example.com").
 *
 * A client id URL is at most 200 characters (the audit log keeps client ids up to that length).
 */
import { OAUTH_MAX_REDIRECT_URIS } from '@nexgile/platform-client'
import { safeFetch } from '../../http/safe-fetch.ts'
import { checkRedirectUris } from './redirects.ts'
import { cleanClientName, type RegistrationInput } from './register.ts'

export const CLIENT_DOCUMENT_LIMITS = { timeoutMs: 5_000, maxBytes: 65_536, maxRedirects: 3, minCacheSeconds: 300, maxCacheSeconds: 86_400, maxUrlLength: 200 } as const

/** Whether a `client_id` names a metadata document: an `https` URL with a path, no fragment, no user info, at most 200 characters. */
export function isClientIdUrl(clientId: string): boolean {
  if (clientId.length > CLIENT_DOCUMENT_LIMITS.maxUrlLength || !clientId.startsWith('https://') || clientId.includes('#')) return false
  try {
    const url = new URL(clientId)
    return url.protocol === 'https:' && !url.username && !url.password && url.pathname.length > 1
  } catch {
    return false
  }
}

export interface ClientDocumentResponse {
  status: number
  headers: Headers
  body: Uint8Array | string
}

export type ClientDocumentFetcher = (url: string) => Promise<ClientDocumentResponse>

let testFetcher: ClientDocumentFetcher | null = null

/** Integration tests: serve documents from memory instead of the network (`null` restores the network). NEXGILE_ENV=test only. */
export function setClientDocumentFetcherForTests(fn: ClientDocumentFetcher | null): void {
  if (process.env.NEXGILE_ENV !== 'test') throw new Error('setClientDocumentFetcherForTests is only for NEXGILE_ENV=test')
  testFetcher = fn
}

/** Fetches a client's document under the outbound rules (or from the test fetcher). Throws `SafeFetchError` when refused or lost. */
export async function fetchClientDocument(url: string): Promise<ClientDocumentResponse> {
  if (testFetcher) return testFetcher(url)
  const { timeoutMs, maxBytes, maxRedirects } = CLIENT_DOCUMENT_LIMITS
  const res = await safeFetch(url, { out: 'addresses', timeoutMs, maxBytes, maxRedirects, headers: { accept: 'application/json' } })
  return { status: res.status, headers: res.headers, body: res.body }
}

/** How long a document is kept: its `Cache-Control: max-age`, clamped to 5 minutes to 24 hours (5 minutes without one). */
export function documentCacheSeconds(cacheControl: string | null): number {
  const m = /(?:^|[\s,])max-age\s*=\s*"?(\d{1,10})"?/i.exec(cacheControl ?? '')
  const asked = m ? Number(m[1]) : 0
  return Math.min(CLIENT_DOCUMENT_LIMITS.maxCacheSeconds, Math.max(CLIENT_DOCUMENT_LIMITS.minCacheSeconds, asked))
}

export type ClientDocumentCheck = { ok: true; client: RegistrationInput; cacheSeconds: number } | { ok: false; reason: string }

/** The rules above for one fetched document. `extraSchemes` is OAUTH_EXTRA_REDIRECT_SCHEMES. */
export function checkClientDocument(url: string, res: ClientDocumentResponse, extraSchemes: readonly string[] = []): ClientDocumentCheck {
  if (res.status !== 200) return { ok: false, reason: `the client's document answered ${res.status}` }
  const bytes = typeof res.body === 'string' ? new TextEncoder().encode(res.body) : res.body
  if (bytes.byteLength > CLIENT_DOCUMENT_LIMITS.maxBytes) return { ok: false, reason: 'the client document is larger than 64 KB' }
  let doc: unknown
  try {
    doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return { ok: false, reason: 'the client document is not JSON' }
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) return { ok: false, reason: 'the client document is not a JSON object' }
  const d = doc as Record<string, unknown>
  if (d.client_id !== url) return { ok: false, reason: "the client document's client_id is not its own URL" }
  if (d.token_endpoint_auth_method !== undefined && d.token_endpoint_auth_method !== 'none') return { ok: false, reason: 'only public clients are supported (token_endpoint_auth_method "none")' }
  const uris = checkRedirectUris(d.redirect_uris, extraSchemes, OAUTH_MAX_REDIRECT_URIS)
  if (!uris.ok) return { ok: false, reason: `the client document's redirect URIs are refused: ${uris.reason}` }
  const host = new URL(url).hostname
  const clientName = d.client_name === undefined ? host : cleanClientName(d.client_name)
  if (clientName === null) return { ok: false, reason: "the client document's client_name must be 1 to 100 characters" }
  const clientUri = typeof d.client_uri === 'string' && d.client_uri.startsWith('https://') && d.client_uri.length <= 2048 ? d.client_uri : null
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null)
  return {
    ok: true,
    client: {
      clientName,
      redirectUris: [...new Set(d.redirect_uris as string[])],
      clientUri,
      softwareId: str(d.software_id, 200),
      softwareVersion: str(d.software_version, 100),
    },
    cacheSeconds: documentCacheSeconds(res.headers.get('cache-control')),
  }
}
