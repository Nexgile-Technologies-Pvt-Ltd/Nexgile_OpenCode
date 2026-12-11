/**
 * RUN-20 (#571): the agent side of the key proxy. How a Pi request URL is rewritten to the proxy, how a Claude
 * connection's variables are given the proxy's address and the token, which credentials are refused, and the last
 * check before the Claude CLI starts. RUN-23: the key Pi's ChatGPT client gets for a ChatGPT sign-in, and the Copilot
 * token Pi's Copilot client gets for a GitHub Copilot sign-in.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import {
  assertNoClaudeProviderCredential,
  chatGptAccountId,
  copilotApiBaseUrl,
  KeyBrokerRefusal,
  keyProxyChatGptKey,
  keyProxyCopilotToken,
  keyProxyUrlFor,
  proxyClaudeConnectionEnv,
  proxyOneOffClaudeEnv,
  setAgentKeyBroker,
  upstreamOfKeyProxyUrl,
  type AgentKeyBroker,
  type AgentKeyGrantRequest,
} from '../key-broker.ts'
import { withKeyProxy } from '../../interceptor-request-utils.ts'

const PROXY = `http://127.0.0.1:41234/k/${'a1'.repeat(16)}`
const TOKEN = `nxkp_${'T'.repeat(43)}`

function fakeBroker(): AgentKeyBroker & { requests: AgentKeyGrantRequest[]; revoked: number } {
  const b = {
    requests: [] as AgentKeyGrantRequest[],
    revoked: 0,
    async grant(req: AgentKeyGrantRequest) {
      b.requests.push(req)
      const host = new URL(req.baseUrl!).host
      return {
        token: TOKEN,
        proxyUrl: PROXY,
        hosts: [host],
        proxied: (url: string) => keyProxyUrlFor(url, PROXY, new Set([host])),
        revoke: () => { b.revoked++ },
      }
    },
  }
  return b
}

afterEach(() => setAgentKeyBroker(null))

describe('keyProxyUrlFor', () => {
  const hosts = new Set(['api.deepseek.com', '127.0.0.1:4120'])
  it('rewrites a grant host\'s URL, path and query kept; leaves any other alone', () => {
    expect(keyProxyUrlFor('https://api.deepseek.com/chat/completions?x=1', PROXY, hosts)).toBe(`${PROXY}/api.deepseek.com/chat/completions?x=1`)
    expect(keyProxyUrlFor('https://API.DEEPSEEK.COM/v1', PROXY, hosts)).toBe(`${PROXY}/api.deepseek.com/v1`)
    expect(keyProxyUrlFor('http://127.0.0.1:4120/v1/chat', `${PROXY}/`, hosts)).toBe(`${PROXY}/127.0.0.1:4120/v1/chat`)
    expect(keyProxyUrlFor('https://api.deepseek.com.evil.example/v1', PROXY, hosts)).toBeNull()
    expect(keyProxyUrlFor('https://user:pw@api.deepseek.com/v1', PROXY, hosts)).toBeNull()
    expect(keyProxyUrlFor('https://example.com/', PROXY, hosts)).toBeNull()
    expect(keyProxyUrlFor('file:///etc/passwd', PROXY, hosts)).toBeNull()
    expect(keyProxyUrlFor('not a url', PROXY, hosts)).toBeNull()
  })

  it('reads the provider address back out of a proxy address', () => {
    expect(upstreamOfKeyProxyUrl(`${PROXY}/api.anthropic.com`)).toBe('https://api.anthropic.com')
    expect(upstreamOfKeyProxyUrl(`${PROXY}/api.deepseek.com/anthropic/`)).toBe('https://api.deepseek.com/anthropic')
    expect(upstreamOfKeyProxyUrl('https://api.anthropic.com')).toBeNull()
    expect(upstreamOfKeyProxyUrl(undefined)).toBeNull()
  })
})

describe('proxyClaudeConnectionEnv', () => {
  it('without a broker (the desktop) changes nothing', async () => {
    const env = { ANTHROPIC_API_KEY: 'sk-ant-real' }
    expect(await proxyClaudeConnectionEnv(env, { sessionId: 's', connectionSlug: 'c' })).toBeNull()
    expect(env).toEqual({ ANTHROPIC_API_KEY: 'sk-ant-real' })
  })

  it('puts the token in place of the key and the proxy in place of the endpoint (x-api-key and Authorization)', async () => {
    const broker = fakeBroker()
    setAgentKeyBroker(broker)
    const env: Record<string, string> = { ANTHROPIC_API_KEY: 'sk-ant-real' }
    const grant = await proxyClaudeConnectionEnv(env, { sessionId: 's', connectionSlug: 'c' })
    expect(grant?.grant.token).toBe(TOKEN)
    expect(grant).toMatchObject({ connectionSlug: 'c', upstream: 'https://api.anthropic.com' })
    expect(env).toEqual({ ANTHROPIC_API_KEY: TOKEN, ANTHROPIC_BASE_URL: `${PROXY}/api.anthropic.com` })
    expect(broker.requests[0]).toMatchObject({ sessionId: 's', connectionSlug: 'c', backend: 'claude', baseUrl: 'https://api.anthropic.com' })
    const bearer: Record<string, string> = { ANTHROPIC_AUTH_TOKEN: 'sk-ds-real', ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic' }
    await proxyClaudeConnectionEnv(bearer, { sessionId: 's', connectionSlug: 'c' })
    expect(bearer).toEqual({ ANTHROPIC_AUTH_TOKEN: TOKEN, ANTHROPIC_BASE_URL: `${PROXY}/api.deepseek.com/anthropic` })
    assertNoClaudeProviderCredential(env)
    assertNoClaudeProviderCredential(bearer)
  })

  it('a keyless endpoint needs nothing; Bedrock in the CLI or a cloud route with nothing to route to is refused', async () => {
    setAgentKeyBroker(fakeBroker())
    const keyless = { ANTHROPIC_API_KEY: 'not-needed', ANTHROPIC_BASE_URL: 'https://llm.example.com' }
    expect(await proxyClaudeConnectionEnv(keyless, { sessionId: 's', connectionSlug: 'c' })).toBeNull()
    expect(keyless.ANTHROPIC_BASE_URL).toBe('https://llm.example.com')
    // Bedrock in the CLI (also with a sign-in), and Vertex or Foundry with no project or resource
    const refused: Record<string, string>[] = [{ CLAUDE_CODE_USE_BEDROCK: '1' }, { CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat-x' }, { CLAUDE_CODE_USE_VERTEX: '1' }, { CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_API_KEY: 'k' }]
    for (const env of refused) {
      await expect(proxyClaudeConnectionEnv({ ...env }, { sessionId: 's', connectionSlug: 'c' })).rejects.toBeInstanceOf(KeyBrokerRefusal)
    }
  })

  it('a Claude Pro or Max sign-in (RUN-23): the proxy as Anthropic\'s address, the token as the OAuth token, the CLI kept to the model requests', async () => {
    const broker = fakeBroker()
    setAgentKeyBroker(broker)
    const env: Record<string, string> = { CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-access', CLAUDE_CODE_OAUTH_REFRESH_TOKEN: 'sk-ant-ort01-refresh', CLAUDE_CODE_SESSION_ACCESS_TOKEN: 'x' }
    const held = await proxyClaudeConnectionEnv(env, { sessionId: 's', connectionSlug: 'claude-max' })
    expect(broker.requests).toEqual([{ sessionId: 's', connectionSlug: 'claude-max', backend: 'claude', baseUrl: 'https://api.anthropic.com' }])
    expect(env).toEqual({ ANTHROPIC_BASE_URL: `${PROXY}/api.anthropic.com`, CLAUDE_CODE_OAUTH_TOKEN: TOKEN, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' })
    expect(() => assertNoClaudeProviderCredential(env)).not.toThrow()
    // The same connection keeps the grant (the live CLI started with its token); another one gets a new grant
    expect(await proxyClaudeConnectionEnv({ CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-new' }, { sessionId: 's', connectionSlug: 'claude-max' }, broker, held)).toBe(held)
    expect(broker.revoked).toBe(0)
    await proxyClaudeConnectionEnv({ CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-other' }, { sessionId: 's', connectionSlug: 'claude-max-2' }, broker, held)
    expect(broker.revoked).toBe(1)
    // A runner that keeps no such sign-in (no grant) refuses: the token never goes to the CLI
    const none: AgentKeyBroker = { grant: async () => null }
    const kept = { CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-access' }
    await expect(proxyClaudeConnectionEnv(kept, { sessionId: 's3', connectionSlug: 'claude-max' }, none)).rejects.toBeInstanceOf(KeyBrokerRefusal)
    // Without the proxy the sign-in would be in the CLI's environment: refused before the CLI starts
    expect(() => assertNoClaudeProviderCredential({ CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-access' })).toThrow('CLAUDE_CODE_OAUTH_TOKEN')
  })

  it('Claude on Vertex AI (RUN-23): the proxy as the Vertex base URL, the CLI\'s Google sign-in skipped, the token as a bearer header, no key file', async () => {
    const broker = fakeBroker()
    setAgentKeyBroker(broker)
    const env: Record<string, string> = { CLAUDE_CODE_USE_VERTEX: '1', ANTHROPIC_VERTEX_PROJECT_ID: 'my-project-1', CLOUD_ML_REGION: 'europe-west1', GOOGLE_APPLICATION_CREDENTIALS: '/tmp/key.json', ANTHROPIC_CUSTOM_HEADERS: 'X-Team: a\nauthorization: Bearer old' }
    const held = await proxyClaudeConnectionEnv(env, { sessionId: 's', connectionSlug: 'vx' })
    expect(broker.requests).toEqual([{ sessionId: 's', connectionSlug: 'vx', backend: 'claude', baseUrl: 'https://europe-west1-aiplatform.googleapis.com/v1/projects/my-project-1/locations/europe-west1' }])
    expect(env).toEqual({
      CLAUDE_CODE_USE_VERTEX: '1',
      ANTHROPIC_VERTEX_PROJECT_ID: 'my-project-1',
      CLOUD_ML_REGION: 'europe-west1',
      ANTHROPIC_VERTEX_BASE_URL: `${PROXY}/europe-west1-aiplatform.googleapis.com/v1`,
      CLAUDE_CODE_SKIP_VERTEX_AUTH: '1',
      ANTHROPIC_CUSTOM_HEADERS: `X-Team: a\nAuthorization: Bearer ${TOKEN}`,
    })
    expect(() => assertNoClaudeProviderCredential(env)).not.toThrow()
    // The same connection and region keeps the grant; global has no region in its host
    expect(await proxyClaudeConnectionEnv({ CLAUDE_CODE_USE_VERTEX: '1', ANTHROPIC_VERTEX_PROJECT_ID: 'my-project-1', CLOUD_ML_REGION: 'europe-west1' }, { sessionId: 's', connectionSlug: 'vx' }, broker, held)).toBe(held)
    const global: Record<string, string> = { CLAUDE_CODE_USE_VERTEX: '1', ANTHROPIC_VERTEX_PROJECT_ID: 'p1', CLOUD_ML_REGION: 'global' }
    await proxyClaudeConnectionEnv(global, { sessionId: 's2', connectionSlug: 'vx' })
    expect(global.ANTHROPIC_VERTEX_BASE_URL).toBe(`${PROXY}/aiplatform.googleapis.com/v1`)
    for (const bad of [{ ANTHROPIC_VERTEX_PROJECT_ID: 'p/x', CLOUD_ML_REGION: 'us-east5' }, { ANTHROPIC_VERTEX_PROJECT_ID: 'p1', CLOUD_ML_REGION: 'evil.example/' }]) {
      await expect(proxyClaudeConnectionEnv({ CLAUDE_CODE_USE_VERTEX: '1', ...bad }, { sessionId: 's3', connectionSlug: 'vx' })).rejects.toBeInstanceOf(KeyBrokerRefusal)
    }
  })

  it('Claude on Microsoft Foundry (RUN-23): the proxy as the Foundry base URL; the key as the token, or a service principal\'s bearer token with the CLI\'s Entra ID sign-in skipped', async () => {
    const broker = fakeBroker()
    setAgentKeyBroker(broker)
    const keyed: Record<string, string> = { CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_RESOURCE: 'my-res', ANTHROPIC_FOUNDRY_API_KEY: 'foundry-key', ANTHROPIC_DEFAULT_OPUS_MODEL: 'dep' }
    const held = await proxyClaudeConnectionEnv(keyed, { sessionId: 's', connectionSlug: 'fk' })
    expect(broker.requests).toEqual([{ sessionId: 's', connectionSlug: 'fk', backend: 'claude', baseUrl: 'https://my-res.services.ai.azure.com/anthropic' }])
    expect(keyed).toEqual({ CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_BASE_URL: `${PROXY}/my-res.services.ai.azure.com/anthropic`, ANTHROPIC_FOUNDRY_API_KEY: TOKEN, ANTHROPIC_DEFAULT_OPUS_MODEL: 'dep' })
    expect(() => assertNoClaudeProviderCredential(keyed)).not.toThrow()
    // The same connection and endpoint keeps the grant
    expect(await proxyClaudeConnectionEnv({ CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_BASE_URL: 'https://my-res.services.ai.azure.com/anthropic/v1/messages', ANTHROPIC_FOUNDRY_API_KEY: 'k2' }, { sessionId: 's', connectionSlug: 'fk' }, broker, held)).toBe(held)
    // A service principal: no key in the environment
    const principal: Record<string, string> = { CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_BASE_URL: 'https://my-res.services.ai.azure.com/anthropic', ANTHROPIC_CUSTOM_HEADERS: 'Authorization: Bearer old' }
    await proxyClaudeConnectionEnv(principal, { sessionId: 's2', connectionSlug: 'fsp' })
    expect(principal).toEqual({
      CLAUDE_CODE_USE_FOUNDRY: '1',
      ANTHROPIC_FOUNDRY_BASE_URL: `${PROXY}/my-res.services.ai.azure.com/anthropic`,
      CLAUDE_CODE_SKIP_FOUNDRY_AUTH: '1',
      ANTHROPIC_CUSTOM_HEADERS: `Authorization: Bearer ${TOKEN}`,
    })
    // A resource name Azure does not allow
    await expect(proxyClaudeConnectionEnv({ CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_RESOURCE: 'bad_res!' }, { sessionId: 's3', connectionSlug: 'fsp' })).rejects.toBeInstanceOf(KeyBrokerRefusal)
  })

  it('keeps the held grant for the same connection and endpoint (a live CLI holds its token), and revokes it otherwise', async () => {
    const broker = fakeBroker()
    setAgentKeyBroker(broker)
    const req = { sessionId: 's', connectionSlug: 'c' }
    const first = await proxyClaudeConnectionEnv({ ANTHROPIC_API_KEY: 'sk-ant-real' }, req)
    // The key changed (a re-resolve after the user replaced it): the same grant, since the proxy reads the key per request
    const again = { ANTHROPIC_API_KEY: 'sk-ant-new' }
    expect(await proxyClaudeConnectionEnv(again, req, broker, first)).toBe(first)
    expect(again.ANTHROPIC_API_KEY).toBe(TOKEN)
    expect(broker.requests).toHaveLength(1)
    expect(broker.revoked).toBe(0)
    // Another endpoint: a new grant, the old one revoked
    const moved = await proxyClaudeConnectionEnv({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic' }, req, broker, first)
    expect(moved).not.toBe(first)
    expect(broker.revoked).toBe(1)
    // Another connection: the same
    const other = await proxyClaudeConnectionEnv({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic' }, { sessionId: 's', connectionSlug: 'd' }, broker, moved)
    expect(other?.connectionSlug).toBe('d')
    expect(broker.revoked).toBe(2)
    // Now keyless, or refused: the held grant goes
    expect(await proxyClaudeConnectionEnv({ ANTHROPIC_API_KEY: '' }, req, broker, other)).toBeNull()
    expect(broker.revoked).toBe(3)
    const held = await proxyClaudeConnectionEnv({ ANTHROPIC_API_KEY: 'k' }, req, broker)
    await expect(proxyClaudeConnectionEnv({ CLAUDE_CODE_USE_BEDROCK: '1' }, req, broker, held)).rejects.toBeInstanceOf(KeyBrokerRefusal)
    expect(broker.revoked).toBe(4)
  })

  it('a one-off task gets its own session and revokes when it ends', async () => {
    const env = { ANTHROPIC_API_KEY: 'k' }
    expect(typeof await proxyOneOffClaudeEnv(env, 'pages', 'c')).toBe('function')
    expect(env.ANTHROPIC_API_KEY).toBe('k')
    const broker = fakeBroker()
    setAgentKeyBroker(broker)
    const release = await proxyOneOffClaudeEnv(env, 'pages', 'c')
    expect(env.ANTHROPIC_API_KEY).toBe(TOKEN)
    expect(broker.requests[0]!.sessionId).toMatch(/^pages:[0-9a-f-]{36}$/)
    release()
    expect(broker.revoked).toBe(1)
  })
})

describe('assertNoClaudeProviderCredential', () => {
  it('with a broker, refuses any provider credential in the CLI\'s environment and names only the variable', () => {
    setAgentKeyBroker(fakeBroker())
    for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_FOUNDRY_API_KEY', 'AWS_BEARER_TOKEN_BEDROCK', 'GOOGLE_APPLICATION_CREDENTIALS']) {
      let message = ''
      try {
        assertNoClaudeProviderCredential({ [name]: 'secret-value-123' })
      } catch (error) {
        message = (error as Error).message
      }
      expect(message).toContain(name)
      expect(message).not.toContain('secret-value-123')
    }
    assertNoClaudeProviderCredential({ ANTHROPIC_API_KEY: TOKEN, PATH: '/usr/bin' })
    assertNoClaudeProviderCredential({ ANTHROPIC_API_KEY: 'not-needed' })
    assertNoClaudeProviderCredential({})
  })

  it('without a broker (the desktop) allows the key as before', () => {
    assertNoClaudeProviderCredential({ ANTHROPIC_API_KEY: 'sk-ant-real' })
  })
})

describe('withKeyProxy (the Pi subprocess\'s network interceptor)', () => {
  const env = { NEXGILE_KEY_PROXY_URL: PROXY, NEXGILE_KEY_PROXY_HOSTS: 'api.deepseek.com, 127.0.0.1:4120' }
  function recorder() {
    const calls: Array<{ url: string; init?: RequestInit & { proxy?: string }; method?: string; body?: string }> = []
    const fn = async (input: string | URL | Request, init?: RequestInit) => {
      if (input instanceof Request) calls.push({ url: input.url, init, method: input.method, body: await input.text() })
      else calls.push({ url: String(input), init })
      return new Response('ok')
    }
    return { calls, fn }
  }

  it('sends a grant host\'s request to the proxy, never through the HTTP proxy, and leaves others alone', async () => {
    const r = recorder()
    const f = withKeyProxy(r.fn, env)
    await f('https://api.deepseek.com/chat/completions', { method: 'POST', body: '{}', headers: { authorization: `Bearer ${TOKEN}` }, proxy: 'http://corp-proxy:3128' } as RequestInit)
    await f(new URL('http://127.0.0.1:4120/v1/models'))
    await f('https://example.com/x', { proxy: 'http://corp-proxy:3128' } as RequestInit)
    await f(new Request('https://api.deepseek.com/beta/completions', { method: 'POST', body: 'hello' }))
    expect(r.calls.map(c => c.url)).toEqual([
      `${PROXY}/api.deepseek.com/chat/completions`,
      `${PROXY}/127.0.0.1:4120/v1/models`,
      'https://example.com/x',
      `${PROXY}/api.deepseek.com/beta/completions`,
    ])
    expect(r.calls[0]!.init?.proxy).toBeUndefined()
    expect(r.calls[0]!.init?.body).toBe('{}')
    expect(r.calls[2]!.init?.proxy).toBe('http://corp-proxy:3128')
    expect(r.calls[3]!.method).toBe('POST')
    expect(r.calls[3]!.body).toBe('hello')
  })

  it('is fetch as it is without the variables (the desktop)', () => {
    const r = recorder()
    expect(withKeyProxy(r.fn, {})).toBe(r.fn)
    expect(withKeyProxy(r.fn, { NEXGILE_KEY_PROXY_URL: PROXY })).toBe(r.fn)
  })
})

describe('the key Pi\'s ChatGPT client gets for a ChatGPT sign-in (RUN-23)', () => {
  const CLAIM = 'https://api.openai.com/auth'
  const jwt = (payload: unknown, encoding: 'base64' | 'base64url' = 'base64url') =>
    `${Buffer.from('{"alg":"RS256","typ":"JWT"}').toString(encoding)}.${Buffer.from(JSON.stringify(payload)).toString(encoding)}.${'s'.repeat(86)}`
  /** As Pi's ChatGPT client reads the account from its key (`extractAccountId`). */
  const piAccountOf = (key: string) => {
    const parts = key.split('.')
    if (parts.length !== 3) throw new Error('Invalid token')
    return (JSON.parse(atob(parts[1]!)) as Record<string, { chatgpt_account_id?: string }>)[CLAIM]?.chatgpt_account_id
  }

  it('reads the account from an access token, in either base64 alphabet; none from anything else', () => {
    const payload = { [CLAIM]: { chatgpt_account_id: 'acct-run23-test', chatgpt_plan_type: 'plus' }, exp: 2_000_000_000, jti: '>>??~~' }
    expect(chatGptAccountId(jwt(payload))).toBe('acct-run23-test')
    expect(chatGptAccountId(jwt(payload, 'base64'))).toBe('acct-run23-test')
    expect(chatGptAccountId('sk-not-a-jwt')).toBeNull()
    expect(chatGptAccountId('a.b')).toBeNull()
    expect(chatGptAccountId(`x.${Buffer.from('not json').toString('base64url')}.y`)).toBeNull()
    expect(chatGptAccountId(jwt({ sub: 'user-1' }))).toBeNull()
    expect(chatGptAccountId(jwt({ [CLAIM]: { chatgpt_account_id: '' } }))).toBeNull()
    expect(chatGptAccountId(jwt({ [CLAIM]: { chatgpt_account_id: 42 } }))).toBeNull()
  })

  it('names the account and carries the grant\'s token as its last part; nothing else of the access token', () => {
    const access = jwt({ [CLAIM]: { chatgpt_account_id: 'acct-run23-test', chatgpt_user_id: 'user-secretish' }, email: 'run23@example.test', exp: 2_000_000_000 })
    const key = keyProxyChatGptKey(access, TOKEN)
    const [header, payload, last] = key.split('.')
    expect(last).toBe(TOKEN)
    expect(piAccountOf(key)).toBe('acct-run23-test')
    expect(JSON.parse(atob(header!))).toEqual({ alg: 'none', typ: 'JWT' })
    expect(JSON.parse(atob(payload!))).toEqual({ [CLAIM]: { chatgpt_account_id: 'acct-run23-test' } })
    expect(key).not.toContain(access.split('.')[2]!)
    expect(key).not.toContain('=')
  })

  it('a sign-in that names no account is refused with what to do', () => {
    expect(() => keyProxyChatGptKey('opaque-token', TOKEN)).toThrow(KeyBrokerRefusal)
    expect(() => keyProxyChatGptKey(jwt({ sub: 'user-1' }), TOKEN)).toThrow('names no ChatGPT account: sign in to ChatGPT again.')
  })
})

