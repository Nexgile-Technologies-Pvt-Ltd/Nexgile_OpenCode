import { afterEach, describe, expect, it } from 'bun:test';
import { buildWebhookEnv } from './utils.ts';

const payload = { workspaceId: 'ws-1', timestamp: 1_700_000_000_000 };
const touched = ['NEXGILE_WH_SLACK_URL', 'CRAFT_WH_SLACK_URL', 'CRAFT_WH_DISCORD_TOKEN', 'NEXGILE_WH_ONLY', 'UNRELATED_SECRET'];

afterEach(() => {
  for (const key of touched) delete process.env[key];
});

describe('buildWebhookEnv webhook secrets', () => {
  it('injects NEXGILE_WH_* secrets and nothing else from process.env', () => {
    process.env.NEXGILE_WH_ONLY = 'new';
    process.env.UNRELATED_SECRET = 'nope';
    const env = buildWebhookEnv('LabelAdd', payload);
    expect(env.NEXGILE_WH_ONLY).toBe('new');
    expect(env.UNRELATED_SECRET).toBeUndefined();
    expect(env.NEXGILE_EVENT).toBe('LabelAdd');
  });

  it('accepts pre-rename CRAFT_WH_* secrets under their NEXGILE_WH_* name', () => {
    process.env.CRAFT_WH_DISCORD_TOKEN = 'legacy-token';
    const env = buildWebhookEnv('LabelAdd', payload);
    expect(env.NEXGILE_WH_DISCORD_TOKEN).toBe('legacy-token');
    expect(env.CRAFT_WH_DISCORD_TOKEN).toBeUndefined();
  });

  it('prefers the NEXGILE_WH_* value when both prefixes are set', () => {
    process.env.CRAFT_WH_SLACK_URL = 'https://legacy.example';
    process.env.NEXGILE_WH_SLACK_URL = 'https://current.example';
    const env = buildWebhookEnv('LabelAdd', payload);
    expect(env.NEXGILE_WH_SLACK_URL).toBe('https://current.example');
  });
});
