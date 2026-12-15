/**
 * RUN-23: a subscription sign-in as the key proxy's token source (`sign-ins.ts`): which connections are sign-ins the
 * runner keeps and where each sends its token, and how a Claude, ChatGPT or GitHub Copilot sign-in's token is read,
 * refreshed when due or after a 401, refused, and kept refused.
 */
import { describe, expect, it } from 'bun:test'
import type { LlmConnection } from '@nexgile/shared/config'
import {
  CHATGPT_SIGN_IN_MISSING,
  CHATGPT_SIGN_IN_REFUSED,
  chatGptSignInSource,
  CLAUDE_SIGN_IN_MISSING,
  CLAUDE_SIGN_IN_REFUSED,
  claudeSignInSource,
  COPILOT_SIGN_IN_MISSING,
  COPILOT_SIGN_IN_REFUSED,
  copilotSignInSource,
  createSignInSources,
  signInEndpoint,
  signInKindOf,
  type SavedSignIn,
  type RefreshingSignInStore,
  type ClaudeSignInStore,
} from '../sign-ins.ts'
import { CredentialRefused, REFRESH_MARGIN_MS, REFUSAL_KEPT_MS } from '../token-sources.ts'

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
  it('a Claude Pro or Max, ChatGPT or GitHub Copilot sign-in; not a key of any of them', () => {
    expect(signInKindOf(conn({}))).toBe('claude')
    expect(signInKindOf(conn({ authType: 'api_key' }))).toBeNull()
    expect(signInKindOf(conn({ providerType: 'pi', piAuthProvider: 'openai-codex' }))).toBe('chatgpt')
    expect(signInKindOf(conn({ providerType: 'pi', authType: 'api_key', piAuthProvider: 'openai' }))).toBeNull()
    expect(signInKindOf(conn({ providerType: 'pi', authType: 'api_key', piAuthProvider: 'openai-codex' }))).toBeNull()
    expect(signInKindOf(conn({ providerType: 'pi', piAuthProvider: 'github-copilot' }))).toBe('copilot')
    expect(signInKindOf(conn({ providerType: 'pi', authType: 'api_key', piAuthProvider: 'github-copilot' }))).toBeNull()
    expect(signInKindOf(conn({ providerType: 'pi', piAuthProvider: 'anthropic' }))).toBeNull()
  })

  it('where each sends its token: Anthropic\'s API, ChatGPT\'s backend, the Copilot API host the token names (GitHub Copilot\'s only)', () => {
    expect(signInEndpoint('claude', null)).toBe('https://api.anthropic.com')
    expect(signInEndpoint('chatgpt', 'whatever')).toBe('https://chatgpt.com/backend-api')
    expect(signInEndpoint('copilot', 'tid=x;exp=1;proxy-ep=proxy.individual.githubcopilot.com;8kp=1:y')).toBe('https://api.individual.githubcopilot.com')
    expect(signInEndpoint('copilot', 'tid=x;proxy-ep=proxy.business.githubcopilot.com')).toBe('https://api.business.githubcopilot.com')
    expect(signInEndpoint('copilot', 'tid=x;proxy-ep=proxy.githubcopilot.com.evil.example')).toBeNull()
    expect(signInEndpoint('copilot', 'tid=x;proxy-ep=copilot-api.acme.ghe.com')).toBeNull()
    expect(signInEndpoint('copilot', 'tid=x;exp=1')).toBeNull()
    expect(signInEndpoint('copilot', null)).toBeNull()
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
    const sources = createSignInSources({ claude: store })
    expect(sources('cm', 'claude')).toBe(sources('cm', 'claude'))
    expect(sources('cm', 'claude')).not.toBe(sources('cm-2', 'claude'))
    sources('cm', 'claude')!.invalidate('at-1')
    await sources('cm', 'claude')!.token()
    expect(state.calls).toEqual([{ slug: 'cm', refused: 'at-1' }])
    // A sign-in it has no store for has no source
    expect(sources('cm', 'chatgpt')).toBeNull()
  })
})

