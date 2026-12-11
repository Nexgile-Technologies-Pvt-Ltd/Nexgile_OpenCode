/**
 * RUN-23: access tokens the runner mints for the key proxy's `bearer` grants, from credentials that stay in the
 * runner (the agent holds a grant token; the proxy sends the access token in its place).
 *
 * - `cachedTokenSource(mint)`: one token for every request until `REFRESH_MARGIN_MS` before it expires, one mint at a
 *   time. A refusal (`CredentialRefused`: the provider said the credential is wrong, expired or revoked) is kept for
 *   `REFUSAL_KEPT_MS`, so a session whose credential stopped working fails with the reason at once instead of asking
 *   the provider again on every retry. A token the provider answers 401 to is dropped (`invalidate`), so the next
 *   request mints again and learns whether the credential itself was revoked.
 * - `googleServiceAccountMint(key)`: the OAuth 2.0 JWT bearer grant Google documents for service accounts (RFC 7523):
 *   an RS256 assertion signed with the key's private key, for the cloud-platform scope, sent to the key's `token_uri`,
 *   which must be Google's.
 * - `entraClientCredentialsMint(principal)`: the OAuth 2.0 client credentials grant Microsoft Entra ID documents for a
 *   service principal with a client secret, for Azure AI services (`https://cognitiveservices.azure.com/.default`),
 *   sent to `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token`.
 * - `qwenCodeSignInMint(file)`: Qwen Code's sign-in, the official Qwen client's OAuth file (`oauth_creds.json`). Its
 *   access token while it is good for more than `REFRESH_MARGIN_MS` and was not refused; else the refresh token grant
 *   the Qwen client uses (`chat.qwen.ai`), written back to the file (a refresh token used once may be replaced).
 *
 * Nothing here logs or returns a credential in an error: a refusal's message names the provider's error code and what
 * to do, for the person.
 */
import { createHash, createPrivateKey, randomBytes, sign } from 'node:crypto'
import { chmodSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import type { FoundryServicePrincipal } from '@nexgile/shared/config/provider-catalog'
import { QWEN_OAUTH_CLIENT_ID, QWEN_OAUTH_TOKEN_ENDPOINT, readQwenCodeCredentials, type QwenOAuthCredentials } from '@nexgile/shared/config/provider-credentials'

/** The provider refused the connection's credential: not worth asking again soon. Its message is for the person. */
export class CredentialRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CredentialRefused'
  }
}

export interface MintedToken {
  token: string
  /** Epoch ms. */
  expiresAt: number
}

export interface TokenSource {
  /** The current access token (minted when there is none or it is about to expire); throws `CredentialRefused`. */
  token(): Promise<string>
  /** The provider refused this token (401): the next `token()` mints again. A token already replaced is ignored. */
  invalidate(token: string): void
}

/** A token is minted again this long before it expires. */
export const REFRESH_MARGIN_MS = 5 * 60_000
/** A refusal is answered from memory this long before the provider is asked again. */
export const REFUSAL_KEPT_MS = 60_000

/**
 * `mint` is told the token the provider last refused (`invalidate`), if any: a source that reads its token from
 * somewhere (Qwen Code's file) must not hand that one out again.
 */
export function cachedTokenSource(mint: (refused?: string) => Promise<MintedToken>, opts: { now?: () => number } = {}): TokenSource {
  const now = opts.now ?? Date.now
  let current: MintedToken | null = null
  let minting: Promise<MintedToken> | null = null
  let refused: { error: CredentialRefused; until: number } | null = null
  let rejected: string | undefined
  return {
    async token() {
      if (current && current.expiresAt - REFRESH_MARGIN_MS > now()) return current.token
      if (refused && refused.until > now()) throw refused.error
      minting ??= mint(rejected).then(
        minted => {
          current = minted
          refused = null
          return minted
        },
        (error: unknown) => {
          if (error instanceof CredentialRefused) refused = { error, until: now() + REFUSAL_KEPT_MS }
          throw error
        },
      ).finally(() => { minting = null })
      return (await minting).token
    },
    invalidate(token) {
      if (current?.token === token) current = null
      rejected = token
    },
  }
}

