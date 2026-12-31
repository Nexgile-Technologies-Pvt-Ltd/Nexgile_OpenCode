/**
 * RUN-20 (#571): the runner's key broker. Which hosts and paths a grant reaches, which connections are refused (their
 * credential cannot go through the proxy), the token rotating with the session's connection, and a whole Pi-style round
 * trip through the proxy to a fake provider.
 *
 * RUN-23 (#584): Amazon Bedrock. Access keys get a `sigv4` grant on the connection's runtime endpoint alone (its
 * region's, or its VPC endpoint), and a round trip is signed with the real keys; a Bedrock API key is a key grant on
 * the same endpoint; an AWS profile or the machine's environment is still refused. Vertex AI with a pasted service
 * account key: a `bearer` grant on the project's location, whose round trip (the agent's token as Gemini's API key)
 * reaches a Google stand-in with an access token the runner minted; a key Google refuses fails the grant with Google's
 * reason, and a key file or sign-in on a computer is still refused. Microsoft Foundry: the resource key is a key grant
 * on the resource's endpoint; a pasted service principal a `bearer` grant whose round trip reaches the Foundry stand-in
 * with an access token Entra ID issued; an expired secret fails the grant with Entra ID's reason; the Entra ID sign-in
 * of a computer is still refused. Qwen Code: the runner reads the Qwen client's sign-in file, refreshes it when due
 * (writing it back) and the grant is a `bearer` one on the sign-in's endpoint; a token Qwen answers 401 to is refreshed
 * and the request sent again; a revoked sign-in fails the grant with Qwen's reason; any other sign-in file is refused.
 * Subscription sign-ins (Claude Pro or Max, ChatGPT, GitHub Copilot): a `bearer` grant on the provider's API alone
 * (Copilot's: the API host its Copilot token names), whose token the runner keeps and refreshes (when due, or after a
 * 401, the request then sent again); a revoked sign-in fails the grant with the reason; a sign-in the cloud does not
 * offer, or a runner that keeps none, is refused.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { KeyBrokerRefusal, KEY_PROXY_PLACEHOLDER_AWS_SECRET, keyProxyChatGptKey, keyProxyCopilotToken, withTemporaryConnection } from '@nexgile/shared/agent/key-broker'
import { _resetRefreshMutex, getValidClaudeOAuthToken, refreshChatGptTokens, refreshGitHubCopilotToken, type ClaudeOAuthConnections } from '@nexgile/shared/auth'
import type { LlmConnection } from '@nexgile/shared/config'
import { startFakeAnthropicServer, type FakeAnthropicServer } from '../../../../electron/e2e/support/fake-anthropic-server.ts'
import { startFakeLlmServer, type FakeLlmServer } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { startFakeChatGptSignIn, type FakeChatGptSignIn } from '../../__tests__/helpers/fake-chatgpt-signin.ts'
import { startFakeCopilotSignIn, type FakeCopilotSignIn } from '../../__tests__/helpers/fake-copilot-signin.ts'
import { OAUTH_BETA, startFakeClaudeSignIn, type FakeClaudeSignIn } from '../../__tests__/helpers/fake-claude-signin.ts'
import { startFakeEntra, type FakeEntra } from '../../__tests__/helpers/fake-entra.ts'
import { GOOGLE_TOKEN_URI, startFakeGoogle, type FakeGoogle } from '../../__tests__/helpers/fake-google.ts'
import { startFakeQwen, type FakeQwen } from '../../__tests__/helpers/fake-qwen.ts'
import { receivedRequest, verifySigV4, type ReceivedRequest } from '../../__tests__/helpers/sigv4-verify.ts'
import { SIGNIN_NOT_OFFERED_MESSAGE } from '../../providers/signin-policy.ts'
import { createRunnerKeyBroker, credentialRefusal, grantTargets } from '../broker.ts'
import { CHATGPT_SIGN_IN_MISSING, CHATGPT_SIGN_IN_REFUSED, CLAUDE_SIGN_IN_MISSING, CLAUDE_SIGN_IN_REFUSED, COPILOT_SIGN_IN_MISSING, COPILOT_SIGN_IN_REFUSED, createSignInSources, type SavedSignIn, type RefreshingSignInStore } from '../sign-ins.ts'
import { startKeyProxy, type AwsCredentials, type KeyProxy } from '../proxy.ts'
import { signAwsRequest } from '../sigv4.ts'
import { NO_STAND_INS, withStandIns } from '../stand-ins.ts'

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

describe('provider stand-ins (RUN-23 tests)', () => {
  it('a stood-in https host keeps its name in the grant and reaches the stand-in; http hosts and other hosts do not', async () => {
    const standIns = new Map([['europe-west4-aiplatform.googleapis.com', 'http://127.0.0.1:1'], ['127.0.0.1:4120', 'http://127.0.0.1:2']])
    expect(Object.fromEntries(grantTargets(['https://europe-west4-aiplatform.googleapis.com/v1/projects/p/locations/l', 'https://api.deepseek.com', 'http://127.0.0.1:4120/v1'], ['127.0.0.1:4120'], standIns))).toEqual({
      'europe-west4-aiplatform.googleapis.com': { origin: 'http://127.0.0.1:1', paths: ['/v1/projects/p/locations/l'] },
      'api.deepseek.com': { origin: 'https://api.deepseek.com', paths: ['/'] },
      '127.0.0.1:4120': { origin: 'http://127.0.0.1:4120', paths: ['/v1'] },
    })
    const seen: string[] = []
    const record = (async (input: string | URL | Request) => {
      seen.push(typeof input === 'string' ? input : input instanceof URL ? input.toString() : `${input.method} ${input.url}`)
      return new Response('ok')
    }) as typeof fetch
    const stood = withStandIns(record, new Map([['oauth2.googleapis.com', 'http://127.0.0.1:9']]))
    await stood('https://oauth2.googleapis.com/token?x=1')
    await stood(new Request('https://OAuth2.googleapis.com/token', { method: 'POST', body: 'a=b' }))
    await stood('http://oauth2.googleapis.com/token')
    await stood('https://api.deepseek.com/v1')
    expect(seen).toEqual(['http://127.0.0.1:9/token?x=1', 'POST http://127.0.0.1:9/token', 'http://oauth2.googleapis.com/token', 'https://api.deepseek.com/v1'])
    expect(withStandIns(record, NO_STAND_INS)).toBe(record)
  })
})

describe('which connections the cloud refuses', () => {
  it('a key connection, Bedrock\'s access keys and Vertex AI\'s pasted key pass; sign-ins and credentials the runner cannot stand in for are refused', () => {
    expect(credentialRefusal(conn({ authType: 'api_key' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'api_key_with_endpoint' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'bearer_token' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'none' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'oauth' }))).toContain('oauth sign-in')
    // RUN-23: a Claude Pro or Max sign-in is kept and refreshed by the runner (whether it is offered is decided at the grant)
    expect(credentialRefusal(conn({ providerType: 'anthropic', authType: 'oauth' }))).toBeNull()
    // RUN-23: Bedrock's access keys and API key go through the proxy; a profile or the machine's environment cannot
    expect(credentialRefusal(conn({ authType: 'iam_credentials', piAuthProvider: 'amazon-bedrock' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'api_key', piAuthProvider: 'amazon-bedrock' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'environment', piAuthProvider: 'amazon-bedrock', providerOptions: { bedrock: { profile: 'dev' } } }))).toContain('AWS profile or environment')
    expect(credentialRefusal(conn({ authType: 'iam_credentials' }))).toContain('iam credentials sign-in')
    // RUN-23: Vertex AI's pasted service account key is minted with by the runner; a computer's key file or gcloud sign-in is not there
    expect(credentialRefusal(conn({ authType: 'service_account_file', vertex: { projectId: 'p', family: 'gemini' } as LlmConnection['vertex'] }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'environment', vertex: { projectId: 'p', family: 'claude' } as LlmConnection['vertex'] }))).toContain('Google key file or the Google sign-in')
    expect(credentialRefusal(conn({ authType: 'api_key', credentialsPath: '/home/u/.qwen/oauth_creds.json' }))).toContain('sign-in file')
    expect(credentialRefusal(conn({ authType: 'none', providerType: 'pi_compat', credentialsPath: '/home/u/.qwen/oauth_creds.json', providerPreset: 'lmstudio' }))).toContain('sign-in file')
    expect(credentialRefusal(conn({ authType: 'none', providerType: 'pi_compat', credentialsPath: '/home/u/.qwen/oauth_creds.json', providerPreset: 'qwen-code' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'environment', foundry: { resource: 'r', auth: 'entra_id' } }))).toContain('Microsoft Entra ID sign-in of the computer')
    expect(credentialRefusal(conn({ authType: 'api_key', foundry: { resource: 'r', auth: 'api_key' } }))).toBeNull()
    // RUN-23: a pasted service principal is signed in with by the runner
    expect(credentialRefusal(conn({ authType: 'service_account_file', foundry: { resource: 'r', auth: 'service_principal' } }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'environment' }))).toContain('environment sign-in')
    // RUN-23: a GitHub Copilot sign-in is kept and refreshed by the runner; a Copilot connection without one is refused
    expect(credentialRefusal(conn({ authType: 'oauth', piAuthProvider: 'github-copilot' }))).toBeNull()
    expect(credentialRefusal(conn({ authType: 'api_key', piAuthProvider: 'github-copilot' }))).toContain('uses a GitHub Copilot token')
    expect(credentialRefusal(conn({ providerType: 'pi_compat', authType: 'oauth', piAuthProvider: 'github-copilot' }))).toContain('uses a GitHub Copilot token')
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

  it('a keyless endpoint needs no grant; a sign-in (on a runner that keeps none) or a connection that is gone is refused', async () => {
    const b = broker()
    expect(await b.grant({ sessionId: 'k', connectionSlug: 'keyless', backend: 'pi' })).toBeNull()
    await expect(b.grant({ sessionId: 'k', connectionSlug: 'signin', backend: 'pi', piProvider: 'openai-codex' })).rejects.toThrow('uses a sign-in this runner cannot keep')
    await expect(b.grant({ sessionId: 'k', connectionSlug: 'gone', backend: 'pi' })).rejects.toThrow('does not exist')
    // A Pi provider the runner knows no address for, and no base URL of its own
    connections.nowhere = conn({ slug: 'nowhere', piAuthProvider: 'google-vertex-x' })
    await expect(b.grant({ sessionId: 'k', connectionSlug: 'nowhere', backend: 'pi', piProvider: 'google-vertex-x' })).rejects.toThrow('which address')
  })

  it('a keyless endpoint gets a grant while budgets in money are kept (CTL-1), also where it speaks http; its address may be one that the proxy does not know', async () => {
    let isCounted = false
    const b = createRunnerKeyBroker({ proxy, connection: slug => connections[slug] ?? null, loadKey: async () => { throw new Error('there is no key') }, piBaseUrls: () => [], keyless: () => isCounted })
    expect([b.keyless!(), await b.grant({ sessionId: 'free', connectionSlug: 'keyless', backend: 'pi' })]).toEqual([false, null])
    isCounted = true
    expect(b.keyless!()).toBe(true)
    const grant = (await b.grant({ sessionId: 'free', connectionSlug: 'keyless', backend: 'pi' }))!
    seenKeys = []
    expect((await fetch(grant.proxied(`http://127.0.0.1:${upstream.port}/v1/chat/completions`)!, { method: 'POST', headers: { authorization: `Bearer ${grant.token}` }, body: '{}' })).status).toBe(200)
    expect(seenKeys).toEqual([''])
    connections.lost = conn({ slug: 'lost', providerType: 'pi_compat', authType: 'none' })
    expect(await b.grant({ sessionId: 'free', connectionSlug: 'lost', backend: 'pi' })).toBeNull()
    grant.revoke()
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

describe('Vertex AI grants (RUN-23)', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const EMAIL = 'broker23@my-project-1.iam.gserviceaccount.com'
  const KEY_JSON = JSON.stringify({ type: 'service_account', project_id: 'my-project-1', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), client_email: EMAIL, token_uri: GOOGLE_TOKEN_URI })
  const HOST = 'europe-west4-aiplatform.googleapis.com'
  const LOCATION = `https://${HOST}/v1/projects/my-project-1/locations/europe-west4`
  let proxy: KeyProxy
  let google: FakeGoogle
  const connections: Record<string, LlmConnection> = {}
  const vertex = (over: Partial<NonNullable<LlmConnection['vertex']>>) => ({ projectId: 'my-project-1', region: 'europe-west4', family: 'gemini', ...over }) as LlmConnection['vertex']

  beforeAll(async () => {
    google = await startFakeGoogle({ clientEmail: EMAIL, publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), projectId: 'my-project-1', location: 'europe-west4', reply: 'from vertex' })
    connections.gemini = conn({ slug: 'gemini', authType: 'service_account_file', piAuthProvider: 'google-vertex', vertex: vertex({}) })
    connections.claude = conn({ slug: 'claude', providerType: 'anthropic', authType: 'service_account_file', vertex: vertex({ region: 'global', family: 'claude' }) })
    connections.nokey = conn({ slug: 'nokey', authType: 'service_account_file', piAuthProvider: 'google-vertex', vertex: vertex({}) })
    connections.mars = conn({ slug: 'mars', authType: 'service_account_file', piAuthProvider: 'google-vertex', vertex: vertex({ region: 'Mars Base 1' }) })
    connections.gcloud = conn({ slug: 'gcloud', authType: 'environment', piAuthProvider: 'google-vertex', vertex: vertex({}) })
    proxy = await startKeyProxy({ peerEnviron: false })
  })
  afterAll(async () => {
    await proxy.stop()
    await google.close()
  })

  const broker = (opts: { loader?: boolean; fetch?: typeof fetch; google?: FakeGoogle } = {}) => {
    const at = (opts.google ?? google).url
    return createRunnerKeyBroker({
      proxy,
      connection: slug => connections[slug] ?? null,
      loadKey: async () => null,
      ...(opts.loader === false ? {} : { loadServiceAccount: async (slug: string) => (slug === 'nokey' ? null : KEY_JSON) }),
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
      piBaseUrls: () => [],
      standIns: new Map([['oauth2.googleapis.com', at], [HOST, at], ['aiplatform.googleapis.com', at]]),
    })
  }

  it('a grant on the project\'s location alone; the agent\'s token as Gemini\'s API key reaches Google as a minted access token', async () => {
    const b = broker()
    const minted = google.issued.length
    const grant = (await b.grant({ sessionId: 'v1', connectionSlug: 'gemini', backend: 'pi', piProvider: 'google-vertex' }))!
    // Minted when the session starts, so a refused key is known at once
    expect(google.issued).toHaveLength(minted + 1)
    expect(grant.hosts).toEqual([HOST])
    const url = grant.proxied(`${LOCATION}/publishers/google/models/gemini-2.5-flash:streamGenerateContent?alt=sse`)!
    expect(url).toBe(`${grant.proxyUrl}/${HOST}/v1/projects/my-project-1/locations/europe-west4/publishers/google/models/gemini-2.5-flash:streamGenerateContent?alt=sse`)
    // Another project or location on the same host is not granted: the proxy refuses the path
    for (const other of ['/v1/projects/other-project/locations/europe-west4', '/v1/projects/my-project-1/locations/us-central1']) {
      const res = await fetch(grant.proxied(`https://${HOST}${other}/publishers/google/models/m:streamGenerateContent`)!, { method: 'POST', headers: { 'x-goog-api-key': grant.token }, body: '{}' })
      expect(res.status, other).toBe(403)
      expect(await res.json()).toEqual({ error: { type: 'key_proxy', code: 'path_not_allowed' } })
    }
    const body = JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] })
    for (let i = 0; i < 2; i++) {
      const res = await fetch(url, { method: 'POST', headers: { 'x-goog-api-key': grant.token, 'content-type': 'application/json' }, body })
      expect(res.status).toBe(200)
      expect(await res.text()).toContain('"text":"from "')
    }
    const [first, second] = google.requests.slice(-2)
    for (const seen of [first!, second!]) {
      expect(seen.accepted).toBe(true)
      expect(seen.headers.authorization).toBe(`Bearer ${google.issued.at(-1)}`)
      expect(seen.headers['x-goog-api-key']).toBeUndefined()
      expect(JSON.stringify(seen)).not.toContain(grant.token)
    }
    // One token for the session start and both requests
    expect(google.issued).toHaveLength(minted + 1)
    grant.revoke()
  })

  it('Claude on Vertex AI: a grant on the global host\'s location', async () => {
    const grant = (await broker().grant({ sessionId: 'v2', connectionSlug: 'claude', backend: 'claude', baseUrl: 'https://aiplatform.googleapis.com/v1/projects/my-project-1/locations/global' }))!
    expect(grant.hosts).toEqual(['aiplatform.googleapis.com'])
    expect(grant.proxied('https://aiplatform.googleapis.com/v1/projects/my-project-1/locations/global/publishers/anthropic/models/claude-sonnet-4-5:streamRawPredict')).not.toBeNull()
    grant.revoke()
  })

  it('refuses a key file or sign-in on a computer, no key saved, a runner that cannot read keys, and a region Vertex AI does not have', async () => {
    await expect(broker().grant({ sessionId: 'v3', connectionSlug: 'gcloud', backend: 'pi', piProvider: 'google-vertex' })).rejects.toThrow('Google key file or the Google sign-in')
    await expect(broker().grant({ sessionId: 'v3', connectionSlug: 'nokey', backend: 'pi', piProvider: 'google-vertex' })).rejects.toThrow('no Vertex AI service account key saved')
    await expect(broker({ loader: false }).grant({ sessionId: 'v3', connectionSlug: 'gemini', backend: 'pi', piProvider: 'google-vertex' })).rejects.toThrow('cannot read')
    await expect(broker().grant({ sessionId: 'v3', connectionSlug: 'mars', backend: 'pi', piProvider: 'google-vertex' })).rejects.toThrow('project or region Vertex AI does not have')
    expect(proxy.size()).toBe(0)
  })

  it('Google unreachable when the session starts still grants: each request asks again', async () => {
    let down = true
    const flaky = (async (input: string | URL | Request, init?: RequestInit) => {
      if (down) throw new TypeError('fetch failed')
      return fetch(input, init)
    }) as typeof fetch
    const grant = (await broker({ fetch: flaky }).grant({ sessionId: 'v4', connectionSlug: 'gemini', backend: 'pi', piProvider: 'google-vertex' }))!
    const url = grant.proxied(`${LOCATION}/publishers/google/models/gemini-2.5-flash:streamGenerateContent?alt=sse`)!
    expect((await fetch(url, { method: 'POST', headers: { 'x-goog-api-key': grant.token }, body: '{}' })).status).toBe(502)
    down = false
    expect((await fetch(url, { method: 'POST', headers: { 'x-goog-api-key': grant.token }, body: '{}' })).status).toBe(200)
    grant.revoke()
  })

  it('a key Google refuses fails the session with Google\'s reason; a key revoked mid-session is named on its next request', async () => {
    // A Google of its own, since this one revokes the key
    const revoking = await startFakeGoogle({ clientEmail: EMAIL, publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), projectId: 'my-project-1', location: 'europe-west4' })
    try {
      await revokedMidSession(revoking)
    } finally {
      await revoking.close()
    }
  })

  async function revokedMidSession(google: FakeGoogle): Promise<void> {
    const b = broker({ google })
    const grant = (await b.grant({ sessionId: 'v5', connectionSlug: 'gemini', backend: 'pi', piProvider: 'google-vertex' }))!
    const url = grant.proxied(`${LOCATION}/publishers/google/models/gemini-2.5-flash:streamGenerateContent?alt=sse`)!
    expect((await fetch(url, { method: 'POST', headers: { 'x-goog-api-key': grant.token }, body: '{}' })).status).toBe(200)
    google.revoke()
    const tokenRequests = google.tokenRequests.length
    const res = await fetch(url, { method: 'POST', headers: { 'x-goog-api-key': grant.token }, body: '{}' })
    expect(res.status).toBe(403)
    const answer = await res.json() as { error: { code: string; message: string } }
    expect(answer.error.code).toBe('credential_refused')
    expect(answer.error.message).toContain('Google refused the connection\'s service account key (invalid_grant: Invalid JWT Signature.)')
    expect(grant.refusal?.()).toBe(answer.error.message)
    // The refusal is kept: more requests do not ask Google again (no retry loop)
    for (let i = 0; i < 3; i++) expect((await fetch(url, { method: 'POST', headers: { 'x-goog-api-key': grant.token }, body: '{}' })).status).toBe(403)
    expect(google.tokenRequests.length).toBe(tokenRequests + 1)
    grant.revoke()
    // A new session with the revoked key is refused when it starts, with Google's reason
    await expect(broker({ google }).grant({ sessionId: 'v6', connectionSlug: 'gemini', backend: 'pi', piProvider: 'google-vertex' })).rejects.toThrow('Invalid JWT Signature.')
    expect(proxy.size()).toBe(0)
  }
})

describe('Microsoft Foundry grants (RUN-23)', () => {
  const PRINCIPAL = { tenantId: '3d1b2c4e-5f60-4a7b-8c9d-0e1f2a3b4c5d', clientId: '0f6a3c3e-1b2d-4c5e-8f90-123456789abc', clientSecret: ['broker23', 'Q~', 'y'.repeat(32)].join('') }
  const PRINCIPAL_JSON = JSON.stringify(PRINCIPAL)
  const RESOURCE_KEY = 'foundry-resource-key-0001'
  const HOST = 'run23-res.services.ai.azure.com'
  const UPSTREAM = `https://${HOST}/anthropic`
  let proxy: KeyProxy
  let anthropic: FakeAnthropicServer
  let entra: FakeEntra
  const connections: Record<string, LlmConnection> = {}

  beforeAll(async () => {
    anthropic = await startFakeAnthropicServer('echo unused')
    entra = await startFakeEntra({ principal: PRINCIPAL, resourceKey: RESOURCE_KEY, anthropic })
    connections.sp = conn({ slug: 'sp', providerType: 'anthropic', authType: 'service_account_file', foundry: { resource: 'run23-res', auth: 'service_principal' } })
    connections.key = conn({ slug: 'key', providerType: 'anthropic', authType: 'api_key', foundry: { baseUrl: UPSTREAM, auth: 'api_key' } })
    connections.entra = conn({ slug: 'entra', providerType: 'anthropic', authType: 'environment', foundry: { resource: 'run23-res', auth: 'entra_id' } })
    connections.nosp = conn({ slug: 'nosp', providerType: 'anthropic', authType: 'service_account_file', foundry: { resource: 'run23-res', auth: 'service_principal' } })
    connections.bad = conn({ slug: 'bad', providerType: 'anthropic', authType: 'service_account_file', foundry: { resource: 'run23-res', auth: 'service_principal' } })
    proxy = await startKeyProxy({ peerEnviron: false })
  })
  afterAll(async () => {
    await proxy.stop()
    await entra.close()
    await anthropic.close()
  })

  const broker = (at: FakeEntra = entra) => createRunnerKeyBroker({
    proxy,
    connection: slug => connections[slug] ?? null,
    loadKey: async slug => (slug === 'key' ? RESOURCE_KEY : null),
    loadServiceAccount: async slug => (slug === 'nosp' ? null : slug === 'bad' ? '{"appId":"x"}' : PRINCIPAL_JSON),
    piBaseUrls: () => [],
    standIns: new Map([['login.microsoftonline.com', at.url], [HOST, at.url]]),
  })
  const messages = (url: string, headers: Record<string, string>) => fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...headers },
    body: JSON.stringify({ model: 'claude-dep', max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] }),
  })

  it('a service principal: a grant on the resource\'s endpoint alone; the agent\'s bearer token reaches Foundry as Entra ID\'s access token', async () => {
    const minted = entra.issued.length
    // The agent side asks for the endpoint it computed; the grant is the connection's own, whatever it asks
    const grant = (await broker().grant({ sessionId: 'f1', connectionSlug: 'sp', backend: 'claude', baseUrl: 'https://elsewhere.example/anthropic' }))!
    expect(grant.hosts).toEqual([HOST])
    expect(entra.issued).toHaveLength(minted + 1)
    const res = await messages(grant.proxied(`${UPSTREAM}/v1/messages`)!, { authorization: `Bearer ${grant.token}` })
    expect(res.status).toBe(200)
    const seen = entra.requests.at(-1)!
    expect(seen).toMatchObject({ path: '/anthropic/v1/messages', auth: 'token' })
    expect(seen.headers.authorization).toBe(`Bearer ${entra.issued.at(-1)}`)
    expect(JSON.stringify(seen)).not.toContain(grant.token)
    // Another path on the host is not granted
    const other = await messages(grant.proxied(`https://${HOST}/openai/deployments/x/chat/completions`)!, { authorization: `Bearer ${grant.token}` })
    expect(other.status).toBe(403)
    grant.revoke()
  })

  it('the resource key: a key grant on the same endpoint (the CLI\'s api-key header)', async () => {
    const grant = (await broker().grant({ sessionId: 'f2', connectionSlug: 'key', backend: 'claude', baseUrl: UPSTREAM }))!
    expect(grant.hosts).toEqual([HOST])
    const res = await messages(grant.proxied(`${UPSTREAM}/v1/messages`)!, { 'api-key': grant.token })
    expect(res.status).toBe(200)
    expect(entra.requests.at(-1)).toMatchObject({ auth: 'key' })
    expect(entra.requests.at(-1)!.headers['api-key']).toBe(RESOURCE_KEY)
    grant.revoke()
  })

  it('refuses the Entra ID sign-in of a computer, no principal saved, and one that cannot be read', async () => {
    await expect(broker().grant({ sessionId: 'f3', connectionSlug: 'entra', backend: 'claude' })).rejects.toThrow('Microsoft Entra ID sign-in of the computer')
    await expect(broker().grant({ sessionId: 'f3', connectionSlug: 'nosp', backend: 'claude' })).rejects.toThrow('has no Microsoft Foundry service principal saved')
    await expect(broker().grant({ sessionId: 'f3', connectionSlug: 'bad', backend: 'claude' })).rejects.toThrow('needs its tenant, appId and password')
    expect(proxy.size()).toBe(0)
  })

  it('an expired secret fails the session with Entra ID\'s reason; mid-session it is named on the next request, once', async () => {
    const own = await startFakeEntra({ principal: PRINCIPAL, anthropic })
    try {
      const grant = (await broker(own).grant({ sessionId: 'f4', connectionSlug: 'sp', backend: 'claude' }))!
      const url = grant.proxied(`${UPSTREAM}/v1/messages`)!
      expect((await messages(url, { authorization: `Bearer ${grant.token}` })).status).toBe(200)
      own.refuse('expired')
      const tokenRequests = own.tokenRequests.length
      const res = await messages(url, { authorization: `Bearer ${grant.token}` })
      expect(res.status).toBe(403)
      const answer = await res.json() as { error: { code: string; message: string } }
      expect(answer.error.code).toBe('credential_refused')
      expect(answer.error.message).toContain('AADSTS7000222: The provided client secret keys')
      expect(grant.refusal?.()).toBe(answer.error.message)
      for (let i = 0; i < 3; i++) expect((await messages(url, { authorization: `Bearer ${grant.token}` })).status).toBe(403)
      expect(own.tokenRequests.length).toBe(tokenRequests + 1)
      grant.revoke()
      await expect(broker(own).grant({ sessionId: 'f5', connectionSlug: 'sp', backend: 'claude' })).rejects.toThrow('AADSTS7000222')
      expect(proxy.size()).toBe(0)
    } finally {
      await own.close()
    }
  })
})

describe('Qwen Code grants (RUN-23)', () => {
  const HOST = 'portal.qwen.ai'
  const BASE = `https://${HOST}/v1`
  let proxy: KeyProxy
  let llm: FakeLlmServer
  let qwen: FakeQwen
  let dir: string
  const connections: Record<string, LlmConnection> = {}
  const qwenConn = (slug: string, file: string) => conn({ slug, providerType: 'pi_compat', authType: 'none', piAuthProvider: 'openai', baseUrl: BASE, customEndpoint: { api: 'openai-completions' }, credentialsPath: file, providerPreset: 'qwen-code' })

  beforeAll(async () => {
    llm = await startFakeLlmServer({ reply: 'from qwen', model: 'qwen3-coder-plus' })
    qwen = await startFakeQwen({ model: llm.baseUrl })
    dir = mkdtempSync(join(tmpdir(), 'broker23-qwen-'))
    proxy = await startKeyProxy({ peerEnviron: false })
  })
  afterAll(async () => {
    await proxy.stop()
    await qwen.close()
    await llm.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const broker = (at: FakeQwen = qwen) => createRunnerKeyBroker({
    proxy,
    connection: slug => connections[slug] ?? null,
    loadKey: async () => null,
    piBaseUrls: () => [],
    standIns: new Map([['chat.qwen.ai', at.url], [HOST, at.url]]),
  })
  /** A connection whose sign-in file holds a sign-in of `at` running out in `expiresInMs`. */
  const signedIn = (slug: string, expiresInMs: number, at: FakeQwen = qwen) => {
    const file = join(dir, `${slug}.json`)
    const creds = at.signIn(HOST, expiresInMs)
    writeFileSync(file, JSON.stringify(creds), { mode: 0o600 })
    connections[slug] = qwenConn(slug, file)
    return { file, creds }
  }
  const chat = (url: string, token: string) => fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ model: 'qwen3-coder-plus', messages: [{ role: 'user', content: 'hi' }] }),
  })

  it('a grant on the sign-in\'s endpoint alone; the agent\'s token reaches Qwen as the sign-in\'s access token, refreshed when due and written back', async () => {
    const { file, creds } = signedIn('q1', 60_000)
    const asked = qwen.tokenRequests.length
    const grant = (await broker().grant({ sessionId: 'q1', connectionSlug: 'q1', backend: 'pi', piProvider: 'openai', baseUrl: BASE }))!
    expect(grant.hosts).toEqual([HOST])
    // Due within five minutes: refreshed when the session started, and the file holds the new sign-in
    expect(qwen.tokenRequests.slice(asked)).toEqual([{ granted: true }])
    const [access, refresh] = qwen.issued.slice(-2)
    expect(JSON.parse(readFileSync(file, 'utf-8'))).toMatchObject({ access_token: access, refresh_token: refresh, resource_url: HOST })
    const requests = qwen.requests.length
    const res = await chat(grant.proxied(`${BASE}/chat/completions`)!, grant.token)
    expect(res.status).toBe(200)
    expect(qwen.requests.slice(requests)).toEqual([{ path: '/v1/chat/completions', auth: 'token' }])
    expect(JSON.stringify(llm.requests.at(-1))).not.toContain(grant.token)
    expect(creds.access_token).not.toBe(access)
    grant.revoke()
  })

  it('a token Qwen answers 401 to (run out or revoked early) is refreshed and the same request sent again: the agent sees none of it', async () => {
    signedIn('q2', 3_600_000)
    const grant = (await broker().grant({ sessionId: 'q2', connectionSlug: 'q2', backend: 'pi', baseUrl: BASE }))!
    const url = grant.proxied(`${BASE}/chat/completions`)!
    expect((await chat(url, grant.token)).status).toBe(200)
    qwen.expireAccess()
    const asked = qwen.tokenRequests.length
    const requests = qwen.requests.length
    expect((await chat(url, grant.token)).status).toBe(200)
    expect(qwen.requests.slice(requests).map(r => r.auth)).toEqual(['dead', 'token'])
    expect(qwen.tokenRequests.slice(asked)).toEqual([{ granted: true }])
    // Requests that come together with a dead token share one refresh, and each is sent again
    qwen.expireAccess()
    const together = qwen.tokenRequests.length
    const statuses = await Promise.all([1, 2, 3].map(() => chat(url, grant.token).then(res => res.status)))
    expect(statuses).toEqual([200, 200, 200])
    expect(qwen.tokenRequests.slice(together)).toEqual([{ granted: true }])
    grant.revoke()
  })

  it('a revoked sign-in fails the session with Qwen\'s reason; mid-session it is named on the next request, and Qwen asked once', async () => {
    const own = await startFakeQwen({ model: llm.baseUrl })
    try {
      signedIn('q3', 3_600_000, own)
      // One broker, as a runner has
      const b = broker(own)
      const grant = (await b.grant({ sessionId: 'q3', connectionSlug: 'q3', backend: 'pi', baseUrl: BASE }))!
      const url = grant.proxied(`${BASE}/chat/completions`)!
      expect((await chat(url, grant.token)).status).toBe(200)
      own.revoke()
      const asked = own.tokenRequests.length
      const res = await chat(url, grant.token)
      expect(res.status).toBe(403)
      const answer = await res.json() as { error: { code: string; message: string } }
      expect(answer.error.code).toBe('credential_refused')
      expect(answer.error.message).toBe('Qwen refused the connection\'s Qwen Code sign-in (invalid_grant: The refresh token is invalid or has been revoked.). It may have been revoked or run out: sign in with the Qwen client again.')
      expect(grant.refusal?.()).toBe(answer.error.message)
      for (let i = 0; i < 3; i++) expect((await chat(url, grant.token)).status).toBe(403)
      expect(own.tokenRequests.length).toBe(asked + 1)
      grant.revoke()
      // A new session is refused when it starts, with the same reason
      await expect(b.grant({ sessionId: 'q4', connectionSlug: 'q3', backend: 'pi', baseUrl: BASE })).rejects.toThrow('invalid_grant')
      expect(own.tokenRequests.length).toBe(asked + 1)
      expect(proxy.size()).toBe(0)
    } finally {
      await own.close()
    }
  })

  it('refuses a sign-in file it cannot read, without naming it; Qwen not reachable at start still grants', async () => {
    connections.gone = qwenConn('gone', join(dir, 'no-such-file.json'))
    const error = await broker().grant({ sessionId: 'q5', connectionSlug: 'gone', backend: 'pi', baseUrl: BASE }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(KeyBrokerRefusal)
    expect((error as Error).message).toBe('The connection\'s Qwen Code sign-in cannot be read. Sign in with the Qwen client again.')
    expect((error as Error).message).not.toContain(dir)
    signedIn('q6', 60_000)
    const down = createRunnerKeyBroker({
      proxy,
      connection: slug => connections[slug] ?? null,
      loadKey: async () => null,
      piBaseUrls: () => [],
      fetch: (async () => { throw new TypeError('fetch failed') }) as unknown as typeof fetch,
      standIns: new Map([['chat.qwen.ai', qwen.url], [HOST, qwen.url]]),
    })
    const grant = (await down.grant({ sessionId: 'q6', connectionSlug: 'q6', backend: 'pi', baseUrl: BASE }))!
    expect(grant.hosts).toEqual([HOST])
    grant.revoke()
    expect(proxy.size()).toBe(0)
  })
})

