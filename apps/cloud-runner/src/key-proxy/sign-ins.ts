/**
 * RUN-23: subscription sign-ins through the key proxy. The sign-in stays in the runner (the credential store, where the
 * sign-in RPCs save it); the runner refreshes it, and the proxy sends its current access token in place of the agent's
 * grant token, so the agent holds neither the access token nor the refresh token.
 *
 * - A Claude Pro or Max sign-in (`claude`): the shared refresh (`getValidClaudeOAuthToken`, which refreshes a token
 *   that runs out within five minutes, one refresh per connection at a time, and saves the new tokens), told the
 *   access token Anthropic last answered 401 to, so that one is refreshed before it is due. Its requests go to
 *   Anthropic's API alone.
 * - A ChatGPT sign-in (`chatgpt`, Pi's `openai-codex`): the saved access token while it is good for more than
 *   `REFRESH_MARGIN_MS` and was not answered 401 to, else the shared refresh (`refreshChatGptTokens`, OpenAI's refresh
 *   token grant), one at a time per connection, saved back with the new refresh token OpenAI may hand out. Its
 *   requests go to ChatGPT's backend API alone.
 * - A GitHub Copilot sign-in (`copilot`, Pi's `github-copilot`): the same, with the short-lived Copilot token as the
 *   access token and the GitHub token as the refresh token (`refreshGitHubCopilotToken`, GitHub's Copilot token
 *   exchange). Its requests go to the Copilot API host the token names (`proxy-ep`), which must be GitHub Copilot's.
 *
 * Whether the cloud offers a sign-in is the sign-in policy's call (`providers/signin-policy.ts`), made by the broker
 * when a session asks for a grant: while the policy has a sign-in off, nothing here runs for it.
 *
 * A refusal (the provider refused the refresh token: revoked, run out, or signed in elsewhere; or no sign-in is saved)
 * is a `CredentialRefused` with what to do, kept for `REFUSAL_KEPT_MS` unless the person signs in again meanwhile, so a
 * session whose sign-in stopped working fails with the reason at once. The provider not reachable or answering with an
 * error that may pass is a passing error. Nothing here logs or returns a token, nor the provider's error text.
 */
import { copilotApiBaseUrl } from '@nexgile/shared/agent/key-broker'
import type { LlmConnection } from '@nexgile/shared/config'
import type { CloudSignInKind } from '@nexgile/shared/config/provider-availability'
import { CredentialRefused, REFRESH_MARGIN_MS, REFUSAL_KEPT_MS, type TokenSource } from './token-sources.ts'

export type KeptSignInKind = 'claude' | 'chatgpt' | 'copilot'

/** Where a sign-in's requests go, given its current access token: the token is sent nowhere else. */
export function signInEndpoint(kind: KeptSignInKind, accessToken: string | null): string | null {
  if (kind === 'claude') return 'https://api.anthropic.com'
  if (kind === 'chatgpt') return 'https://chatgpt.com/backend-api'
  // The account's Copilot API host, which GitHub names in the token; only one of GitHub Copilot's own
  return accessToken ? copilotApiBaseUrl(accessToken) : null
}

/** The sign-in a connection uses, if it is one the runner keeps for the proxy. */
export function signInKindOf(connection: LlmConnection): KeptSignInKind | null {
  if (connection.authType !== 'oauth') return null
  if (connection.providerType === 'anthropic') return 'claude'
  if (connection.providerType === 'pi' && connection.piAuthProvider === 'openai-codex') return 'chatgpt'
  if (connection.providerType === 'pi' && connection.piAuthProvider === 'github-copilot') return 'copilot'
  return null
}

/** The availability table's name for each sign-in (`provider-availability.ts`), which the sign-in policy uses. */
export const SIGN_IN_POLICY_KIND: Readonly<Record<KeptSignInKind, CloudSignInKind>> = Object.freeze({
  claude: 'claude',
  chatgpt: 'chatgpt',
  copilot: 'copilot',
})

/** A sign-in as the proxy's token source, which also reads the access token saved now (without refreshing it). */
export interface SignInSource extends TokenSource {
  saved(): Promise<string | null>
}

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

/** A ChatGPT or GitHub Copilot sign-in as the credential store keeps it. */
export interface SavedSignIn {
  accessToken: string
  idToken?: string
  refreshToken?: string
  /** Epoch ms; none means good until the provider says otherwise. */
  expiresAt?: number
}