/** The one token endpoint a Google service account key may name. */
export const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token'
const CLOUD_PLATFORM_SCOPE = 'https://www.googleapis.com/auth/cloud-platform'
const JWT_BEARER_GRANT = 'urn:ietf:params:oauth:grant-type:jwt-bearer'
const MINT_TIMEOUT_MS = 20_000

export interface GoogleServiceAccountKey {
  clientEmail: string
  privateKeyPem: string
  privateKeyId?: string
  tokenUri: string
}

/**
 * A pasted Vertex AI credentials JSON as a service account key, or `CredentialRefused` saying why it cannot be used in
 * the cloud (another kind of JSON, such as a person's gcloud sign-in; a key naming another token endpoint).
 */
export function parseGoogleServiceAccountKey(json: string): GoogleServiceAccountKey {
  let parsed: Record<string, unknown>
  try {
    const value: unknown = JSON.parse(json)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object')
    parsed = value as Record<string, unknown>
  } catch {
    throw new CredentialRefused('The connection\'s Google credentials are not valid JSON. Paste the service account key file again.')
  }
  if (parsed.type !== 'service_account') {
    throw new CredentialRefused('The cloud uses Vertex AI only with a service account key. Paste a key file of a service account (type "service_account"), not a gcloud sign-in.')
  }
  const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : ''
  const privateKeyPem = typeof parsed.private_key === 'string' ? parsed.private_key : ''
  if (!clientEmail || !privateKeyPem.includes('PRIVATE KEY')) {
    throw new CredentialRefused('The connection\'s service account key has no client_email or private_key. Paste the whole key file.')
  }
  const tokenUri = typeof parsed.token_uri === 'string' && parsed.token_uri.trim() ? parsed.token_uri.trim() : GOOGLE_TOKEN_URI
  if (tokenUri !== GOOGLE_TOKEN_URI) {
    throw new CredentialRefused(`The connection's service account key sends its sign-in to ${safeText(tokenUri, 80)}, not to Google (${GOOGLE_TOKEN_URI}).`)
  }
  try {
    createPrivateKey(privateKeyPem)
  } catch {
    throw new CredentialRefused('The connection\'s service account key has a private_key that is not a valid key. Paste the key file again.')
  }
  return {
    clientEmail,
    privateKeyPem,
    ...(typeof parsed.private_key_id === 'string' && parsed.private_key_id ? { privateKeyId: parsed.private_key_id } : {}),
    tokenUri,
  }
}

/** Which key a source was made for (a changed key gets a new source). */
export function keyDigest(json: string): string {
  return createHash('sha256').update(json).digest('hex')
}

const base64url = (data: string | Buffer) => Buffer.from(data).toString('base64url')

/** Mints a Vertex AI access token from a service account key (JWT bearer grant). */
export function googleServiceAccountMint(key: GoogleServiceAccountKey, opts: { fetch?: typeof fetch; now?: () => number } = {}): () => Promise<MintedToken> {
  const doFetch = opts.fetch ?? fetch
  const now = opts.now ?? Date.now
  return async () => {
    const issuedAt = Math.floor(now() / 1000)
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', ...(key.privateKeyId ? { kid: key.privateKeyId } : {}) }))
    const claims = base64url(JSON.stringify({ iss: key.clientEmail, scope: CLOUD_PLATFORM_SCOPE, aud: key.tokenUri, iat: issuedAt, exp: issuedAt + 3600 }))
    const signature = sign('RSA-SHA256', Buffer.from(`${header}.${claims}`), key.privateKeyPem).toString('base64url')
    let res: Response
    try {
      res = await doFetch(key.tokenUri, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: JWT_BEARER_GRANT, assertion: `${header}.${claims}.${signature}` }),
        signal: AbortSignal.timeout(MINT_TIMEOUT_MS),
      })
    } catch (error) {
      throw new Error(`Google's token endpoint could not be reached (${error instanceof Error ? error.name : 'error'})`)
    }
    const body = await res.json().catch(() => null) as Record<string, unknown> | null
    if (!res.ok) {
      const code = typeof body?.error === 'string' ? body.error : `HTTP ${res.status}`
      const description = typeof body?.error_description === 'string' ? `: ${safeText(body.error_description, 160)}` : ''
      // 400 and 401 are Google's answers about the key itself (deleted, disabled, wrong); anything else may pass
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        throw new CredentialRefused(`Google refused the connection's service account key (${safeText(code, 60)}${description}). The key may have been deleted or its account disabled: paste a current key in the connection.`)
      }
      throw new Error(`Google's token endpoint answered ${res.status}`)
    }
    const token = typeof body?.access_token === 'string' ? body.access_token : ''
    const expiresIn = typeof body?.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 3600
    if (!token) throw new Error('Google\'s token endpoint answered without an access token')
    return { token, expiresAt: now() + expiresIn * 1000 }
  }
}

