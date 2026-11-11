/**
 * PRV-02: provider-specific options reach the provider. Each test runs a real
 * request through the Pi SDK's own provider adapter, with the connection's
 * options applied the way the subprocess applies them (provider registrations
 * from `providerEndpointOverrides`, request changes from the request-body
 * extension's `transformProviderRequest`), and checks what went on the wire.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { ModelRegistry, ModelRuntime } from '@earendil-works/pi-coding-agent';
import { InMemoryCredentialStore, InMemoryModelsStore } from '@earendil-works/pi-ai';
import type { ProviderOptions } from '../../shared/src/config/provider-options.ts';
import { BEDROCK_1M_CONTEXT_BETA, zaiEntrypointBaseUrl } from '../../shared/src/config/provider-options.ts';
import { buildCustomEndpointModelDef, customEndpointProviderHeaders, type CustomEndpointConfig } from './custom-endpoint-models.ts';
import { providerEndpointOverrides } from './provider-endpoint-env.ts';
import { transformProviderRequest } from './request-body-extras.ts';

interface Seen { url: string; headers: Headers; body: Record<string, unknown> }

function chatCompletionReply(): Response {
  const chunk = (delta: Record<string, unknown>, finish: string | null) => ({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] });
  const body = [chunk({ role: 'assistant', content: 'ok' }, null), chunk({}, 'stop')].map(c => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const originalFetch = globalThis.fetch;
function captureFetch(seen: Seen[], reply: () => Response = chatCompletionReply): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : undefined;
    const raw = init?.body ?? (request ? await request.clone().text() : undefined);
    let body: Record<string, unknown> = {};
    try { body = typeof raw === 'string' ? JSON.parse(raw) : {}; } catch { /* not JSON */ }
    seen.push({ url: String(request ? request.url : input), headers: new Headers(init?.headers ?? request?.headers), body });
    return reply();
  }) as typeof fetch;
}

async function newRuntime(provider?: string, key?: string) {
  const credentials = new InMemoryCredentialStore();
  if (provider && key) await credentials.modify(provider, async () => ({ type: 'api_key', key }) as never);
  const runtime = await ModelRuntime.create({ credentials, modelsPath: null, modelsStore: new InMemoryModelsStore() } as never);
  return { runtime, registry: new ModelRegistry(runtime) };
}

async function send(runtime: ModelRuntime, model: unknown, options: Record<string, unknown> = {}) {
  return (runtime as unknown as { streamSimple: Function })
    .streamSimple(model, { messages: [{ role: 'user', content: 'hi', timestamp: Date.now() }] }, { maxRetries: 0, ...options })
    .result();
}

