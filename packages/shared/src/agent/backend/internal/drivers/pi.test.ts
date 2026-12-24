import { afterEach, describe, expect, it } from 'bun:test';
import { piDriver } from './pi.ts';
import '../../../../../tests/setup/register-pi-model-resolver.ts';
import { getDefaultModelForConnection, getDefaultModelsForConnection } from '../../../../config/llm-connections.ts';
import { getPiCatalogModels } from '../../../../config/models-pi.ts';

describe('piDriver.buildRuntime custom endpoint models', () => {
  it('preserves explicit per-model supportsImages values', () => {
    const runtime = piDriver.buildRuntime({
      context: {
        provider: 'pi',
        authType: 'api_key',
        resolvedModel: 'vision-model',
        capabilities: { needsHttpPoolServer: false },
        connection: {
          slug: 'custom-endpoint',
          name: 'Custom Endpoint',
          providerType: 'pi',
          authType: 'api_key',
          baseUrl: 'http://127.0.0.1:11111/v1',
          customEndpoint: { api: 'anthropic-messages', supportsImages: true },
          models: [
            { id: 'vision-model', contextWindow: 262_144, supportsImages: true },
            { id: 'text-only-model', supportsImages: false },
            { id: 'plain-model' },
          ],
          createdAt: Date.now(),
        } as any,
      },
      coreConfig: {} as any,
      hostRuntime: {} as any,
      resolvedPaths: {
        piServerPath: '/tmp/pi-agent-server.js',
        interceptorBundlePath: '/tmp/interceptor.cjs',
        nodeRuntimePath: '/usr/bin/node',
      },
    });

    expect(runtime.customModels).toEqual([
      { id: 'vision-model', contextWindow: 262_144, supportsImages: true },
      { id: 'text-only-model', supportsImages: false },
      'plain-model',
    ]);
  });
});

describe('piDriver.fetchModels', () => {
  // The model refresh keeps a connection's default only while the list still has it, and
  // otherwise takes the first model. In the catalog's alphabetical order that was a mini
  // model: ChatGPT connections left on gpt-5.5 (dropped in Pi 1.4) moved to gpt-5.6-luna.
  it("lists a provider's models in Craft's preference order", async () => {
    const { models } = await piDriver.fetchModels!({
      connection: { slug: 'chatgpt', name: 'ChatGPT', providerType: 'pi', authType: 'oauth', piAuthProvider: 'openai-codex', defaultModel: 'pi/gpt-5.5', createdAt: 0 } as any,
      credentials: {},
      timeoutMs: 1_000,
      hostRuntime: {} as any,
      resolvedPaths: {} as any,
    });

    expect(models[0]!.id).toBe(getDefaultModelForConnection('pi', 'openai-codex'));
    expect(models.map(m => m.id)).toEqual(
      getDefaultModelsForConnection('pi', 'openai-codex').map(m => typeof m === 'string' ? m : m.id),
    );
  });
});

describe('piDriver.testConnection', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  /** The address the test of a new connection asks. */
  async function asked(piAuthProvider: string, model: string, baseUrl?: string): Promise<string | undefined> {
    let url: string | undefined;
    globalThis.fetch = (async (input: string | URL | Request) => {
      url = String(input);
      return new Response('{}');
    }) as unknown as typeof fetch;
    const result = await piDriver.testConnection!({
      connection: { slug: 'new', name: 'New', providerType: 'pi', authType: 'api_key', piAuthProvider, createdAt: 0 } as any,
      apiKey: 'made-up', model, baseUrl, timeoutMs: 1_000,
    } as any);
    expect(result).toEqual({ success: true });
    return url;
  }

  /** The provider's address in the form, and one of its models that speaks Anthropic's API. */
  const claudeOf = (provider: string) => getPiCatalogModels(provider).find(m => (m as { api?: string }).api === 'anthropic-messages')!.id;

  it("asks a provider's Claude model where a chat asks it, not below the address of its other models", async () => {
    // The preset's own address, as the form sends it
    for (const [provider, preset, wanted] of [
      ['openrouter', 'https://openrouter.ai/api/v1', 'https://openrouter.ai/api/v1/messages'],
      ['fireworks', 'https://api.fireworks.ai/inference/v1', 'https://api.fireworks.ai/inference/v1/messages'],
      ['minimax-global', 'https://api.minimax.io/anthropic', 'https://api.minimax.io/anthropic/v1/messages'],
      ['anthropic', 'https://api.anthropic.com', 'https://api.anthropic.com/v1/messages'],
    ] as const) {
      expect(await asked(provider, `pi/${claudeOf(provider)}`, preset)).toBe(wanted);
      expect(await asked(provider, `pi/${claudeOf(provider)}`)).toBe(wanted);
    }
  });

  it('keeps a base URL on another server', async () => {
    expect(await asked('anthropic', `pi/${claudeOf('anthropic')}`, 'https://claude.lighthouse.test/')).toBe('https://claude.lighthouse.test/v1/messages');
  });
});
