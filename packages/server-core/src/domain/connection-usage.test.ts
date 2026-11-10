import { describe, expect, it } from 'bun:test'
import { getConnectionUsage, type ConnectionUsageDeps, type StoredOAuth } from './connection-usage'

function jwt(accountId: string): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${enc({ alg: 'none' })}.${enc({ 'https://api.openai.com/auth': { chatgpt_account_id: accountId } })}.sig`
}

const CODEX = { providerType: 'pi', authType: 'oauth', piAuthProvider: 'openai-codex' } as const
const USAGE_BODY = { plan_type: 'plus', rate_limit: { primary_window: { used_percent: 30, limit_window_seconds: 18_000, reset_after_seconds: 600 } } }

function deps(overrides: Partial<ConnectionUsageDeps> & { oauth?: StoredOAuth | null; statusFor?: (token: string) => number } = {}) {
  const saved: StoredOAuth[] = []
  const calls: Array<{ url: string; auth?: string; account?: string }> = []
  let oauth = overrides.oauth === undefined ? { accessToken: jwt('acct-1'), refreshToken: 'refresh-1', expiresAt: Date.now() + 3_600_000 } : overrides.oauth
  const d: ConnectionUsageDeps = {
    getConnection: () => CODEX,
    getApiKey: async () => 'sk-key',
    getOAuth: async () => oauth,
    setOAuth: async (_slug, creds) => { saved.push(creds); oauth = creds },
    refreshChatGptTokens: async () => ({ accessToken: jwt('acct-2'), idToken: 'id-2', expiresAt: Date.now() + 3_600_000 }),
    fetch: async (url, init) => {
      const auth = init.headers.Authorization
      calls.push({ url, auth, account: init.headers['ChatGPT-Account-Id'] })
      const status = overrides.statusFor?.(auth?.replace('Bearer ', '') ?? '') ?? 200
      return { ok: status === 200, status, json: async () => USAGE_BODY, text: async () => '' }
    },
    ...overrides,
  }
  return { d, saved, calls }
}

describe('a profile\'s usage (PRV-06)', () => {
  it('Codex: asks with the stored sign-in', async () => {
    const { d, calls, saved } = deps()
    const result = await getConnectionUsage('chatgpt-plus', d)
    expect(result).toMatchObject({ ok: true, usage: { kind: 'codex', plan: 'plus' } })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.account).toBe('acct-1')
    expect(saved).toHaveLength(0)
  })

  it('Codex: a token about to expire is refreshed and saved first, keeping the refresh token', async () => {
    const { d, calls, saved } = deps({ oauth: { accessToken: jwt('acct-1'), refreshToken: 'refresh-1', expiresAt: Date.now() + 10_000 } })
    const result = await getConnectionUsage('chatgpt-plus', d)
    expect(result.ok).toBe(true)
    expect(saved).toHaveLength(1)
    expect(saved[0]!.refreshToken).toBe('refresh-1')
    expect(calls[0]!.account).toBe('acct-2')
  })

  it('Codex: a token the backend rejects is refreshed once and asked again', async () => {
    const first = jwt('acct-1')
    const { d, calls } = deps({ statusFor: token => (token === first ? 401 : 200) })
    const result = await getConnectionUsage('chatgpt-plus', d)
    expect(result.ok).toBe(true)
    expect(calls).toHaveLength(2)
  })

  it('Codex: no sign-in, or one that cannot be refreshed, says so', async () => {
    expect(await getConnectionUsage('chatgpt-plus', deps({ oauth: null }).d)).toEqual({ ok: false, code: 'not_signed_in' })
    const expired = deps({
      oauth: { accessToken: jwt('a'), refreshToken: 'r', expiresAt: Date.now() - 1 },
      refreshChatGptTokens: async () => { throw new Error('invalid_grant') },
    })
    expect(await getConnectionUsage('chatgpt-plus', expired.d)).toEqual({ ok: false, code: 'auth' })
    expect(expired.calls).toHaveLength(0)
  })

  it('OpenRouter and Requesty use the API key and the profile\'s base URL', async () => {
    const { d, calls } = deps({
      getConnection: (slug) => slug === 'or'
        ? { providerType: 'pi', authType: 'api_key', piAuthProvider: 'openrouter', baseUrl: 'http://127.0.0.1:1/api/v1' }
        : { providerType: 'pi_compat', authType: 'api_key_with_endpoint', providerPreset: 'requesty', baseUrl: 'http://127.0.0.1:1/v1' },
      fetch: async (url, init) => {
        calls.push({ url, auth: init.headers.Authorization })
        const body = url.endsWith('/credits') ? { data: { total_credits: 20, total_usage: 5 } } : { org_balance: 9 }
        return { ok: true, status: 200, json: async () => body, text: async () => '' }
      },
    })
    expect(await getConnectionUsage('or', d)).toMatchObject({ ok: true, usage: { kind: 'openrouter', remainingUsd: 15 } })
    expect(await getConnectionUsage('rq', d)).toMatchObject({ ok: true, usage: { kind: 'requesty', remainingUsd: 9 } })
    expect(calls.map(c => c.url)).toEqual(['http://127.0.0.1:1/api/v1/credits', 'http://127.0.0.1:1/x/apikey'])
    expect(calls.every(c => c.auth === 'Bearer sk-key')).toBe(true)
  })

  it('another provider, or a missing profile, has no usage', async () => {
    expect(await getConnectionUsage('x', deps({ getConnection: () => ({ providerType: 'anthropic', authType: 'api_key' }) }).d)).toEqual({ ok: false, code: 'unsupported' })
    expect(await getConnectionUsage('x', deps({ getConnection: () => null }).d)).toEqual({ ok: false, code: 'unsupported' })
  })
})