/** What the runner reads, refreshes and saves such a sign-in with (the credential store and the shared refresh). */
export interface RefreshingSignInStore {
  saved(slug: string): Promise<SavedSignIn | null>
  /**
   * The provider's refresh: OpenAI's refresh token grant (`refreshChatGptTokens`, which throws `Token refresh failed:
   * <status> - …` when refused) or GitHub's Copilot token exchange (`refreshGitHubCopilotToken`, `… failed: HTTP
   * <status>`).
   */
  refresh(refreshToken: string): Promise<SavedSignIn>
  save(slug: string, signIn: SavedSignIn): Promise<void>
}

export const CLAUDE_SIGN_IN_REFUSED = 'Anthropic refused the connection\'s Claude sign-in: it may have been revoked or run out. Sign in to Claude again.'
export const CLAUDE_SIGN_IN_MISSING = 'The connection has no Claude sign-in saved. Sign in to Claude again.'
export const CHATGPT_SIGN_IN_REFUSED = 'OpenAI refused the connection\'s ChatGPT sign-in: it may have been revoked or run out. Sign in to ChatGPT again.'
export const CHATGPT_SIGN_IN_MISSING = 'The connection has no ChatGPT sign-in saved. Sign in to ChatGPT again.'
export const COPILOT_SIGN_IN_REFUSED = 'GitHub refused the connection\'s GitHub Copilot sign-in: it may have been revoked, or the account has no Copilot access. Sign in to GitHub Copilot again.'
export const COPILOT_SIGN_IN_MISSING = 'The connection has no GitHub Copilot sign-in saved. Sign in to GitHub Copilot again.'

/** What a refreshing sign-in says, and which refresh failures are the provider refusing it. */
interface RefreshingSignInKind {
  missing: string
  refused: string
  /** A refresh that may succeed later: the provider's text stays out (it could echo what was sent). */
  passing: string
  /** The refresh failed because the provider refused the refresh token (not reachable, a 429 or 5xx pass). */
  refusedBy(error: unknown): boolean
}

const statusOf = (error: unknown, pattern: RegExp): string | undefined => pattern.exec(error instanceof Error ? error.message : '')?.[1]

const CHATGPT: RefreshingSignInKind = {
  missing: CHATGPT_SIGN_IN_MISSING,
  refused: CHATGPT_SIGN_IN_REFUSED,
  passing: 'OpenAI could not refresh the connection\'s ChatGPT sign-in just now.',
  // 400 invalid_grant, 401 used up or revoked, 403
  refusedBy: error => ['400', '401', '403'].includes(statusOf(error, /^Token refresh failed: (\d{3}) - /) ?? ''),
}

const COPILOT: RefreshingSignInKind = {
  missing: COPILOT_SIGN_IN_MISSING,
  refused: COPILOT_SIGN_IN_REFUSED,
  passing: 'GitHub could not refresh the connection\'s GitHub Copilot sign-in just now.',
  // 401 a revoked GitHub token, 403 or 404 no Copilot access for the account
  refusedBy: error => ['401', '403', '404'].includes(statusOf(error, /^GitHub Copilot token exchange failed: HTTP (\d{3})/) ?? ''),
}

/**
 * A refusal kept for `REFUSAL_KEPT_MS` with the access token saved when it was made: the same refusal is answered from
 * memory until then, unless a new sign-in was saved meanwhile.
 */
function refusalMemory(saved: () => Promise<string | null>, now: () => number) {
  let refusal: { error: CredentialRefused; until: number; saved: string | null } | null = null
  return {
    /** Throws the kept refusal when it still stands for `current` (the access token saved now). */
    check(current: string | null): void {
      if (refusal && refusal.until > now() && refusal.saved === current) throw refusal.error
    },
    clear(): void {
      refusal = null
    },
    async refuse(message: string): Promise<never> {
      const error = new CredentialRefused(message)
      refusal = { error, until: now() + REFUSAL_KEPT_MS, saved: await saved() }
      throw error
    },
  }
}

