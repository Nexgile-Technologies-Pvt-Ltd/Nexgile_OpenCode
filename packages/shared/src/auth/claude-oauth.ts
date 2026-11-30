/**
 * Native Claude OAuth with PKCE
 *
 * Implements browser-based OAuth using PKCE (Proof Key for Code Exchange) -
 * the standard secure flow for public clients (desktop/mobile apps) that
 * does not require a client secret.
 *
 * Based on: https://github.com/grll/claude-code-login
 */
import { randomBytes, createHash } from 'node:crypto'
import { CLAUDE_OAUTH_CONFIG } from './claude-oauth-config'
import { openUrl } from '../utils/open-url.ts'
import { APP_VERSION } from '../version/index.ts'
import { debug } from '../utils/debug.ts'

// OAuth configuration from shared config
const CLAUDE_CLIENT_ID = CLAUDE_OAUTH_CONFIG.CLIENT_ID
const CLAUDE_AUTH_URL = CLAUDE_OAUTH_CONFIG.AUTH_URL
const CLAUDE_TOKEN_URL = CLAUDE_OAUTH_CONFIG.TOKEN_URL
const REDIRECT_URI = CLAUDE_OAUTH_CONFIG.REDIRECT_URI
const OAUTH_SCOPES = CLAUDE_OAUTH_CONFIG.SCOPES
const STATE_EXPIRY_MS = 10 * 60 * 1000 // 10 minutes

/**
 * Resolved Anthropic identity returned alongside the OAuth tokens (issue #838).
 * Populated from the token-exchange response when present; entirely optional and
 * fail-soft — a missing block simply means no identity is surfaced in the UI.
 */
export interface ClaudeOAuthIdentity {
  account?: {
    uuid?: string
    emailAddress?: string
  }
  organization?: {
    uuid?: string
    name?: string
  }
}

export interface ClaudeTokens extends ClaudeOAuthIdentity {
  accessToken: string
  refreshToken?: string
  expiresAt?: number
  scopes?: string[]
}

// One-time guard so the runtime confirmation log (keys only, never values) fires
// at most once per process — just enough to confirm the response shape on the
// real `platform.claude.com` endpoint without spamming logs on every re-auth.
let loggedTokenResponseShape = false

/**
 * Normalize the raw token-response identity blocks into {@link ClaudeOAuthIdentity}.
 * Reads `email_address` with an `email` fallback (the exact field name is not
 * fully confirmed on platform.claude.com — see the one-time keys-only log in
 * {@link exchangeClaudeCode}). Returns an empty object when neither block is
 * present, so it spreads cleanly into the token result.
 */
export function parseClaudeOAuthIdentity(data: {
  account?: { uuid?: string; email_address?: string; email?: string }
  organization?: { uuid?: string; name?: string }
}): ClaudeOAuthIdentity {
  const identity: ClaudeOAuthIdentity = {}
  if (data.account) {
    identity.account = {
      uuid: data.account.uuid,
      emailAddress: data.account.email_address ?? data.account.email,
    }
  }
  if (data.organization) {
    identity.organization = {
      uuid: data.organization.uuid,
      name: data.organization.name,
    }
  }
  return identity
}

export interface ClaudeOAuthState {
  state: string
  codeVerifier: string
  timestamp: number
  expiresAt: number
}

/**
 * Pending sign-ins, by who started them (RUN-11 step 5): the RPC client id on a workspace server, so two people
 * signing in at once on one cloud runner cannot complete each other's flow; the desktop's callers that pass no
 * owner share {@link DEFAULT_CLAUDE_OAUTH_OWNER}. At most {@link MAX_PENDING_CLAUDE_OAUTH} are kept (the oldest
 * is dropped), each for 10 minutes; a restart forgets them all.
 */
const pendingOAuthStates = new Map<string, ClaudeOAuthState>()
export const DEFAULT_CLAUDE_OAUTH_OWNER = 'local'
export const MAX_PENDING_CLAUDE_OAUTH = 50

function dropExpiredOAuthStates(now: number): void {
  for (const [owner, state] of pendingOAuthStates) if (now >= state.expiresAt) pendingOAuthStates.delete(owner)
}

/**
 * Generate a secure random state parameter
 */
function generateState(): string {
  return randomBytes(32).toString('hex')
}

/**
 * Generate PKCE code verifier and challenge
 */
function generatePKCE(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString('base64url')
  const codeChallenge = createHash('sha256')
    .update(codeVerifier)
    .digest('base64url')
  return { codeVerifier, codeChallenge }
}

/**
 * Prepare the OAuth flow by generating PKCE, state, and the auth URL.
 * Does NOT open the browser — the caller is responsible for that.
 *
 * Returns the authorization URL. The caller should open it on the user's
 * machine (client-side), not on the server.
 */
export function prepareClaudeOAuth(owner: string = DEFAULT_CLAUDE_OAUTH_OWNER): string {
  const state = generateState()
  const { codeVerifier, codeChallenge } = generatePKCE()

  const now = Date.now()
  dropExpiredOAuthStates(now)
  // A new start replaces the owner's earlier one and moves it to the end of the drop order
  pendingOAuthStates.delete(owner)
  pendingOAuthStates.set(owner, {
    state,
    codeVerifier,
    timestamp: now,
    expiresAt: now + STATE_EXPIRY_MS,
  })
  while (pendingOAuthStates.size > MAX_PENDING_CLAUDE_OAUTH) pendingOAuthStates.delete(pendingOAuthStates.keys().next().value!)

  const params = new URLSearchParams({
    code: 'true',
    client_id: CLAUDE_CLIENT_ID,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope: OAUTH_SCOPES,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
  })

  return `${CLAUDE_AUTH_URL}?${params.toString()}`
}

