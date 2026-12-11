/**
 * RUN-23: subscription sign-ins through the key proxy. The sign-in stays in the runner (the credential store, where the
 * sign-in RPCs save it); the runner refreshes it, and the proxy sends its current access token in place of the agent's
 * grant token, so the agent holds neither the access token nor the refresh token.
 *
 * - A Claude Pro or Max sign-in (`claude`): the shared refresh (`getValidClaudeOAuthToken`, which refreshes a token
 *   that runs out within five minutes, one refresh per connection at a time, and saves the new tokens), told the
 *   access token Anthropic last answered 401 to, so that one is refreshed before it is due. Its requests go to
 *   Anthropic's API alone.
 *
 * Whether the cloud offers a sign-in is the sign-in policy's call (`providers/signin-policy.ts`), made by the broker
 * when a session asks for a grant: while the policy has a sign-in off, nothing here runs for it.
 *
 * A refusal (Anthropic refused the refresh token: revoked, run out, or signed in elsewhere; or no sign-in is saved) is
 * a `CredentialRefused` with what to do, kept for `REFUSAL_KEPT_MS` unless the person signs in again meanwhile, so a
 * session whose sign-in stopped working fails with the reason at once. Anthropic not reachable or answering with an
 * error that may pass is a passing error. Nothing here logs or returns a token.
 */
import type { LlmConnection } from '@nexgile/shared/config'
import type { CloudSignInKind } from '@nexgile/shared/config/provider-availability'
import { CredentialRefused, REFUSAL_KEPT_MS, type TokenSource } from './token-sources.ts'

/** Where each sign-in's requests go: its access token is sent nowhere else. */
export const SIGN_IN_ENDPOINTS: Readonly<Record<'claude', string>> = Object.freeze({
  claude: 'https://api.anthropic.com',
})

export type KeptSignInKind = keyof typeof SIGN_IN_ENDPOINTS

/** The sign-in a connection uses, if it is one the runner keeps for the proxy. */
export function signInKindOf(connection: LlmConnection): KeptSignInKind | null {
  if (connection.providerType === 'anthropic' && connection.authType === 'oauth') return 'claude'
  return null
}

/** The availability table's name for each sign-in (`provider-availability.ts`), which the sign-in policy uses. */
export const SIGN_IN_POLICY_KIND: Readonly<Record<KeptSignInKind, CloudSignInKind>> = Object.freeze({
  claude: 'claude',
})

/** What the runner reads and refreshes a Claude sign-in with (the credential store and the shared refresh). */
export interface ClaudeSignInStore {
  /** The access token saved for the connection's sign-in, or null. */
  saved(slug: string): Promise<string | null>
  /**
   * Its current access token (`getValidClaudeOAuthToken`): refreshed when due or when `refused` is the one saved;
   * null with `transientRefreshError` when the refresh may succeed later, null alone when the sign-in is gone.
   */
  current(slug: string, refused?: string): Promise<{ accessToken: string | null; transientRefreshError?: string }>
}

export const CLAUDE_SIGN_IN_REFUSED = 'Anthropic refused the connection\'s Claude sign-in: it may have been revoked or run out. Sign in to Claude again.'
export const CLAUDE_SIGN_IN_MISSING = 'The connection has no Claude sign-in saved. Sign in to Claude again.'

/** One connection's Claude sign-in as a token source for the proxy's `bearer` grant. */
export function claudeSignInSource(slug: string, store: ClaudeSignInStore, opts: { now?: () => number } = {}): TokenSource {
  const now = opts.now ?? Date.now
  /** The access token Anthropic last answered 401 to. */
  let rejected: string | undefined
  /** The last refusal, and the access token saved when it was made: a new sign-in is tried at once. */
  let refusal: { error: CredentialRefused; until: number; saved: string | null } | null = null
  const refuse = async (message: string): Promise<never> => {
    const error = new CredentialRefused(message)
    refusal = { error, until: now() + REFUSAL_KEPT_MS, saved: await store.saved(slug) }
    throw error
  }
  return {
    async token() {
      const saved = await store.saved(slug)
      if (refusal && refusal.until > now() && refusal.saved === saved) throw refusal.error
      if (!saved) return refuse(CLAUDE_SIGN_IN_MISSING)
      const result = await store.current(slug, rejected)
      if (result.accessToken) {
        refusal = null
        return result.accessToken
      }
      // Anthropic not reachable, or a 429 or 5xx: the sign-in is kept and a later request refreshes again
      if (result.transientRefreshError) throw new Error('Anthropic could not refresh the connection\'s Claude sign-in just now.')
      return refuse(CLAUDE_SIGN_IN_REFUSED)
    },
    invalidate(token) {
      rejected = token
    },
  }
}

/** The runner's sign-in sources, one per connection (its 401s and refusal kept between sessions). */
export function createSignInSources(store: ClaudeSignInStore, opts: { now?: () => number } = {}): (slug: string, kind: KeptSignInKind) => TokenSource {
  const sources = new Map<string, TokenSource>()
  return (slug, kind) => {
    const key = `${kind}:${slug}`
    let source = sources.get(key)
    if (!source) {
      source = claudeSignInSource(slug, store, opts)
      sources.set(key, source)
    }
    return source
  }
}