/** One connection's Claude sign-in as a token source for the proxy's `bearer` grant. */
export function claudeSignInSource(slug: string, store: ClaudeSignInStore, opts: { now?: () => number } = {}): SignInSource {
  const now = opts.now ?? Date.now
  /** The access token Anthropic last answered 401 to. */
  let rejected: string | undefined
  const memory = refusalMemory(() => store.saved(slug), now)
  return {
    async token() {
      const saved = await store.saved(slug)
      memory.check(saved)
      if (!saved) return memory.refuse(CLAUDE_SIGN_IN_MISSING)
      const result = await store.current(slug, rejected)
      if (result.accessToken) {
        memory.clear()
        return result.accessToken
      }
      // Anthropic not reachable, or a 429 or 5xx: the sign-in is kept and a later request refreshes again
      if (result.transientRefreshError) throw new Error('Anthropic could not refresh the connection\'s Claude sign-in just now.')
      return memory.refuse(CLAUDE_SIGN_IN_REFUSED)
    },
    invalidate(token) {
      rejected = token
    },
    saved: () => store.saved(slug),
  }
}

/** One connection's ChatGPT or GitHub Copilot sign-in as a token source for the proxy's `bearer` grant. */
function refreshingSignInSource(slug: string, store: RefreshingSignInStore, kind: RefreshingSignInKind, opts: { now?: () => number }): SignInSource {
  const now = opts.now ?? Date.now
  /** The access token the provider last answered 401 to. */
  let rejected: string | undefined
  /** The refresh under way: requests that come together share it (a used refresh token may not work twice). */
  let refreshing: Promise<string> | null = null
  const memory = refusalMemory(async () => (await store.saved(slug))?.accessToken ?? null, now)
  return {
    async token() {
      const saved = await store.saved(slug)
      memory.check(saved?.accessToken ?? null)
      if (!saved?.accessToken) return memory.refuse(kind.missing)
      const due = saved.expiresAt !== undefined && saved.expiresAt - REFRESH_MARGIN_MS <= now()
      if (saved.accessToken !== rejected && !due) {
        memory.clear()
        return saved.accessToken
      }
      if (!saved.refreshToken) return memory.refuse(kind.refused)
      const refreshToken = saved.refreshToken
      refreshing ??= (async () => {
        let next: SavedSignIn
        try {
          next = await store.refresh(refreshToken)
        } catch (error) {
          if (kind.refusedBy(error)) {
            // Another refresher of the runner (the usage check) may have used the refresh token first and saved the
            // tokens it got: those are the sign-in now
            const current = await store.saved(slug)
            if (current?.accessToken && current.refreshToken !== refreshToken && current.accessToken !== rejected) {
              memory.clear()
              return current.accessToken
            }
            return memory.refuse(kind.refused)
          }
          throw new Error(kind.passing)
        }
        await store.save(slug, { ...next, refreshToken: next.refreshToken || refreshToken })
        memory.clear()
        return next.accessToken
      })().finally(() => { refreshing = null })
      return refreshing
    },
    invalidate(token) {
      rejected = token
    },
    saved: async () => (await store.saved(slug))?.accessToken ?? null,
  }
}

/** One connection's ChatGPT sign-in as a token source for the proxy's `bearer` grant. */
export function chatGptSignInSource(slug: string, store: RefreshingSignInStore, opts: { now?: () => number } = {}): SignInSource {
  return refreshingSignInSource(slug, store, CHATGPT, opts)
}

/** One connection's GitHub Copilot sign-in as a token source for the proxy's `bearer` grant. */
export function copilotSignInSource(slug: string, store: RefreshingSignInStore, opts: { now?: () => number } = {}): SignInSource {
  return refreshingSignInSource(slug, store, COPILOT, opts)
}

/** The runner's sign-in sources, one per connection (its 401s and refusal kept between sessions); null for a sign-in it has no store for. */
export function createSignInSources(
  stores: { claude?: ClaudeSignInStore; chatgpt?: RefreshingSignInStore; copilot?: RefreshingSignInStore },
  opts: { now?: () => number } = {},
): (slug: string, kind: KeptSignInKind) => SignInSource | null {
  const sources = new Map<string, SignInSource>()
  return (slug, kind) => {
    const key = `${kind}:${slug}`
    let source = sources.get(key) ?? null
    if (!source) {
      if (kind === 'claude' && stores.claude) source = claudeSignInSource(slug, stores.claude, opts)
      else if (kind === 'chatgpt' && stores.chatgpt) source = chatGptSignInSource(slug, stores.chatgpt, opts)
      else if (kind === 'copilot' && stores.copilot) source = copilotSignInSource(slug, stores.copilot, opts)
      if (source) sources.set(key, source)
    }
    return source
  }
}