describe('Claude Pro or Max sign-in grants (RUN-23)', () => {
  const API = 'https://api.anthropic.com'
  let proxy: KeyProxy
  let anthropic: FakeAnthropicServer
  let claude: FakeClaudeSignIn
  const realFetch = globalThis.fetch
  const connections: Record<string, LlmConnection> = {}
  /** The runner's credential store, as the shared refresh reads and writes it. */
  let saved: Record<string, { accessToken: string; refreshToken?: string; expiresAt?: number }> = {}
  const manager = {
    getLlmOAuth: async (slug: string) => saved[slug] ?? null,
    setLlmOAuth: async (slug: string, creds: { accessToken: string; refreshToken?: string; expiresAt?: number }) => { saved[slug] = creds },
    getClaudeOAuthCredentials: async () => null,
    setClaudeOAuthCredentials: async () => {},
    delete: async () => true,
    deleteLlmCredentials: async (slug: string) => { delete saved[slug] },
  } as unknown as Parameters<typeof getValidClaudeOAuthToken>[1]
  const oauthConnections = (): ClaudeOAuthConnections => ({ defaultSlug: null, slugs: Object.keys(connections) })
  const store = {
    saved: async (slug: string) => saved[slug]?.accessToken ?? null,
    current: (slug: string, refused?: string) => getValidClaudeOAuthToken(slug, manager, oauthConnections(), refused ? { refused } : {}),
  }
  const signedIn = (slug: string, expiresInMs: number, at: FakeClaudeSignIn = claude) => {
    connections[slug] = conn({ slug, name: 'Claude Max', providerType: 'anthropic', authType: 'oauth' })
    saved[slug] = at.signIn(expiresInMs)
    return saved[slug]!
  }
  const broker = (opts: { offered?: boolean; sources?: ReturnType<typeof createSignInSources> } = {}) => createRunnerKeyBroker({
    proxy,
    connection: slug => connections[slug] ?? null,
    loadKey: async () => null,
    piBaseUrls: () => [],
    standIns: new Map([['api.anthropic.com', claude.url]]),
    signIns: { offered: kind => kind === 'claude' && opts.offered !== false, source: opts.sources ?? createSignInSources({ claude: store }) },
  })
  const messages = (url: string, token: string) => fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', authorization: `Bearer ${token}`, 'anthropic-beta': `${OAUTH_BETA},fine-grained-tool-streaming-2025-05-14` },
    body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] }),
  })

  beforeAll(async () => {
    anthropic = await startFakeAnthropicServer('echo unused')
    claude = await startFakeClaudeSignIn({ anthropic })
    proxy = await startKeyProxy({ peerEnviron: false })
  })
  afterAll(async () => {
    await proxy.stop()
    await claude.close()
    await anthropic.close()
  })
  // The shared refresh asks platform.claude.com with the global fetch: the stand-in answers, for each test alone
  let tokenHost = () => claude.url
  beforeEach(() => {
    _resetRefreshMutex()
    globalThis.fetch = withStandIns(realFetch, new Map([['platform.claude.com', tokenHost()]]))
  })
  afterEach(() => {
    globalThis.fetch = realFetch
    tokenHost = () => claude.url
  })

  it('a grant on Anthropic\'s API alone; the agent\'s token reaches Anthropic as the sign-in\'s access token, refreshed when due and saved', async () => {
    const first = signedIn('cm1', 60_000)
    const asked = claude.tokenRequests.length
    // The agent side asks for Anthropic's API (no base URL, or Anthropic's own)
    const grant = (await broker().grant({ sessionId: 'c1', connectionSlug: 'cm1', backend: 'claude', baseUrl: `${API}/` }))!
    expect(grant.hosts).toEqual(['api.anthropic.com'])
    // Due within five minutes: refreshed when the session started, and the store holds the new sign-in
    expect(claude.tokenRequests.slice(asked)).toEqual([{ grant: 'refresh_token', granted: true }])
    const [access, refresh] = claude.issued.slice(-2)
    expect(saved.cm1).toMatchObject({ accessToken: access, refreshToken: refresh })
    expect(first.accessToken).not.toBe(access)
    const requests = claude.requests.length
    const res = await messages(grant.proxied(`${API}/v1/messages?beta=true`)!, grant.token)
    expect(res.status).toBe(200)
    expect(claude.requests.slice(requests)).toEqual([{ path: '/v1/messages?beta=true', auth: 'token', beta: true }])
    expect(JSON.stringify(claude.requests)).not.toContain(grant.token)
    grant.revoke()
  })

  it('a token Anthropic answers 401 to (run out or revoked early) is refreshed and the same request sent again: the agent sees none of it', async () => {
    signedIn('cm2', 3_600_000)
    const grant = (await broker().grant({ sessionId: 'c2', connectionSlug: 'cm2', backend: 'claude' }))!
    const url = grant.proxied(`${API}/v1/messages`)!
    expect((await messages(url, grant.token)).status).toBe(200)
    claude.expireAccess()
    const asked = claude.tokenRequests.length
    const requests = claude.requests.length
    expect((await messages(url, grant.token)).status).toBe(200)
    expect(claude.requests.slice(requests).map(r => r.auth)).toEqual(['dead', 'token'])
    expect(claude.tokenRequests.slice(asked)).toEqual([{ grant: 'refresh_token', granted: true }])
    // Requests that come together with a dead token share one refresh, and each is sent again
    claude.expireAccess()
    const together = claude.tokenRequests.length
    const statuses = await Promise.all([1, 2, 3].map(() => messages(url, grant.token).then(res => res.status)))
    expect(statuses).toEqual([200, 200, 200])
    expect(claude.tokenRequests.slice(together)).toEqual([{ grant: 'refresh_token', granted: true }])
    grant.revoke()
  })

  it('a revoked sign-in fails the session with the reason; mid-session it is named on the next request, and Anthropic asked once', async () => {
    const own = await startFakeClaudeSignIn({ anthropic })
    tokenHost = () => own.url
    globalThis.fetch = withStandIns(realFetch, new Map([['platform.claude.com', own.url]]))
    try {
      signedIn('cm3', 3_600_000, own)
      // One broker and one set of sign-in sources, as a runner has
      const b = createRunnerKeyBroker({
        proxy,
        connection: slug => connections[slug] ?? null,
        loadKey: async () => null,
        piBaseUrls: () => [],
        standIns: new Map([['api.anthropic.com', own.url]]),
        signIns: { offered: () => true, source: createSignInSources({ claude: store }) },
      })
      const grant = (await b.grant({ sessionId: 'c3', connectionSlug: 'cm3', backend: 'claude' }))!
      const url = grant.proxied(`${API}/v1/messages`)!
      expect((await messages(url, grant.token)).status).toBe(200)
      own.revoke()
      const asked = own.tokenRequests.length
      const res = await messages(url, grant.token)
      expect(res.status).toBe(403)
      const answer = await res.json() as { error: { code: string; message: string } }
      expect(answer.error).toMatchObject({ code: 'credential_refused', message: CLAUDE_SIGN_IN_REFUSED })
      expect(grant.refusal?.()).toBe(CLAUDE_SIGN_IN_REFUSED)
      // The dead sign-in is cleared from the store, as on the desktop
      expect(saved.cm3).toBeUndefined()
      for (let i = 0; i < 3; i++) expect((await messages(url, grant.token)).status).toBe(403)
      expect(own.tokenRequests.slice(asked)).toEqual([{ grant: 'refresh_token', granted: false, reason: 'invalid_grant' }])
      grant.revoke()
      // A new session is refused when it starts, with the same reason
      await expect(b.grant({ sessionId: 'c4', connectionSlug: 'cm3', backend: 'claude' })).rejects.toThrow(CLAUDE_SIGN_IN_REFUSED)
      expect(own.tokenRequests.length).toBe(asked + 1)
      expect(proxy.size()).toBe(0)
    } finally {
      await own.close()
    }
  })

  it('refuses a sign-in the cloud does not offer, a runner that cannot keep sign-ins, no sign-in saved, and another address', async () => {
    signedIn('cm5', 3_600_000)
    await expect(broker({ offered: false }).grant({ sessionId: 'c5', connectionSlug: 'cm5', backend: 'claude' })).rejects.toThrow(SIGNIN_NOT_OFFERED_MESSAGE)
    const keyless = createRunnerKeyBroker({ proxy, connection: slug => connections[slug] ?? null, loadKey: async () => null, piBaseUrls: () => [] })
    await expect(keyless.grant({ sessionId: 'c5', connectionSlug: 'cm5', backend: 'claude' })).rejects.toThrow('uses a sign-in this runner cannot keep')
    await expect(broker().grant({ sessionId: 'c5', connectionSlug: 'cm5', backend: 'claude', baseUrl: 'https://gateway.example/anthropic' })).rejects.toThrow('sends its sign-in to https://api.anthropic.com only')
    connections.cm6 = conn({ slug: 'cm6', providerType: 'anthropic', authType: 'oauth' })
    const missing = await broker().grant({ sessionId: 'c6', connectionSlug: 'cm6', backend: 'claude' }).catch((e: unknown) => e)
    expect(missing).toBeInstanceOf(KeyBrokerRefusal)
    expect((missing as Error).message).toBe(CLAUDE_SIGN_IN_MISSING)
    // A runner that offers Claude sign-ins alone does not grant a GitHub Copilot sign-in
    connections.copilot = conn({ slug: 'copilot', providerType: 'pi', authType: 'oauth', piAuthProvider: 'github-copilot' })
    await expect(broker().grant({ sessionId: 'c7', connectionSlug: 'copilot', backend: 'pi', piProvider: 'github-copilot' })).rejects.toThrow(SIGNIN_NOT_OFFERED_MESSAGE)
    expect(proxy.size()).toBe(0)
  })

  it('Anthropic not reachable when the session starts still grants: each request asks again', async () => {
    signedIn('cm8', 60_000)
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
      if (url.host === 'platform.claude.com') throw new TypeError('fetch failed')
      return realFetch(input, init)
    }) as typeof fetch
    const grant = (await broker().grant({ sessionId: 'c8', connectionSlug: 'cm8', backend: 'claude' }))!
    expect(grant.hosts).toEqual(['api.anthropic.com'])
    // The sign-in is kept; the request fails as one that may pass (502), not as a refusal
    const res = await messages(grant.proxied(`${API}/v1/messages`)!, grant.token)
    expect(res.status).toBe(502)
    expect(saved.cm8).toBeDefined()
    globalThis.fetch = withStandIns(realFetch, new Map([['platform.claude.com', claude.url]]))
    expect((await messages(grant.proxied(`${API}/v1/messages`)!, grant.token)).status).toBe(200)
    grant.revoke()
  })
})