/**
 * Start the OAuth flow by generating the login URL and opening the browser.
 *
 * @deprecated Use prepareClaudeOAuth() + open browser on the client instead.
 * This function opens the browser on the server host, which fails in remote mode.
 */
export async function startClaudeOAuth(
  onStatus?: (message: string) => void
): Promise<string> {
  onStatus?.('Generating authentication URL...')

  const authUrl = prepareClaudeOAuth()

  // Open browser (server-side — broken in remote mode)
  onStatus?.('Opening browser for authentication...')
  await openUrl(authUrl)

  onStatus?.('Waiting for you to copy the authorization code...')

  return authUrl
}

/**
 * Check if `owner` has a valid OAuth state in progress
 */
export function hasValidOAuthState(owner: string = DEFAULT_CLAUDE_OAUTH_OWNER): boolean {
  const state = pendingOAuthStates.get(owner)
  if (!state) return false
  return Date.now() < state.expiresAt
}

/**
 * Get `owner`'s OAuth state (for debugging/display)
 */
export function getCurrentOAuthState(owner: string = DEFAULT_CLAUDE_OAUTH_OWNER): ClaudeOAuthState | null {
  return pendingOAuthStates.get(owner) ?? null
}

/**
 * Clear `owner`'s OAuth state
 */
export function clearOAuthState(owner: string = DEFAULT_CLAUDE_OAUTH_OWNER): void {
  pendingOAuthStates.delete(owner)
}

/** How many sign-ins wait for their code (tests). */
export function pendingClaudeOAuthCount(): number {
  return pendingOAuthStates.size
}

/**
 * Exchange an authorization code for tokens
 *
 * Call this after the user has authenticated and copied the authorization code
 * from the callback page.
 */
export async function exchangeClaudeCode(
  authorizationCode: string,
  onStatus?: (message: string) => void,
  owner: string = DEFAULT_CLAUDE_OAUTH_OWNER,
): Promise<ClaudeTokens> {
  // Verify we have valid state
  const currentOAuthState = pendingOAuthStates.get(owner)
  if (!currentOAuthState) {
    throw new Error('No OAuth state found. Please start the authentication flow again.')
  }

  if (Date.now() > currentOAuthState.expiresAt) {
    clearOAuthState(owner)
    throw new Error('OAuth state expired (older than 10 minutes). Please try again.')
  }

  // Clean up the authorization code in case it has URL fragments
  const cleanedCode = authorizationCode.split('#')[0]?.split('&')[0] ?? authorizationCode

  onStatus?.('Exchanging authorization code for tokens...')

  const params = {
    grant_type: 'authorization_code',
    client_id: CLAUDE_CLIENT_ID,
    code: cleanedCode,
    redirect_uri: REDIRECT_URI,
    code_verifier: currentOAuthState.codeVerifier,
    state: currentOAuthState.state,
  }

  try {
    const response = await fetch(CLAUDE_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': `CraftAgents/${APP_VERSION}`,
        Accept: 'application/json',
      },
      body: JSON.stringify(params),
    })

    if (!response.ok) {
      const errorText = await response.text()
      let errorMessage: string
      try {
        const errorJson = JSON.parse(errorText)
        errorMessage = errorJson.error_description || errorJson.error || errorText
      } catch {
        errorMessage = errorText
      }
      throw new Error(`Token exchange failed: ${response.status} - ${errorMessage}`)
    }

    const data = (await response.json()) as {
      access_token: string
      refresh_token?: string
      expires_in?: number
      scope?: string
      // Resolved identity (issue #838). Optional — read defensively.
      account?: { uuid?: string; email_address?: string; email?: string }
      organization?: { uuid?: string; name?: string }
    }

    // Runtime confirmation (issue #838): log the response KEYS ONLY — never
    // values/secrets — once per process, to confirm `account`/`organization`
    // are present on platform.claude.com and the exact nested field names
    // (`email_address` vs `email`). Object.keys never emits secret values.
    if (!loggedTokenResponseShape) {
      loggedTokenResponseShape = true
      debug('[claude-oauth] token response keys: ' + Object.keys(data).join(','))
      if (data.account) debug('[claude-oauth] account keys: ' + Object.keys(data.account).join(','))
      if (data.organization) debug('[claude-oauth] organization keys: ' + Object.keys(data.organization).join(','))
    }

    // Clear state after successful exchange (unless the owner started again meanwhile)
    if (pendingOAuthStates.get(owner) === currentOAuthState) clearOAuthState(owner)

    onStatus?.('Authentication successful!')

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined,
      scopes: data.scope ? data.scope.split(' ') : ['user:inference', 'user:profile'],
      ...parseClaudeOAuthIdentity(data),
    }
  } catch (error) {
    if (error instanceof Error) {
      throw error
    }
    throw new Error(`Token exchange failed: ${String(error)}`)
  }
}

/**
 * Convenience function that combines startClaudeOAuth and exchangeClaudeCode
 * for use cases where the code is provided via a callback
 *
 * @deprecated Use startClaudeOAuth and exchangeClaudeCode separately
 */
export async function authenticateWithClaude(options?: {
  onStatus?: (message: string) => void
  getAuthorizationCode: () => Promise<string>
}): Promise<ClaudeTokens> {
  const onStatus = options?.onStatus
  const getAuthorizationCode = options?.getAuthorizationCode

  if (!getAuthorizationCode) {
    throw new Error('getAuthorizationCode callback is required')
  }

  await startClaudeOAuth(onStatus)
  const code = await getAuthorizationCode()
  return exchangeClaudeCode(code, onStatus)
}