describe('the Copilot token Pi\'s Copilot client gets for a GitHub Copilot sign-in (RUN-23)', () => {
  /** As Pi's Copilot client reads its API base URL from its token (`getBaseUrlFromToken` in pi-ai). */
  const piBaseUrlOf = (token: string) => {
    const match = token.match(/proxy-ep=([^;]+)/)
    return match ? `https://${match[1]!.replace(/^proxy\./, 'api.')}` : null
  }
  const copilotToken = (proxyEp: string) => `tid=${'q'.repeat(32)};exp=2000000000;sku=monthly_subscriber_quota;proxy-ep=${proxyEp};st=dotcom;chat=1;8kp=1:${'z'.repeat(64)}`

  it('reads the API host a Copilot token names, as Pi does; none that is not GitHub Copilot\'s', () => {
    for (const tier of ['individual', 'business', 'enterprise']) {
      const token = copilotToken(`proxy.${tier}.githubcopilot.com`)
      expect(copilotApiBaseUrl(token)).toBe(`https://api.${tier}.githubcopilot.com`)
      expect(copilotApiBaseUrl(token)).toBe(piBaseUrlOf(token))
    }
    expect(copilotApiBaseUrl(copilotToken('proxy.githubcopilot.com'))).toBe('https://api.githubcopilot.com')
    expect(copilotApiBaseUrl(`proxy-ep=PROXY.Individual.GitHubCopilot.com;${TOKEN}`)).toBe('https://api.individual.githubcopilot.com')
    // Not a GitHub Copilot host, or none named
    expect(copilotApiBaseUrl(copilotToken('proxy.githubcopilot.com.evil.example'))).toBeNull()
    expect(copilotApiBaseUrl(copilotToken('proxy.evilgithubcopilot.com'))).toBeNull()
    expect(copilotApiBaseUrl(copilotToken('127.0.0.1:8080'))).toBeNull()
    expect(copilotApiBaseUrl(`tid=x;not-proxy-ep=proxy.individual.githubcopilot.com`)).toBeNull()
    expect(copilotApiBaseUrl('ghu_opaque')).toBeNull()
    expect(copilotApiBaseUrl('')).toBeNull()
  })

  it('names the grant\'s API host for Pi and carries the grant\'s token after it; nothing of a Copilot token', () => {
    const token = keyProxyCopilotToken('api.business.githubcopilot.com', TOKEN)
    expect(token).toBe(`proxy-ep=proxy.business.githubcopilot.com;${TOKEN}`)
    expect(piBaseUrlOf(token)).toBe('https://api.business.githubcopilot.com')
    expect(copilotApiBaseUrl(token)).toBe('https://api.business.githubcopilot.com')
    expect(token).not.toMatch(/tid=|exp=|8kp=|ghu_/)
    // Usable as a bearer header as it is
    expect(() => new Headers({ authorization: `Bearer ${token}` })).not.toThrow()
  })

  it('a grant on any other host is refused (nothing would route it)', () => {
    expect(() => keyProxyCopilotToken('api.openai.com', TOKEN)).toThrow(KeyBrokerRefusal)
    expect(() => keyProxyCopilotToken('api.githubcopilot.com.evil.example', TOKEN)).toThrow('could not route this GitHub Copilot connection')
  })
})