describe('ChatGPT sign-in grants (RUN-23)', () => {
  const BACKEND = 'https://chatgpt.com/backend-api'
  let proxy: KeyProxy
  let chatgpt: FakeChatGptSignIn
  const realFetch = globalThis.fetch
  const connections: Record<string, LlmConnection> = {}
  /** The runner's credential store. */
  const saved: Record<string, SavedSignIn> = {}
  /** The shared refresh, as the runner wires it (it asks auth.openai.com with the global fetch). */
  const store: RefreshingSignInStore = {
    saved: async slug => (saved[slug] ? { ...saved[slug] } : null),
    refresh: refreshToken => refreshChatGptTokens(refreshToken),
    save: async (slug, signIn) => { saved[slug] = { ...signIn } },
  }
  const signedIn = (slug: string, expiresInMs: number, at: FakeChatGptSignIn = chatgpt) => {
    connections[slug] = conn({ slug, name: 'ChatGPT Plus', providerType: 'pi', authType: 'oauth', piAuthProvider: 'openai-codex' })
    saved[slug] = at.signIn(expiresInMs)
    return saved[slug]!
  }
  const broker = (opts: { offered?: boolean; sources?: ReturnType<typeof createSignInSources>; at?: FakeChatGptSignIn } = {}) => createRunnerKeyBroker({
    proxy,
    connection: slug => connections[slug] ?? null,
    loadKey: async () => null,
    piBaseUrls: () => [],
    standIns: new Map([['chatgpt.com', (opts.at ?? chatgpt).url]]),
    signIns: { offered: kind => kind === 'chatgpt' && opts.offered !== false, source: opts.sources ?? createSignInSources({ chatgpt: store }) },
  })
  /** A Codex request as Pi's ChatGPT client sends it: the stand-in key as bearer, the account, a zstd body. */
  const responses = (url: string, key: string, account: string) => fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-encoding': 'zstd', accept: 'text/event-stream', authorization: `Bearer ${key}`, 'chatgpt-account-id': account, 'OpenAI-Beta': 'responses=experimental', originator: 'pi' },
    body: new Uint8Array(zstdCompressSync(JSON.stringify({ model: 'gpt-5.3-codex', stream: true, store: false, input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }] }))),
  })

  beforeAll(async () => {
    chatgpt = await startFakeChatGptSignIn({ reply: 'RUN23_CHATGPT_REPLY' })
    proxy = await startKeyProxy({ peerEnviron: false })
  })
  afterAll(async () => {
    await proxy.stop()
    await chatgpt.close()
  })
  // The shared refresh asks auth.openai.com with the global fetch: the stand-in answers, for each test alone
  beforeEach(() => {
    globalThis.fetch = withStandIns(realFetch, new Map([['auth.openai.com', chatgpt.url]]))
  })
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('a grant on ChatGPT\'s backend alone; the agent\'s stand-in key reaches ChatGPT as the sign-in\'s access token, refreshed when due and saved', async () => {
    const first = signedIn('cg1', 60_000)
    const asked = chatgpt.tokenRequests.length
    const grant = (await broker().grant({ sessionId: 'g1', connectionSlug: 'cg1', backend: 'pi', piProvider: 'openai-codex', baseUrl: BACKEND }))!
    expect(grant.hosts).toEqual(['chatgpt.com'])
    expect(grant.proxied('https://chatgpt.com/backend-api/codex/responses')).toBe(`${grant.proxyUrl}/chatgpt.com/backend-api/codex/responses`)
    expect(grant.proxied('https://api.openai.com/v1/responses')).toBeNull()
    // Due within five minutes: refreshed when the session started; the store holds the new sign-in
    expect(chatgpt.tokenRequests.slice(asked)).toEqual([{ grant: 'refresh_token', granted: true }])
    const [access, id, refresh] = chatgpt.issued.slice(-3)
    expect(saved.cg1).toMatchObject({ accessToken: access, idToken: id, refreshToken: refresh })
    expect(saved.cg1!.expiresAt).toBeGreaterThan(Date.now() + 3_600_000)
    expect(first.accessToken).not.toBe(access)
    // The agent's key names the account (read from the sign-in it was started with) and carries only the grant's token
    const key = keyProxyChatGptKey(first.accessToken, grant.token)
    expect(key).not.toContain(first.accessToken.split('.')[2]!)
    const requests = chatgpt.requests.length
    const res = await responses(grant.proxied(`${BACKEND}/codex/responses`)!, key, chatgpt.accountId)
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('RUN23_CHATGPT_REPLY')
    expect(chatgpt.requests.slice(requests)).toEqual([{ path: '/backend-api/codex/responses', auth: 'token', account: true, zstd: true, text: 'hi', tools: false }])
    // Nothing else of chatgpt.com: the proxy refuses another path
    const other = await responses(grant.proxied('https://chatgpt.com/c/new')!, key, chatgpt.accountId)
    expect(other.status).toBe(403)
    expect(((await other.json()) as { error: { code: string } }).error.code).toBe('path_not_allowed')
    expect(chatgpt.requests.length).toBe(requests + 1)
    grant.revoke()
  })

  it('a token ChatGPT answers 401 to is refreshed and the same (zstd) request sent again; requests that come together share one refresh', async () => {
    const first = signedIn('cg2', 3_600_000)
    const grant = (await broker().grant({ sessionId: 'g2', connectionSlug: 'cg2', backend: 'pi', piProvider: 'openai-codex' }))!
    const url = grant.proxied(`${BACKEND}/codex/responses`)!
    const key = keyProxyChatGptKey(first.accessToken, grant.token)
    expect((await responses(url, key, chatgpt.accountId)).status).toBe(200)
    chatgpt.expireAccess()
    let asked = chatgpt.tokenRequests.length
    let requests = chatgpt.requests.length
    expect((await responses(url, key, chatgpt.accountId)).status).toBe(200)
    expect(chatgpt.requests.slice(requests).map(r => [r.auth, r.zstd, r.text])).toEqual([['dead', true, 'hi'], ['token', true, 'hi']])
    expect(chatgpt.tokenRequests.slice(asked)).toEqual([{ grant: 'refresh_token', granted: true }])
    chatgpt.expireAccess()
    asked = chatgpt.tokenRequests.length
    requests = chatgpt.requests.length
    const statuses = await Promise.all([1, 2, 3].map(() => responses(url, key, chatgpt.accountId).then(res => res.status)))
    expect(statuses).toEqual([200, 200, 200])
    // One refresh: a refresh token used twice would be refused (refresh_token_reused)
    expect(chatgpt.tokenRequests.slice(asked)).toEqual([{ grant: 'refresh_token', granted: true }])
    grant.revoke()
  })

  it('a revoked sign-in fails the session with the reason; mid-session it is named on the next request, and OpenAI asked once', async () => {
    const own = await startFakeChatGptSignIn({ reply: 'RUN23_CHATGPT_REPLY' })
    globalThis.fetch = withStandIns(realFetch, new Map([['auth.openai.com', own.url]]))
    try {
      const first = signedIn('cg3', 3_600_000, own)
      // One broker and one set of sign-in sources, as a runner has
      const b = broker({ at: own })
      const grant = (await b.grant({ sessionId: 'g3', connectionSlug: 'cg3', backend: 'pi', piProvider: 'openai-codex' }))!
      const url = grant.proxied(`${BACKEND}/codex/responses`)!
      const key = keyProxyChatGptKey(first.accessToken, grant.token)
      expect((await responses(url, key, own.accountId)).status).toBe(200)
      own.revoke()
      const asked = own.tokenRequests.length
      const res = await responses(url, key, own.accountId)
      expect(res.status).toBe(403)
      const answer = await res.json() as { error: { code: string; message: string } }
      expect(answer.error).toMatchObject({ code: 'credential_refused', message: CHATGPT_SIGN_IN_REFUSED })
      expect(grant.refusal?.()).toBe(CHATGPT_SIGN_IN_REFUSED)
      // The sign-in stays saved (the person signs in again over it)
      expect(saved.cg3?.accessToken).toBe(first.accessToken)
      for (let i = 0; i < 3; i++) expect((await responses(url, key, own.accountId)).status).toBe(403)
      expect(own.tokenRequests.slice(asked)).toEqual([{ grant: 'refresh_token', granted: false, reason: 'refresh_token_invalidated' }])
      grant.revoke()
      // A new session is refused when it starts, with the same reason, without asking OpenAI again
      await expect(b.grant({ sessionId: 'g4', connectionSlug: 'cg3', backend: 'pi', piProvider: 'openai-codex' })).rejects.toThrow(CHATGPT_SIGN_IN_REFUSED)
      expect(own.tokenRequests.length).toBe(asked + 1)
      expect(proxy.size()).toBe(0)
    } finally {
      await own.close()
    }
  })

  it('refuses a sign-in the cloud does not offer, a runner that cannot keep it, no sign-in saved, and another address', async () => {
    signedIn('cg5', 3_600_000)
    const pi = { sessionId: 'g5', connectionSlug: 'cg5', backend: 'pi' as const, piProvider: 'openai-codex' }
    await expect(broker({ offered: false }).grant(pi)).rejects.toThrow(SIGNIN_NOT_OFFERED_MESSAGE)
    // A runner that keeps Claude sign-ins only
    await expect(broker({ sources: createSignInSources({}) }).grant(pi)).rejects.toThrow('uses a sign-in this runner cannot keep')
    await expect(broker().grant({ ...pi, baseUrl: 'https://gateway.example/backend-api' })).rejects.toThrow('sends its sign-in to https://chatgpt.com/backend-api only')
    await expect(broker().grant({ ...pi, baseUrl: 'https://chatgpt.com/other-api' })).rejects.toThrow('sends its sign-in to https://chatgpt.com/backend-api only')
    const slashed = (await broker().grant({ ...pi, baseUrl: `${BACKEND}/` }))!
    expect(slashed.hosts).toEqual(['chatgpt.com'])
    slashed.revoke()
    connections.cg6 = conn({ slug: 'cg6', providerType: 'pi', authType: 'oauth', piAuthProvider: 'openai-codex' })
    const missing = await broker().grant({ ...pi, sessionId: 'g6', connectionSlug: 'cg6' }).catch((e: unknown) => e)
    expect(missing).toBeInstanceOf(KeyBrokerRefusal)
    expect((missing as Error).message).toBe(CHATGPT_SIGN_IN_MISSING)
    expect(proxy.size()).toBe(0)
  })

  it('OpenAI not reachable when the session starts still grants: each request asks again', async () => {
    const first = signedIn('cg8', 60_000)
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
      if (url.host === 'auth.openai.com') throw new TypeError('fetch failed')
      return realFetch(input, init)
    }) as typeof fetch
    const grant = (await broker().grant({ sessionId: 'g8', connectionSlug: 'cg8', backend: 'pi', piProvider: 'openai-codex' }))!
    const key = keyProxyChatGptKey(first.accessToken, grant.token)
    // The request fails as one that may pass (502), not as a refusal
    expect((await responses(grant.proxied(`${BACKEND}/codex/responses`)!, key, chatgpt.accountId)).status).toBe(502)
    expect(saved.cg8?.accessToken).toBe(first.accessToken)
    globalThis.fetch = withStandIns(realFetch, new Map([['auth.openai.com', chatgpt.url]]))
    expect((await responses(grant.proxied(`${BACKEND}/codex/responses`)!, key, chatgpt.accountId)).status).toBe(200)
    grant.revoke()
  })
})

