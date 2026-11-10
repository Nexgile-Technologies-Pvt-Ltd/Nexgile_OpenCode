/**
 * PRV-07: the Pi agent server refuses what a TAA build leaves out, even when the main
 * process would let a request through (a session model picked before an upgrade).
 */
import { describe, expect, it } from 'bun:test';
import { resolvePiModel } from './model-resolution.ts';

const registry = {
  find(provider: string, modelId: string) {
    return this.getAll().find(m => m.provider === provider && m.id === modelId);
  },
  getAll() {
    return [
      { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', provider: 'deepseek' },
      { id: 'deepseek/deepseek-v4', name: 'DeepSeek V4', provider: 'openrouter' },
      { id: 'anthropic/claude-opus-4.8', name: 'Claude Opus 4.8', provider: 'openrouter' },
      { id: 'kimi-k2.6', name: 'kimi-k2.6', provider: 'custom-endpoint' },
      { id: 'my-alias', name: 'my-alias', provider: 'custom-endpoint' },
    ];
  },
} as any;

describe('resolvePiModel in a TAA build', () => {
  it('refuses a restricted provider', () => {
    expect(() => resolvePiModel(registry, 'pi/deepseek-v4-pro', 'deepseek', false, 'taa'))
      .toThrow('The "deepseek" provider is not available in this edition of Nexgile Code.');
  });

  it('refuses a restricted model on OpenRouter and on a custom endpoint (Ollama)', () => {
    expect(() => resolvePiModel(registry, 'pi/deepseek/deepseek-v4', 'openrouter', false, 'taa'))
      .toThrow('The "deepseek/deepseek-v4" model is not available in this edition of Nexgile Code.');
    expect(() => resolvePiModel(registry, 'kimi-k2.6', 'openai', true, 'taa'))
      .toThrow('The "kimi-k2.6" model is not available');
  });

  it('resolves western models as before', () => {
    expect(resolvePiModel(registry, 'pi/anthropic/claude-opus-4.8', 'openrouter', false, 'taa')?.id).toBe('anthropic/claude-opus-4.8');
    expect(resolvePiModel(registry, 'my-alias', 'openai', true, 'taa')?.id).toBe('my-alias');
  });

  it('changes nothing in the standard edition', () => {
    expect(resolvePiModel(registry, 'pi/deepseek-v4-pro', 'deepseek', false, 'standard')?.id).toBe('deepseek-v4-pro');
    expect(resolvePiModel(registry, 'pi/deepseek/deepseek-v4', 'openrouter')?.id).toBe('deepseek/deepseek-v4');
  });
});
