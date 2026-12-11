/**
 * RUN-23: a subscription sign-in as the key proxy's token source (`sign-ins.ts`): which connections are sign-ins the
 * runner keeps, and how a Claude sign-in's token is read, refreshed after a 401, refused, and kept refused.
 */
import { describe, expect, it } from 'bun:test'
import type { LlmConnection } from '@nexgile/shared/config'
import { CLAUDE_SIGN_IN_MISSING, CLAUDE_SIGN_IN_REFUSED, claudeSignInSource, createSignInSources, signInKindOf, type ClaudeSignInStore } from '../sign-ins.ts'
import { CredentialRefused, REFUSAL_KEPT_MS } from '../token-sources.ts'

const conn = (over: Partial<LlmConnection>): LlmConnection => ({ slug: 'c', name: 'C', providerType: 'anthropic', authType: 'oauth', createdAt: 0, ...over }) as LlmConnection

/** A store whose saved token and refresh answers the test sets; it records what each refresh was told. */
function fakeStore() {
  const state = {
    saved: 'at-1' as string | null,
    /** What `current` answers next: a token, a refusal (null), or a failure that may pass. */
    answer: { accessToken: 'at-1' } as { accessToken: string | null; transientRefreshError?: string },
    calls: [] as Array<{ slug: string; refused?: string }>,
  }
  const store: ClaudeSignInStore = {
    saved: async () => state.saved,
    current: async (slug, refused) => {
      state.calls.push({ slug, ...(refused ? { refused } : {}) })
      // A refusal clears the saved sign-in, as the shared refresh does with a dead refresh token
      if (!state.answer.accessToken && !state.answer.transientRefreshError) state.saved = null
      return state.answer
    },
  }
  return { state, store }
}

describe('which connections are sign-ins the runner keeps', () => {
  it('a Claude Pro or Max sign-in; not an Anthropic key, nor Pi\'s sign-ins (later milestones)', () => {
    expect(signInKindOf(conn({}))).toBe('claude')
    expect(signInKindOf(conn({ authType: 'api_key' }))).toBeNull()
    expect(signInKindOf(conn({ providerType: 'pi', piAuthProvider: 'openai-codex' }))).toBeNull()
    expect(signInKindOf(conn({ providerType: 'pi', piAuthProvider: 'github-copilot' }))).toBeNull()
  })
})

describe('a Claude sign-in as a token source', () => {
  it('hands out the current token, and tells the refresh the token Anthropic last answered 401 to', async () => {
    const { state, store } = fakeStore()
    const source = claudeSignInSource('cm', store)
    expect(await source.token()).toBe('at-1')
    expect(state.calls).toEqual([{ slug: 'cm' }])
    source.invalidate('at-1')
    state.answer = { accessToken: 'at-2' }
    state.saved = 'at-2'
    expect(await source.token()).toBe('at-2')
    expect(state.calls.at(-1)).toEqual({ slug: 'cm', refused: 'at-1' })
  })

  it('no sign-in saved is a refusal that says what to do, without asking Anthropic', async () => {
    const { state, store } = fakeStore()
    state.saved = null
    const error = await claudeSignInSource('cm', store).token().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(CredentialRefused)
    expect((error as Error).message).toBe(CLAUDE_SIGN_IN_MISSING)
    expect(state.calls).toEqual([])
  })

  it('a refused sign-in is kept refused for a while, unless the person signs in again', async () => {
    let now = 1_000_000
    const { state, store } = fakeStore()
    const source = claudeSignInSource('cm', store, { now: () => now })
    state.answer = { accessToken: null }
    await expect(source.token()).rejects.toThrow(CLAUDE_SIGN_IN_REFUSED)
    expect(state.calls).toHaveLength(1)
    // Answered from memory, with the same reason (not "no sign-in saved", though the dead one was cleared)
    await expect(source.token()).rejects.toThrow(CLAUDE_SIGN_IN_REFUSED)
    expect(state.calls).toHaveLength(1)
    // After REFUSAL_KEPT_MS the store is read again: nothing saved now
    now += REFUSAL_KEPT_MS + 1
    await expect(source.token()).rejects.toThrow(CLAUDE_SIGN_IN_MISSING)
    // A new sign-in is used at once, even within the time a refusal is kept
    state.saved = 'at-new'
    state.answer = { accessToken: 'at-new' }
    expect(await source.token()).toBe('at-new')
  })

  it('a refresh that may succeed later is a passing error, not a refusal, and is not kept', async () => {
    const { state, store } = fakeStore()
    const source = claudeSignInSource('cm', store)
    state.answer = { accessToken: null, transientRefreshError: 'Token refresh failed: 503 - Service Unavailable' }
    const error = await source.token().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(CredentialRefused)
    // The provider's text stays out of the message (it could echo what was sent)
    expect((error as Error).message).toBe('Anthropic could not refresh the connection\'s Claude sign-in just now.')
    state.answer = { accessToken: 'at-1' }
    expect(await source.token()).toBe('at-1')
    expect(state.calls).toHaveLength(2)
  })

  it('one source per connection: its 401s and refusal outlive a session', async () => {
    const { state, store } = fakeStore()
    const sources = createSignInSources(store)
    expect(sources('cm', 'claude')).toBe(sources('cm', 'claude'))
    expect(sources('cm', 'claude')).not.toBe(sources('cm-2', 'claude'))
    sources('cm', 'claude').invalidate('at-1')
    await sources('cm', 'claude').token()
    expect(state.calls).toEqual([{ slug: 'cm', refused: 'at-1' }])
  })
})