/** Registers a custom endpoint as `registerCustomEndpointModels` does in the subprocess. */
function registerEndpoint(registry: ModelRegistry, baseUrl: string, endpoint: CustomEndpointConfig, model: string, apiKey = 'none') {
  const headers = customEndpointProviderHeaders(endpoint);
  registry.registerProvider('custom-endpoint', {
    baseUrl,
    apiKey,
    api: endpoint.api,
    authHeader: true,
    ...(headers ? { headers } : {}),
    models: [buildCustomEndpointModelDef(model, { reasoning: endpoint.reasoning === true }, undefined, endpoint.api)],
  } as never);
  return registry.find('custom-endpoint', model);
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('OpenAI Compatible options (PRV-02)', () => {
  it('sends the custom headers and the Host header with every request', async () => {
    const seen: Seen[] = [];
    captureFetch(seen);
    const { runtime, registry } = await newRuntime();
    const endpoint: CustomEndpointConfig = {
      api: 'openai-completions',
      headers: { 'X-Team': 'platform', 'X-Trace': 'abc' },
      hostHeader: 'llm.internal.example',
    };
    const model = registerEndpoint(registry, 'https://gateway.example.com/v1', endpoint, 'my-model', 'k1');
    const message = await send(runtime, model);
    expect(message.errorMessage).toBeUndefined();
    expect(seen[0]!.headers.get('x-team')).toBe('platform');
    expect(seen[0]!.headers.get('x-trace')).toBe('abc');
    expect(seen[0]!.headers.get('host')).toBe('llm.internal.example');
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer k1');
  });

  it('reasoning toggle: the thinking level goes out as reasoning_effort only when it is on', async () => {
    for (const reasoning of [true, false]) {
      const seen: Seen[] = [];
      captureFetch(seen);
      const { runtime, registry } = await newRuntime();
      const model = registerEndpoint(registry, 'https://gateway.example.com/v1', { api: 'openai-completions', reasoning }, 'thinker');
      await send(runtime, model, { reasoning: 'high' });
      expect(seen[0]!.body.reasoning_effort).toBe(reasoning ? 'high' : undefined);
    }
  });
});

describe('Ollama options (PRV-02)', () => {
  it('sends the API key and num_ctx', async () => {
    const seen: Seen[] = [];
    captureFetch(seen);
    const { runtime, registry } = await newRuntime();
    const endpoint: CustomEndpointConfig = { api: 'openai-completions', numCtx: 32768 };
    const model = registerEndpoint(registry, 'http://localhost:11434/v1', endpoint, 'qwen3-coder', 'ollama-key');
    const message = await send(runtime, model, {
      onPayload: (payload: unknown) => transformProviderRequest(payload, { customEndpoint: endpoint, provider: 'custom-endpoint' }),
    });
    expect(message.errorMessage).toBeUndefined();
    expect(seen[0]!.url.startsWith('http://localhost:11434/v1')).toBe(true);
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer ollama-key');
    expect(seen[0]!.body.options).toEqual({ num_ctx: 32768 });
  });
});

describe('OpenRouter provider routing (PRV-02)', () => {
  it('sends the provider order and the fallback choice', async () => {
    const seen: Seen[] = [];
    captureFetch(seen);
    const { runtime, registry } = await newRuntime('openrouter', 'or-key');
    const model = registry.getAll().find(m => (m as { provider?: string }).provider === 'openrouter' && (m as { api?: string }).api === 'openai-completions');
    expect(model).toBeDefined();
    const providerOptions: ProviderOptions = { openRouter: { order: ['anthropic', 'google-vertex'], allowFallbacks: false } };
    await send(runtime, model, {
      onPayload: (payload: unknown) => transformProviderRequest(payload, { provider: 'openrouter', providerOptions }),
    });
    expect(seen[0]!.url.startsWith('https://openrouter.ai/api/v1')).toBe(true);
    expect(seen[0]!.body.provider).toEqual({ order: ['anthropic', 'google-vertex'], allow_fallbacks: false });
  });
});

describe('Mistral Codestral base URL (PRV-02)', () => {
  it('calls Codestral models at the Codestral base URL and other models at api.mistral.ai', async () => {
    const seen: Seen[] = [];
    captureFetch(seen, () => new Response('{"message":"stop"}', { status: 400, headers: { 'content-type': 'application/json' } }));
    const { runtime, registry } = await newRuntime('mistral', 'mistral-key');
    for (const override of providerEndpointOverrides('mistral', undefined, { mistral: { codestralBaseUrl: 'https://codestral.example.com/' } })) {
      registry.registerProvider(override.provider, override.config as never);
    }
    await send(runtime, registry.find('mistral', 'codestral-latest'));
    await send(runtime, registry.find('mistral', 'mistral-large-latest'));
    expect(seen.length).toBe(2);
    expect(seen[0]!.url.startsWith('https://codestral.example.com/')).toBe(true);
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer mistral-key');
    expect(seen[1]!.url.startsWith('https://api.mistral.ai/')).toBe(true);
  });
});

describe('Z.ai entrypoint (PRV-02)', () => {
  it('sends requests to the chosen entrypoint', async () => {
    for (const entrypoint of ['china_coding', 'international_api'] as const) {
      const seen: Seen[] = [];
      captureFetch(seen);
      const { runtime, registry } = await newRuntime('zai', 'zai-key');
      const baseUrl = zaiEntrypointBaseUrl(entrypoint);
      for (const override of providerEndpointOverrides('zai', baseUrl, undefined)) {
        registry.registerProvider(override.provider, override.config as never);
      }
      await send(runtime, registry.find('zai', 'glm-4.7'));
      expect(seen[0]!.url.startsWith(baseUrl)).toBe(true);
    }
  });
});

describe('Bedrock options (PRV-02)', () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    for (const key of ['AWS_REGION', 'AWS_BEARER_TOKEN_BEDROCK', 'AWS_BEDROCK_FORCE_HTTP1', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_PROFILE']) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  it('VPC endpoint, API key, custom ARN, service tier, 1M context and prompt caching off reach Bedrock', async () => {
    const requests: Array<{ path: string; auth: string | null; body: Record<string, unknown> }> = [];
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        requests.push({ path: decodeURIComponent(new URL(req.url).pathname), auth: req.headers.get('authorization'), body: await req.json() as Record<string, unknown> });
        return new Response('{"message":"stop here"}', { status: 400, headers: { 'content-type': 'application/json', 'x-amzn-errortype': 'ValidationException' } });
      },
    });
    try {
      delete process.env.AWS_PROFILE;
      process.env.AWS_REGION = 'us-east-1';
      process.env.AWS_BEDROCK_FORCE_HTTP1 = '1';
      // API key auth: the key is the bearer token (auth.ts buildAwsEnv)
      process.env.AWS_BEARER_TOKEN_BEDROCK = 'bedrock-api-key';
      const { runtime, registry } = await newRuntime();
      const arn = 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/abc123';
      const providerOptions: ProviderOptions = {
        bedrock: {
          region: 'us-east-1',
          vpcEndpoint: `http://127.0.0.1:${server.port}`,
          customArn: arn,
          serviceTier: 'flex',
          enable1MContext: true,
          promptCaching: false,
        },
      };
      for (const override of providerEndpointOverrides('amazon-bedrock', undefined, providerOptions)) {
        registry.registerProvider(override.provider, override.config as never);
      }
      const model = registry.find('amazon-bedrock', 'us.anthropic.claude-sonnet-4-6');
      expect(model).toBeDefined();
      await send(runtime, model, {
        onPayload: (payload: unknown) => transformProviderRequest(payload, { provider: 'amazon-bedrock', providerOptions }),
      });
      expect(requests.length).toBe(1);
      const [request] = requests;
      expect(request!.path).toBe(`/model/${arn}/converse-stream`);
      expect(request!.auth).toBe('Bearer bedrock-api-key');
      expect(request!.body.serviceTier).toEqual({ type: 'flex' });
      expect((request!.body.additionalModelRequestFields as { anthropic_beta?: string[] }).anthropic_beta).toEqual([BEDROCK_1M_CONTEXT_BETA]);
      expect(JSON.stringify(request!.body)).not.toContain('cachePoint');
    } finally {
      server.stop(true);
    }
  });

  it('keeps cache points and sends no tier or beta by default', async () => {
    const requests: Array<{ path: string; body: Record<string, unknown> }> = [];
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        requests.push({ path: decodeURIComponent(new URL(req.url).pathname), body: await req.json() as Record<string, unknown> });
        return new Response('{"message":"stop here"}', { status: 400, headers: { 'content-type': 'application/json', 'x-amzn-errortype': 'ValidationException' } });
      },
    });
    try {
      delete process.env.AWS_PROFILE;
      process.env.AWS_REGION = 'us-east-1';
      process.env.AWS_BEDROCK_FORCE_HTTP1 = '1';
      process.env.AWS_BEARER_TOKEN_BEDROCK = 'bedrock-api-key';
      const { runtime, registry } = await newRuntime();
      const providerOptions: ProviderOptions = { bedrock: { region: 'us-east-1', vpcEndpoint: `http://127.0.0.1:${server.port}` } };
      for (const override of providerEndpointOverrides('amazon-bedrock', undefined, providerOptions)) {
        registry.registerProvider(override.provider, override.config as never);
      }
      await send(runtime, registry.find('amazon-bedrock', 'global.anthropic.claude-sonnet-4-6'), {
        onPayload: (payload: unknown) => transformProviderRequest(payload, { provider: 'amazon-bedrock', providerOptions }),
      });
      expect(requests[0]!.path).toBe('/model/global.anthropic.claude-sonnet-4-6/converse-stream');
      expect(requests[0]!.body.serviceTier).toBeUndefined();
      expect(JSON.stringify(requests[0]!.body)).toContain('cachePoint');
      expect(JSON.stringify(requests[0]!.body)).not.toContain(BEDROCK_1M_CONTEXT_BETA);
    } finally {
      server.stop(true);
    }
  });
});

