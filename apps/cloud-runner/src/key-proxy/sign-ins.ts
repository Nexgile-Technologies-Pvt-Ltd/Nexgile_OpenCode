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
 *
 * Whether the cloud offers a sign-in is the sign-in policy's call (`providers/signin-policy.ts`), made by the broker
 * when a session asks for a grant: while the policy has a sign-in off, nothing here runs for it.
 *
 * A refusal (the provider refused the refresh token: revoked, run out, or signed in elsewhere; or no sign-in is saved)
 * is a `CredentialRefused` with what to do, kept for `REFUSAL_KEPT_MS` unless the person signs in again meanwhile, so a
 * session whose sign-in stopped working fails with the reason at once. The provider not reachable or answering with an
 * error that may pass is a passing error. Nothing here logs or returns a token, nor the provider's error text.
 */
import type { LlmConnection } from '@nexgile/shared/config'
import type { CloudSignInKind } from '@nexgile/shared/config/provider-availability'
import { CredentialRefused, REFRESH_MARGIN_MS, REFUSAL_KEPT_MS, type TokenSource } from './token-sources.ts'

/** Where each sign-in's requests go: its access token is sent nowhere else. */
export const SIGN_IN_ENDPOINTS = Object.freeze({
  claude: 'https://api.anthropic.com',
  chatgpt: 'https://chatgpt.com/backend-api',
})

export type KeptSignInKind = keyof typeof SIGN_IN_ENDPOINTS

/** The sign-in a connection uses, if it is one the runner keeps for the proxy. */
export function signInKindOf(connection: LlmConnection): KeptSignInKind | null {
  if (connection.authType !== 'oauth') return null
  if (connection.providerType === 'anthropic') return 'claude'
  if (connection.providerType === 'pi' && connection.piAuthProvider === 'openai-codex') return 'chatgpt'
  return null
}

/** The availability table's name for each sign-in (`provider-availability.ts`), which the sign-in policy uses. */
export const SIGN_IN_POLICY_KIND: Readonly<Record<KeptSignInKind, CloudSignInKind>> = Object.freeze({
  claude: 'claude',
  chatgpt: 'chatgpt',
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

/** A ChatGPT sign-in as the credential store keeps it. */
export interface ChatGptSignIn {
  accessToken: string
  idToken?: string
  refreshToken?: string
  /** Epoch ms; none means good until the provider says otherwise. */
  expiresAt?: number
}

/** What the runner reads, refreshes and saves a ChatGPT sign-in with (the credential store and the shared refresh). */
export interface ChatGptSignInStore {
  saved(slug: string): Promise<ChatGptSignIn | null>
  /** OpenAI's refresh token grant (`refreshChatGptTokens`); throws `Token refresh failed: <status> - …` when refused. */
  refresh(refreshToken: string): Promise<ChatGptSignIn>
  save(slug: string, signIn: ChatGptSignIn): Promise<void>
}

export const CLAUDE_SIGN_IN_REFUSED = 'Anthropic refused the connection\'s Claude sign-in: it may have been revoked or run out. Sign in to Claude again.'
export const CLAUDE_SIGN_IN_MISSING = 'The connection has no Claude sign-in saved. Sign in to Claude again.'
export const CHATGPT_SIGN_IN_REFUSED = 'OpenAI refused the connection\'s ChatGPT sign-in: it may have been revoked or run out. Sign in to ChatGPT again.'
export const CHATGPT_SIGN_IN_MISSING = 'The connection has no ChatGPT sign-in saved. Sign in to ChatGPT again.'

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
export function claudeSignInSource(slug: string, store: ClaudeSignInStore, opts: { now?: () => number } = {}): TokenSource {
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
  }
}

/** One connection's ChatGPT sign-in as a token source for the proxy's `bearer` grant. */
export function chatGptSignInSource(slug: string, store: ChatGptSignInStore, opts: { now?: () => number } = {}): TokenSource {
  const now = opts.now ?? Date.now
  /** The access token OpenAI last answered 401 to. */
  let rejected: string | undefined
  /** The refresh under way: requests that come together share it (a used refresh token may not work twice). */
  let refreshing: Promise<string> | null = null
  const memory = refusalMemory(async () => (await store.saved(slug))?.accessToken ?? null, now)
  return {
    async token() {
      const saved = await store.saved(slug)
      memory.check(saved?.accessToken ?? null)
      if (!saved?.accessToken) return memory.refuse(CHATGPT_SIGN_IN_MISSING)
      const due = saved.expiresAt !== undefined && saved.expiresAt - REFRESH_MARGIN_MS <= now()
      if (saved.accessToken !== rejected && !due) {
        memory.clear()
        return saved.accessToken
      }
      if (!saved.refreshToken) return memory.refuse(CHATGPT_SIGN_IN_REFUSED)
      const refreshToken = saved.refreshToken
      refreshing ??= (async () => {
        let next: ChatGptSignIn
        try {
          next = await store.refresh(refreshToken)
        } catch (error) {
          const status = /^Token refresh failed: (\d{3}) - /.exec(error instanceof Error ? error.message : '')?.[1]
          if (status === '400' || status === '401' || status === '403') {
            // Another refresher of the runner (the usage check) may have used the refresh token first and saved the
            // tokens it got: those are the sign-in now
            const now = await store.saved(slug)
            if (now?.accessToken && now.refreshToken !== refreshToken && now.accessToken !== rejected) {
              memory.clear()
              return now.accessToken
            }
            // OpenAI refused the refresh token (400 invalid_grant, 401 used up or revoked, 403)
            return memory.refuse(CHATGPT_SIGN_IN_REFUSED)
          }
          throw new Error('OpenAI could not refresh the connection\'s ChatGPT sign-in just now.')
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
  }
}

/** The runner's sign-in sources, one per connection (its 401s and refusal kept between sessions); null for a sign-in it has no store for. */
export function createSignInSources(
  stores: { claude?: ClaudeSignInStore; chatgpt?: ChatGptSignInStore },
  opts: { now?: () => number } = {},
): (slug: string, kind: KeptSignInKind) => TokenSource | null {
  const sources = new Map<string, TokenSource>()
  return (slug, kind) => {
    const key = `${kind}:${slug}`
    let source = sources.get(key) ?? null
    if (!source) {
      if (kind === 'claude' && stores.claude) source = claudeSignInSource(slug, stores.claude, opts)
      else if (kind === 'chatgpt' && stores.chatgpt) source = chatGptSignInSource(slug, stores.chatgpt, opts)
      if (source) sources.set(key, source)
    }
    return source
  }
}