/** A ChatGPT store: the saved sign-in, and OpenAI's refresh as the test sets it; it records each refresh token used. */
function fakeChatGptStore(now: () => number) {
  let n = 0
  const state = {
    saved: { accessToken: 'cg-at-0', idToken: 'cg-id-0', refreshToken: 'cg-rt-0', expiresAt: now() + 3_600_000 } as SavedSignIn | null,
    /** What the next refresh does: hand out tokens (`rotate`: a new refresh token too), refuse with a status, or fail. */
    answer: { kind: 'tokens', rotate: true } as { kind: 'tokens'; rotate: boolean } | { kind: 'refused'; status: number } | { kind: 'down' },
    refreshed: [] as string[],
    saves: 0,
    gate: null as Promise<void> | null,
  }
  const store: RefreshingSignInStore = {
    saved: async () => (state.saved ? { ...state.saved } : null),
    refresh: async refreshToken => {
      state.refreshed.push(refreshToken)
      if (state.gate) await state.gate
      const answer = state.answer
      if (answer.kind === 'refused') throw new Error(`Token refresh failed: ${answer.status} - [object Object]`)
      if (answer.kind === 'down') throw new TypeError('fetch failed')
      n += 1
      return { accessToken: `cg-at-${n}`, idToken: `cg-id-${n}`, ...(answer.rotate ? { refreshToken: `cg-rt-${n}` } : {}), expiresAt: now() + 3_600_000 }
    },
    save: async (_slug, signIn) => {
      state.saves += 1
      state.saved = { ...signIn }
    },
  }
  return { state, store }
}

