/**
 * PRV-04: profile model settings in the Pi subprocess. Minimal reasoning goes on
 * the wire as `minimal` (real Pi requests, stubbed fetch), the rate limit spaces
 * the chat's requests, temperature / verbosity land in the request body, and the
 * custom model info changes the session's model, never the registry's.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { ModelRegistry, ModelRuntime } from '@earendil-works/pi-coding-agent';
import { InMemoryCredentialStore, InMemoryModelsStore } from '@earendil-works/pi-ai';
import { THINKING_TO_PI } from '../../shared/src/agent/backend/pi/constants.ts';
import { supportsMinimalReasoning } from '../../shared/src/agent/thinking-levels.ts';
import { getPiModelsForAuthProvider } from '../../shared/src/config/models-pi.ts';
import { applyCustomModelInfo, applyModelSettingsToPayload, applyPromptCacheToPayload, createRequestRateLimiter } from './model-settings.ts';
import { createRequestBodyExtension, transformProviderRequest } from './request-body-extras.ts';

interface Seen { url: string; body: Record<string, unknown> }

const originalFetch = globalThis.fetch;
function captureFetch(seen: Seen[]): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : undefined;
    const raw = init?.body ?? (request ? await request.clone().text() : undefined);
    let body: Record<string, unknown> = {};
    try { body = typeof raw === 'string' ? JSON.parse(raw) : {}; } catch { /* not JSON */ }
    seen.push({ url: String(request ? request.url : input), body });
    return new Response('{"error":{"message":"stub"}}', { status: 400, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

async function keyRuntime(provider: string) {
  const credentials = new InMemoryCredentialStore();
  await credentials.modify(provider, async () => ({ type: 'api_key', key: 'sk-test' }) as never);
  const runtime = await ModelRuntime.create({ credentials, modelsPath: null, modelsStore: new InMemoryModelsStore() } as never);
  return { runtime, registry: new ModelRegistry(runtime) };
}

async function send(runtime: ModelRuntime, model: unknown, options: Record<string, unknown>) {
  return (runtime as unknown as { streamSimple: Function })
    .streamSimple(model, { messages: [{ role: 'user', content: 'hi', timestamp: Date.now() }] }, { maxRetries: 0, ...options })
    .result();
}

describe('Minimal reasoning (PRV-04)', () => {
  it('is sent as `minimal` to a model that takes it', async () => {
    const seen: Seen[] = [];
    captureFetch(seen);
    const { runtime, registry } = await keyRuntime('google');
    const model = registry.find('google', 'gemini-helium');
    expect(model).toBeTruthy();
    await send(runtime, model, { reasoning: THINKING_TO_PI.minimal });
    expect(seen[0]!.body.generationConfig).toMatchObject({ thinkingConfig: { thinkingLevel: 'MINIMAL' } });
  });

  it('is never sent to a model that does not take it (Pi uses the next level up)', async () => {
    const seen: Seen[] = [];
    captureFetch(seen);
    const { runtime, registry } = await keyRuntime('openai');
    await send(runtime, registry.find('openai', 'gpt-5.5'), { reasoning: 'minimal' });
    expect((seen[0]!.body.reasoning as { effort?: string }).effort).toBe('low');
  });

  it('is offered exactly for the catalog models that send `minimal`', () => {
    const offered = getPiModelsForAuthProvider('google').filter(m => supportsMinimalReasoning(m)).map(m => m.id);
    expect(offered).toEqual(expect.arrayContaining(['pi/gemini-helium', 'pi/gemini-3.6-flash', 'pi/gemini-3.5-flash-lite']));
    // Gemini 3.7 and later dropped it, except Helium
    for (const id of ['pi/gemini-3.8-flash', 'pi/gemini-4-hydrogen', 'pi/gemini-4-neon', 'pi/gemini-4-carbon']) expect(offered).not.toContain(id);
    expect(getPiModelsForAuthProvider('openai').filter(m => supportsMinimalReasoning(m))).toEqual([]);
    // The id fallback agrees with the catalog for saved plain ids
    for (const { id } of getPiModelsForAuthProvider('google').filter(m => /^pi\/gemini-(?!robotics)/.test(m.id))) {
      expect([id, supportsMinimalReasoning(id)]).toEqual([id, offered.includes(id)]);
    }
    expect(supportsMinimalReasoning('pi/gpt-5-mini')).toBe(true);
    expect(supportsMinimalReasoning('pi/gpt-5.5')).toBe(false);
    expect(supportsMinimalReasoning('claude-opus-5-5')).toBe(false);
  });
});

describe('rate limit (PRV-04)', () => {
  it('starts the second request no sooner than the limit after the first', async () => {
    const limiter = createRequestRateLimiter(() => 0.3);
    const starts: number[] = [];
    const extension = createRequestBodyExtension(() => ({}), limiter);
    let handler: ((event: { type: string; payload: unknown }) => Promise<unknown>) | undefined;
    extension.factory({ on: (_event: string, fn: typeof handler) => { handler = fn } } as never);
    for (let i = 0; i < 3; i++) {
      await handler!({ type: 'before_provider_request', payload: { model: 'm', messages: [] } });
      starts.push(Date.now());
    }
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(290);
    expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(290);
  });

  it('does not wait without a limit, and reads the limit per request', async () => {
    let seconds: number | undefined;
    const limiter = createRequestRateLimiter(() => seconds);
    const t0 = Date.now();
    await limiter.wait();
    await limiter.wait();
    expect(Date.now() - t0).toBeLessThan(100);
    seconds = 0.2;
    const t1 = Date.now();
    await limiter.wait();
    expect(Date.now() - t1).toBeGreaterThanOrEqual(190);
  });

  it('stops waiting when aborted', async () => {
    const limiter = createRequestRateLimiter(() => 10);
    await limiter.wait();
    const controller = new AbortController();
    const waiting = limiter.wait(controller.signal);
    controller.abort();
    await expect(waiting).rejects.toBeDefined();
  });
});

describe('temperature and verbosity (PRV-04)', () => {
  it('adds them where each API takes them', () => {
    expect(applyModelSettingsToPayload({ model: 'm', messages: [] }, { temperature: 0.4, verbosity: 'low' }, 'openai-completions'))
      .toEqual({ model: 'm', messages: [], temperature: 0.4, verbosity: 'low' });
    expect(applyModelSettingsToPayload({ model: 'm', input: [], text: { format: 'x' } }, { temperature: 0.4, verbosity: 'high' }, 'openai-responses'))
      .toEqual({ model: 'm', input: [], text: { format: 'x', verbosity: 'high' }, temperature: 0.4 });
    expect(applyModelSettingsToPayload({ modelId: 'x', messages: [] }, { temperature: 0.7 }, 'bedrock-converse-stream'))
      .toEqual({ modelId: 'x', messages: [], inferenceConfig: { temperature: 0.7 } });
    expect(applyModelSettingsToPayload({ model: 'g', contents: [] }, { temperature: 1.2 }, 'google-generative-ai'))
      .toEqual({ model: 'g', contents: [], config: { temperature: 1.2 } });
  });

  it('keeps a request\'s own value and Anthropic thinking requests alone', () => {
    expect(applyModelSettingsToPayload({ model: 'm', messages: [], temperature: 1 }, { temperature: 0.2 }, 'openai-completions')).toBeUndefined();
    expect(applyModelSettingsToPayload({ model: 'c', messages: [], thinking: { type: 'adaptive' } }, { temperature: 0.2 }, 'anthropic-messages')).toBeUndefined();
    expect(applyModelSettingsToPayload({ model: 'c', messages: [] }, { temperature: 0.2 }, 'anthropic-messages')).toEqual({ model: 'c', messages: [], temperature: 0.2 });
    expect(applyModelSettingsToPayload({ model: 'm', messages: [] }, undefined, 'openai-completions')).toBeUndefined();
  });

  it('the chat\'s request extension applies them', async () => {
    const extension = createRequestBodyExtension(() => ({ api: 'openai-completions', modelSettings: { temperature: 0.3 } }));
    let handler: ((event: { type: string; payload: unknown }) => Promise<unknown>) | undefined;
    extension.factory({ on: (_event: string, fn: typeof handler) => { handler = fn } } as never);
    expect(await handler!({ type: 'before_provider_request', payload: { model: 'm', messages: [] } })).toEqual({ model: 'm', messages: [], temperature: 0.3 });
  });
});

describe('custom model info (PRV-04)', () => {
  it('changes a copy of the model', () => {
    const model = { id: 'm', contextWindow: 128_000, maxTokens: 8192, input: ['text'] };
    const changed = applyCustomModelInfo(model, { contextWindow: 32_000, maxTokens: 2048, supportsImages: true });
    expect(changed).toEqual({ id: 'm', contextWindow: 32_000, maxTokens: 2048, input: ['text', 'image'] });
    expect(model).toEqual({ id: 'm', contextWindow: 128_000, maxTokens: 8192, input: ['text'] });
    expect(applyCustomModelInfo(model, undefined)).toBe(model);
    expect(applyCustomModelInfo({ ...model, input: ['text', 'image'] }, { supportsImages: false }).input).toEqual(['text']);
  });
});

describe('prompt cache breakpoints for OpenAI-compatible endpoints (PRV-04)', () => {
  const on = { supportsPromptCache: true }
  const body = () => ({
    model: 'm',
    messages: [
      { role: 'system', content: 'You are helpful.' },
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: [{ type: 'text', text: 'second' }, { type: 'image_url', image_url: { url: 'data:' } }] },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:' } }] },
    ],
  })

  it('marks the system prompt and the last two user messages, as the Coding Agent does', () => {
    const next = applyPromptCacheToPayload(body(), on, 'openai-completions') as { messages: any[] }
    expect(next.messages[0].content).toEqual([{ type: 'text', text: 'You are helpful.', cache_control: { type: 'ephemeral' } }])
    // The first user message is not one of the last two
    expect(next.messages[1].content).toBe('first')
    expect(next.messages[3].content[0]).toEqual({ type: 'text', text: 'second', cache_control: { type: 'ephemeral' } })
    expect(next.messages[3].content[1]).toEqual({ type: 'image_url', image_url: { url: 'data:' } })
    // A message without a text part gets one to carry the breakpoint
    expect(next.messages[5].content.at(-1)).toEqual({ type: 'text', text: '...', cache_control: { type: 'ephemeral' } })
  })

  it('changes nothing with the switch off, for other APIs, or when the request has breakpoints', () => {
    expect(applyPromptCacheToPayload(body(), { supportsPromptCache: false }, 'openai-completions')).toBeUndefined()
    expect(applyPromptCacheToPayload(body(), undefined, 'openai-completions')).toBeUndefined()
    expect(applyPromptCacheToPayload(body(), on, 'anthropic-messages')).toBeUndefined()
    const once = applyPromptCacheToPayload(body(), on, 'openai-completions')
    expect(applyPromptCacheToPayload(once, on, 'openai-completions')).toBeUndefined()
  })

  it('is applied with the other request changes of a chat', () => {
    const next = transformProviderRequest(body(), {
      modelSettings: { temperature: 0.3, customModelInfo: on },
      api: 'openai-completions',
      customEndpoint: { api: 'openai-completions' } as never,
    }) as { temperature: number; messages: any[] }
    expect(next.temperature).toBe(0.3)
    expect(next.messages[0].content[0].cache_control).toEqual({ type: 'ephemeral' })
  })
})