describe('Anthropic custom base URL and Authorization header (PRV-02)', () => {
  function firstAnthropicModel(registry: ModelRegistry) {
    const model = registry.getModelsOfType('chat' as never, 'anthropic')[0] as { id: string } | undefined;
    if (!model) throw new Error('no Anthropic model in the Pi catalog');
    return registry.find('anthropic', model.id);
  }
  const refused = () => new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'stop' } }), { status: 400, headers: { 'content-type': 'application/json' } });

  it('calls the custom base URL with the key as Authorization: Bearer and no x-api-key', async () => {
    const seen: Seen[] = [];
    captureFetch(seen, refused);
    const { runtime, registry } = await newRuntime('anthropic', 'sk-ant-api-key');
    for (const override of providerEndpointOverrides('anthropic', undefined, { anthropic: { baseUrl: 'https://gateway.example.com/anthropic/', useAuthToken: true } })) {
      registry.registerProvider(override.provider, override.config as never);
    }
    await send(runtime, firstAnthropicModel(registry));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]!.url.startsWith('https://gateway.example.com/anthropic/v1/messages')).toBe(true);
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer sk-ant-api-key');
    expect(seen[0]!.headers.get('x-api-key')).toBeNull();
  });

  it('sends x-api-key to api.anthropic.com without the options, and to the base URL with only it', async () => {
    const seen: Seen[] = [];
    captureFetch(seen, refused);
    const plain = await newRuntime('anthropic', 'sk-ant-api-key');
    expect(providerEndpointOverrides('anthropic', undefined, undefined)).toEqual([]);
    await send(plain.runtime, firstAnthropicModel(plain.registry));
    const custom = await newRuntime('anthropic', 'sk-ant-api-key');
    for (const override of providerEndpointOverrides('anthropic', undefined, { anthropic: { baseUrl: 'https://proxy.example.com' } })) {
      custom.registry.registerProvider(override.provider, override.config as never);
    }
    await send(custom.runtime, firstAnthropicModel(custom.registry));
    expect(seen[0]!.url.startsWith('https://api.anthropic.com/')).toBe(true);
    expect(seen[0]!.headers.get('x-api-key')).toBe('sk-ant-api-key');
    expect(seen[1]!.url.startsWith('https://proxy.example.com/v1/messages')).toBe(true);
    expect(seen[1]!.headers.get('x-api-key')).toBe('sk-ant-api-key');
    expect(seen[1]!.headers.get('authorization')).toBeNull();
  });
});
