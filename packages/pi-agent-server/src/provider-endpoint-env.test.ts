import { afterEach, describe, expect, it } from 'bun:test';
import { ModelRegistry, ModelRuntime } from '@earendil-works/pi-coding-agent';
import { InMemoryCredentialStore, InMemoryModelsStore } from '@earendil-works/pi-ai';
import { keyProxyChatGptKey } from '../../shared/src/agent/key-broker.ts';
import { adaptCredentialForPiSdk } from './adapt-credential.ts';
import { parseCloudflareGatewayUrl } from '../../shared/src/config/cloudflare-gateway.ts';
import { providerBaseUrlOverride, providerEndpointEnv, providerEndpointOverrides } from './provider-endpoint-env.ts';

describe('parseCloudflareGatewayUrl', () => {
  it('reads account and gateway ids from a gateway URL, with or without a provider suffix', () => {
    expect(parseCloudflareGatewayUrl('https://gateway.ai.cloudflare.com/v1/acc123/gw456')).toEqual({ accountId: 'acc123', gatewayId: 'gw456' });
    expect(parseCloudflareGatewayUrl(' https://gateway.ai.cloudflare.com/v1/acc123/gw456/anthropic/ ')).toEqual({ accountId: 'acc123', gatewayId: 'gw456' });
  });

  it('rejects other hosts, missing ids and the placeholder example', () => {
    expect(parseCloudflareGatewayUrl('https://api.cloudflare.com/v1/acc/gw')).toBeNull();
    expect(parseCloudflareGatewayUrl('http://gateway.ai.cloudflare.com/v1/acc/gw')).toBeNull();
    expect(parseCloudflareGatewayUrl('https://gateway.ai.cloudflare.com/v1/acc')).toBeNull();
    expect(parseCloudflareGatewayUrl('https://gateway.ai.cloudflare.com/v1/<account-id>/<gateway-id>')).toBeNull();
    expect(parseCloudflareGatewayUrl('not a url')).toBeNull();
  });
});

describe('providerEndpointEnv', () => {
  it('maps Azure and Cloudflare base URLs to the env the Pi SDK reads', () => {
    expect(providerEndpointEnv('azure', 'https://res.openai.azure.com')).toEqual({ AZURE_OPENAI_BASE_URL: 'https://res.openai.azure.com' });
    expect(providerEndpointEnv('cloudflare-ai-gateway', 'https://gateway.ai.cloudflare.com/v1/acc123/gw456'))
      .toEqual({ CLOUDFLARE_ACCOUNT_ID: 'acc123', CLOUDFLARE_GATEWAY_ID: 'gw456' });
  });

  it('is empty for other providers, a missing URL or an unusable gateway URL', () => {
    expect(providerEndpointEnv('openai', 'https://example.com')).toEqual({});
    expect(providerEndpointEnv('azure', undefined)).toEqual({});
    expect(providerEndpointEnv('cloudflare-ai-gateway', 'https://example.com/v1/a/b')).toEqual({});
  });
});