/** Microsoft Entra ID's sign-in host (the global cloud). */
export const ENTRA_AUTHORITY = 'https://login.microsoftonline.com'
/** The scope of Azure AI services, which Foundry's Claude endpoint takes; the Cognitive Services User role suffices. */
export const AZURE_AI_SCOPE = 'https://cognitiveservices.azure.com/.default'

/** Entra ID's error description up to its first sentence (`AADSTS7000222: The provided client secret keys … are expired.`). */
function entraReason(description: string): string {
  const line = safeText(description, 400)
  const sentence = /^(AADSTS\d+: .*?\.)(?:\s|$)/.exec(line)?.[1] ?? line.split(/\s+Trace ID:/)[0]!
  return safeText(sentence, 200)
}

/** Mints a Microsoft Foundry access token for a service principal (client credentials grant with its secret). */
export function entraClientCredentialsMint(principal: FoundryServicePrincipal, opts: { fetch?: typeof fetch; now?: () => number } = {}): () => Promise<MintedToken> {
  const doFetch = opts.fetch ?? fetch
  const now = opts.now ?? Date.now
  const tokenUrl = `${ENTRA_AUTHORITY}/${encodeURIComponent(principal.tenantId)}/oauth2/v2.0/token`
  return async () => {
    let res: Response
    try {
      res = await doFetch(tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: principal.clientId, client_secret: principal.clientSecret, grant_type: 'client_credentials', scope: AZURE_AI_SCOPE }),
        signal: AbortSignal.timeout(MINT_TIMEOUT_MS),
      })
    } catch (error) {
      throw new Error(`Microsoft Entra ID could not be reached (${error instanceof Error ? error.name : 'error'})`)
    }
    const body = await res.json().catch(() => null) as Record<string, unknown> | null
    if (!res.ok) {
      const code = typeof body?.error === 'string' ? body.error : `HTTP ${res.status}`
      const description = typeof body?.error_description === 'string' ? `: ${entraReason(body.error_description)}` : ''
      // 400 and 401 are Entra ID's answers about the principal itself (an expired or deleted secret, an unknown app or
      // tenant); anything else may pass
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        throw new CredentialRefused(`Microsoft Entra ID refused the connection's service principal (${safeText(code, 60)}${description}). Its client secret may have expired or been deleted: paste a current one in the connection.`)
      }
      throw new Error(`Microsoft Entra ID answered ${res.status}`)
    }
    const token = typeof body?.access_token === 'string' ? body.access_token : ''
    const expiresIn = typeof body?.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 3600
    if (!token) throw new Error('Microsoft Entra ID answered without an access token')
    return { token, expiresAt: now() + expiresIn * 1000 }
  }
}

/**
 * Qwen Code's access token from the Qwen client's OAuth file, refreshed with its refresh token when it expires within
 * `REFRESH_MARGIN_MS` or the provider refused it (`refused`). The new tokens are written back to the file (0600,
 * replaced whole), as the Qwen client and the desktop do. A file that cannot be read, has no refresh token, or a
 * refresh Qwen refuses (the sign-in was revoked or ran out) is `CredentialRefused`.
 */
