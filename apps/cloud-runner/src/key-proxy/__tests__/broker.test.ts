/**
 * RUN-20 (#571): the runner's key broker. Which hosts and paths a grant reaches, which connections are refused (their
 * credential cannot go through the proxy), the token rotating with the session's connection, and a whole Pi-style round
 * trip through the proxy to a fake provider.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { KeyBrokerRefusal, withTemporaryConnection } from '@nexgile/shared/agent/key-broker'
import type { LlmConnection } from '@nexgile/shared/config'
import { createRunnerKeyBroker, credentialRefusal, grantTargets } from '../broker.ts'
import { startKeyProxy, type KeyProxy } from '../proxy.ts'

const conn = (over: Partial<LlmConnection>): LlmConnection => ({
  slug: 'c',
  name: 'Conn',
  providerType: 'pi',
  authType: 'api_key',
  createdAt: 0,
  ...over,
}) as LlmConnection

describe('grant targets', () => {
  it('each host with its base paths; a host also called at its root covers every path', () => {
    const t = grantTargets(['https://api.openai.com/v1', 'https://openrouter.ai/api', 'https://openrouter.ai/api/v1/', 'https://api.anthropic.com', 'https://API.DeepSeek.com/'])
    expect(Object.fromEntries(t)).toEqual({
      'api.openai.com': { origin: 'https://api.openai.com', paths: ['/v1'] },
      'openrouter.ai': { origin: 'https://openrouter.ai', paths: ['/api', '/api/v1'] },
      'api.anthropic.com': { origin: 'https://api.anthropic.com', paths: ['/'] },
      'api.deepseek.com': { origin: 'https://api.deepseek.com', paths: ['/'] },
    })
    expect(Object.fromEntries(grantTargets(['https://x.example/a', 'https://x.example/']))).toEqual({ 'x.example': { origin: 'https://x.example', paths: ['/'] } })
  })

  it('skips templated, credentialed, http (unless listed), queried and broken addresses', () => {
    expect(grantTargets([
      'https://{location}-aiplatform.googleapis.com',
      'https://user:pw@api.example.com/v1',
      'http://api.example.com/v1',
      'https://api.example.com/v1?key=x',
      'ftp://api.example.com',
      'not a url',
      undefined,
    ]).size).toBe(0)
    expect(Object.fromEntries(grantTargets(['http://127.0.0.1:4120/v1', 'http://127.0.0.1:4121/v1'], ['127.0.0.1:4120']))).toEqual({
      '127.0.0.1:4120': { origin: 'http://127.0.0.1:4120', paths: ['/v1'] },
    })
  })
})

describe('which connections the cloud refuses', () => {
  it('a key connection passes; sign-ins and request-signing credentials are refused', () => {
    expect(credentialRefusal(conn({ authType: 'api_key' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'api_key_with_endpoint' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'bearer_token' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'none' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'oauth' }))).toContain('oauth sign-in')
    expect(credentialRefusal(conn({ authType: 'iam_credentials', piAuthProvider: 'amazon-bedrock' }))).toContain('Amazon Bedrock')
    expect(credentialRefusal(conn({ authType: 'api_key', piAuthProvider: 'amazon-bedrock' }))).toContain('Amazon Bedrock')
    expect(credentialRefusal(conn({ authType: 'service_account_file', vertex: { projectId: 'p', family: 'gemini' } as LlmConnection['vertex'] }))).toContain('Vertex AI')
    expect(credentialRefusal(conn({ authType: 'api_key', credentialsPath: '/home/u/.qwen/oauth_creds.json' }))).toContain('sign-in file')
    expect(credentialRefusal(conn({ authType: 'environment', foundry: { resource: 'r' } as LlmConnection['foundry'] }))).toContain('Entra ID')
    expect(credentialRefusal(conn({ authType: 'api_key', foundry: { resource: 'r' } as LlmConnection['foundry'] }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'environment' }))).toContain('environment sign-in')
    expect(credentialRefusal(conn({ authType: 'oauth', piAuthProvider: 'github-copilot' }))).toContain('GitHub Copilot')
  })
})

describe('the broker over a real proxy', () => {
  let proxy: KeyProxy
  let upstream: ReturnType<typeof Bun.serve>
  const keys: Record<string, string> = { ds: 'sk-ds-key-0001', other: 'sk-other-key-0002' }
  const connections: Record<string, LlmConnection> = {}
  let seenKeys: string[] = []

  beforeAll(async () => {
    upstream = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: req => { seenKeys.push(req.headers.get('authorization') ?? ''); return Response.json({ ok: true }) } })
    const base = `http://127.0.0.1:${upstream.port}`
    connections.ds = conn({ slug: 'ds', piAuthProvider: 'deepseek' })
    connections.other = conn({ slug: 'other', providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: `${base}/v1` })
    connections.keyless = conn({ slug: 'keyless', providerType: 'pi_compat', authType: 'none', baseUrl: `${base}/v1` })
    connections.signin = conn({ slug: 'signin', authType: 'oauth', piAuthProvider: 'openai-codex' })
    proxy = await startKeyProxy({ peerEnviron: false })
  })
  afterAll(async () => {
    await proxy.stop()
    upstream.stop(true)
  })

  const broker = () => createRunnerKeyBroker({
    proxy,
    connection: slug => connections[slug] ?? null,
    loadKey: async slug => keys[slug] ?? null,
    piBaseUrls: provider => (provider === 'deepseek' ? ['https://api.deepseek.com'] : []),
    httpHosts: [`127.0.0.1:${upstream.port}`],
  })

  it('a Pi grant reaches the provider\'s hosts, and its token works through the proxy with the real key', async () => {
    const b = broker()
    const grant = (await b.grant({ sessionId: 's', connectionSlug: 'other', backend: 'pi' }))!
    expect(grant.token).toMatch(/^nxkp_[A-Za-z0-9_-]{43}$/)
    expect(grant.hosts).toEqual([`127.0.0.1:${upstream.port}`])
    const proxied = grant.proxied(`http://127.0.0.1:${upstream.port}/v1/chat/completions`)!
    expect(proxied).toBe(`${grant.proxyUrl}/127.0.0.1:${upstream.port}/v1/chat/completions`)
    expect(grant.proxied('https://api.deepseek.com/chat/completions')).toBeNull()
    seenKeys = []
    const res = await fetch(proxied, { method: 'POST', headers: { authorization: `Bearer ${grant.token}` }, body: '{}' })
    expect(res.status).toBe(200)
    expect(seenKeys).toEqual(['Bearer sk-other-key-0002'])
    const ds = (await b.grant({ sessionId: 's2', connectionSlug: 'ds', backend: 'pi', piProvider: 'deepseek' }))!
    expect(ds.hosts).toEqual(['api.deepseek.com'])
    expect(ds.proxied('https://api.deepseek.com/chat/completions')).toBe(`${ds.proxyUrl}/api.deepseek.com/chat/completions`)
    grant.revoke()
    ds.revoke()
    expect(proxy.size()).toBe(0)
  })

  it('a Claude grant reaches the connection\'s endpoint (Anthropic\'s by default)', async () => {
    const b = broker()
    const def = (await b.grant({ sessionId: 'c1', connectionSlug: 'ds', backend: 'claude' }))!
    expect(def.hosts).toEqual(['api.anthropic.com'])
    const custom = (await b.grant({ sessionId: 'c2', connectionSlug: 'ds', backend: 'claude', baseUrl: 'https://api.deepseek.com/anthropic' }))!
    expect(custom.proxied('https://api.deepseek.com/anthropic')).toBe(`${custom.proxyUrl}/api.deepseek.com/anthropic`)
    b.revokeSession('c1')
    b.revokeSession('c2')
    expect(proxy.size()).toBe(0)
  })

  it('a keyless endpoint needs no grant; a sign-in or a connection that is gone is refused', async () => {
    const b = broker()
    expect(await b.grant({ sessionId: 'k', connectionSlug: 'keyless', backend: 'pi' })).toBeNull()
    await expect(b.grant({ sessionId: 'k', connectionSlug: 'signin', backend: 'pi', piProvider: 'openai-codex' })).rejects.toBeInstanceOf(KeyBrokerRefusal)
    await expect(b.grant({ sessionId: 'k', connectionSlug: 'gone', backend: 'pi' })).rejects.toThrow('does not exist')
    // A Pi provider the runner knows no address for, and no base URL of its own
    connections.nowhere = conn({ slug: 'nowhere', piAuthProvider: 'google-vertex-x' })
    await expect(b.grant({ sessionId: 'k', connectionSlug: 'nowhere', backend: 'pi', piProvider: 'google-vertex-x' })).rejects.toThrow('which address')
  })

  it('the token rotates when the session\'s connection changes: the old grant stops working', async () => {
    const b = broker()
    const first = (await b.grant({ sessionId: 'rot', connectionSlug: 'other', backend: 'pi' }))!
    const url = first.proxied(`http://127.0.0.1:${upstream.port}/v1/x`)!
    expect((await fetch(url, { headers: { authorization: `Bearer ${first.token}` } })).status).toBe(200)
    // The same connection again (a restarted agent process) keeps the first grant alive until it is revoked
    const same = (await b.grant({ sessionId: 'rot', connectionSlug: 'other', backend: 'pi' }))!
    expect(same.token).not.toBe(first.token)
    expect((await fetch(url, { headers: { authorization: `Bearer ${first.token}` } })).status).toBe(200)
    // Another connection: every grant the session had goes
    const next = (await b.grant({ sessionId: 'rot', connectionSlug: 'ds', backend: 'pi', piProvider: 'deepseek' }))!
    expect((await fetch(url, { headers: { authorization: `Bearer ${first.token}` } })).status).toBe(404)
    expect((await fetch(same.proxied(`http://127.0.0.1:${upstream.port}/v1/x`)!, { headers: { authorization: `Bearer ${same.token}` } })).status).toBe(404)
    next.revoke()
    // Revoking twice is harmless
    next.revoke()
    first.revoke()
    expect(proxy.size()).toBe(0)
  })
})

describe('a connection test (an unsaved connection)', () => {
  let proxy: KeyProxy
  beforeAll(async () => { proxy = await startKeyProxy({ peerEnviron: false }) })
  afterAll(async () => { await proxy.stop() })

  it('is granted by its slug while the test runs, and refused before and after', async () => {
    const broker = createRunnerKeyBroker({ proxy, connection: () => null, loadKey: async () => 'sk-test', piBaseUrls: () => ['https://api.deepseek.com'] })
    const req = { sessionId: 'test-1', connectionSlug: '__test-1', backend: 'pi' as const, piProvider: 'deepseek' }
    await expect(broker.grant(req)).rejects.toBeInstanceOf(KeyBrokerRefusal)
    const grant = await withTemporaryConnection(conn({ slug: '__test-1' }), () => broker.grant(req))
    expect(grant?.hosts).toEqual(['api.deepseek.com'])
    grant?.revoke()
    await expect(broker.grant(req)).rejects.toBeInstanceOf(KeyBrokerRefusal)
  })
})