describe('Cloudflare AI Gateway through the Pi SDK', () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { account: process.env.CLOUDFLARE_ACCOUNT_ID, gateway: process.env.CLOUDFLARE_GATEWAY_ID };
  afterEach(() => {
    globalThis.fetch = originalFetch;
    for (const [key, value] of [['CLOUDFLARE_ACCOUNT_ID', originalEnv.account], ['CLOUDFLARE_GATEWAY_ID', originalEnv.gateway]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('sends the stored token to the gateway URL built from the endpoint env', async () => {
    Object.assign(process.env, providerEndpointEnv('cloudflare-ai-gateway', 'https://gateway.ai.cloudflare.com/v1/acc123/gw456'));
    const seen: Array<{ url: string; auth: string | null }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      seen.push({ url: String(input instanceof Request ? input.url : input), auth: headers.get('cf-aig-authorization') });
      return new Response('{"type":"error","error":{"type":"invalid_request_error","message":"stop"}}', {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const credentials = new InMemoryCredentialStore();
    await credentials.modify('cloudflare-ai-gateway', async () => ({ type: 'api_key', key: 'cf-token' }) as never);
    const runtime = await ModelRuntime.create({ credentials, modelsPath: null, modelsStore: new InMemoryModelsStore() } as never);
    const model = new ModelRegistry(runtime).find('cloudflare-ai-gateway', 'claude-sonnet-5-5');
    expect(model).toBeDefined();
    await (runtime as unknown as { streamSimple: Function })
      .streamSimple(model, { messages: [{ role: 'user', content: 'hi', timestamp: Date.now() }] }, { maxRetries: 0 })
      .result();

    expect(seen[0]?.url.startsWith('https://gateway.ai.cloudflare.com/v1/acc123/gw456/anthropic/')).toBe(true);
    expect(seen[0]?.auth).toBe('Bearer cf-token');
  });
});

describe('providerBaseUrlOverride (OpenAI EU / US, PRV-05)', () => {
  it('puts a regional OpenAI endpoint on the openai provider', () => {
    expect(providerBaseUrlOverride('openai', 'https://eu.api.openai.com/v1/')).toEqual({ provider: 'openai', baseUrl: 'https://eu.api.openai.com/v1' });
    expect(providerBaseUrlOverride('openai', 'https://us.api.openai.com/v1')).toEqual({ provider: 'openai', baseUrl: 'https://us.api.openai.com/v1' });
  });

  it('leaves the default endpoint, other hosts and other providers alone', () => {
    expect(providerBaseUrlOverride('openai', 'https://api.openai.com/v1')).toBeNull();
    expect(providerBaseUrlOverride('openai', 'https://eu.api.openai.com.evil.example/v1')).toBeNull();
    expect(providerBaseUrlOverride('openai', 'http://eu.api.openai.com/v1')).toBeNull();
    expect(providerBaseUrlOverride('groq', 'https://eu.api.openai.com/v1')).toBeNull();
    expect(providerBaseUrlOverride('openai', undefined)).toBeNull();
  });

  it('moves the openai models to the region in the registry, and back when removed', async () => {
    const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, modelsStore: new InMemoryModelsStore() } as never);
    const registry = new ModelRegistry(runtime);
    // gpt-4o: the Pi SDK retired gpt-4 from its OpenAI registry in 1.6.1
    expect(registry.find('openai', 'gpt-4o')?.baseUrl).toBe('https://api.openai.com/v1');
    registry.registerProvider('openai', { baseUrl: 'https://eu.api.openai.com/v1' });
    expect(registry.find('openai', 'gpt-4o')?.baseUrl).toBe('https://eu.api.openai.com/v1');
    registry.unregisterProvider('openai');
    expect(registry.find('openai', 'gpt-4o')?.baseUrl).toBe('https://api.openai.com/v1');
  });
});

describe('Gemini on Vertex AI in the cloud (RUN-23)', () => {
  const originalFetch = globalThis.fetch;
  const location = 'https://europe-west4-aiplatform.googleapis.com/v1/projects/my-project-1/locations/europe-west4';
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('takes a project location as the base URL, and nothing else', () => {
    expect(providerEndpointOverrides('google-vertex', location, undefined)).toEqual([
      { provider: 'google-vertex', config: { baseUrl: location }, description: `Vertex AI location ${location}` },
    ]);
    expect(providerEndpointOverrides('google-vertex', 'https://aiplatform.googleapis.com/v1/projects/p/locations/global', undefined)).toHaveLength(1);
    for (const other of ['https://evil.example/v1/projects/p/locations/l', `${location}/publishers`, 'http://europe-west4-aiplatform.googleapis.com/v1/projects/p/locations/l', location.replace('my-project-1', 'a/b')]) {
      expect(providerEndpointOverrides('google-vertex', other, undefined), other).toEqual([]);
    }
    expect(providerEndpointOverrides('google', location, undefined)).toEqual([]);
  });

  it('calls the project\'s model under the location with the token as its API key', async () => {
    const seen: Array<{ url: string; key: string | null; auth: string | null }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      seen.push({ url: String(input instanceof Request ? input.url : input), key: headers.get('x-goog-api-key'), auth: headers.get('authorization') });
      return new Response('{"error":{"code":400,"message":"stop","status":"INVALID_ARGUMENT"}}', { status: 400, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    const credentials = new InMemoryCredentialStore();
    await credentials.modify('google-vertex', async () => ({ type: 'api_key', key: 'nxkp_token' }) as never);
    const runtime = await ModelRuntime.create({ credentials, modelsPath: null, modelsStore: new InMemoryModelsStore() } as never);
    const registry = new ModelRegistry(runtime);
    const [override] = providerEndpointOverrides('google-vertex', location, undefined);
    registry.registerProvider(override!.provider, override!.config);
    const model = registry.find('google-vertex', 'gemini-4-neon');
    expect(model?.baseUrl).toBe(location);
    await (runtime as unknown as { streamSimple: Function })
      .streamSimple(model, { messages: [{ role: 'user', content: 'hi', timestamp: Date.now() }] }, { maxRetries: 0 })
      .result();

    expect(seen[0]?.url).toBe(`${location}/publishers/google/models/gemini-4-neon:streamGenerateContent?alt=sse`);
    expect(seen[0]?.key).toBe('nxkp_token');
    expect(seen[0]?.auth).toBeNull();
  });
});

describe('ChatGPT through the cloud\'s key proxy (RUN-23)', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('only behind the key proxy', () => {
    expect(providerEndpointOverrides('openai-codex', undefined, undefined)).toEqual([]);
    expect(providerEndpointOverrides('openai', undefined, undefined, { keyProxied: true })).toEqual([]);
    expect(providerEndpointOverrides('openai-codex', undefined, undefined, { keyProxied: true }).map(o => o.description)).toEqual(['ChatGPT over HTTP (SSE) through the key proxy']);
  });

  it('sends every request over HTTP with the stand-in key: the account it names and the token as the bearer', async () => {
    const seen: Array<{ url: string; auth: string | null; account: string | null; accept: string | null }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      seen.push({ url: String(input instanceof Request ? input.url : input), auth: headers.get('authorization'), account: headers.get('chatgpt-account-id'), accept: headers.get('accept') });
      return new Response('{"error":{"message":"stop","type":"invalid_request_error"}}', { status: 400, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const accessToken = ['eyJhbGciOiJSUzI1NiJ9', Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'acct-run23' } })).toString('base64url'), 'sig'].join('.');
    const token = `nxkp_${'A'.repeat(43)}`;
    const key = keyProxyChatGptKey(accessToken, token);

    const credentials = new InMemoryCredentialStore();
    // As the server stores it: ChatGPT is OAuth-only in Pi, so the key goes in as an access token Pi never refreshes
    await credentials.modify('openai-codex', async () => adaptCredentialForPiSdk('openai-codex', { type: 'api_key', key }) as never);
    const runtime = await ModelRuntime.create({ credentials, modelsPath: null, modelsStore: new InMemoryModelsStore() } as never);
    const registry = new ModelRegistry(runtime);
    const [override] = providerEndpointOverrides('openai-codex', undefined, undefined, { keyProxied: true });
    registry.registerProvider(override!.provider, override!.config);
    const model = registry.getAll().find(m => m.provider === 'openai-codex');
    expect(model).toBeDefined();
    await (runtime as unknown as { streamSimple: Function })
      .streamSimple(model, { messages: [{ role: 'user', content: 'hi', timestamp: Date.now() }] }, { maxRetries: 0 })
      .result();

    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual({ url: 'https://chatgpt.com/backend-api/codex/responses', auth: `Bearer ${key}`, account: 'acct-run23', accept: 'text/event-stream' });
    expect(key.endsWith(`.${token}`)).toBe(true);
    expect(key).not.toContain(accessToken.split('.')[2]);
  });
});
