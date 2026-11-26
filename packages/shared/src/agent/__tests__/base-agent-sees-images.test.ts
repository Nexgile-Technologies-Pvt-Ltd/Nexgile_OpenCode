/**
 * A text-only model must not be told that pictures are attached (the render check of an artifact
 * and browser screenshots read `browserModelVision`). DeepSeek V4 Pro is a built-in Pi provider's
 * model that the catalog lists as text-only; before, only computer use asked the catalog.
 */
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import * as storage from '../../config/storage.ts';
import { registerPiModelImageInputResolver } from '../../config/llm-connections.ts';
import { piModelAcceptsImages } from '../../config/models-pi.ts';
import { TestAgent, createMockBackendConfig } from './test-utils.ts';

function agentOn(connection: Record<string, unknown>, model: string) {
  spyOn(storage, 'getLlmConnection').mockImplementation(() => connection as never);
  const agent = new TestAgent(createMockBackendConfig({ connectionSlug: 'conn' } as never));
  agent.setModel(model);
  return agent;
}

describe('whether the session model sees images', () => {
  afterEach(() => {
    registerPiModelImageInputResolver(() => undefined);
    (storage.getLlmConnection as unknown as { mockRestore?: () => void }).mockRestore?.();
  });

  it('a catalog text-only model does not, for screenshots and the render check alike', () => {
    registerPiModelImageInputResolver(piModelAcceptsImages);
    const agent = agentOn({ slug: 'conn', providerType: 'pi', piAuthProvider: 'deepseek' }, 'pi/deepseek-v4-pro');
    expect(agent.modelSeesImages()).toBe(false);
    expect(agent.browserModelVision().seesImages).toBe(false);
    expect(agent.computerUseModelSupport()).toMatchObject({ supported: false, reason: 'no-images' });
  });

  it('a catalog image model does', () => {
    registerPiModelImageInputResolver(piModelAcceptsImages);
    const agent = agentOn({ slug: 'conn', providerType: 'pi' }, 'pi/gpt-4o');
    expect(agent.browserModelVision().seesImages).toBe(true);
  });

  it("the profile's Supports images wins over the catalog", () => {
    registerPiModelImageInputResolver(piModelAcceptsImages);
    const on = agentOn({ slug: 'conn', providerType: 'pi', piAuthProvider: 'deepseek', modelSettings: { customModelInfo: { supportsImages: true } } }, 'pi/deepseek-v4-pro');
    expect(on.browserModelVision().seesImages).toBe(true);
    (storage.getLlmConnection as unknown as { mockRestore: () => void }).mockRestore();
    const off = agentOn({ slug: 'conn', providerType: 'pi', modelSettings: { customModelInfo: { supportsImages: false } } }, 'pi/gpt-4o');
    expect(off.browserModelVision().seesImages).toBe(false);
  });

  it('a custom endpoint model with image input off does not', () => {
    const agent = agentOn({ slug: 'conn', providerType: 'pi_compat', models: ['m'], customEndpoint: { supportsImages: false } }, 'm');
    expect(agent.browserModelVision().seesImages).toBe(false);
  });
});
