import { describe, expect, it } from 'bun:test'
import {
  chatGptAccountIdFromToken,
  codexUsageUrl,
  codexWindowKind,
  fetchProviderUsage,
  openRouterCreditsUrl,
  parseCodexUsage,
  parseOpenRouterCredits,
  parseRequestyKeyInfo,
  providerBalancePageUrl,
  providerUsageKind,
  requestyKeyInfoUrl,
  type UsageFetch,
} from '../provider-usage.ts'

function jwt(payload: Record<string, unknown>): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${enc({ alg: 'none' })}.${enc(payload)}.sig`
}

const ACCESS = jwt({ 'https://api.openai.com/auth': { chatgpt_account_id: 'acct-123' } })

function fakeFetch(status: number, body: unknown, seen: Array<{ url: string; headers: Record<string, string> }> = []): UsageFetch {
  return async (url, init) => {
    seen.push({ url, headers: init.headers })
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
    }
  }
}

describe('which profiles show usage (PRV-06)', () => {
  it('ChatGPT sign-in, OpenRouter and Requesty', () => {
    expect(providerUsageKind({ providerType: 'pi', authType: 'oauth', piAuthProvider: 'openai-codex' })).toBe('codex')
    expect(providerUsageKind({ providerType: 'pi', authType: 'api_key', piAuthProvider: 'openrouter' })).toBe('openrouter')
    expect(providerUsageKind({ providerType: 'pi_compat', authType: 'api_key_with_endpoint', providerPreset: 'requesty' })).toBe('requesty')
    // An OpenAI API key is no ChatGPT sign-in
    expect(providerUsageKind({ providerType: 'pi', authType: 'api_key', piAuthProvider: 'openai' })).toBeNull()
    expect(providerUsageKind({ providerType: 'anthropic', authType: 'oauth' })).toBeNull()
  })
})

describe('Codex rate limits (PRV-06)', () => {
  it('names the windows by length', () => {
    expect(codexWindowKind(18_000)).toBe('fiveHour')
    expect(codexWindowKind(3_600)).toBe('hourly')
    expect(codexWindowKind(86_400)).toBe('daily')
    expect(codexWindowKind(604_800)).toBe('weekly')
    expect(codexWindowKind(1_800)).toBe('other')
    expect(codexWindowKind(undefined)).toBe('other')
  })

  it('reads each window, its used % and reset time, and the plan', () => {
    const now = 1_000_000_000_000
    const usage = parseCodexUsage({
      plan_type: 'plus',
      rate_limit: {
        allowed: true,
        limit_reached: false,
        primary_window: { used_percent: 42, limit_window_seconds: 18_000, reset_after_seconds: 3_600, reset_at: 1_000_003_600 },
        secondary_window: { used_percent: 7.5, limit_window_seconds: 604_800, reset_after_seconds: 86_400 },
      },
    }, now)
    expect(usage).toEqual({
      kind: 'codex',
      plan: 'plus',
      limitReached: false,
      windows: [
        { id: 'primary', kind: 'fiveHour', windowSeconds: 18_000, usedPercent: 42, resetsAt: 1_000_003_600_000 },
        { id: 'secondary', kind: 'weekly', windowSeconds: 604_800, usedPercent: 7.5, resetsAt: now + 86_400_000 },
      ],
    })
  })

  it('a plan without limits has no windows; another shape is refused', () => {
    expect(parseCodexUsage({ plan_type: 'pro', rate_limit: null })).toEqual({ kind: 'codex', plan: 'pro', windows: [] })
    expect(parseCodexUsage({ hello: 1 })).toBeNull()
    expect(parseCodexUsage('nope')).toBeNull()
  })

  it('reads the account id from the access token', () => {
    expect(chatGptAccountIdFromToken(ACCESS)).toBe('acct-123')
    expect(chatGptAccountIdFromToken('not-a-jwt')).toBeNull()
    expect(chatGptAccountIdFromToken(jwt({ sub: 'x' }))).toBeNull()
  })

  it('asks /wham/usage with the token and the ChatGPT-Account-Id header', async () => {
    const seen: Array<{ url: string; headers: Record<string, string> }> = []
    const result = await fetchProviderUsage({
      kind: 'codex',
      credential: ACCESS,
      fetch: fakeFetch(200, { plan_type: 'plus', rate_limit: { primary_window: { used_percent: 10, limit_window_seconds: 3_600, reset_after_seconds: 60 } } }, seen),
    })
    expect(seen[0]!.url).toBe('https://chatgpt.com/backend-api/wham/usage')
    expect(seen[0]!.headers.Authorization).toBe(`Bearer ${ACCESS}`)
    expect(seen[0]!.headers['ChatGPT-Account-Id']).toBe('acct-123')
    expect(result.ok).toBe(true)
    if (result.ok && result.usage.kind === 'codex') expect(result.usage.windows[0]!.kind).toBe('hourly')
    expect(codexUsageUrl('http://127.0.0.1:9/backend-api/')).toBe('http://127.0.0.1:9/backend-api/wham/usage')
  })

  it('says why it failed: not signed in, sign-in rejected, HTTP error, no answer, odd answer', async () => {
    expect(await fetchProviderUsage({ kind: 'codex', credential: '' })).toEqual({ ok: false, code: 'not_signed_in' })
    expect(await fetchProviderUsage({ kind: 'codex', credential: ACCESS, fetch: fakeFetch(401, {}) })).toEqual({ ok: false, code: 'auth', status: 401 })
    const http = await fetchProviderUsage({ kind: 'codex', credential: ACCESS, fetch: fakeFetch(500, { error: 'boom' }) })
    expect(http).toMatchObject({ ok: false, code: 'http', status: 500 })
    const network = await fetchProviderUsage({ kind: 'codex', credential: ACCESS, fetch: async () => { throw new Error('ECONNREFUSED') } })
    expect(network).toEqual({ ok: false, code: 'network', message: 'ECONNREFUSED' })
    const slow = await fetchProviderUsage({
      kind: 'codex',
      credential: ACCESS,
      timeoutMs: 20,
      fetch: (_url, init) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    })
    expect(slow).toMatchObject({ ok: false, code: 'network' })
    expect(await fetchProviderUsage({ kind: 'codex', credential: ACCESS, fetch: fakeFetch(200, { nothing: true }) })).toEqual({ ok: false, code: 'invalid_response' })
  })
})

describe('OpenRouter and Requesty balance (PRV-06)', () => {
  it('OpenRouter: remaining = credits bought − used, from <base>/credits', async () => {
    expect(parseOpenRouterCredits({ data: { total_credits: 25, total_usage: 12.66 } })).toEqual({ kind: 'openrouter', remainingUsd: 25 - 12.66, totalUsd: 25, usedUsd: 12.66 })
    expect(parseOpenRouterCredits({ data: {} })).toBeNull()
    expect(openRouterCreditsUrl()).toBe('https://openrouter.ai/api/v1/credits')
    expect(openRouterCreditsUrl('http://127.0.0.1:5/api/v1/')).toBe('http://127.0.0.1:5/api/v1/credits')

    const seen: Array<{ url: string; headers: Record<string, string> }> = []
    const result = await fetchProviderUsage({ kind: 'openrouter', credential: 'sk-or-1', fetch: fakeFetch(200, { data: { total_credits: 10, total_usage: 4 } }, seen) })
    expect(seen[0]!.headers.Authorization).toBe('Bearer sk-or-1')
    expect(result).toMatchObject({ ok: true, usage: { kind: 'openrouter', remainingUsd: 6 } })
  })

  it('Requesty: org_balance from the api host of the router', async () => {
    expect(parseRequestyKeyInfo({ name: 'k', org_balance: 42.5 })).toEqual({ kind: 'requesty', remainingUsd: 42.5 })
    expect(parseRequestyKeyInfo({ org_balance: '7.25' })).toEqual({ kind: 'requesty', remainingUsd: 7.25 })
    expect(parseRequestyKeyInfo({})).toBeNull()
    expect(requestyKeyInfoUrl()).toBe('https://api.requesty.ai/x/apikey')
    expect(requestyKeyInfoUrl('https://router.eu.requesty.ai/v1')).toBe('https://api.eu.requesty.ai/x/apikey')
    expect(requestyKeyInfoUrl('http://127.0.0.1:7/v1')).toBe('http://127.0.0.1:7/x/apikey')

    const result = await fetchProviderUsage({ kind: 'requesty', credential: 'rq-1', fetch: fakeFetch(200, { org_balance: 3 }) })
    expect(result).toMatchObject({ ok: true, usage: { kind: 'requesty', remainingUsd: 3 } })
  })

  it('links the balance to the provider page for it, as the Coding Agent does', () => {
    expect(providerBalancePageUrl('openrouter')).toBe('https://openrouter.ai/settings/keys')
    expect(providerBalancePageUrl('openrouter', 'http://127.0.0.1:5/api/v1')).toBe('https://openrouter.ai/settings/keys')
    expect(providerBalancePageUrl('requesty')).toBe('https://app.requesty.ai/settings')
    expect(providerBalancePageUrl('requesty', 'https://router.eu.requesty.ai/v1')).toBe('https://app.eu.requesty.ai/settings')
    expect(providerBalancePageUrl('requesty', 'http://127.0.0.1:7/v1')).toBe('https://app.requesty.ai/settings')
    expect(providerBalancePageUrl('requesty', 'not a url')).toBe('https://app.requesty.ai/settings')
  })
})
