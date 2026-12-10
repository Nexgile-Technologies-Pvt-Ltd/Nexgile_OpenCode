/**
 * RUN-20 (#571): the runner's key broker. Which hosts and paths a grant reaches, which connections are refused (their
 * credential cannot go through the proxy), the token rotating with the session's connection, and a whole Pi-style round
 * trip through the proxy to a fake provider.
 *
 * RUN-23 (#584): Amazon Bedrock. Access keys get a `sigv4` grant on the connection's runtime endpoint alone (its
 * region's, or its VPC endpoint), and a round trip is signed with the real keys; a Bedrock API key is a key grant on
 * the same endpoint; an AWS profile or the machine's environment is still refused.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { KeyBrokerRefusal, KEY_PROXY_PLACEHOLDER_AWS_SECRET, withTemporaryConnection } from '@nexgile/shared/agent/key-broker'
import type { LlmConnection } from '@nexgile/shared/config'
import { receivedRequest, verifySigV4, type ReceivedRequest } from '../../__tests__/helpers/sigv4-verify.ts'
import { createRunnerKeyBroker, credentialRefusal, grantTargets } from '../broker.ts'
import { startKeyProxy, type AwsCredentials, type KeyProxy } from '../proxy.ts'
import { signAwsRequest } from '../sigv4.ts'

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
  it('a key connection and Bedrock\'s access keys pass; sign-ins and credentials the runner cannot stand in for are refused', () => {
    expect(credentialRefusal(conn({ authType: 'api_key' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'api_key_with_endpoint' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'bearer_token' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'none' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'oauth' }))).toContain('oauth sign-in')
    // RUN-23: Bedrock's access keys and API key go through the proxy; a profile or the machine's environment cannot
    expect(credentialRefusal(conn({ authType: 'iam_credentials', piAuthProvider: 'amazon-bedrock' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'api_key', piAuthProvider: 'amazon-bedrock' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'environment', piAuthProvider: 'amazon-bedrock', providerOptions: { bedrock: { profile: 'dev' } } }))).toContain('AWS profile or environment')
    expect(credentialRefusal(conn({ authType: 'iam_credentials' }))).toContain('iam credentials sign-in')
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

describe('Amazon Bedrock grants (RUN-23)', () => {
  let proxy: KeyProxy
  let upstream: ReturnType<typeof Bun.serve>
  let upHost: string
  const seen: ReceivedRequest[] = []
  const KEYS: AwsCredentials & { region?: string } = { accessKeyId: ['AKIA', 'BROKER23', 'EXAMPLE1'].join(''), secretAccessKey: ['broker23', 'x'.repeat(30)].join('/'), region: 'eu-central-1' }
  const connections: Record<string, LlmConnection> = {}

  beforeAll(async () => {
    upstream = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async req => { seen.push(await receivedRequest(req)); return Response.json({ ok: true }) } })
    upHost = `127.0.0.1:${upstream.port}`
    connections.iam = conn({ slug: 'iam', authType: 'iam_credentials', piAuthProvider: 'amazon-bedrock', providerOptions: { bedrock: { region: 'us-west-2' } } })
    connections.vpc = conn({ slug: 'vpc', authType: 'iam_credentials', piAuthProvider: 'amazon-bedrock', providerOptions: { bedrock: { vpcEndpoint: `http://${upHost}` } } })
    connections.bkey = conn({ slug: 'bkey', authType: 'api_key', piAuthProvider: 'amazon-bedrock', providerOptions: { bedrock: { region: 'ap-northeast-1' } } })
    connections.profile = conn({ slug: 'profile', authType: 'environment', piAuthProvider: 'amazon-bedrock', providerOptions: { bedrock: { profile: 'dev' } } })
    proxy = await startKeyProxy({ peerEnviron: false })
  })
  afterAll(async () => {
    await proxy.stop()
    upstream.stop(true)
  })

  const broker = (aws?: (slug: string) => Promise<(AwsCredentials & { region?: string }) | null>) => createRunnerKeyBroker({
    proxy,
    connection: slug => connections[slug] ?? null,
    loadKey: async slug => (slug === 'bkey' ? 'bedrock-api-key-0001' : null),
    ...(aws ? { loadAwsCredentials: aws } : {}),
    piBaseUrls: provider => (provider === 'amazon-bedrock' ? ['https://bedrock-runtime.us-east-1.amazonaws.com'] : []),
    httpHosts: [upHost],
  })

  it('access keys: a grant on the runtime endpoint alone, in the keys\' region', async () => {
    const b = broker(async slug => (slug === 'iam' ? KEYS : null))
    const grant = (await b.grant({ sessionId: 'b1', connectionSlug: 'iam', backend: 'pi', piProvider: 'amazon-bedrock' }))!
    expect(grant.hosts).toEqual(['bedrock-runtime.eu-central-1.amazonaws.com'])
    expect(grant.proxied('https://bedrock-runtime.eu-central-1.amazonaws.com/model/m/converse-stream')).toBe(`${grant.proxyUrl}/bedrock-runtime.eu-central-1.amazonaws.com/model/m/converse-stream`)
    expect(grant.proxied('https://bedrock-runtime.us-east-1.amazonaws.com/model/m/converse-stream')).toBeNull()
    grant.revoke()
  })

  it('a VPC endpoint: requests signed with the real keys in the keys\' region reach it', async () => {
    const b = broker(async () => KEYS)
    const grant = (await b.grant({ sessionId: 'b2', connectionSlug: 'vpc', backend: 'pi', piProvider: 'amazon-bedrock' }))!
    expect(grant.hosts).toEqual([upHost])
    const url = new URL(grant.proxied(`http://${upHost}/model/m/converse-stream`)!)
    const headers = await signAwsRequest({ method: 'POST', url, headers: new Headers({ 'content-type': 'application/json' }), body: new TextEncoder().encode('{}').buffer as ArrayBuffer }, {
      credentials: { accessKeyId: grant.token, secretAccessKey: KEY_PROXY_PLACEHOLDER_AWS_SECRET }, region: 'eu-central-1', service: 'bedrock',
    })
    seen.length = 0
    expect((await fetch(url, { method: 'POST', headers, body: '{}' })).status).toBe(200)
    expect(verifySigV4(seen[0]!, { ...KEYS, region: 'eu-central-1', service: 'bedrock' })).toMatchObject({ ok: true })
    grant.revoke()
  })

  it('a Bedrock API key is a key grant on the region\'s endpoint', async () => {
    const grant = (await broker().grant({ sessionId: 'b3', connectionSlug: 'bkey', backend: 'pi', piProvider: 'amazon-bedrock' }))!
    expect(grant.hosts).toEqual(['bedrock-runtime.ap-northeast-1.amazonaws.com'])
    grant.revoke()
  })

  it('refuses a profile, keys that are not saved, and a runner that cannot read them', async () => {
    await expect(broker(async () => KEYS).grant({ sessionId: 'b4', connectionSlug: 'profile', backend: 'pi', piProvider: 'amazon-bedrock' })).rejects.toThrow('AWS profile or environment')
    await expect(broker(async () => null).grant({ sessionId: 'b4', connectionSlug: 'iam', backend: 'pi', piProvider: 'amazon-bedrock' })).rejects.toThrow('no AWS access keys saved')
    await expect(broker().grant({ sessionId: 'b4', connectionSlug: 'iam', backend: 'pi', piProvider: 'amazon-bedrock' })).rejects.toThrow('cannot read')
    expect(proxy.size()).toBe(0)
  })
})