describe('a ChatGPT sign-in as a token source', () => {
  it('hands out the saved token while it is good; refreshes it when due within the margin, and saves the new sign-in', async () => {
    let now = 5_000_000
    const { state, store } = fakeChatGptStore(() => now)
    const source = chatGptSignInSource('cg', store, { now: () => now })
    expect(await source.token()).toBe('cg-at-0')
    expect(state.refreshed).toEqual([])
    // Five minutes before it runs out it is due
    now = state.saved!.expiresAt! - REFRESH_MARGIN_MS + 1
    expect(await source.token()).toBe('cg-at-1')
    expect(state.refreshed).toEqual(['cg-rt-0'])
    expect(state.saved).toEqual({ accessToken: 'cg-at-1', idToken: 'cg-id-1', refreshToken: 'cg-rt-1', expiresAt: now + 3_600_000 })
    // A refresh without a new refresh token keeps the one it used
    state.answer = { kind: 'tokens', rotate: false }
    now = state.saved!.expiresAt! + 1
    expect(await source.token()).toBe('cg-at-2')
    expect(state.saved).toMatchObject({ accessToken: 'cg-at-2', refreshToken: 'cg-rt-1' })
    // A sign-in saved without a time it runs out is used until OpenAI answers 401
    state.saved = { accessToken: 'cg-at-x', refreshToken: 'cg-rt-x' }
    expect(await source.token()).toBe('cg-at-x')
    expect(state.refreshed).toEqual(['cg-rt-0', 'cg-rt-1'])
  })

  it('a token OpenAI answered 401 to is refreshed though not due; requests that come together share one refresh', async () => {
    const now = 5_000_000
    const { state, store } = fakeChatGptStore(() => now)
    const source = chatGptSignInSource('cg', store, { now: () => now })
    source.invalidate('cg-at-0')
    let open = () => {}
    state.gate = new Promise<void>(resolve => { open = resolve })
    const together = [source.token(), source.token(), source.token()]
    await Bun.sleep(5)
    open()
    expect(await Promise.all(together)).toEqual(['cg-at-1', 'cg-at-1', 'cg-at-1'])
    expect(state.refreshed).toEqual(['cg-rt-0'])
    expect(state.saves).toBe(1)
    // The new token is not the rejected one: no further refresh
    state.gate = null
    expect(await source.token()).toBe('cg-at-1')
    expect(state.refreshed).toEqual(['cg-rt-0'])
  })

  it('OpenAI refusing the refresh token is a refusal kept for a while, unless the person signs in again; the sign-in is not deleted', async () => {
    let now = 5_000_000
    const { state, store } = fakeChatGptStore(() => now)
    const source = chatGptSignInSource('cg', store, { now: () => now })
    for (const status of [400, 401, 403]) {
      const own = chatGptSignInSource(`cg-${status}`, store, { now: () => now })
      own.invalidate('cg-at-0')
      state.answer = { kind: 'refused', status }
      await expect(own.token()).rejects.toThrow(CHATGPT_SIGN_IN_REFUSED)
    }
    source.invalidate('cg-at-0')
    const asked = state.refreshed.length
    const error = await source.token().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(CredentialRefused)
    expect((error as Error).message).toBe(CHATGPT_SIGN_IN_REFUSED)
    await expect(source.token()).rejects.toThrow(CHATGPT_SIGN_IN_REFUSED)
    expect(state.refreshed.length).toBe(asked + 1)
    expect(state.saved?.accessToken).toBe('cg-at-0')
    // After REFUSAL_KEPT_MS OpenAI is asked again
    now += REFUSAL_KEPT_MS + 1
    await expect(source.token()).rejects.toThrow(CHATGPT_SIGN_IN_REFUSED)
    expect(state.refreshed.length).toBe(asked + 2)
    // A new sign-in is used at once
    state.saved = { accessToken: 'cg-at-new', refreshToken: 'cg-rt-new', expiresAt: now + 3_600_000 }
    expect(await source.token()).toBe('cg-at-new')
  })

  it('no sign-in saved, or a due one without a refresh token, is a refusal that says what to do, without asking OpenAI', async () => {
    const now = 5_000_000
    const { state, store } = fakeChatGptStore(() => now)
    state.saved = null
    await expect(chatGptSignInSource('cg', store, { now: () => now }).token()).rejects.toThrow(CHATGPT_SIGN_IN_MISSING)
    state.saved = { accessToken: 'cg-at-old', expiresAt: now - 1 }
    await expect(chatGptSignInSource('cg-2', store, { now: () => now }).token()).rejects.toThrow(CHATGPT_SIGN_IN_REFUSED)
    expect(state.refreshed).toEqual([])
  })

  it('OpenAI not reachable, or a 429 or 5xx, is a passing error without OpenAI\'s text, and is not kept', async () => {
    const now = 5_000_000
    const { state, store } = fakeChatGptStore(() => now)
    const source = chatGptSignInSource('cg', store, { now: () => now })
    source.invalidate('cg-at-0')
    for (const answer of [{ kind: 'down' as const }, { kind: 'refused' as const, status: 429 }, { kind: 'refused' as const, status: 503 }]) {
      state.answer = answer
      const error = await source.token().catch((e: unknown) => e)
      expect(error).toBeInstanceOf(Error)
      expect(error).not.toBeInstanceOf(CredentialRefused)
      expect((error as Error).message).toBe('OpenAI could not refresh the connection\'s ChatGPT sign-in just now.')
    }
    state.answer = { kind: 'tokens', rotate: true }
    expect(await source.token()).toBe('cg-at-1')
    expect(state.refreshed).toEqual(['cg-rt-0', 'cg-rt-0', 'cg-rt-0', 'cg-rt-0'])
  })

  it('a refresh token another refresher of the runner used first: the tokens it saved are used, not refused', async () => {
    const now = 5_000_000
    const { state, store } = fakeChatGptStore(() => now)
    const source = chatGptSignInSource('cg', store, { now: () => now })
    source.invalidate('cg-at-0')
    // The usage check refreshed meanwhile (cg-rt-0 used up) and saved its tokens
    store.refresh = async refreshToken => {
      state.refreshed.push(refreshToken)
      state.saved = { accessToken: 'cg-at-usage', refreshToken: 'cg-rt-usage', expiresAt: now + 3_600_000 }
      throw new Error('Token refresh failed: 401 - [object Object]')
    }
    expect(await source.token()).toBe('cg-at-usage')
    expect(await source.token()).toBe('cg-at-usage')
    expect(state.refreshed).toEqual(['cg-rt-0'])
  })

  it('one source per connection and kind', () => {
    const { store } = fakeChatGptStore(() => 0)
    const sources = createSignInSources({ chatgpt: store })
    expect(sources('cg', 'chatgpt')).toBe(sources('cg', 'chatgpt'))
    expect(sources('cg', 'chatgpt')).not.toBe(sources('cg-2', 'chatgpt'))
    expect(sources('cg', 'claude')).toBeNull()
  })
})

