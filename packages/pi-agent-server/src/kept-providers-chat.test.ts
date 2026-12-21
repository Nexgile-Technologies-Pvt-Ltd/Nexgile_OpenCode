/**
 * PRV-05: the providers the reference app retired (Groq, Cerebras, Hugging
 * Face) and OpenCode's own (➕) providers, GitHub Copilot included, still chat through the Pi
 * SDK. Each one runs a real turn through its own provider adapter, with the
 * stored key, to the provider's own URL; the network is a stand-in that
 * answers in the provider's wire format (OpenAI Chat Completions, Anthropic
 * Messages or OpenAI Responses).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { ModelRegistry, ModelRuntime } from '@earendil-works/pi-coding-agent';
import { InMemoryCredentialStore, InMemoryModelsStore } from '@earendil-works/pi-ai';
import { toPiProviderId } from '../../shared/src/config/pi-provider-ids.ts';
import { getAllPiModels, getPiModelsForAuthProvider } from '../../shared/src/config/models-pi.ts';
import { getDefaultModelForConnection, registerPiModelResolver } from '../../shared/src/config/llm-connections.ts';
import { providerBaseUrlOverride, providerEndpointEnv } from './provider-endpoint-env.ts';
import { buildCustomEndpointModelDef, type CustomEndpointApi } from './custom-endpoint-models.ts';
import { resolvePiModel } from './model-resolution.ts';

const REPLY = 'Hello from the provider.';

function sse(events: Array<{ event?: string; data: unknown }>): Response {
  const body = events.map(e => `${e.event ? `event: ${e.event}\n` : ''}data: ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}\n\n`).join('');
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

/** A reply in the wire format the request's path asks for. */
function replyFor(url: string, model: string): Response {
  const path = new URL(url).pathname;
  if (path.endsWith('/chat/completions')) {
    const chunk = (delta: Record<string, unknown>, finish: string | null, extra: Record<string, unknown> = {}) => ({ id: 'c1', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta, finish_reason: finish }], ...extra });
    return sse([
      { data: chunk({ role: 'assistant', content: REPLY }, null) },
      { data: chunk({}, 'stop', { usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } }) },
      { data: '[DONE]' },
    ]);
  }
  if (path.endsWith('/messages')) {
    return sse([
      { event: 'message_start', data: { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', content: [], model, stop_reason: null, stop_sequence: null, usage: { input_tokens: 3, output_tokens: 0 } } } },
      { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
      { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: REPLY } } },
      { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
      { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 4 } } },
      { event: 'message_stop', data: { type: 'message_stop' } },
    ]);
  }
  if (path.endsWith('/responses')) {
    const item = { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: REPLY, annotations: [] }] };
    return sse([
      { event: 'response.created', data: { type: 'response.created', sequence_number: 0, response: { id: 'resp_1', object: 'response', status: 'in_progress', model, output: [] } } },
      { event: 'response.output_item.added', data: { type: 'response.output_item.added', sequence_number: 1, output_index: 0, item: { ...item, status: 'in_progress', content: [] } } },
      { event: 'response.content_part.added', data: { type: 'response.content_part.added', sequence_number: 2, item_id: 'msg_1', output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } } },
      { event: 'response.output_text.delta', data: { type: 'response.output_text.delta', sequence_number: 3, item_id: 'msg_1', output_index: 0, content_index: 0, delta: REPLY } },
      { event: 'response.output_text.done', data: { type: 'response.output_text.done', sequence_number: 4, item_id: 'msg_1', output_index: 0, content_index: 0, text: REPLY } },
      { event: 'response.content_part.done', data: { type: 'response.content_part.done', sequence_number: 5, item_id: 'msg_1', output_index: 0, content_index: 0, part: item.content[0] } },
      { event: 'response.output_item.done', data: { type: 'response.output_item.done', sequence_number: 6, output_index: 0, item } },
      { event: 'response.completed', data: { type: 'response.completed', sequence_number: 7, response: { id: 'resp_1', object: 'response', status: 'completed', model, output: [item], usage: { input_tokens: 3, output_tokens: 4, total_tokens: 7, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } } },
    ]);
  }
  return new Response(`{"error":"unexpected path ${path}"}`, { status: 404, headers: { 'content-type': 'application/json' } });
}