export function qwenCodeSignInMint(file: string, opts: { fetch?: typeof fetch; now?: () => number } = {}): (refused?: string) => Promise<MintedToken> {
  const doFetch = opts.fetch ?? fetch
  const now = opts.now ?? Date.now
  // The last refresh, kept in case writing it to the file failed: Qwen may have used up the file's refresh token
  let latest: QwenOAuthCredentials | null = null
  return async refused => {
    let creds: QwenOAuthCredentials
    try {
      creds = readQwenCodeCredentials(file)
    } catch {
      // Its message names the file's path on the runner: not for the person
      throw new CredentialRefused('The connection\'s Qwen Code sign-in cannot be read. Sign in with the Qwen client again.')
    }
    // A sign-in made again since (a later expiry) wins over the one kept
    if (latest && latest.expiry_date > creds.expiry_date) creds = latest
    if (creds.access_token !== refused && creds.expiry_date - REFRESH_MARGIN_MS > now()) {
      return { token: creds.access_token, expiresAt: creds.expiry_date }
    }
    if (!creds.refresh_token) throw new CredentialRefused('The connection\'s Qwen Code sign-in has no refresh token. Sign in with the Qwen client again.')
    let res: Response
    try {
      res = await doFetch(QWEN_OAUTH_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: creds.refresh_token, client_id: QWEN_OAUTH_CLIENT_ID }),
        signal: AbortSignal.timeout(MINT_TIMEOUT_MS),
      })
    } catch (error) {
      throw new Error(`Qwen's sign-in endpoint could not be reached (${error instanceof Error ? error.name : 'error'})`)
    }
    const body = await res.json().catch(() => null) as Record<string, unknown> | null
    const code = typeof body?.error === 'string' ? body.error : res.ok ? 'no access token' : `HTTP ${res.status}`
    const token = res.ok && typeof body?.access_token === 'string' ? body.access_token : ''
    // 400 and 401 (or an OAuth error in the answer) are Qwen's answers about the sign-in itself; anything else may pass
    if (res.status === 400 || res.status === 401 || res.status === 403 || (res.ok && typeof body?.error === 'string')) {
      const description = typeof body?.error_description === 'string' ? `: ${safeText(body.error_description, 160)}` : ''
      throw new CredentialRefused(`Qwen refused the connection's Qwen Code sign-in (${safeText(code, 60)}${description}). It may have been revoked or run out: sign in with the Qwen client again.`)
    }
    if (!token) throw new Error(res.ok ? 'Qwen\'s sign-in endpoint answered without an access token' : `Qwen's sign-in endpoint answered ${res.status}`)
    const expiresIn = typeof body?.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 3600
    const next: QwenOAuthCredentials = {
      ...creds,
      access_token: token,
      refresh_token: typeof body?.refresh_token === 'string' && body.refresh_token ? body.refresh_token : creds.refresh_token,
      ...(typeof body?.token_type === 'string' ? { token_type: body.token_type } : {}),
      expiry_date: now() + expiresIn * 1000,
    }
    latest = next
    writeQwenCredentials(file, next)
    return { token: next.access_token, expiresAt: next.expiry_date }
  }
}

/** The file replaced whole (a reader never sees half of it), owner-only. */
function writeQwenCredentials(file: string, creds: QwenOAuthCredentials): void {
  const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`
  try {
    writeFileSync(temp, `${JSON.stringify(creds, null, 2)}\n`, { mode: 0o600 })
    chmodSync(temp, 0o600)
    renameSync(temp, file)
  } catch {
    // The refreshed sign-in is still used and kept in memory (`latest`)
    rmSync(temp, { force: true })
  }
}

/** Provider text put in a message: one line, printable, cut. */
function safeText(text: string, max: number): string {
  const line = text.replace(/[^\x20-\x7e]+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}