describe('a GitHub Copilot sign-in as a token source', () => {
  /** The Copilot token as the access token, the GitHub token as the refresh token; the exchange as the test sets it. */
  function fakeCopilotStore(now: () => number) {
    let n = 0
    const state = {
      saved: { accessToken: 'tid=0;proxy-ep=proxy.individual.githubcopilot.com', refreshToken: 'ghu_0', expiresAt: now() + 1_500_000 } as SavedSignIn | null,
      /** The exchange's answer: a Copilot token, or GitHub's HTTP status. */
      answer: { kind: 'token' } as { kind: 'token' } | { kind: 'status'; status: number } | { kind: 'down' },
      exchanged: [] as string[],
    }
    const store: RefreshingSignInStore = {
      saved: async () => (state.saved ? { ...state.saved } : null),
      refresh: async githubToken => {
        state.exchanged.push(githubToken)
        if (state.answer.kind === 'status') throw new Error(`GitHub Copilot token exchange failed: HTTP ${state.answer.status}`)
        if (state.answer.kind === 'down') throw new Error('GitHub Copilot token exchange timed out after 30000ms')
        n += 1
        // The exchange keeps the GitHub token (it does not rotate)
        return { accessToken: `tid=${n};proxy-ep=proxy.individual.githubcopilot.com`, refreshToken: githubToken, expiresAt: now() + 1_500_000 }
      },
      save: async (_slug, signIn) => { state.saved = { ...signIn } },
    }
    return { state, store }
  }

  it('a Copilot token due within the margin is exchanged again with the GitHub token, which stays saved', async () => {
    let now = 7_000_000
    const { state, store } = fakeCopilotStore(() => now)
    const source = copilotSignInSource('gc', store, { now: () => now })
    expect(await source.token()).toBe('tid=0;proxy-ep=proxy.individual.githubcopilot.com')
    now = state.saved!.expiresAt! - REFRESH_MARGIN_MS + 1
    expect(await source.token()).toBe('tid=1;proxy-ep=proxy.individual.githubcopilot.com')
    expect(state.exchanged).toEqual(['ghu_0'])
    expect(state.saved).toMatchObject({ accessToken: 'tid=1;proxy-ep=proxy.individual.githubcopilot.com', refreshToken: 'ghu_0' })
    expect(await source.saved()).toBe('tid=1;proxy-ep=proxy.individual.githubcopilot.com')
    // A Copilot token the API answered 401 to is exchanged again though not due
    source.invalidate('tid=1;proxy-ep=proxy.individual.githubcopilot.com')
    expect(await source.token()).toBe('tid=2;proxy-ep=proxy.individual.githubcopilot.com')
  })

  it('GitHub refusing the GitHub token (401) or the account (403, 404) is a refusal, kept; anything else passes', async () => {
    const now = 7_000_000
    for (const status of [401, 403, 404]) {
      const { state, store } = fakeCopilotStore(() => now)
      const source = copilotSignInSource('gc', store, { now: () => now })
      source.invalidate(state.saved!.accessToken)
      state.answer = { kind: 'status', status }
      const error = await source.token().catch((e: unknown) => e)
      expect(error).toBeInstanceOf(CredentialRefused)
      expect((error as Error).message).toBe(COPILOT_SIGN_IN_REFUSED)
      await expect(source.token()).rejects.toThrow(COPILOT_SIGN_IN_REFUSED)
      expect(state.exchanged).toHaveLength(1)
      // The sign-in stays saved
      expect(state.saved?.refreshToken).toBe('ghu_0')
    }
    for (const answer of [{ kind: 'status' as const, status: 500 }, { kind: 'status' as const, status: 429 }, { kind: 'down' as const }]) {
      const { state, store } = fakeCopilotStore(() => now)
      const source = copilotSignInSource('gc', store, { now: () => now })
      source.invalidate(state.saved!.accessToken)
      state.answer = answer
      const error = await source.token().catch((e: unknown) => e)
      expect(error).not.toBeInstanceOf(CredentialRefused)
      expect((error as Error).message).toBe('GitHub could not refresh the connection\'s GitHub Copilot sign-in just now.')
    }
  })

  it('no sign-in saved is a refusal that says what to do; one source per connection', async () => {
    const { state, store } = fakeCopilotStore(() => 0)
    state.saved = null
    await expect(copilotSignInSource('gc', store).token()).rejects.toThrow(COPILOT_SIGN_IN_MISSING)
    expect(state.exchanged).toEqual([])
    const sources = createSignInSources({ copilot: store })
    expect(sources('gc', 'copilot')).toBe(sources('gc', 'copilot'))
    expect(sources('gc', 'chatgpt')).toBeNull()
  })
})