interface KeptProvider {
  /** What the connection stores as `piAuthProvider`. */
  provider: string;
  label: string;
  /** The URL the request must go to. */
  host: string;
  /** The connection's base URL, for providers whose endpoint is the user's own. */
  baseUrl?: string;
  /** Signed in rather than an API key (GitHub Copilot). */
  oauth?: boolean;
}

/** Groq, Cerebras and Hugging Face (retired in the reference, kept here) and the ➕ Pi API-key providers. */
const KEPT: KeptProvider[] = [
  { provider: 'groq', label: 'Groq', host: 'https://api.groq.com/openai/v1/' },
  { provider: 'cerebras', label: 'Cerebras', host: 'https://api.cerebras.ai/v1/' },
  { provider: 'huggingface', label: 'Hugging Face', host: 'https://router.huggingface.co/v1/' },
  { provider: 'azure-openai-responses', label: 'Azure OpenAI', host: 'https://kept-test.openai.azure.com/openai/v1', baseUrl: 'https://kept-test.openai.azure.com/openai/v1' },
  { provider: 'cloudflare-ai-gateway', label: 'Cloudflare AI Gateway', host: 'https://gateway.ai.cloudflare.com/v1/acc123/gw456/', baseUrl: 'https://gateway.ai.cloudflare.com/v1/acc123/gw456' },
  { provider: 'kimi-coding', label: 'Kimi (Coding)', host: 'https://api.kimi.com/coding/' },
  { provider: 'minimax-cn', label: 'Minimax CN', host: 'https://api.minimaxi.com/anthropic/' },
  { provider: 'moonshotai-cn', label: 'Moonshot AI (CN)', host: 'https://api.moonshot.cn/v1/' },
  // The regional OpenAI presets: the openai provider at the region's base URL
  { provider: 'openai-eu', label: 'OpenAI EU', host: 'https://eu.api.openai.com/v1/', baseUrl: 'https://eu.api.openai.com/v1' },
  { provider: 'openai-us', label: 'OpenAI US', host: 'https://us.api.openai.com/v1/', baseUrl: 'https://us.api.openai.com/v1' },
  // Signed in with GitHub: the Copilot token is the credential
  { provider: 'github-copilot', label: 'GitHub Copilot', host: 'https://api.individual.githubcopilot.com/', oauth: true },
];

/** Presets that are custom endpoints (OpenAI or Anthropic compatible), registered as the subprocess does. */
const KEPT_CUSTOM: Array<{ label: string; baseUrl: string; api: CustomEndpointApi; model: string }> = [
  { label: 'Manifest', baseUrl: 'https://app.manifest.build/v1', api: 'openai-completions', model: 'auto' },
  { label: 'OpenCode Go', baseUrl: 'https://opencode.ai/zen/go/v1', api: 'openai-completions', model: 'kimi-k3.1-pro' },
  { label: 'Anthropic-compatible endpoint', baseUrl: 'https://llm.example.com', api: 'anthropic-messages', model: 'claude-opus-5-5' },
];