describe('GitHub Copilot sign-in grants (RUN-23)', () => {
  let proxy: KeyProxy
  let copilot: FakeCopilotSignIn
  const realFetch = globalThis.fetch
  const connections: Record<string, LlmConnection> = {}
  /** The runner's credential store. */
  const saved: Record<string, SavedSignIn> = {}
  /** The Copilot token exchange, as the runner wires it (it asks api.github.com with the global fetch). */
  const store: RefreshingSignInStore = {
    saved: async slug => (saved[slug] ? { ...saved[slug] } : null),
    refresh: async githubToken => {
      const next = await refreshGitHubCopilotToken(githubToken)
      return { accessToken: next.access, refreshToken: next.refresh, expiresAt: next.expires }
    },
    save: async (slug, signIn) => { saved[slug] = { ...signIn } },
  }
  const signedIn = (slug: string, expiresInMs: number, at: FakeCopilotSignIn = copilot) => {
    connections[slug] = conn({ slug, name: 'GitHub Copilot', providerType: 'pi', authType: 'oauth', piAuthProvider: 'github-copilot' })
    saved[slug] = at.signIn(expiresInMs)
    return saved[slug]!
  }
  const broker = (opts: { offered?: boolean; sources?: ReturnType<typeof createSignInSources>; at?: FakeCopilotSignIn } = {}) => createRunnerKeyBroker({
    proxy,
    connection: slug => connections[slug] ?? null,
    loadKey: async () => null,
    piBaseUrls: () => [],
    standIns: new Map([[(opts.at ?? copilot).apiHost, (opts.at ?? copilot).url]]),
    signIns: { offered: kind => kind === 'copilot' && opts.offered !== false, source: opts.sources ?? createSignInSources({ copilot: store }) },
  })
  const pi = (slug: string, sessionId: string) => ({ sessionId, connectionSlug: slug, backend: 'pi' as const, piProvider: 'github-copilot' })
  /** A request as Pi's Copilot client sends it: its Copilot token as bearer, with Copilot's headers. */
  const messages = (url: string, token: string) => fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'copilot-integration-id': 'vscode-chat', 'editor-version': 'vscode/1.107.0', 'openai-intent': 'conversation-edits', 'x-initiator': 'user' },
    body: JSON.stringify({ model: 'claude-sonnet-5.5', max_tokens: 16, stream: true, messages: [{ role: 'user', content: 'hi' }] }),
  })

  beforeAll(async () => {
    copilot = await startFakeCopilotSignIn({ reply: 'RUN23_COPILOT_REPLY' })
    proxy = await startKeyProxy({ peerEnviron: false })
  })
  afterAll(async () => {
    await proxy.stop()
    await copilot.close()
  })
  // The exchange asks api.github.com with the global fetch: the stand-in answers, for each test alone
  beforeEach(() => {
    globalThis.fetch = withStandIns(realFetch, new Map([['api.github.com', copilot.url]]))
  })
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('a grant on the API host the sign-in names alone; the agent\'s stand-in token reaches Copilot as a Copilot token, got when due and saved', async () => {
    const first = signedIn('cp1', 60_000)
    const asked = copilot.tokenRequests.length
    const grant = (await broker().grant(pi('cp1', 'p1')))!
    expect(grant.hosts).toEqual(['api.individual.githubcopilot.com'])
    expect(grant.proxied('https://api.individual.githubcopilot.com/v1/messages')).toBe(`${grant.proxyUrl}/api.individual.githubcopilot.com/v1/messages`)
    for (const other of ['https://api.github.com/copilot_internal/v2/token', 'https://api.business.githubcopilot.com/v1/messages', 'https://github.com/login/device/code']) {
      expect(grant.proxied(other)).toBeNull()
    }
    // Due within five minutes: a new Copilot token when the session started, saved with the same GitHub token
    expect(copilot.tokenRequests.slice(asked)).toEqual([{ grant: 'copilot_token', granted: true }])
    expect(saved.cp1).toMatchObject({ accessToken: copilot.issued.at(-1), refreshToken: first.refreshToken })
    expect(saved.cp1!.expiresAt).toBeGreaterThan(Date.now() + 20 * 60_000)
    expect(first.accessToken).not.toBe(saved.cp1!.accessToken)
    // The agent's Copilot token names the host and carries only the grant's token
    const token = keyProxyCopilotToken(grant.hosts[0]!, grant.token)
    const requests = copilot.requests.length
    const res = await messages(grant.proxied('https://api.individual.githubcopilot.com/v1/messages')!, token)
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('RUN23_COPILOT_REPLY')
    const chat = await messages(grant.proxied('https://api.individual.githubcopilot.com/chat/completions')!, token)
    expect(chat.status).toBe(200)
    expect(await chat.text()).toContain('RUN23_COPILOT_REPLY')
    expect(copilot.requests.slice(requests)).toEqual([
      { path: '/v1/messages', auth: 'token', api: 'messages', text: 'hi', tools: false },
      { path: '/chat/completions', auth: 'token', api: 'chat', text: 'hi', tools: false },
    ])
    grant.revoke()
  })

  it('a business account\'s sign-in is granted on its own API host, as its Copilot token names it', async () => {
    const business = await startFakeCopilotSignIn({ reply: 'RUN23_COPILOT_REPLY', tier: 'business' })
    globalThis.fetch = withStandIns(realFetch, new Map([['api.github.com', business.url]]))
    try {
      signedIn('cp9', 3_600_000, business)
      const grant = (await broker({ at: business }).grant(pi('cp9', 'p9')))!
      expect(grant.hosts).toEqual(['api.business.githubcopilot.com'])
      const res = await messages(grant.proxied('https://api.business.githubcopilot.com/v1/messages')!, keyProxyCopilotToken(grant.hosts[0]!, grant.token))
      expect(res.status).toBe(200)
      // A token still good: GitHub not asked
      expect(business.tokenRequests).toEqual([])
      grant.revoke()
    } finally {
      await business.close()
    }
  })

  it('a Copilot token answered 401 to is replaced and the same request sent again; requests that come together share one exchange', async () => {
    signedIn('cp2', 3_600_000)
    const grant = (await broker().grant(pi('cp2', 'p2')))!
    const url = grant.proxied('https://api.individual.githubcopilot.com/v1/messages')!
    const token = keyProxyCopilotToken(grant.hosts[0]!, grant.token)
    expect((await messages(url, token)).status).toBe(200)
    copilot.expireAccess()
    let asked = copilot.tokenRequests.length
    let requests = copilot.requests.length
    expect((await messages(url, token)).status).toBe(200)
    expect(copilot.requests.slice(requests).map(r => r.auth)).toEqual(['dead', 'token'])
    expect(copilot.tokenRequests.slice(asked)).toEqual([{ grant: 'copilot_token', granted: true }])
    copilot.expireAccess()
    asked = copilot.tokenRequests.length
    requests = copilot.requests.length
    const statuses = await Promise.all([1, 2, 3].map(() => messages(url, token).then(res => res.status)))
    expect(statuses).toEqual([200, 200, 200])
    expect(copilot.tokenRequests.slice(asked)).toEqual([{ grant: 'copilot_token', granted: true }])
    grant.revoke()
  })

  it('a revoked sign-in fails the session with the reason; mid-session it is named on the next request, and GitHub asked once', async () => {
    const own = await startFakeCopilotSignIn({ reply: 'RUN23_COPILOT_REPLY' })
    globalThis.fetch = withStandIns(realFetch, new Map([['api.github.com', own.url]]))
    try {
      const first = signedIn('cp3', 3_600_000, own)
      // One broker and one set of sign-in sources, as a runner has
      const b = broker({ at: own })
      const grant = (await b.grant(pi('cp3', 'p3')))!
      const url = grant.proxied('https://api.individual.githubcopilot.com/v1/messages')!
      const token = keyProxyCopilotToken(grant.hosts[0]!, grant.token)
      expect((await messages(url, token)).status).toBe(200)
      own.revoke()
      const asked = own.tokenRequests.length
      const res = await messages(url, token)
      expect(res.status).toBe(403)
      const answer = await res.json() as { error: { code: string; message: string } }
      expect(answer.error).toMatchObject({ code: 'credential_refused', message: COPILOT_SIGN_IN_REFUSED })
      expect(grant.refusal?.()).toBe(COPILOT_SIGN_IN_REFUSED)
      // The sign-in stays saved (the person signs in again over it)
      expect(saved.cp3).toMatchObject({ accessToken: first.accessToken, refreshToken: first.refreshToken })
      for (let i = 0; i < 3; i++) expect((await messages(url, token)).status).toBe(403)
      expect(own.tokenRequests.slice(asked)).toEqual([{ grant: 'copilot_token', granted: false, reason: 'bad_credentials' }])
      grant.revoke()
      // A new session is refused when it starts, with the same reason, without asking GitHub again
      await expect(b.grant(pi('cp3', 'p4'))).rejects.toThrow(COPILOT_SIGN_IN_REFUSED)
      expect(own.tokenRequests.length).toBe(asked + 1)
      expect(proxy.size()).toBe(0)
    } finally {
      await own.close()
    }
  })

  it('refuses a sign-in the cloud does not offer, a runner that cannot keep it, no sign-in saved, one naming no Copilot host, and another address', async () => {
    signedIn('cp5', 3_600_000)
    await expect(broker({ offered: false }).grant(pi('cp5', 'p5'))).rejects.toThrow(SIGNIN_NOT_OFFERED_MESSAGE)
    // A runner that keeps ChatGPT sign-ins only
    await expect(broker({ sources: createSignInSources({ chatgpt: store }) }).grant(pi('cp5', 'p5'))).rejects.toThrow('uses a sign-in this runner cannot keep')
    // The connection's address must be the one the sign-in names
    await expect(broker().grant({ ...pi('cp5', 'p5'), baseUrl: 'https://api.githubcopilot.com' })).rejects.toThrow('sends its sign-in to https://api.individual.githubcopilot.com only')
    await expect(broker().grant({ ...pi('cp5', 'p5'), baseUrl: 'https://gateway.example/copilot' })).rejects.toThrow('sends its sign-in to https://api.individual.githubcopilot.com only')
    const named = (await broker().grant({ ...pi('cp5', 'p5'), baseUrl: 'https://api.individual.githubcopilot.com/' }))!
    expect(named.hosts).toEqual(['api.individual.githubcopilot.com'])
    named.revoke()
    connections.cp6 = conn({ slug: 'cp6', providerType: 'pi', authType: 'oauth', piAuthProvider: 'github-copilot' })
    const missing = await broker().grant(pi('cp6', 'p6')).catch((e: unknown) => e)
    expect(missing).toBeInstanceOf(KeyBrokerRefusal)
    expect((missing as Error).message).toBe(COPILOT_SIGN_IN_MISSING)
    // A Copilot token naming a host that is not GitHub Copilot's is never granted (its token would go there)
    signedIn('cp7', 3_600_000)
    saved.cp7 = { ...saved.cp7!, accessToken: saved.cp7!.accessToken.replace(/proxy-ep=[^;]+/, 'proxy-ep=proxy.copilot.evil.example') }
    await expect(broker().grant(pi('cp7', 'p7'))).rejects.toThrow('GitHub Copilot\'s sign-in names no address of its provider\'s: sign in again.')
    expect(proxy.size()).toBe(0)
  })

  it('GitHub not reachable when the session starts still grants on the saved token\'s host: each request asks again', async () => {
    const first = signedIn('cp8', 60_000)
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
      if (url.host === 'api.github.com') throw new TypeError('fetch failed')
      return realFetch(input, init)
    }) as typeof fetch
    const grant = (await broker().grant(pi('cp8', 'p8')))!
    expect(grant.hosts).toEqual(['api.individual.githubcopilot.com'])
    const url = grant.proxied('https://api.individual.githubcopilot.com/v1/messages')!
    const token = keyProxyCopilotToken(grant.hosts[0]!, grant.token)
    // The request fails as one that may pass (502), not as a refusal
    expect((await messages(url, token)).status).toBe(502)
    expect(grant.refusal?.() ?? null).toBeNull()
    expect(saved.cp8?.accessToken).toBe(first.accessToken)
    globalThis.fetch = withStandIns(realFetch, new Map([['api.github.com', copilot.url]]))
    expect((await messages(url, token)).status).toBe(200)
    grant.revoke()
  })
})