describe('kept providers chat through the Pi SDK (PRV-05)', () => {
  // As the app does at startup; afterwards the catalog resolver of the test setup
  // (shared/tests/setup/register-pi-model-resolver.ts), which later files in the same run read
  beforeAll(() => registerPiModelResolver(piAuthProvider => (piAuthProvider ? getPiModelsForAuthProvider(piAuthProvider) : [])));
  afterAll(() => registerPiModelResolver(piAuthProvider => (piAuthProvider ? getPiModelsForAuthProvider(piAuthProvider) : getAllPiModels())));

  const originalFetch = globalThis.fetch;
  const savedEnv = { ...process.env };
  afterEach(() => {
    globalThis.fetch = originalFetch;
    for (const key of ['AZURE_OPENAI_BASE_URL', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_GATEWAY_ID']) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  for (const kept of KEPT) {
    it(`${kept.label}: lists models and answers a message with the stored credential`, async () => {
      // Lists models (what the connection's model picker offers)
      const models = getPiModelsForAuthProvider(kept.provider);
      expect(models.length).toBeGreaterThan(0);

      Object.assign(process.env, providerEndpointEnv(toPiProviderId(kept.provider), kept.baseUrl));
      const seen: Array<{ url: string; headers: Headers }> = [];
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
        seen.push({ url, headers });
        return replyFor(url, 'kept-model');
      }) as typeof fetch;

      const credentials = new InMemoryCredentialStore();
      await credentials.modify(toPiProviderId(kept.provider), async () => (kept.oauth
        ? { type: 'oauth', access: `key-for-${kept.provider}`, refresh: 'refresh-token', expires: Date.now() + 3_600_000 }
        : { type: 'api_key', key: `key-for-${kept.provider}` }) as never);
      const runtime = await ModelRuntime.create({ credentials, modelsPath: null, modelsStore: new InMemoryModelsStore() } as never);
      // The model a new connection on this provider chats with
      const defaultModel = getDefaultModelForConnection('pi', kept.provider).replace(/^pi\//, '');
      expect(models.map(m => m.id)).toContain(`pi/${defaultModel}`);
      const registry = new ModelRegistry(runtime);
      const override = providerBaseUrlOverride(toPiProviderId(kept.provider), kept.baseUrl);
      if (override) registry.registerProvider(override.provider, { baseUrl: override.baseUrl });
      // As the subprocess resolves it: Copilot's default is not in the Pi catalog yet (config/pi-catalog-additions.ts)
      const model = resolvePiModel(registry, defaultModel, toPiProviderId(kept.provider), false);
      expect(model).toBeDefined();
      const message = await (runtime as unknown as { streamSimple: Function })
        .streamSimple(model, { messages: [{ role: 'user', content: 'hi', timestamp: Date.now() }] }, { maxRetries: 0 })
        .result();

      expect(seen.length).toBeGreaterThan(0);
      expect(seen[0]!.url.startsWith(kept.host)).toBe(true);
      const sentKey = [...seen[0]!.headers.entries()].some(([, value]) => value.includes(`key-for-${kept.provider}`));
      expect(sentKey).toBe(true);
      expect(message.errorMessage).toBeUndefined();
      const text = (message.content as Array<{ type: string; text?: string }>).filter(part => part.type === 'text').map(part => part.text).join('');
      expect(text).toBe(REPLY);
    });
  }
  for (const kept of KEPT_CUSTOM) {
    it(`${kept.label}: answers a message at its own endpoint with the stored key`, async () => {
      const seen: Array<{ url: string; headers: Headers }> = [];
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        seen.push({ url, headers: new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)) });
        return replyFor(url, kept.model);
      }) as typeof fetch;
      const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, modelsStore: new InMemoryModelsStore() } as never);
      const registry = new ModelRegistry(runtime);
      registry.registerProvider('custom-endpoint', {
        baseUrl: kept.baseUrl,
        apiKey: 'custom-key',
        api: kept.api,
        authHeader: true,
        models: [buildCustomEndpointModelDef(kept.model, {}, undefined, kept.api)],
      } as never);
      const model = registry.find('custom-endpoint', kept.model);
      expect(model).toBeDefined();
      const message = await (runtime as unknown as { streamSimple: Function })
        .streamSimple(model, { messages: [{ role: 'user', content: 'hi', timestamp: Date.now() }] }, { maxRetries: 0, sessionId: 'session-1' })
        .result();
      expect(seen[0]!.url.startsWith(kept.baseUrl)).toBe(true);
      // OpenCode Go answers 400 MissingSessionID without it; no other endpoint is told the session
      expect(seen[0]!.headers.get('x-opencode-session')).toBe(kept.label === 'OpenCode Go' ? 'session-1' : null);
      expect([...seen[0]!.headers.values()].some(value => value.includes('custom-key'))).toBe(true);
      expect(message.errorMessage).toBeUndefined();
      expect((message.content as Array<{ type: string; text?: string }>).filter(part => part.type === 'text').map(part => part.text).join('')).toBe(REPLY);
    });
  }
});
